@echo off
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante\apps\api
set RUN_DB_TESTS=1
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rm?schema=public
"C:\Program Files\nodejs\node.exe" --import tsx --test --test-force-exit --test-reporter=tap --test-reporter-destination=stdout src/lib/personalization.test.ts src/lib/whatsapp-agent/prompt-messages.test.ts src/lib/whatsapp-agent/tools/coupon.test.ts src/routes/alerts.integration.test.ts > ephemeral-tests.log 2>&1
echo EXIT=%ERRORLEVEL% >> ephemeral-tests.log
"C:\Program Files\nodejs\node.exe" --import tsx --test --test-force-exit --test-reporter=tap --test-reporter-destination=stdout src/routes/whatsapp-agent.integration.test.ts > agent-tests.log 2>&1
echo EXIT=%ERRORLEVEL% >> agent-tests.log
