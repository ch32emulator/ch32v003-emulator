@echo off
rem The application as a command: ch32v003-emulator --board board.json (its own executable runs the script as Node.js)
setlocal
set ELECTRON_RUN_AS_NODE=1
"%~dp0ch32v003-emulator.exe" "%~dp0resources\cli\emulator.mjs" %*
