@echo off
rem Double-click: start DSH with the tender-check plugin (port 5199) and open the browser.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0launcher\dsh.ps1" start bidflow
if errorlevel 1 (pause) else (ping -n 4 127.0.0.1 >nul)
