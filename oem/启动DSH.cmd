@echo off
rem Double-click: start DSH in the background (port 3080) and open the browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\dsh.ps1" start plain
if errorlevel 1 (pause) else (ping -n 4 127.0.0.1 >nul)
