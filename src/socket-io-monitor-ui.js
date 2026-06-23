import { spawn } from "node:child_process";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";
import { loadRuntimeEnv } from "./runtime-env.js";

const EVENTS = {
  joinRoom: "joinRoom",
  leaveRoom: "leaveRoom",
  userInRoomReport: "userInRoomReport",
  sendRoomBroadcast: "sendRoomBroadcast",
  receiveRoomBroadcast: "receiveRoomBroadcast",
  userJoinRoom: "userJoinRoom",
  userLeaveRoom: "userLeaveRoom",
  inputText: "EVENT_INPUT_TEXT"
};

const sourceDir = dirname(fileURLToPath(import.meta.url));
const publicDir = join(sourceDir, "..", "public");
const publicRoot = normalize(`${publicDir}${sep}`);
const runtimeEnv = loadRuntimeEnv();
const env = process.env;
const port = numberFromEnv("UI_PORT", 8787);
const host = stringFromEnv("UI_HOST", "127.0.0.1");
const serviceUrl = buildLocalServiceUrl(host, port);
const maxItems = 600;
const serviceStartedAt = new Date();
const DEFAULT_PLATFORM = "web";
const DEFAULT_NICK = "Socket.IO Monitor";

let currentConfig = configFromEnv();
let socket = null;
let heartbeatTimer = null;
let socketUrl = "";
let roomJoinRequested = false;
let shutdownStarted = false;
let logs = [];
let messages = [];
let clients = new Set();

const service = {
  name: "Socket.IO Monitor",
  running: true,
  stopping: false,
  startedAt: serviceStartedAt.toISOString(),
  pid: process.pid,
  host,
  port,
  url: serviceUrl
};

const status = {
  connected: false,
  connecting: false,
  joined: false,
  socketId: "",
  url: "",
  lastError: "",
  lastHeartbeatAt: "",
  connectedAt: "",
  disconnectedAt: "",
  stats: {
    incoming: 0,
    outgoing: 0,
    errors: 0,
    heartbeats: 0,
    broadcasts: 0
  }
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, req.headers.host ? `http://${req.headers.host}` : serviceUrl);

    if (url.pathname === "/events") {
      handleSse(req, res);
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url.pathname);
      return;
    }

    await serveStatic(req, res, url.pathname);
  } catch (error) {
    const statusCode = String(req.url || "").startsWith("/api/") ? 400 : 500;
    writeJson(res, statusCode, { ok: false, error: error.message });
  }
});

process.on("SIGINT", () => beginShutdown("SIGINT"));
process.on("SIGTERM", () => beginShutdown("SIGTERM"));

startServer().catch(handleStartupError);

async function startServer() {
  if (runtimeEnv.packaged && await isMonitorRunning(serviceUrl)) {
    console.log(`Socket.IO Monitor is already running: ${serviceUrl}`);
    openDefaultBrowser(serviceUrl);
    return;
  }

  await listenServer();

  addLog("system", "UI server started", {
    url: serviceUrl,
    host,
    envFile: runtimeEnv.loadedPath || ""
  });
  console.log(`Socket.IO Monitor: ${serviceUrl}`);

  if (runtimeEnv.packaged) {
    openDefaultBrowser(serviceUrl);
  }
}

function listenServer() {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };

    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function handleStartupError(error) {
  if (error?.code === "EADDRINUSE") {
    if (runtimeEnv.packaged && await isMonitorRunning(serviceUrl)) {
      console.log(`Socket.IO Monitor is already running: ${serviceUrl}`);
      openDefaultBrowser(serviceUrl);
      return;
    }

    console.error(`Port ${port} is already in use on ${host}. Stop that process or change UI_PORT.`);
  } else {
    console.error(`Socket.IO Monitor failed to start: ${error.message}`);
  }

  process.exit(1);
}

async function handleApi(req, res, path) {
  if (req.method === "GET" && path === "/api/state") {
    writeJson(res, 200, { ok: true, state: getState() });
    return;
  }

  if (req.method !== "POST") {
    writeJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  const body = await readJson(req);

  switch (path) {
    case "/api/connect":
      connect(body);
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/disconnect":
      disconnect({ sendLeave: true });
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/join":
      updateRoomOptions(body);
      emitJoin(Number(currentConfig.reconnection || 0));
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/leave":
      emitLeave();
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/heartbeat":
      sendHeartbeat();
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/text":
      sendText(String(body.text || ""), Boolean(body.isShowDanMu), body);
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/raw":
      sendRaw(String(body.event || ""), body.payload);
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/clear":
      logs = [];
      messages = [];
      broadcast("state", getState());
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    case "/api/shutdown":
      beginShutdown("local UI");
      writeJson(res, 200, { ok: true, state: getState() });
      break;
    default:
      writeJson(res, 404, { ok: false, error: "Not found" });
  }
}

function connect(input) {
  const nextConfig = mergeConfig(currentConfig, input);
  validateConfig(nextConfig);

  disconnect({ sendLeave: true, quiet: true });
  currentConfig = nextConfig;
  roomJoinRequested = false;
  resetStatusForConnect();

  socketUrl = buildSocketUrl(currentConfig.baseUrl, currentConfig.namespace);
  status.url = redactUrl(socketUrl);
  status.connecting = true;
  addLog("system", "Connecting", {
    url: status.url,
    uid: currentConfig.uid
  });

  socket = io(socketUrl, {
    path: currentConfig.path,
    transports: ["websocket"],
    query: buildQuery(currentConfig),
    reconnection: true,
    autoConnect: false
  });

  registerSocketHandlers(socket);
  socket.connect();
  broadcast("state", getState());
}

function registerSocketHandlers(activeSocket) {
  if (currentConfig.logRawEvents) {
    activeSocket.onAny((event, ...args) => {
      status.stats.incoming += 1;
      addLog("incoming", event, { args: parseArgs(args) });
    });
  }

  activeSocket.on("connect", () => {
    status.connected = true;
    status.connecting = false;
    status.joined = false;
    status.socketId = activeSocket.id || "";
    status.lastError = "";
    status.connectedAt = new Date().toISOString();
    addLog("system", "Connected", { socketId: status.socketId });
    broadcast("state", getState());
  });

  activeSocket.io.on("reconnect_attempt", (attempt) => {
    addLog("system", "Reconnect attempt", { attempt });
    activeSocket.io.opts.query = buildQuery({ ...currentConfig, reconnection: "1" });
    broadcast("state", getState());
  });

  activeSocket.io.on("reconnect", (attempt) => {
    addLog("system", "Reconnected", { attempt });
    if (roomJoinRequested) {
      emitJoin(1);
    }
    broadcast("state", getState());
  });

  activeSocket.on("disconnect", (reason) => {
    status.connected = false;
    status.connecting = false;
    status.joined = false;
    status.socketId = "";
    status.disconnectedAt = new Date().toISOString();
    stopHeartbeat();
    addLog("system", "Disconnected", { reason });
    broadcast("state", getState());
  });

  activeSocket.on("connect_error", (error) => {
    status.connecting = false;
    status.lastError = error.message;
    status.stats.errors += 1;
    addLog("error", "Connect error", {
      message: error.message,
      description: error.description || ""
    });
    broadcast("state", getState());
  });

  activeSocket.on(EVENTS.receiveRoomBroadcast, (payload) => {
    handleRoomBroadcast(payload);
  });

  activeSocket.on(EVENTS.userJoinRoom, (payload) => {
    addLog("incoming", EVENTS.userJoinRoom, decodePayload(payload));
  });

  activeSocket.on(EVENTS.userLeaveRoom, (payload) => {
    addLog("incoming", EVENTS.userLeaveRoom, decodePayload(payload));
  });
}

function disconnect({ sendLeave = true, quiet = false } = {}) {
  stopHeartbeat();

  if (socket) {
    if (sendLeave && socket.connected && roomJoinRequested) {
      emitLeave();
    }

    socket.disconnect();
    socket.off();
    socket = null;
  }

  status.connected = false;
  status.connecting = false;
  status.joined = false;
  status.socketId = "";
  status.disconnectedAt = new Date().toISOString();
  if (sendLeave) {
    roomJoinRequested = false;
  }

  if (!quiet) {
    addLog("system", "Disconnected by local UI");
  }

  broadcast("state", getState());
}

function emitJoin(reconnection) {
  if (!socket?.connected) {
    throw new Error("Socket is not connected. Connect before joining a room.");
  }

  roomJoinRequested = true;
  emitJsonString(EVENTS.joinRoom, {
    roomUid: currentConfig.roomUid,
    reconnection
  });
  status.joined = true;
  startHeartbeat();
  addLog("system", "Room join requested", {
    roomUid: currentConfig.roomUid,
    reconnection
  });
  broadcast("state", getState());
}

function emitLeave() {
  if (!socket?.connected) {
    throw new Error("Socket is not connected.");
  }

  emitJsonString(EVENTS.leaveRoom, { roomUid: currentConfig.roomUid });
  roomJoinRequested = false;
  status.joined = false;
  stopHeartbeat();
  addLog("system", "Room leave requested", { roomUid: currentConfig.roomUid });
  broadcast("state", getState());
}

function sendHeartbeat() {
  if (!status.joined) {
    throw new Error("Join a room before sending room heartbeat.");
  }

  emitJsonString(EVENTS.userInRoomReport, { roomUid: currentConfig.roomUid });
  status.lastHeartbeatAt = new Date().toISOString();
  status.stats.heartbeats += 1;
  broadcast("state", getState());
}

function sendText(text, isShowDanMu, sender = {}) {
  if (!status.joined) {
    throw new Error("Join a room before sending room text.");
  }

  const inputText = text.trim();
  if (!inputText) {
    throw new Error("Message text is required");
  }

  currentConfig = {
    ...currentConfig,
    nick: stringValue(sender.nick, currentConfig.nick || DEFAULT_NICK),
    avatar: stringValue(sender.avatar, currentConfig.avatar || "")
  };

  const data = JSON.stringify({
    inputText,
    isShowDanMu,
    userInfo: {
      uid: currentConfig.uid,
      nick: currentConfig.nick,
      avatar: currentConfig.avatar
    }
  });

  emitJsonString(EVENTS.sendRoomBroadcast, {
    roomUid: currentConfig.roomUid,
    eventType: EVENTS.inputText,
    data
  });
}

function sendRaw(event, payload) {
  const eventName = event.trim();
  if (!eventName) {
    throw new Error("Raw event name is required");
  }

  const parsedPayload = typeof payload === "string"
    ? safeJsonParse(payload, "raw payload") ?? payload
    : payload;

  emitJsonString(eventName, parsedPayload);
}

function emitJsonString(event, payload) {
  if (!socket?.connected) {
    throw new Error(`Socket is not connected, event=${event}`);
  }

  const arg0 = typeof payload === "string" ? payload : JSON.stringify(payload);
  status.stats.outgoing += 1;
  addLog("outgoing", event, { arg0 });
  socket.emit(event, arg0);
}

function handleRoomBroadcast(payload) {
  status.stats.broadcasts += 1;
  const decoded = decodePayload(payload);
  const outer = decoded.value;

  if (!outer || typeof outer !== "object") {
    return;
  }

  let inner = null;
  if (typeof outer.data === "string" && outer.data.trim()) {
    inner = safeJsonParse(outer.data, outer.eventType || "broadcast.data");
  }

  const message = {
    id: createId(),
    at: new Date().toISOString(),
    roomUid: outer.roomUid,
    eventType: outer.eventType || "",
    inputText: inner?.inputText || "",
    isShowDanMu: Boolean(inner?.isShowDanMu),
    userInfo: inner?.userInfo || null,
    outer,
    inner
  };

  messages = pushBounded(messages, message);
  broadcast("message", message);
  broadcast("state", getState());
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => {
    try {
      sendHeartbeat();
    } catch (error) {
      addLog("error", "Heartbeat failed", { message: error.message });
    }
  }, currentConfig.heartbeatIntervalMs);
  heartbeatTimer.unref?.();
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function addLog(type, event, data = null) {
  const item = {
    id: createId(),
    at: new Date().toISOString(),
    type,
    event,
    data
  };

  logs = pushBounded(logs, item);
  broadcast("log", item);
}

function handleSse(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no"
  });
  res.write("\n");

  const client = { res };
  clients.add(client);
  sendSse(client, "state", getState());

  req.on("close", () => {
    clients.delete(client);
  });
}

function broadcast(type, payload) {
  for (const client of clients) {
    sendSse(client, type, payload);
  }
}

function sendSse(client, type, payload) {
  client.res.write(`event: monitor\n`);
  client.res.write(`data: ${JSON.stringify({ type, payload })}\n\n`);
}

async function serveStatic(req, res, pathname) {
  let relativePath = pathname === "/" ? "/index.html" : pathname;
  relativePath = decodeURIComponent(relativePath);
  const filePath = normalize(join(publicDir, relativePath));

  if (!filePath.startsWith(publicRoot)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    await readFile(filePath);
  } catch {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  res.writeHead(200, { "Content-Type": contentType(filePath) });
  createReadStream(filePath).pipe(res);
}

async function readJson(req) {
  const chunks = [];
  let length = 0;

  for await (const chunk of req) {
    length += chunk.length;
    if (length > 1024 * 1024) {
      throw new Error("Request body too large");
    }
    chunks.push(chunk);
  }

  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Invalid JSON body");
  }
}

function writeJson(res, statusCode, body) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function isMonitorRunning(targetUrl) {
  const body = await getUrlText(new URL("/api/state", targetUrl).toString());
  if (!body) return false;

  try {
    const data = JSON.parse(body);
    return data?.ok === true && data?.state?.service?.name === "Socket.IO Monitor";
  } catch {
    return body.includes('"service"') && body.includes("Socket.IO Monitor");
  }
}

function getUrlText(targetUrl, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const request = http.get(targetUrl, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        resolve("");
        return;
      }

      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
        if (body.length > 1024 * 1024) {
          request.destroy();
          resolve("");
        }
      });
      response.on("end", () => resolve(body));
    });

    request.setTimeout(timeoutMs, () => {
      request.destroy();
      resolve("");
    });
    request.on("error", () => resolve(""));
  });
}

function openDefaultBrowser(targetUrl) {
  const options = { detached: true, stdio: "ignore", windowsHide: true };
  let child = null;

  if (process.platform === "win32") {
    child = spawn("cmd", ["/c", "start", "", targetUrl], options);
  } else if (process.platform === "darwin") {
    child = spawn("open", [targetUrl], options);
  } else {
    child = spawn("xdg-open", [targetUrl], options);
  }

  child.on("error", (error) => {
    console.warn(`Could not open browser automatically: ${error.message}`);
  });
  child.unref();
}

function getState() {
  return {
    service: getServiceState(),
    status,
    config: sanitizeConfig(currentConfig),
    logs,
    messages
  };
}

function getServiceState() {
  return {
    ...service,
    uptimeMs: Date.now() - serviceStartedAt.getTime()
  };
}

function resetStatusForConnect() {
  status.connected = false;
  status.connecting = false;
  status.joined = false;
  status.socketId = "";
  status.url = "";
  status.lastError = "";
  status.lastHeartbeatAt = "";
  status.connectedAt = "";
  status.disconnectedAt = "";
}

function configFromEnv() {
  return {
    baseUrl: env.SOCKET_BASE_URL || "",
    namespace: env.SOCKET_NAMESPACE || "",
    path: env.SOCKET_PATH || "/socket.io",
    uid: numberValue(env.UID, 0),
    token: env.TOKEN || "",
    roomUid: numberValue(env.ROOM_UID, 0),
    version: env.VERSION || "1.3.4",
    platform: env.PLATFORM || DEFAULT_PLATFORM,
    reconnection: env.RECONNECTION || "0",
    nick: env.NICK || DEFAULT_NICK,
    avatar: env.AVATAR || "",
    heartbeatIntervalMs: numberFromEnv("HEARTBEAT_INTERVAL_MS", 60000),
    sendOnConnect: env.SEND_ON_CONNECT || "",
    logRawEvents: boolFromEnv("LOG_RAW_EVENTS", true)
  };
}

function updateRoomOptions(input) {
  currentConfig = {
    ...currentConfig,
    roomUid: numberValue(input.roomUid, currentConfig.roomUid),
    reconnection: stringValue(input.reconnection, currentConfig.reconnection || "0"),
    nick: stringValue(input.nick, currentConfig.nick || DEFAULT_NICK),
    avatar: stringValue(input.avatar, currentConfig.avatar || ""),
    heartbeatIntervalMs: numberValue(input.heartbeatIntervalMs, currentConfig.heartbeatIntervalMs || 60000)
  };

  if (!currentConfig.roomUid || currentConfig.roomUid <= 0) {
    throw new Error("ROOM_UID must be a positive number");
  }
  if (!currentConfig.heartbeatIntervalMs || currentConfig.heartbeatIntervalMs < 5000) {
    throw new Error("HEARTBEAT_INTERVAL_MS must be at least 5000");
  }
}

function mergeConfig(base, input) {
  return {
    baseUrl: stringInputValue(input, "baseUrl", base.baseUrl),
    namespace: stringInputValue(input, "namespace", base.namespace || ""),
    path: stringInputValue(input, "path", base.path || "/socket.io"),
    uid: numberValue(input.uid, base.uid),
    token: stringInputValue(input, "token", base.token),
    roomUid: numberValue(input.roomUid, base.roomUid),
    version: stringInputValue(input, "version", base.version || "1.3.4"),
    platform: stringInputValue(input, "platform", base.platform || DEFAULT_PLATFORM),
    reconnection: stringInputValue(input, "reconnection", base.reconnection || "0"),
    nick: stringInputValue(input, "nick", base.nick || DEFAULT_NICK),
    avatar: stringInputValue(input, "avatar", base.avatar || ""),
    heartbeatIntervalMs: numberValue(input.heartbeatIntervalMs, base.heartbeatIntervalMs || 60000),
    sendOnConnect: stringInputValue(input, "sendOnConnect", base.sendOnConnect || ""),
    logRawEvents: hasOwn(input, "logRawEvents") ? Boolean(input.logRawEvents) : Boolean(base.logRawEvents)
  };
}

function sanitizeConfig(config) {
  return { ...config };
}

function validateConfig(config) {
  if (!config.baseUrl.trim()) throw new Error("SOCKET_BASE_URL is required");
  if (!config.uid || config.uid <= 0) throw new Error("UID must be a positive number");
  if (!config.token.trim()) throw new Error("TOKEN is required");
  if (!config.namespace.trim()) throw new Error("SOCKET_NAMESPACE is required");
  if (!config.path.trim()) throw new Error("SOCKET_PATH is required");
}

function buildSocketUrl(baseUrl, namespace) {
  const normalizedNamespace = namespace.startsWith("/") ? namespace : `/${namespace}`;
  let url = baseUrl.trim();

  if (!/^https?:\/\//i.test(url) && !/^wss?:\/\//i.test(url)) {
    url = `wss://${url}`;
  }

  url = url.replace(/\/+$/, "");
  return url.endsWith(normalizedNamespace) ? url : `${url}${normalizedNamespace}`;
}

function buildQuery(config) {
  return {
    uid: String(config.uid),
    platform: config.platform,
    version: config.version,
    reconnection: String(config.reconnection),
    token: config.token
  };
}

function decodePayload(payload) {
  return {
    raw: payload,
    value: typeof payload === "string" ? safeJsonParse(payload, "incoming payload") : payload
  };
}

function parseArgs(args) {
  return args.map((arg) => decodePayload(arg));
}

function safeJsonParse(value, label) {
  if (typeof value !== "string") return value;

  try {
    return JSON.parse(value);
  } catch (error) {
    addLog("error", `Parse skipped: ${label}`, { message: error.message, value });
    return null;
  }
}

function pushBounded(list, item) {
  const next = [...list, item];
  return next.length > maxItems ? next.slice(next.length - maxItems) : next;
}

function numberFromEnv(name, fallback) {
  return numberValue(env[name], fallback);
}

function stringFromEnv(name, fallback) {
  const value = env[name];
  if (value == null || String(value).trim() === "") return fallback;
  return String(value).trim();
}

function numberValue(value, fallback) {
  if (value == null || value === "") return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function stringValue(value, fallback) {
  if (value == null) return fallback;
  const string = String(value);
  return string === "" ? fallback : string;
}

function stringInputValue(input, key, fallback) {
  if (!hasOwn(input, key) || input[key] == null) return fallback;
  return String(input[key]);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function boolFromEnv(name, fallback) {
  const value = env[name];
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "y", "on"].includes(value.toLowerCase());
}

function contentType(filePath) {
  switch (extname(filePath).toLowerCase()) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".js":
      return "application/javascript; charset=utf-8";
    case ".json":
      return "application/json; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function buildLocalServiceUrl(bindHost, bindPort) {
  return `http://${formatHostForUrl(localUrlHost(bindHost))}:${bindPort}`;
}

function localUrlHost(bindHost) {
  const normalized = String(bindHost || "").trim().toLowerCase();
  if (!normalized || normalized === "0.0.0.0" || normalized === "::") {
    return "127.0.0.1";
  }

  return bindHost;
}

function formatHostForUrl(value) {
  const hostValue = String(value || "127.0.0.1").trim();
  if (hostValue.includes(":") && !hostValue.startsWith("[")) {
    return `[${hostValue}]`;
  }

  return hostValue;
}

function redactUrl(url) {
  return url.replace(/([?&]token=)[^&]+/i, "$1***");
}

function createId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function beginShutdown(source = "signal") {
  if (shutdownStarted) return;

  shutdownStarted = true;
  service.running = false;
  service.stopping = true;
  addLog("system", "Server shutting down", { source });
  broadcast("state", getState());
  setTimeout(shutdown, 75).unref();
}

function shutdown() {
  try {
    disconnect({ sendLeave: true, quiet: true });
  } catch (error) {
    addLog("error", "Shutdown disconnect failed", { message: error.message });
  }

  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
