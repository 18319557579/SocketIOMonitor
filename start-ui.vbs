Option Explicit

Dim shell, fso, scriptDir, logPath, errPath, host, port, url
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
If Right(scriptDir, 1) <> "\" Then scriptDir = scriptDir & "\"

logPath = scriptDir & "ui-server.log"
errPath = scriptDir & "ui-server.err.log"
host = ReadEnvValue(scriptDir & ".env", "UI_HOST", shell.ExpandEnvironmentStrings("%UI_HOST%"), "127.0.0.1")
port = ReadUiPort(scriptDir & ".env", shell.ExpandEnvironmentStrings("%UI_PORT%"))
url = "http://" & HostForUrl(host) & ":" & port

AppendLog "Launcher started. url=" & url

If Not CommandExists("npm") Then
  AppendLog "npm not found."
  MsgBox "npm not found. Please install Node.js 18+ first.", vbCritical, "Socket.IO Monitor"
  WScript.Quit 1
End If

If IsMonitorRunning(url) Then
  AppendLog "Existing monitor found. Opening " & url
  OpenUrl url
  WScript.Quit 0
End If

If IsPortListening(port) Then
  AppendLog "Port " & port & " is already in use by another application."
  MsgBox "Port " & port & " is already in use by another application." & vbCrLf & _
    "Stop that process or change UI_PORT, then start again." & vbCrLf & _
    "Logs: " & logPath, vbExclamation, "Socket.IO Monitor"
  WScript.Quit 1
End If

If Not fso.FolderExists(scriptDir & "node_modules") Then
  AppendLog "node_modules not found. Running npm install."
  If RunHiddenAndWait("cd /d " & Quote(scriptDir) & " && npm install >> " & Quote(logPath) & " 2>> " & Quote(errPath)) <> 0 Then
    AppendLog "npm install failed."
    MsgBox "npm install failed. Check these logs:" & vbCrLf & logPath & vbCrLf & errPath, vbCritical, "Socket.IO Monitor"
    WScript.Quit 1
  End If
End If

AppendLog "Starting hidden monitor service."
RunHidden "cd /d " & Quote(scriptDir) & " && npm run ui >> " & Quote(logPath) & " 2>> " & Quote(errPath)

If WaitForMonitor(url, 120) Then
  AppendLog "Monitor is ready. Opening " & url
  OpenUrl url
  WScript.Quit 0
End If

If IsPortListening(port) Then
  AppendLog "Port " & port & " opened, but /api/state did not identify this monitor."
  MsgBox "Something is listening on port " & port & ", but it did not respond as Socket.IO Monitor." & vbCrLf & _
    "Check these logs:" & vbCrLf & logPath & vbCrLf & errPath, vbExclamation, "Socket.IO Monitor"
Else
  AppendLog "Monitor did not start within the timeout."
  MsgBox "Socket.IO Monitor did not start within 30 seconds." & vbCrLf & _
    "Check these logs:" & vbCrLf & logPath & vbCrLf & errPath, vbCritical, "Socket.IO Monitor"
End If

WScript.Quit 1

Function ReadUiPort(envPath, fallback)
  Dim result, file, line, value, commentAt
  result = Trim(fallback)
  If result = "%UI_PORT%" Then result = ""

  If fso.FileExists(envPath) Then
    Set file = fso.OpenTextFile(envPath, 1)
    Do Until file.AtEndOfStream
      line = Trim(file.ReadLine)
      If Len(line) > 0 And Left(line, 1) <> "#" Then
        If LCase(Left(line, 8)) = "ui_port=" Then
          value = Trim(Mid(line, 9))
          commentAt = InStr(value, "#")
          If commentAt > 0 Then value = Trim(Left(value, commentAt - 1))
          value = TrimOuterQuotes(value)
          If Len(value) > 0 Then result = value
        End If
      End If
    Loop
    file.Close
  End If

  If Len(result) = 0 Or Not IsNumeric(result) Then result = "8787"
  ReadUiPort = result
End Function

Function ReadEnvValue(envPath, key, fallback, defaultValue)
  Dim result, file, line, value, commentAt
  result = Trim(fallback)
  If result = "%" & key & "%" Then result = ""

  If fso.FileExists(envPath) Then
    Set file = fso.OpenTextFile(envPath, 1)
    Do Until file.AtEndOfStream
      line = Trim(file.ReadLine)
      If Len(line) > 0 And Left(line, 1) <> "#" Then
        If LCase(Left(line, Len(key) + 1)) = LCase(key & "=") Then
          value = Trim(Mid(line, Len(key) + 2))
          commentAt = InStr(value, "#")
          If commentAt > 0 Then value = Trim(Left(value, commentAt - 1))
          value = TrimOuterQuotes(value)
          If Len(value) > 0 Then result = value
        End If
      End If
    Loop
    file.Close
  End If

  If Len(result) = 0 Then result = defaultValue
  ReadEnvValue = result
End Function

Function HostForUrl(value)
  Dim result
  result = Trim(value)
  If Len(result) = 0 Or result = "0.0.0.0" Or result = "::" Then result = "127.0.0.1"
  If InStr(result, ":") > 0 And Left(result, 1) <> "[" Then result = "[" & result & "]"
  HostForUrl = result
End Function

Function TrimOuterQuotes(value)
  If Len(value) >= 2 Then
    If (Left(value, 1) = """" And Right(value, 1) = """") Or (Left(value, 1) = "'" And Right(value, 1) = "'") Then
      TrimOuterQuotes = Mid(value, 2, Len(value) - 2)
      Exit Function
    End If
  End If

  TrimOuterQuotes = value
End Function

Function CommandExists(commandName)
  CommandExists = (shell.Run("%ComSpec% /c where " & commandName & " >nul 2>nul", 0, True) = 0)
End Function

Function IsPortListening(value)
  Dim cmd
  cmd = "%ComSpec% /c netstat -ano | findstr /R /C:" & Chr(34) & ":" & value & " .*LISTENING" & Chr(34) & " >nul 2>nul"
  IsPortListening = (shell.Run(cmd, 0, True) = 0)
End Function

Function IsMonitorRunning(targetUrl)
  Dim body
  body = GetUrlText(targetUrl & "/api/state")
  IsMonitorRunning = (InStr(1, body, """service""", vbTextCompare) > 0 And InStr(1, body, "Socket.IO Monitor", vbTextCompare) > 0)
End Function

Function WaitForMonitor(targetUrl, attempts)
  Dim index
  For index = 1 To attempts
    If IsMonitorRunning(targetUrl) Then
      WaitForMonitor = True
      Exit Function
    End If
    WScript.Sleep 250
  Next

  WaitForMonitor = False
End Function

Function GetUrlText(targetUrl)
  On Error Resume Next

  Dim http
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  If Err.Number <> 0 Then
    Err.Clear
    Set http = CreateObject("MSXML2.XMLHTTP")
  End If

  If Err.Number <> 0 Then
    Err.Clear
    GetUrlText = ""
    On Error GoTo 0
    Exit Function
  End If

  Err.Clear
  http.setTimeouts 1000, 1000, 1000, 1000
  Err.Clear

  http.Open "GET", targetUrl, False
  http.setRequestHeader "Cache-Control", "no-cache"
  http.Send

  If Err.Number <> 0 Or http.Status <> 200 Then
    Err.Clear
    GetUrlText = ""
  Else
    GetUrlText = http.ResponseText
  End If

  On Error GoTo 0
End Function

Function RunHiddenAndWait(command)
  RunHiddenAndWait = shell.Run("%ComSpec% /c " & command, 0, True)
End Function

Sub RunHidden(command)
  shell.Run "%ComSpec% /c " & command, 0, False
End Sub

Sub OpenUrl(targetUrl)
  shell.Run "%ComSpec% /c start " & Chr(34) & Chr(34) & " " & Quote(targetUrl), 0, False
End Sub

Sub AppendLog(message)
  On Error Resume Next

  Dim file
  Set file = fso.OpenTextFile(logPath, 8, True)
  file.WriteLine Now & " " & message
  file.Close

  On Error GoTo 0
End Sub

Function Quote(value)
  Quote = Chr(34) & value & Chr(34)
End Function
