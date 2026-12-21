@echo off
cd /d "%~dp0"
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rmtest?schema=public
set JWT_SECRET=ffffffffffffffffffffffffffffffff
set MFA_ENCRYPTION_KEY=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
set FISCAL_ENCRYPTION_KEY=AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=
set NODE_ENV=development
npm run dev:api > api-dev.log 2>&1
