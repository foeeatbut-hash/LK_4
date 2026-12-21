@echo off
findstr /L /C:"const mysql = kind" "%~dp0..\apps\lkin\server.ts" >nul
if errorlevel 1 (
  echo LKIN MySQL server update is missing. Wait for synchronization.
  pause
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0LKIN-MySQL.ps1"
if errorlevel 1 pause
