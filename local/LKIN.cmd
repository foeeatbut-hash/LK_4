@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lk.ps1" open lkin
if errorlevel 1 pause
