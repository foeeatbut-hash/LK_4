@echo off
setlocal
chcp 65001 >nul
title LK - start LKOUT and LKIN
rem Double click: first run installs and builds, then starts both servers and opens the browser.
rem All messages in Russian are printed by local\lk.ps1. This file is ASCII only on purpose.
rem Windows PowerShell 5.1 by full path: works even if PATH was changed.
set "LK_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%LK_PS%" set "LK_PS=powershell"
if not exist "%~dp0local\lk.ps1" (
  echo The ZIP is not extracted. Right click the ZIP, Extract All, then run this file again from the extracted folder.
  pause
  exit /b 1
)
"%LK_PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0local\lk.ps1" open all
if errorlevel 1 (
  echo.
  pause
  exit /b 1
)
timeout /t 15 >nul 2>&1 || exit /b 0
