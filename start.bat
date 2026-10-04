@echo off
cd /d "%~dp0"
if not exist web\dist call npm run build
start "My Bot Server" cmd /c npm run start -w server
:wait
timeout /t 1 /nobreak >nul
if not exist data\token goto wait
set /p KEY=<data\token
start "" "http://127.0.0.1:3001/?key=%KEY%"
