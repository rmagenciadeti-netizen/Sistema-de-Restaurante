@echo off
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante
npm exec --workspace apps/web -- tsc --noEmit > web-tsc2.log 2>&1
echo TSC_EXIT=%ERRORLEVEL% >> web-tsc2.log
npm run lint --workspace apps/web > web-lint3.log 2>&1
echo LINT_EXIT=%ERRORLEVEL% >> web-lint3.log
