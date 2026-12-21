@echo off
setlocal
chcp 65001 >nul
title LK - stop
set "LK_PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%LK_PS%" set "LK_PS=powershell"
"%LK_PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0local\lk.ps1" stop
if errorlevel 1 pause
timeout /t 5 >nul 2>&1 || exit /b 0
