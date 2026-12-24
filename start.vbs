' Silent launcher for Citation Checker (Windows)
' Double-click this file to start the app in the background with no CMD window.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = scriptDir

batPath = scriptDir & "\start.bat"

' On first run, show the setup window so npm install progress is visible
If Not fso.FolderExists(scriptDir & "\node_modules") Then
  exitCode = shell.Run("cmd /c """"" & batPath & """ --setup-only""", 1, True)
  If exitCode <> 0 Then
    WScript.Quit exitCode
  End If
End If

' Run the server silently in the background; Node opens the browser once listening
shell.Run "cmd /c """"" & batPath & """ --silent""", 0, False
