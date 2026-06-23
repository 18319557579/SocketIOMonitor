import readline from "node:readline";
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

loadRuntimeEnv();

const env = process.env;

const DEFAULT_PLATFORM = "web";
const DEFAULT_NICK = "Socket.IO Monitor";

const config = {
  baseUrl: requireEnv("SOCKET_BASE_URL"),
  namespace: requireEnv("SOCKET_NAMESPACE"),
  path: env.SOCKET_PATH || "/socket.io",
  uid: requireNumberEnv("UID"),
  token: requireEnv("TOKEN"),
  roomUid: requireNumberEnv("ROOM_UID"),
  version: env.VERSION || "1.3.4",
  platform: env.PLATFORM || DEFAULT_PLATFORM,
  reconnection: env.RECONNECTION || "0",
  nick: env.NICK || DEFAULT_NICK,
  avatar: env.AVATAR || "",
  heartbeatIntervalMs: numberFromEnv("HEARTBEAT_INTERVAL_MS", 60000),
  sendOnConnect: env.SEND_ON_CONNECT || "",
  logRawEvents: boolFromEnv("LOG_RAW_EVENTS", true)
};

const socketUrl = buildSocketUrl(config.baseUrl, config.namespace);
let heartbeatTimer = null;
let shutdownStarted = false;

const socket = io(socketUrl, {
  path: config.path,
  transports: ["websocket"],
  query: buildQuery(config),
  reconnection: true,
  autoConnect: false
});

if (config.logRawEvents) {
  socket.onAny((event, ...args) => {
    console.log(`[raw] ${event}`, formatArgs(args));
  });
}

socket.on("connect", () => {
  console.log(`[connect] id=${socket.id} url=${redactUrl(socketUrl)}`);
  emitJsonString(EVENTS.joinRoom, {
    roomUid: config.roomUid,
    reconnection: Number(config.reconnection)
  });
  startHeartbeat();

  if (config.sendOnConnect.trim()) {
    sendText(config.sendOnConnect.trim(), false);
  }
});

socket.io.on("reconnect_attempt", (attempt) => {
  console.log(`[reconnect_attempt] attempt=${attempt}`);
  socket.io.opts.query = buildQuery({ ...config, reconnection: "1" });
});

socket.io.on("reconnect", (attempt) => {
  console.log(`[reconnect] attempt=${attempt}`);
  emitJsonString(EVENTS.joinRoom, {
    roomUid: config.roomUid,
    reconnection: 1
  });
});

socket.on("disconnect", (reason) => {
  console.log(`[disconnect] reason=${reason}`);
  stopHeartbeat();
});

socket.on("connect_error", (error) => {
  console.error(`[connect_error] ${error.message}`);
  if (error.description) {
    console.error(error.description);
  }
});

socket.on(EVENTS.receiveRoomBroadcast, (payload) => {
  console.log(`[receive] ${EVENTS.receiveRoomBroadcast}`, payload);
  const outer = safeJsonParse(payload, "receiveRoomBroadcast");
  if (!outer) return;

  console.log(`[broadcast] roomUid=${outer.roomUid} eventType=${outer.eventType}`);
  if (typeof outer.data === "string" && outer.data.trim()) {
    const inner = safeJsonParse(outer.data, outer.eventType || "broadcast.data");
    if (inner) {
      console.log("[broadcast.data]", JSON.stringify(inner, null, 2));
    }
  }
});

socket.on(EVENTS.userJoinRoom, (payload) => {
  console.log(`[receive] ${EVENTS.userJoinRoom}`, payload);
});

socket.on(EVENTS.userLeaveRoom, (payload) => {
  console.log(`[receive] ${EVENTS.userLeaveRoom}`, payload);
});

socket.connect();

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  prompt: "socket-io> "
});

rl.on("line", (line) => {
  handleCommand(line).catch((error) => {
    console.error(`[command_error] ${error.message}`);
  }).finally(() => {
    if (!shutdownStarted) rl.prompt();
  });
});

rl.on("SIGINT", () => shutdown());
process.on("SIGINT", () => shutdown());
process.on("SIGTERM", () => shutdown());

console.log("Socket.IO CLI starting...");
console.log(`URL: ${redactUrl(socketUrl)}`);
console.log(`Room: ${config.roomUid}`);
console.log("Type /help for commands.");
rl.prompt();

async function handleCommand(input) {
  const line = input.trim();
  if (!line) return;

  if (!line.startsWith("/")) {
    sendText(line, false);
    return;
  }

  const [command, ...rest] = line.split(" ");
  const value = rest.join(" ").trim();

  switch (command.toLowerCase()) {
    case "/help":
      printHelp();
      break;
    case "/text":
      requireCommandValue(command, value);
      sendText(value, false);
      break;
    case "/danmu":
      requireCommandValue(command, value);
      sendText(value, true);
      break;
    case "/join":
      emitJsonString(EVENTS.joinRoom, { roomUid: config.roomUid, reconnection: 0 });
      break;
    case "/leave":
      emitJsonString(EVENTS.leaveRoom, { roomUid: config.roomUid });
      break;
    case "/heartbeat":
      sendHeartbeat();
      break;
    case "/raw":
      sendRaw(value);
      break;
    case "/quit":
    case "/exit":
      shutdown();
      break;
    default:
      console.log(`Unknown command: ${command}`);
      printHelp();
  }
}

function sendText(inputText, isShowDanMu) {
  const data = JSON.stringify({
    inputText,
    isShowDanMu,
    userInfo: {
      uid: config.uid,
      nick: config.nick,
      avatar: config.avatar
    }
  });

  emitJsonString(EVENTS.sendRoomBroadcast, {
    roomUid: config.roomUid,
    eventType: EVENTS.inputText,
    data
  });
}

function sendRaw(value) {
  const separatorIndex = value.indexOf(" ");
  if (separatorIndex <= 0) {
    throw new Error("Usage: /raw <eventName> <json-string-or-json-object>");
  }

  const event = value.slice(0, separatorIndex).trim();
  const payloadText = value.slice(separatorIndex + 1).trim();
  if (!event || !payloadText) {
    throw new Error("Usage: /raw <eventName> <json-string-or-json-object>");
  }

  const payload = safeJsonParse(payloadText, "raw payload");
  emitJsonString(event, payload ?? payloadText);
}

function emitJsonString(event, payload) {
  if (!socket.connected) {
    console.warn(`[send_skip] socket is not connected, event=${event}`);
    return;
  }

  const arg0 = typeof payload === "string" ? payload : JSON.stringify(payload);
  console.log(`[send] ${event}`, arg0);
  socket.emit(event, arg0);
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(sendHeartbeat, config.heartbeatIntervalMs);
  heartbeatTimer.unref?.();
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function sendHeartbeat() {
  emitJsonString(EVENTS.userInRoomReport, { roomUid: config.roomUid });
}

function shutdown() {
  if (shutdownStarted) return;
  shutdownStarted = true;

  console.log("\nShutting down...");
  stopHeartbeat();

  if (socket.connected) {
    emitJsonString(EVENTS.leaveRoom, { roomUid: config.roomUid });
  }

  setTimeout(() => {
    socket.disconnect();
    rl.close();
    process.exit(0);
  }, 250);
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

function buildQuery(options) {
  return {
    uid: String(options.uid),
    platform: options.platform,
    version: options.version,
    reconnection: String(options.reconnection),
    token: options.token
  };
}

function requireEnv(name) {
  const value = env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function requireNumberEnv(name) {
  const value = requireEnv(name);
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return number;
}

function numberFromEnv(name, fallback) {
  const value = env[name];
  if (!value) return fallback;

  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`${name} must be a positive number`);
  }
  return number;
}

function boolFromEnv(name, fallback) {
  const value = env[name];
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "y", "on"].includes(value.toLowerCase());
}

function requireCommandValue(command, value) {
  if (!value) {
    throw new Error(`${command} requires message text`);
  }
}

function safeJsonParse(value, label) {
  if (typeof value !== "string") {
    return value;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    console.warn(`[parse_skip] ${label}: ${error.message}`);
    return null;
  }
}

function formatArgs(args) {
  return args.map((arg) => {
    if (typeof arg === "string") return arg;
    return JSON.stringify(arg);
  }).join(" ");
}

function redactUrl(url) {
  return url.replace(/([?&]token=)[^&]+/i, "$1***");
}

function printHelp() {
  console.log(`
Commands:
  /text <message>      Send EVENT_INPUT_TEXT
  /danmu <message>     Send EVENT_INPUT_TEXT with isShowDanMu=true
  /join                Send joinRoom
  /leave               Send leaveRoom
  /heartbeat           Send userInRoomReport once
  /raw <event> <json>  Emit any event with one JSON-string argument
  /quit                Leave room and disconnect

Plain text without a slash is sent as /text.
`);
}
