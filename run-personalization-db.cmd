@echo off
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante\packages\db
set DATABASE_URL=postgresql://postgres:postgres@localhost:5433/rm?schema=public
call ..\..\node_modules\.bin\prisma generate > dbdeploy-personalization.log 2>&1
call ..\..\node_modules\.bin\prisma migrate deploy >> dbdeploy-personalization.log 2>&1
echo EXIT=%ERRORLEVEL% >> dbdeploy-personalization.log
