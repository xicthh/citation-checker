' Silent launcher for Citation Checker (Windows)
' Double-click this file to start the app in the background with no CMD window.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = scriptDir
shell.Run "cmd /c """ & scriptDir & "\start.bat"" --silent", 0, False
