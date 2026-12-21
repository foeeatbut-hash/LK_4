@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Update-LKIN.ps1" Prepare
exit /b %errorlevel%
