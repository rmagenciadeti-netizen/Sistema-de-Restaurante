@echo off
REM =====================================================================
REM Procedimento oficial de migration de PRODUCAO (Supabase) - RM Restaurant
REM Usa EXCLUSIVAMENTE a conexao DIRETA (DATABASE_DIRECT_URL, host db.<ref>.supabase.co, sslmode=require).
REM
REM Uso (uma vez, pelo titular):
REM   1. Confira a janela de PITR no painel Supabase (docs/DEPLOY.md paragrafo 1.2).
REM   2. Crie o arquivo packages\db\.env.production com uma unica linha:
REM        DATABASE_DIRECT_URL=postgresql://postgres:<senha>@db.<ref>.supabase.co:5432/postgres?sslmode=require
REM      (o arquivo fica fora do Git: confirme que .gitignore cobre .env*)
REM   3. Execute: run-db-deploy-production.cmd
REM O valor da URL nunca aparece na tela nem em log desta pasta.
REM =====================================================================
setlocal enabledelayedexpansion
cd /d C:\Users\Ecson\Documents\GitHub\Sistema-de-Restaurante\packages\db
if not exist .env.production (
  echo BLOQUEIO: crie packages\db\.env.production com a linha DATABASE_DIRECT_URL=... ^(veja comentarios deste arquivo^)
  exit /b 2
)
for /f "usebackq tokens=1,* delims==" %%a in (".env.production") do (
  if /i "%%a"=="DATABASE_DIRECT_URL" set "DATABASE_URL=%%b"
)
if not defined DATABASE_URL (
  echo BLOQUEIO: DATABASE_DIRECT_URL ausente em .env.production
  exit /b 2
)
REM Remove aspas envolventes (o valor pode ter sido colado entre aspas; o prisma nao pode recebe-las).
set "DATABASE_URL=%DATABASE_URL:"=%"
REM Normaliza: garante que a URL usada aqui e a DIRETA (migrations usam a conexao direta do Supabase).
call ..\..\node_modules\.bin\prisma migrate deploy > db-deploy-production.log 2>&1
echo EXIT=%ERRORLEVEL% >> db-deploy-production.log
cd /d ..\apps\api
node verify-production-personalization.mjs > verify-production.log 2>&1
echo EXIT=%ERRORLEVEL% >> verify-production.log
type verify-production.log
endlocal
