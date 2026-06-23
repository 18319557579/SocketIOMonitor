const elements = {
  statusPill: document.querySelector("#statusPill"),
  servicePill: document.querySelector("#servicePill"),
  serviceMeta: document.querySelector("#serviceMeta"),
  connectionMeta: document.querySelector("#connectionMeta"),
  incomingCount: document.querySelector("#incomingCount"),
  outgoingCount: document.querySelector("#outgoingCount"),
  broadcastCount: document.querySelector("#broadcastCount"),
  heartbeatCount: document.querySelector("#heartbeatCount"),
  configForm: document.querySelector("#configForm"),
  roomForm: document.querySelector("#roomForm"),
  senderForm: document.querySelector("#senderForm"),
  roomMeta: document.querySelector("#roomMeta"),
  connectBtn: document.querySelector("#connectBtn"),
  disconnectBtn: document.querySelector("#disconnectBtn"),
  stopMonitorBtn: document.querySelector("#stopMonitorBtn"),
  exportConfigBtn: document.querySelector("#exportConfigBtn"),
  importConfigBtn: document.querySelector("#importConfigBtn"),
  importConfigFile: document.querySelector("#importConfigFile"),
  joinBtn: document.querySelector("#joinBtn"),
  leaveBtn: document.querySelector("#leaveBtn"),
  heartbeatBtn: document.querySelector("#heartbeatBtn"),
  sendTextBtn: document.querySelector("#sendTextBtn"),
  sendRawBtn: document.querySelector("#sendRawBtn"),
  clearBtn: document.querySelector("#clearBtn"),
  textMessage: document.querySelector("#textMessage"),
  danmu: document.querySelector("#danmu"),
  rawEvent: document.querySelector("#rawEvent"),
  rawPayload: document.querySelector("#rawPayload"),
  logFilter: document.querySelector("#logFilter"),
  eventList: document.querySelector("#eventList"),
  messageList: document.querySelector("#messageList"),
  stateDump: document.querySelector("#stateDump"),
  toast: document.querySelector("#toast")
};

const CONFIG_EXPORT_FIELDS = [
  { key: "baseUrl", control: () => elements.configForm.baseUrl },
  { key: "namespace", control: () => elements.configForm.namespace },
  { key: "path", control: () => elements.configForm.path },
  { key: "uid", control: () => elements.configForm.uid },
  { key: "token", control: () => elements.configForm.token },
  { key: "version", control: () => elements.configForm.version },
  { key: "platform", control: () => elements.configForm.platform },
  { key: "logRawEvents", control: () => elements.configForm.logRawEvents, type: "checkbox", emptyValue: false },
  { key: "roomUid", control: () => elements.roomForm.roomUid },
  { key: "reconnection", control: () => elements.roomForm.reconnection },
  { key: "heartbeatIntervalMs", control: () => elements.roomForm.heartbeatIntervalMs },
  { key: "nick", control: () => elements.senderForm.nick },
  { key: "avatar", control: () => elements.senderForm.avatar },
  { key: "danmu", control: () => elements.danmu, type: "checkbox", emptyValue: false },
  { key: "rawEvent", control: () => elements.rawEvent },
  { key: "rawPayload", control: () => elements.rawPayload, preserveWhitespace: true }
];

const LAST_CONFIG_STORAGE_KEY = "socket-io-monitor:last-config:v1";
const DEFAULT_PLATFORM = "web";
const DEFAULT_NICK = "Socket.IO Monitor";

let appState = {
  service: null,
  status: null,
  config: null,
  logs: [],
  messages: []
};

let activeTab = "events";
let toastTimer = null;
let monitorStopping = false;

init();

async function init() {
  bindEvents();
  await refreshState();
  connectEventStream();
}

function bindEvents() {
  elements.connectBtn.addEventListener("click", () => postAction("/api/connect", collectConfig()));
  elements.disconnectBtn.addEventListener("click", () => postAction("/api/disconnect"));
  elements.stopMonitorBtn.addEventListener("click", stopMonitor);
  elements.exportConfigBtn.addEventListener("click", exportConfig);
  elements.importConfigBtn.addEventListener("click", () => elements.importConfigFile.click());
  elements.importConfigFile.addEventListener("change", importConfig);
  elements.joinBtn.addEventListener("click", () => postAction("/api/join", collectRoomOptions()));
  elements.leaveBtn.addEventListener("click", () => postAction("/api/leave"));
  elements.heartbeatBtn.addEventListener("click", () => postAction("/api/heartbeat"));
  elements.clearBtn.addEventListener("click", () => postAction("/api/clear"));
  elements.logFilter.addEventListener("change", render);

  elements.sendTextBtn.addEventListener("click", () => {
    const text = elements.textMessage.value.trim();
    postAction("/api/text", {
      text,
      isShowDanMu: elements.danmu.checked,
      ...collectSenderOptions()
    }).then((ok) => {
      if (ok) elements.textMessage.value = "";
    });
  });

  elements.textMessage.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      elements.sendTextBtn.click();
    }
  });

  elements.sendRawBtn.addEventListener("click", () => {
    postAction("/api/raw", {
      event: elements.rawEvent.value.trim(),
      payload: elements.rawPayload.value.trim()
    });
  });

  document.querySelectorAll(".tab").forEach((button) => {
    button.addEventListener("click", () => {
      activeTab = button.dataset.tab;
      renderTabs();
    });
  });
}

async function refreshState() {
  const response = await fetch("/api/state");
  const data = await response.json();
  if (!data.ok) throw new Error(data.error || "Failed to load state");
  appState = data.state;
  fillConfig(appState.config);
  loadLastConfigFromBrowser();
  render();
}

function connectEventStream() {
  const source = new EventSource("/events");
  source.addEventListener("monitor", (event) => {
    const message = JSON.parse(event.data);
    handleServerEvent(message.type, message.payload);
  });
  source.onerror = () => {
    if (monitorStopping || appState.service?.stopping) {
      source.close();
      showToast("Monitor stopped. You can close this page.");
      return;
    }

    showToast("Monitor stream reconnecting...");
  };
}

function handleServerEvent(type, payload) {
  if (type === "state") {
    appState = payload;
  } else if (type === "log") {
    appState.logs = appendBounded(appState.logs, payload);
  } else if (type === "message") {
    appState.messages = appendBounded(appState.messages, payload);
  }
  render();
}

async function postAction(path, body = {}) {
  try {
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const data = await response.json();

    if (!data.ok) {
      showToast(data.error || "Action failed");
      return false;
    }

    if (data.state) {
      appState = data.state;
      render();
    }
    return true;
  } catch (error) {
    if (path === "/api/shutdown" && monitorStopping) {
      showToast("Monitor stopped. You can close this page.");
      return true;
    }

    showToast(error.message);
    return false;
  }
}

async function stopMonitor() {
  monitorStopping = true;
  appState = {
    ...appState,
    service: {
      ...(appState.service || {}),
      running: false,
      stopping: true
    }
  };
  render();
  showToast("Monitor stopping. You can close this page.");

  const ok = await postAction("/api/shutdown");
  if (ok) {
    showToast("Monitor stopping. You can close this page.");
  }
}

function collectConfig() {
  const form = elements.configForm;
  return {
    baseUrl: form.baseUrl.value.trim(),
    namespace: form.namespace.value.trim(),
    path: form.path.value.trim(),
    uid: Number(form.uid.value),
    token: form.token.value.trim(),
    version: form.version.value.trim(),
    platform: form.platform.value.trim(),
    logRawEvents: form.logRawEvents.checked
  };
}

function collectRoomOptions() {
  const form = elements.roomForm;
  return {
    roomUid: Number(form.roomUid.value),
    reconnection: form.reconnection.value,
    heartbeatIntervalMs: Number(form.heartbeatIntervalMs.value)
  };
}

function collectSenderOptions() {
  const form = elements.senderForm;
  return {
    nick: form.nick.value.trim(),
    avatar: form.avatar.value.trim()
  };
}

function exportConfig() {
  const config = createConfigExport(collectConfigExportValues());
  const saveError = saveLastConfigToBrowser(config);

  try {
    downloadJson(config, createConfigExportFilename(config));
    showToast(saveError
      ? `Config exported, but could not save for next open: ${saveError.message}`
      : "Config exported and saved for next open.");
  } catch (error) {
    const saveNote = saveError ? ` Also could not save for next open: ${saveError.message}` : "";
    showToast(`Could not export config: ${error.message}.${saveNote}`);
  }
}

async function importConfig(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const config = parseConfigImport(await file.text());
    applyConfigExportValues(config.values);
    const saveError = saveLastConfigToBrowser(createConfigExport(collectConfigExportValues()));
    showToast(saveError
      ? `Config imported, but could not save for next open: ${saveError.message}`
      : "Config imported and saved for next open.");
  } catch (error) {
    showToast(`Could not import config: ${error.message}`);
  } finally {
    event.target.value = "";
  }
}

function createConfigExport(values) {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    config: normalizeConfigExportValues(values)
  };
}

function loadLastConfigFromBrowser() {
  let text = "";

  try {
    text = window.localStorage.getItem(LAST_CONFIG_STORAGE_KEY) || "";
  } catch (error) {
    showToast(`Could not read saved config: ${error.message}`);
    return;
  }

  if (!text) return;

  try {
    const config = parseConfigImport(text);
    applyConfigExportValues(config.values);
  } catch (error) {
    removeLastConfigFromBrowser();
    showToast(`Saved config was invalid and has been reset: ${error.message}`);
  }
}

function saveLastConfigToBrowser(config) {
  try {
    window.localStorage.setItem(LAST_CONFIG_STORAGE_KEY, `${JSON.stringify(config, null, 2)}\n`);
    return null;
  } catch (error) {
    return error;
  }
}

function removeLastConfigFromBrowser() {
  try {
    window.localStorage.removeItem(LAST_CONFIG_STORAGE_KEY);
  } catch {
    // Ignore cleanup failures; loading has already fallen back to the server defaults.
  }
}

function parseConfigImport(text) {
  let parsed = null;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Config file must be valid JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Config file must contain an object.");
  }

  const values = extractConfigValues(parsed);

  if (!values) {
    throw new Error("Config file does not contain supported config values.");
  }

  return {
    version: Number(parsed.version) || 1,
    values: collectKnownConfigValues(values)
  };
}

function extractConfigValues(source) {
  const candidates = [
    source.config,
    source.values,
    source.defaults?.config,
    source.defaults?.values,
    source.defaults,
    source
  ];

  return candidates.find((candidate) => (
    candidate
    && typeof candidate === "object"
    && !Array.isArray(candidate)
    && CONFIG_EXPORT_FIELDS.some((field) => hasOwn(candidate, field.key))
  ));
}

function downloadJson(data, filename) {
  const blob = new Blob([`${JSON.stringify(data, null, 2)}\n`], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function createConfigExportFilename(config) {
  const stamp = (config.exportedAt || new Date().toISOString())
    .replaceAll(":", "-")
    .replaceAll(".", "-");
  return `socket-io-monitor-config-${stamp}.json`;
}

function collectConfigExportValues() {
  const values = {};
  CONFIG_EXPORT_FIELDS.forEach((field) => {
    values[field.key] = readConfigFieldValue(field);
  });
  return values;
}

function readConfigFieldValue(field) {
  const control = field.control();
  if (field.type === "checkbox") return Boolean(control.checked);

  const value = String(control.value ?? "");
  return field.preserveWhitespace ? value : value.trim();
}

function applyConfigExportValues(values) {
  CONFIG_EXPORT_FIELDS.forEach((field) => {
    if (hasOwn(values, field.key)) {
      writeConfigFieldValue(field, values[field.key]);
    }
  });
}

function writeConfigFieldValue(field, value) {
  const control = field.control();
  if (field.type === "checkbox") {
    control.checked = normalizeConfigBoolean(value);
    return;
  }

  control.value = value == null ? "" : String(value);
}

function normalizeConfigBoolean(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function getEmptyConfigValue(field) {
  return hasOwn(field, "emptyValue") ? field.emptyValue : "";
}

function normalizeConfigExportValues(values = {}) {
  const normalized = {};
  CONFIG_EXPORT_FIELDS.forEach((field) => {
    normalized[field.key] = hasOwn(values, field.key) ? values[field.key] : getEmptyConfigValue(field);
  });
  return normalized;
}

function collectKnownConfigValues(values = {}) {
  const known = {};
  CONFIG_EXPORT_FIELDS.forEach((field) => {
    if (hasOwn(values, field.key)) {
      known[field.key] = values[field.key];
    }
  });
  return known;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function fillConfig(config) {
  const configForm = elements.configForm;
  const roomForm = elements.roomForm;
  const senderForm = elements.senderForm;

  configForm.baseUrl.value = config.baseUrl || "";
  configForm.namespace.value = config.namespace || "";
  configForm.path.value = config.path || "/socket.io";
  configForm.uid.value = config.uid || "";
  configForm.token.value = config.token || "";
  configForm.version.value = config.version || "1.3.4";
  configForm.platform.value = config.platform || DEFAULT_PLATFORM;
  configForm.logRawEvents.checked = Boolean(config.logRawEvents);

  roomForm.roomUid.value = config.roomUid || "";
  roomForm.reconnection.value = String(config.reconnection ?? "0");
  roomForm.heartbeatIntervalMs.value = config.heartbeatIntervalMs || 60000;

  senderForm.nick.value = config.nick || DEFAULT_NICK;
  senderForm.avatar.value = config.avatar || "";
}

function render() {
  renderServiceStatus();
  renderStatus();
  renderActions();
  renderEvents();
  renderMessages();
  renderState();
  renderTabs();
}

function renderServiceStatus() {
  const service = appState.service || {};
  const stopping = Boolean(service.stopping);
  const running = service.running !== false && !stopping;

  elements.servicePill.className = "status-pill service-pill";
  if (stopping) {
    elements.servicePill.textContent = "Service Stopping";
    elements.servicePill.classList.add("service-stopping");
  } else if (running) {
    elements.servicePill.textContent = "Service Running";
    elements.servicePill.classList.add("service-running");
  } else {
    elements.servicePill.textContent = "Service Stopped";
    elements.servicePill.classList.add("error");
  }

  if (stopping) {
    elements.serviceMeta.textContent = "Stopping | You can close this page.";
  } else {
    elements.serviceMeta.textContent = [
      service.pid ? `pid=${service.pid}` : "",
      service.port ? `port=${service.port}` : "",
      service.startedAt ? `up=${formatDuration(service.uptimeMs)}` : "",
      service.startedAt ? `started=${formatDateTime(service.startedAt)}` : "",
      service.url || ""
    ].filter(Boolean).join(" | ") || "Service status unavailable";
  }
  elements.serviceMeta.title = elements.serviceMeta.textContent;

  elements.stopMonitorBtn.disabled = stopping || service.running === false;
}

function renderStatus() {
  const status = appState.status || {};
  const stats = status.stats || {};
  elements.incomingCount.textContent = stats.incoming || 0;
  elements.outgoingCount.textContent = stats.outgoing || 0;
  elements.broadcastCount.textContent = stats.broadcasts || 0;
  elements.heartbeatCount.textContent = stats.heartbeats || 0;

  elements.statusPill.className = "status-pill";
  if (status.connected) {
    elements.statusPill.textContent = status.joined ? "Socket + Room" : "Socket Only";
    elements.statusPill.classList.add("connected");
  } else if (status.connecting) {
    elements.statusPill.textContent = "Connecting";
    elements.statusPill.classList.add("connecting");
  } else if (status.lastError) {
    elements.statusPill.textContent = "Error";
    elements.statusPill.classList.add("error");
  } else {
    elements.statusPill.textContent = "Disconnected";
  }

  const meta = [];
  if (status.url) meta.push(status.url);
  if (status.socketId) meta.push(`id=${status.socketId}`);
  if (status.lastHeartbeatAt) meta.push(`heartbeat=${formatTime(status.lastHeartbeatAt)}`);
  if (status.lastError) meta.push(`error=${status.lastError}`);
  elements.connectionMeta.textContent = meta.length ? meta.join(" | ") : "Not connected";
  renderRoomMeta(status);
}

function renderRoomMeta(status) {
  const config = appState.config || {};
  if (!elements.roomMeta) return;

  if (status.joined) {
    const parts = [`Room ${config.roomUid || "-"}`];
    if (status.lastHeartbeatAt) parts.push(`last heartbeat ${formatTime(status.lastHeartbeatAt)}`);
    elements.roomMeta.textContent = parts.join(" | ");
    elements.roomMeta.classList.add("active");
  } else if (status.connected) {
    elements.roomMeta.textContent = "Socket connected. Join a room to start room heartbeat.";
    elements.roomMeta.classList.remove("active");
  } else {
    elements.roomMeta.textContent = "Connect socket before joining a room.";
    elements.roomMeta.classList.remove("active");
  }
}

function renderActions() {
  const status = appState.status || {};
  const serviceStopping = Boolean(appState.service?.stopping);
  const connected = Boolean(status.connected);
  const connecting = Boolean(status.connecting);
  const joined = Boolean(status.joined);

  elements.connectBtn.disabled = serviceStopping || connecting;
  elements.disconnectBtn.disabled = serviceStopping || (!connected && !connecting);
  elements.joinBtn.disabled = serviceStopping || !connected;
  elements.leaveBtn.disabled = serviceStopping || !joined;
  elements.heartbeatBtn.disabled = serviceStopping || !joined;
  elements.sendTextBtn.disabled = serviceStopping || !joined;
  elements.sendRawBtn.disabled = serviceStopping || !connected;
  elements.clearBtn.disabled = serviceStopping;
}

function renderEvents() {
  const filter = elements.logFilter.value;
  const logs = (appState.logs || [])
    .filter((item) => filter === "all" || item.type === filter)
    .slice()
    .reverse();

  if (!logs.length) {
    elements.eventList.innerHTML = '<div class="empty">No events</div>';
    return;
  }

  elements.eventList.innerHTML = logs.map((item) => `
    <article class="event-item">
      <div class="event-line">
        <span class="tag ${escapeHtml(item.type)}">${escapeHtml(item.type)}</span>
        <span class="event-name">${escapeHtml(item.event)}</span>
        <span class="time">${formatTime(item.at)}</span>
      </div>
      ${item.data == null ? "" : `<pre class="json-view">${escapeHtml(formatJson(item.data))}</pre>`}
    </article>
  `).join("");
}

function renderMessages() {
  const messages = (appState.messages || []).slice().reverse();
  if (!messages.length) {
    elements.messageList.innerHTML = '<div class="empty">No room broadcasts</div>';
    return;
  }

  elements.messageList.innerHTML = messages.map((item) => {
    const user = item.userInfo || {};
    const title = [
      item.eventType || "broadcast",
      user.uid ? `uid=${user.uid}` : "",
      user.nick || ""
    ].filter(Boolean).join(" | ");

    return `
      <article class="message-item">
        <div class="message-line">
          <span class="tag incoming">${escapeHtml(item.eventType || "broadcast")}</span>
          <span class="message-title">${escapeHtml(title)}</span>
          <span class="time">${formatTime(item.at)}</span>
        </div>
        ${item.inputText ? `<div class="message-text">${escapeHtml(item.inputText)}</div>` : ""}
        <pre class="json-view">${escapeHtml(formatJson(item.inner || item.outer))}</pre>
      </article>
    `;
  }).join("");
}

function renderState() {
  elements.stateDump.textContent = JSON.stringify(appState, null, 2);
}

function renderTabs() {
  document.querySelectorAll(".tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === activeTab);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.remove("active");
  });
  document.querySelector(`#${activeTab}Tab`).classList.add("active");
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elements.toast.classList.remove("visible");
  }, 3200);
}

function appendBounded(list, item) {
  const next = [...list, item];
  return next.length > 600 ? next.slice(next.length - 600) : next;
}

function formatJson(value) {
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour12: false });
}

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return `${date.toLocaleDateString()} ${date.toLocaleTimeString([], { hour12: false })}`;
}

function formatDuration(value) {
  const ms = Number(value) || 0;
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
