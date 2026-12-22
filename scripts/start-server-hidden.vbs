Option Explicit

Dim fileSystem, shell, folder, projectRoot, launcher
Set fileSystem = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
folder = fileSystem.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fileSystem.GetParentFolderName(folder)
shell.CurrentDirectory = projectRoot
launcher = shell.ExpandEnvironmentStrings("%ComSpec%") & " /d /c " & Chr(34) & Chr(34) & folder & "\start-server.bat" & Chr(34) & Chr(34)

' Window style 0 hides cmd.exe; False lets the server keep running independently.
shell.Run launcher, 0, False
