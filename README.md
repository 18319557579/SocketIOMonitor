# Socket.IO Monitor

Socket.IO Monitor is a standalone local web monitor and optional CLI for testing Socket.IO room-style connections.

All runtime connection details come from `.env`, the web form, environment variables, or imported config files.

## Protocol Shape

The default profile sends one JSON string argument per event:

- namespace: configured by `SOCKET_NAMESPACE`
- path: `/socket.io`
- transport: `websocket`
- query: `uid`, `platform`, `version`, `reconnection`, `token`
- room events: `joinRoom`, `leaveRoom`, `userInRoomReport`, `sendRoomBroadcast`
- broadcast listener: `receiveRoomBroadcast`

## Use The Windows EXE

For non-developer Windows users, share a release folder that contains:

```text
SocketIOMonitor.exe
.env.example
README.md
```

The user can double-click `SocketIOMonitor.exe`. It starts the local monitor service and opens the browser automatically:

```text
http://127.0.0.1:8787
```

If the same monitor is already running on that host and port, opening the EXE again reopens the existing page instead of starting a second copy. If another app is using the port, stop that app or change `UI_PORT`.

To prefill defaults, copy `.env.example` to `.env` in the same folder as the EXE and edit it:

```dotenv
SOCKET_BASE_URL=wss://example.com
SOCKET_NAMESPACE=/example-namespace
UID=123456
TOKEN=replace_with_test_token
ROOM_UID=987654
VERSION=1.3.4
PLATFORM=web
UI_HOST=127.0.0.1
UI_PORT=8787
```

To use an env file in another location, set `SOCKET_IO_MONITOR_ENV` before launching the EXE:

```powershell
$env:SOCKET_IO_MONITOR_ENV = "C:\path\to\socket-monitor.env"
.\SocketIOMonitor.exe
```

`TOKEN` values are also included when using `Export Config` and are saved in the current browser for the next open. Do not share real `.env` files or exported config files with other people.

## Build The Windows EXE

The Windows release build uses `@yao-pkg/pkg` and outputs `dist/SocketIOMonitor.exe`:

```powershell
npm install
npm run release:win
```

The built EXE includes the web assets from `public/`, so users do not need Node.js or `node_modules`.

## Developer Setup

```powershell
npm install
Copy-Item .env.example .env
```

Edit `.env` with a test account, namespace, and room:

```dotenv
SOCKET_BASE_URL=wss://example.com
SOCKET_NAMESPACE=/example-namespace
UID=123456
TOKEN=replace_with_test_token
ROOM_UID=987654
VERSION=1.3.4
PLATFORM=web
```

Keep real `TOKEN` values private. The `.env` file is ignored by git.

## Run The Web Monitor From Source

Recommended on Windows: double-click `start-ui.vbs`.

The script starts the local monitor service and opens:

```text
http://127.0.0.1:8787
```

If dependencies are missing, it runs `npm install` first. The service runs in the background with no persistent command window. Use the `Stop Monitor` button in the web page when you want to stop the local service.

If port `8787` is already running with this monitor, the script opens the existing monitor page instead of starting another copy. If another app is using that port, the launcher shows a warning and writes details to `ui-server.log` and `ui-server.err.log`.

`start-ui.bat` is kept as a compatibility shortcut. It starts `start-ui.vbs` and exits.

Manual startup is available for troubleshooting:

```powershell
npm run ui
```

Manual startup keeps a visible console window so you can watch live logs. Close that window or press `Ctrl+C` to stop the service.

The page separates the workflow into `Socket Connection`, `Room Session`, and `Message Sender`:

1. Click `Connect Socket` to create the Socket.IO connection.
2. Click `Join Room` when you want to send `joinRoom` and start the room heartbeat.
3. Use `Message Sender` to send normal room text or raw room events.
4. Use `Leave` to send `leaveRoom` and stop the room heartbeat without closing the socket.
5. Use `Disconnect` to leave the room if needed and close the socket.

Use the config toolbar to move page parameters between browsers or environments. `Export Config` downloads the current connection, room, sender, display flag, and raw event fields as a JSON file. Successful `Import Config` actions and `Export Config` clicks also save that JSON as the next default for this browser. When the page is opened again, the monitor first loads the server defaults and then applies the last saved browser config. The saved config is stored in the current browser only and is not shared with other browsers.

## Run The CLI

```powershell
npm start
```

After the CLI connects, the tool sends:

```json
event: joinRoom
arg0: "{\"roomUid\":987654,\"reconnection\":0}"
```

It also sends `userInRoomReport` every 60 seconds by default.

## Commands

Type commands in the terminal while connected:

```text
/text hello from socket monitor
/danmu hello with display flag
/join
/leave
/heartbeat
/raw sendRoomBroadcast {"roomUid":987654,"eventType":"EVENT_INPUT_TEXT","data":"{\"inputText\":\"raw test\",\"isShowDanMu\":false,\"userInfo\":{\"uid\":123456,\"nick\":\"Socket.IO Monitor\",\"avatar\":\"\"}}"}
/quit
```

Plain text without a slash is sent as `/text`.

## Expected Bidirectional Test

1. Connect another client to the same namespace and room.
2. This tool connects with a separate test account, enters the room, and sends `/text socket test`.
3. The other client should receive the room broadcast.
4. Send a compatible room text message from the other client.
5. This tool should log a `receiveRoomBroadcast` event and decode the nested `EVENT_INPUT_TEXT` payload.

For manual setup in another Socket.IO tool, see [docs/manual-tools.md](docs/manual-tools.md).

## Events Listened By Default

- `connect`
- `disconnect`
- `connect_error`
- `receiveRoomBroadcast`
- `userJoinRoom`
- `userLeaveRoom`

When `LOG_RAW_EVENTS=true`, every incoming Socket.IO event is also printed.
