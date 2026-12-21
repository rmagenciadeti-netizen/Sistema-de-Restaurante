@echo off
cd /d %~dp0
node node_modules/typescript/bin/tsc --noEmit -p apps/api/tsconfig.json > api-noemit.log 2>&1
echo EXIT=%ERRORLEVEL% > api-noemit-exit.txt
