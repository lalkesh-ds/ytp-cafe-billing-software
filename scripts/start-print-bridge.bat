@echo off
title YTP Cafe POS - Local USB Print Bridge
cd /d "%~dp0.."
echo Starting YTP Cafe Local USB Print Bridge on http://127.0.0.1:47822 ...
if not exist "dist-electron\src\backend\printBridge.js" (
  echo Building backend print bridge...
  call npm run build:node
)
node dist-electron\src\backend\printBridge.js
pause
