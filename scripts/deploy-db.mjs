#!/usr/bin/env node
// Deploy de migrations resiliente para a Render / produção.
//
// O `prisma migrate deploy` recusa rodar (P3009) quando há uma migration "failed" no banco —
// ex.: uma migration antiga que quebrou no meio (como o índice único de ProductStockMovement).
// Este script resolve o bloqueio de forma segura:
//   1. Tenta `prisma migrate deploy`.
//   2. Se falhar com P3009, extrai da própria saída o nome de cada migration falhada e roda
//      `prisma migrate resolve --rolled-back <name>` — marca como não aplicada, permitindo
//      que o deploy tente de novo com a versão atual do arquivo.
//   3. Re-executa `migrate deploy` (até 3 ciclos).
//
// Nenhuma migration aplicada com sucesso é tocada (finished_at preenchido), então os bancos
// saudáveis seguem o fluxo normal. Só depende do binário do Prisma (nenhum client gerado).
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRISMA = path.join(ROOT, 'node_modules', 'prisma', 'build', 'index.js');
// O schema e as migrations vivem em packages/db; o Prisma resolve prisma/schema.prisma pelo cwd.
const DB_DIR = path.join(ROOT, 'packages', 'db');

function runPrisma(args) {
  return spawnSync(process.execPath, [PRISMA, ...args], {
    cwd: DB_DIR,
    env: { ...process.env },
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

// O P3009 do Prisma lista cada migration falhada como:
//   The `20261222050000_...` migration started at 2026-... failed
// O P3018 (recusa quando há um registro FAILED no histórico) traz o nome como:
//   Migration name: 20261222040000_...
function failedMigrationNames(output) {
  const names = new Set();
  let match;
  const p3009 = /The `([^`]+)` migration started at .+ failed/g;
  while ((match = p3009.exec(output)) !== null) names.add(match[1]);
  const p3018 = /Migration name:\s*([^\s]+)/g;
  while ((match = p3018.exec(output)) !== null) names.add(match[1]);
  return [...names];
}

function main() {
  for (let attempt = 0; attempt < 3; attempt++) {
    const deploy = runPrisma(['migrate', 'deploy']);
    process.stdout.write(deploy.stdout + deploy.stderr);
    if (deploy.status === 0) return 0;

    const failed = failedMigrationNames(deploy.stderr + deploy.stdout);
    if (failed.length === 0) return deploy.status ?? 1;

    for (const name of failed) {
      console.log(`migration falhada detectada: ${name} — marcando como rolled back para retry`);
      const resolve = runPrisma(['migrate', 'resolve', '--rolled-back', name]);
      if (resolve.status !== 0) {
        process.stderr.write(resolve.stderr + resolve.stdout);
        return resolve.status ?? 1;
      }
    }
    console.log('reaplicando migrations pendentes…');
  }
  console.error('não foi possível concluir o deploy de migrations após várias tentativas');
  return 1;
}

process.exit(main());
