@echo off
cd /d "%~dp0\apps\api"
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rmtest?schema=public
set RUN_DB_TESTS=1
set JWT_SECRET=ffffffffffffffffffffffffffffffff
set MFA_ENCRYPTION_KEY=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
node --import tsx --test src/routes/bank-accounts.integration.test.ts src/routes/financial-permissions.integration.test.ts src/routes/finance-closing.integration.test.ts src/routes/migrations-finance.integration.test.ts src/routes/tenant-isolation.integration.test.ts > ..\..\banking-out.log 2> ..\..\banking-err.log
echo EXIT=%ERRORLEVEL% > ..\..\banking-exit.txt
