@echo off
chcp 65001 >nul
rem Запуск через local\lk.ps1: зависимости, сборка и данные — в C:\LK_Cache, не в папке репозитория.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\..\local\lk.ps1" open lkout
if errorlevel 1 pause
