@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0lk.ps1" open lkout
if errorlevel 1 pause
