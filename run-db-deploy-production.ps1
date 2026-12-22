$ErrorActionPreference = "Stop"
$root = (Get-Location).Path
$dbDir = Join-Path $root "packages\db"
$envFile = Join-Path $dbDir ".env.production"

if (!(Test-Path $envFile)) { throw "Conexao ausente." }
$line = Get-Content $envFile | Where-Object { $_ -match '^DATABASE_DIRECT_URL=' } | Select-Object -First 1
if (!$line) { throw "DATABASE_DIRECT_URL ausente." }

$dbUrl = $line.Substring("DATABASE_DIRECT_URL=".Length).Trim().Trim('"').Trim("'")
$uri = [uri]$dbUrl
if ($uri.Scheme -ne "postgresql" -or $uri.Host -notmatch '^db\..+\.supabase\.co$' -or $dbUrl -notmatch 'sslmode=require') { throw "Conexao Supabase invalida. Bloqueado." }

$expected = Read-Host "Digite somente o REF do projeto de producao"
if ($uri.Host -ne "db.$expected.supabase.co") { throw "REF diferente do projeto. Bloqueado." }

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (!$pgDump) { throw "pg_dump nao instalado. Migration bloqueada." }

$env:DATABASE_URL = $dbUrl
$env:PGPASSWORD = $uri.UserInfo.Split(':',2)[1]
$backupDir = Join-Path $root "backups"
New-Item -ItemType Directory -Force $backupDir | Out-Null
$backup = Join-Path $backupDir ("rm-pre-migration-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".dump")

try {
  & $pgDump.Source -h $uri.Host -p $uri.Port -U ($uri.UserInfo.Split(':')[0]) -d ($uri.AbsolutePath.TrimStart('/')) --no-owner --no-privileges --format=custom --file=$backup
  if ($LASTEXITCODE -ne 0 -or !(Test-Path $backup) -or (Get-Item $backup).Length -lt 1024) { throw "Backup nao confirmado. Migration bloqueada." }
  Push-Location $dbDir
  try {
    & (Join-Path $root "node_modules\.bin\prisma.cmd") migrate deploy
    if ($LASTEXITCODE -ne 0) { throw "Migration falhou." }
  } finally { Pop-Location }
  Push-Location (Join-Path $root "apps\api")
  try {
    node verify-production-personalization.mjs
    if ($LASTEXITCODE -ne 0) { throw "Verificacao falhou." }
  } finally { Pop-Location }
  Write-Host "PROCESSO CONCLUIDO. Backup: $backup"
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
}
