@echo off
rem Double-click: stop every DSH started by the two start files.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\dsh.ps1" stop
if errorlevel 1 (pause) else (ping -n 4 127.0.0.1 >nul)
