@echo off
cd /d "%~dp0"
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rmtest?schema=public
set JWT_SECRET=ffffffffffffffffffffffffffffffff
set MFA_ENCRYPTION_KEY=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
npm run seed:dev-operator > seed-dev.log 2>&1
echo EXIT=%ERRORLEVEL% > seed-dev-exit.txt
