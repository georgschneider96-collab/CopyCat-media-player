@echo off
rem Undo the Windows integration (file associations, context menu, scheduled task, copycat command) for this user.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0bin\unregister_associations.ps1" %*
pause
