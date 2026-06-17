const elements = {
  statusPill: document.querySelector("#statusPill"),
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
  saveDefaultsBtn: document.querySelector("#saveDefaultsBtn"),
  applyDefaultsBtn: document.querySelector("#applyDefaultsBtn"),
  exportDefaultsBtn: document.querySelector("#exportDefaultsBtn"),
  importDefaultsBtn: document.querySelector("#importDefaultsBtn"),
  importDefaultsFile: document.querySelector("#importDefaultsFile"),
  clearDefaultsBtn: document.querySelector("#clearDefaultsBtn"),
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
  defaultsMeta: document.querySelector("#defaultsMeta"),
  toast: document.querySelector("#toast")
};

const DEFAULTS_STORAGE_KEY = "socket-io-monitor.defaults.v1";
const DEFAULT_FIELDS = [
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

let appState = {
  status: null,
  config: null,
  logs: [],
  messages: []
};

let activeTab = "events";
let toastTimer = null;

init();

async function init() {
  bindEvents();
  await refreshState();
  connectEventStream();
}

function bindEvents() {
  elements.connectBtn.addEventListener("click", () => postAction("/api/connect", collectConfig()));
  elements.disconnectBtn.addEventListener("click", () => postAction("/api/disconnect"));
  elements.saveDefaultsBtn.addEventListener("click", saveBrowserDefaults);
  elements.applyDefaultsBtn.addEventListener("click", () => applySavedDefaults({ userTriggered: true }));
  elements.exportDefaultsBtn.addEventListener("click", exportBrowserDefaults);
  elements.importDefaultsBtn.addEventListener("click", () => elements.importDefaultsFile.click());
  elements.importDefaultsFile.addEventListener("change", importBrowserDefaults);
  elements.clearDefaultsBtn.addEventListener("click", clearBrowserDefaults);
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
  applySavedDefaults();
  render();
}

function connectEventStream() {
  const source = new EventSource("/events");
  source.addEventListener("monitor", (event) => {
    const message = JSON.parse(event.data);
    handleServerEvent(message.type, message.payload);
  });
  source.onerror = () => {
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
    showToast(error.message);
    return false;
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

function saveBrowserDefaults() {
  const values = collectBrowserDefaultValues();
  const defaults = createBrowserDefaults(values);

  try {
    localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
    updateDefaultsMeta(defaults);
    showToast("Browser defaults saved locally.");
  } catch (error) {
    showToast(`Could not save defaults: ${error.message}`);
  }
}

function clearBrowserDefaults() {
  const defaults = createBrowserDefaults(collectEmptyBrowserDefaultValues(), { cleared: true });

  try {
    localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
    updateDefaultsMeta(defaults);
    showToast("Browser defaults cleared. Use Apply Defaults to clear the form.");
  } catch (error) {
    showToast(`Could not clear defaults: ${error.message}`);
  }
}

function exportBrowserDefaults() {
  const defaults = createBrowserDefaults(collectBrowserDefaultValues());

  try {
    downloadJson(defaults, createDefaultsExportFilename(defaults));
    showToast("Default config exported from current form.");
  } catch (error) {
    showToast(`Could not export config: ${error.message}`);
  }
}

async function importBrowserDefaults(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const defaults = parseBrowserDefaultsImport(await file.text());
    localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
    applyBrowserDefaultValues(defaults.values);
    updateDefaultsMeta(defaults);
    showToast("Default config imported and applied.");
  } catch (error) {
    showToast(`Could not import config: ${error.message}`);
  } finally {
    event.target.value = "";
  }
}

function createBrowserDefaults(values, options = {}) {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    cleared: Boolean(options.cleared),
    values: normalizeBrowserDefaultValues(values)
  };
}

function parseBrowserDefaultsImport(text) {
  let parsed = null;

  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Config file must be valid JSON.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Config file must contain an object.");
  }

  const defaultsSource = parsed.defaults && typeof parsed.defaults === "object" ? parsed.defaults : parsed;
  const values = defaultsSource.values && typeof defaultsSource.values === "object" ? defaultsSource.values : defaultsSource;

  if (!values || Array.isArray(values)) {
    throw new Error("Config file does not contain default values.");
  }

  return createBrowserDefaults(values, { cleared: Boolean(defaultsSource.cleared) });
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

function createDefaultsExportFilename(defaults) {
  const stamp = (defaults.savedAt || new Date().toISOString())
    .replaceAll(":", "-")
    .replaceAll(".", "-");
  return `socket-io-monitor-config-${stamp}.json`;
}

function collectBrowserDefaultValues() {
  const values = {};
  DEFAULT_FIELDS.forEach((field) => {
    values[field.key] = readDefaultFieldValue(field);
  });
  return values;
}

function collectEmptyBrowserDefaultValues() {
  const values = {};
  DEFAULT_FIELDS.forEach((field) => {
    values[field.key] = getEmptyDefaultValue(field);
  });
  return values;
}

function applySavedDefaults({ userTriggered = false } = {}) {
  const defaults = readBrowserDefaults();

  if (!defaults) {
    updateDefaultsMeta(null);
    if (userTriggered) showToast("No browser defaults saved.");
    return false;
  }

  applyBrowserDefaultValues(defaults.values || {});
  updateDefaultsMeta(defaults);
  if (userTriggered) showToast("Browser defaults applied.");
  return true;
}

function readDefaultFieldValue(field) {
  const control = field.control();
  if (field.type === "checkbox") return Boolean(control.checked);

  const value = String(control.value ?? "");
  return field.preserveWhitespace ? value : value.trim();
}

function applyBrowserDefaultValues(values) {
  const normalizedValues = normalizeBrowserDefaultValues(values);
  DEFAULT_FIELDS.forEach((field) => {
    const value = normalizedValues[field.key];
    writeDefaultFieldValue(field, value);
  });
}

function writeDefaultFieldValue(field, value) {
  const control = field.control();
  if (field.type === "checkbox") {
    control.checked = normalizeDefaultBoolean(value);
    return;
  }

  control.value = value == null ? "" : String(value);
}

function normalizeDefaultBoolean(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function getEmptyDefaultValue(field) {
  return hasOwn(field, "emptyValue") ? field.emptyValue : "";
}

function normalizeBrowserDefaultValues(values = {}) {
  const normalized = {};
  DEFAULT_FIELDS.forEach((field) => {
    normalized[field.key] = hasOwn(values, field.key) ? values[field.key] : getEmptyDefaultValue(field);
  });
  return normalized;
}

function readBrowserDefaults() {
  let raw = null;

  try {
    raw = localStorage.getItem(DEFAULTS_STORAGE_KEY);
  } catch (error) {
    showToast(`Could not read browser defaults: ${error.message}`);
    return null;
  }

  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && parsed.values ? parsed : null;
  } catch {
    localStorage.removeItem(DEFAULTS_STORAGE_KEY);
    showToast("Saved defaults were invalid and have been cleared.");
    return null;
  }
}

function updateDefaultsMeta(defaults) {
  renderDefaultActions(Boolean(defaults));
  if (!elements.defaultsMeta) return;

  if (!defaults) {
    elements.defaultsMeta.textContent = "No browser defaults saved";
    elements.defaultsMeta.classList.remove("active");
    return;
  }

  const savedAt = defaults.savedAt ? ` at ${formatTime(defaults.savedAt)}` : "";
  elements.defaultsMeta.textContent = defaults.cleared
    ? `Browser defaults cleared${savedAt}`
    : `Browser defaults saved${savedAt}`;
  elements.defaultsMeta.classList.add("active");
}

function renderDefaultActions(hasDefaults) {
  elements.applyDefaultsBtn.disabled = !hasDefaults;
  elements.clearDefaultsBtn.disabled = false;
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
  configForm.platform.value = config.platform || "android";
  configForm.logRawEvents.checked = Boolean(config.logRawEvents);

  roomForm.roomUid.value = config.roomUid || "";
  roomForm.reconnection.value = String(config.reconnection ?? "0");
  roomForm.heartbeatIntervalMs.value = config.heartbeatIntervalMs || 60000;

  senderForm.nick.value = config.nick || "Socket Tester";
  senderForm.avatar.value = config.avatar || "";
}

function render() {
  renderStatus();
  renderActions();
  renderEvents();
  renderMessages();
  renderState();
  renderTabs();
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
  const connected = Boolean(status.connected);
  const connecting = Boolean(status.connecting);
  const joined = Boolean(status.joined);

  elements.connectBtn.disabled = connecting;
  elements.disconnectBtn.disabled = !connected && !connecting;
  elements.joinBtn.disabled = !connected;
  elements.leaveBtn.disabled = !joined;
  elements.heartbeatBtn.disabled = !joined;
  elements.sendTextBtn.disabled = !joined;
  elements.sendRawBtn.disabled = !connected;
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

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
