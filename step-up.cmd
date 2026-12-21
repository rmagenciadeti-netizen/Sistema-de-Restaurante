@echo off
cd /d "%~dp0"
node pg-up.mjs > pg-up.log 2>&1
