# Socket.IO Monitor

This is a generic web monitor and optional CLI for testing Socket.IO room-style long connections without running the Android app.

It supports the current room connection shape:

- namespace: configured by `SOCKET_NAMESPACE`
- path: `/socket.io`
- transport: `websocket`
- query: `uid`, `platform`, `version`, `reconnection`, `token`
- payload format: one JSON string argument per event

## Setup

```powershell
cd D:\AndroidProject\SocketIOMonitor
npm install
Copy-Item .env.example .env
```

Edit `.env` with a legal test account, namespace, and test room:

```dotenv
SOCKET_BASE_URL=wss://your-current-domain
SOCKET_NAMESPACE=/your-namespace
UID=123456
TOKEN=your_test_ticket
ROOM_UID=987654
VERSION=1.3.4
```

Keep real `TOKEN` values private. The `.env` file is ignored by git.

## Run The Web Monitor

Recommended: double-click `start-ui.bat`.

The script starts the local monitor service and opens:

```text
http://localhost:8787
```

If dependencies are missing, it runs `npm install` first. Keep the command window open while using the monitor; close it or press `Ctrl+C` to stop the service.
If port `8787` is already running, the script opens the existing monitor page instead of starting another copy.

Manual startup is still available for troubleshooting:

```powershell
npm run ui
```

The page separates the workflow into `Socket Connection`, `Room Session`, and `Message Sender`:

1. Click `Connect Socket` to create the Socket.IO connection only.
2. Click `Join Room` when you want to send `joinRoom` and start the room heartbeat.
3. Use `Message Sender` to send normal room text or raw room events.
4. Use `Leave` to send `leaveRoom` and stop the room heartbeat without closing the socket.
5. Use `Disconnect` to leave the room if needed and close the socket.

Use the Defaults toolbar to manage browser defaults for every page parameter. `Save Defaults` stores the current connection, room, sender, danmu, and raw event fields immediately; empty fields are saved as empty defaults so previously saved values are cleared. Saved defaults are applied automatically the next time the page opens, and `Apply Defaults` reapplies them without a refresh. `Export Config` downloads the current form values as a JSON defaults file for another project or browser. `Import Config` reads that JSON file, saves it as the browser defaults, and applies it immediately. `Clear Defaults` saves an empty defaults set, so `Apply Defaults` can clear the current form and the next page load starts with empty fields.

It can also send text, send raw events, and monitor decoded `receiveRoomBroadcast` messages.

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
/text hello from socket tester
/danmu hello with danmaku
/join
/leave
/heartbeat
/raw sendRoomBroadcast {"roomUid":987654,"eventType":"EVENT_INPUT_TEXT","data":"{\"inputText\":\"raw test\",\"isShowDanMu\":false,\"userInfo\":{\"uid\":123456,\"nick\":\"Socket Tester\",\"avatar\":\"\"}}"}
/quit
```

Plain text without a slash is sent as `/text`.

## Expected Bidirectional Test

1. Account A opens the same room in the Android app.
2. This tool connects as account B, enters the same room, and sends `/text socket test`.
3. Account A should see the message on the room public screen.
4. Account A sends a room text message.
5. This tool should log a `receiveRoomBroadcast` event and decode the nested `EVENT_INPUT_TEXT` payload.

For manual Apifox/Postman setup, see [docs/manual-tools.md](docs/manual-tools.md).

## Events Listened By Default

- `connect`
- `disconnect`
- `connect_error`
- `receiveRoomBroadcast`
- `userJoinRoom`
- `userLeaveRoom`

When `LOG_RAW_EVENTS=true`, every incoming Socket.IO event is also printed.
