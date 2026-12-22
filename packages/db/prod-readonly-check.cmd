@echo off
REM Verificacao SOMENTE-LEITURA do Supabase de producao (status + diff). Nunca imprime a URL.
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante\packages\db
if not exist .env.production (echo NO_ENV_FILE & exit /b 2)
for /f "usebackq tokens=1,* delims==" %%a in (".env.production") do (
  if /i "%%a"=="DATABASE_DIRECT_URL" set "DATABASE_URL=%%b"
)
if not defined DATABASE_URL (echo NO_DIRECT_URL & exit /b 2)
set "DATABASE_URL=%DATABASE_URL:"=%"
set OUT=C:\Users\Ecson\.cline\data\workspaces\chat\_rm-fix-logs\m6-prod-db-check.txt
echo === MIGRATE STATUS (somente leitura) === > "%OUT%"
call "..\..\node_modules\.bin\prisma" migrate status >> "%OUT%" 2>&1
echo STATUS_EXIT=%ERRORLEVEL% >> "%OUT%"
echo === MIGRATE DIFF (somente leitura, exit-code) === >> "%OUT%"
call "..\..\node_modules\.bin\prisma" migrate diff --from-url "%DATABASE_URL%" --to-schema-datamodel prisma/schema.prisma --exit-code >> "%OUT%" 2>&1
echo DIFF_EXIT=%ERRORLEVEL% >> "%OUT%"
echo PROD_CHECK_END >> "%OUT%"