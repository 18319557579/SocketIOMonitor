# Manual Socket.IO Tool Setup

Use this when you want to test the same Socket.IO room connection from another Socket.IO-capable client.

## Connection

Create a Socket.IO request and connect to:

```text
wss://<domain>/<namespace>
```

Keep the Socket.IO path as:

```text
/socket.io
```

Add these handshake params before connecting:

```text
uid=<test account uid>
platform=web
version=1.3.4
reconnection=0
token=<test account token>
```

Use WebSocket transport only when the tool exposes this option.

## Listen

Add listeners for:

```text
receiveRoomBroadcast
userJoinRoom
userLeaveRoom
connect
disconnect
connect_error
```

## Join Room

Send one parameter. The parameter is a JSON string:

```text
event: joinRoom
arg0: {"roomUid":987654,"reconnection":0}
```

If the tool has a JSON body editor, still ensure it is sent as one Socket.IO argument, matching this monitor's one-argument protocol.

## Send Text To Room

Send one parameter to `sendRoomBroadcast`:

```json
{
  "roomUid": 987654,
  "eventType": "EVENT_INPUT_TEXT",
  "data": "{\"inputText\":\"socket test\",\"isShowDanMu\":false,\"userInfo\":{\"uid\":123456,\"nick\":\"Socket.IO Monitor\",\"avatar\":\"\"}}"
}
```

The important detail is that `data` is itself a JSON string.

## Heartbeat

Send about once every 60 seconds while in a room:

```text
event: userInRoomReport
arg0: {"roomUid":987654}
```

## Leave Room

Before disconnecting:

```text
event: leaveRoom
arg0: {"roomUid":987654}
```

## Decode Incoming Broadcasts

Incoming room text arrives as `receiveRoomBroadcast`.

1. Parse the outer payload.
2. Check `eventType`.
3. If `eventType` is `EVENT_INPUT_TEXT`, parse the `data` string as JSON.
