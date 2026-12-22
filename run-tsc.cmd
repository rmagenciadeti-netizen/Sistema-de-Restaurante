@echo off
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante
echo START %DATE% %TIME% > web-lint3.log
call npm run lint --workspace apps/web >> web-lint3.log 2>&1
echo LINT_EXIT=%ERRORLEVEL% >> web-lint3.log

