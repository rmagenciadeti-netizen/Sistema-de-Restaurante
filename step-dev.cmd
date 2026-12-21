@echo off
cd /d %~dp0apps\web
set NEXT_TELEMETRY_DISABLED=1
set API_INTERNAL_URL=http://127.0.0.1:4000/api/v1
npm run dev > ..\..\web-dev.log 2>&1
