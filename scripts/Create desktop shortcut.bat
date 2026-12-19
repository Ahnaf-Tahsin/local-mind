@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=[Environment]::GetFolderPath('Desktop');$s=(New-Object -ComObject WScript.Shell).CreateShortcut($d+'\Local Mind.lnk');$s.TargetPath='%~dp0Local Mind.exe';$s.WorkingDirectory='%~dp0';$s.IconLocation='%~dp0resources\icon.ico';$s.Save()"
echo A Local Mind shortcut was added to your Desktop.
pause
