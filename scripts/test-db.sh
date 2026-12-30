#!/usr/bin/env bash
# Banco de testes reproduzível: sobe (ou reaproveita) um PostgreSQL exclusivo
# para testes em 127.0.0.1:5433, cria o banco rm_test e aplica as migrations.
# Uso: bash scripts/test-db.sh [up|reset|stop]  (reset recria rm_test do zero)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PORT="${TEST_PG_PORT:-5433}"
DATA_DIR="${TEST_PG_DIR:-/tmp/rm-test-pg}"
DB_NAME="${TEST_PG_DB:-rm_test}"
DB_URL="postgresql://postgres@127.0.0.1:${PORT}/${DB_NAME}?schema=public"

find_bin() {
  local candidate
  for candidate in "${PG_BIN:-}" /usr/lib/postgresql/*/bin "$(dirname "$(command -v "$1" 2>/dev/null || echo /nonexistent/$1)")"; do
    [ -n "$candidate" ] || continue
    if [ -x "$candidate/$1" ]; then
      echo "$candidate/$1"
      return 0
    fi
  done
  echo "PostgreSQL ($1) não encontrado. Instale o PostgreSQL ou defina PG_BIN com a pasta dos binários." >&2
  return 1
}

if [ "${1:-up}" = "stop" ]; then
  if [ -f "$DATA_DIR/PG_VERSION" ]; then
    "$(find_bin pg_ctl)" -D "$DATA_DIR" -m fast stop || true
  fi
  exit 0
fi

if ! "$(find_bin pg_isready)" -h 127.0.0.1 -p "$PORT" -q; then
  if [ ! -f "$DATA_DIR/PG_VERSION" ]; then
    "$(find_bin initdb)" -D "$DATA_DIR" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
  fi
  "$(find_bin pg_ctl)" -D "$DATA_DIR" -l "$DATA_DIR.log" \
    -o "-p $PORT -k /tmp -c listen_addresses=127.0.0.1" -w start >/dev/null
fi

# initdb como superusuário do sistema pode não criar o papel postgres.
if ! "$(find_bin psql)" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -tAc 'select 1' >/dev/null 2>&1; then
  echo "O PostgreSQL na porta $PORT não aceita conexão como postgres (trust local)." >&2
  exit 1
fi

if [ "${1:-up}" = "reset" ]; then
  "$(find_bin psql)" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" >/dev/null
fi

if ! "$(find_bin psql)" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -tAc "select 1 from pg_database where datname='$DB_NAME'" | grep -q 1; then
  "$(find_bin psql)" -h 127.0.0.1 -p "$PORT" -U postgres -d postgres -c "CREATE DATABASE \"$DB_NAME\"" >/dev/null
fi

(cd "$ROOT/packages/db" && DATABASE_URL="$DB_URL" DIRECT_URL="$DB_URL" npx prisma migrate deploy --schema prisma/schema.prisma >/dev/null)

echo "Banco de testes pronto: $DB_URL"
echo "Para rodar a suíte (dentro de apps/api), exporte RUN_DB_TESTS=1, DATABASE_URL, JWT_SECRET, ENCRYPTION_KEY e MFA_ENCRYPTION_KEY (veja .env.example) e execute:"
echo "  node --import tsx --test --test-force-exit --test-concurrency=1 \$(find src -name '*.test.ts')"
