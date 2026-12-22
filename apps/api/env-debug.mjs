// Diagnóstico estrutural da string de conexão — NUNCA imprime o valor. Grava fatos em env-debug.txt.
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const file = resolve(here, '../../packages/db/.env.production');
if (!existsSync(file)) { writeFileSync(resolve(here, 'env-debug.txt'), 'SEM_ARQUIVO: ' + file); process.exit(0); }
const lines = readFileSync(file, 'utf8').split(/\r?\n/).map(line => line.trim());
const out = [`LINES=${lines.length}`];
for (const line of lines) {
  if (!line || line.startsWith('#')) continue;
  const eq = line.indexOf('=');
  if (eq <= 0) continue;
  const key = line.slice(0, eq).trim();
  if (!/DATABASE/i.test(key)) continue;
  const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
  let host = 'PARSE-FAIL';
  try { host = new URL(value).host; } catch { /* keep marker */ }
  out.push(`KEY=${key}`, `LEN=${value.length}`, `SCHEME_OK=${value.startsWith('postgres')}`, `AT_COUNT=${(value.match(/@/g) ?? []).length}`, `HOST_IS_TARGET_PROJECT=${/kmmgiecmqotyylpefinu/.test(host)}`, `HOST_SHAPE_OK=${/supabase\.(co|com)/.test(host)}`, `REF_APPEARS_ANYWHERE=${value.includes('kmmgiecmqotyylpefinu')}`, `POOLER_HOST=${/pooler\.supabase\.com/.test(host)}`, `HOST=${host}`, `PORT=${(() => { try { return new URL(value).port || '5432'; } catch { return 'PARSE-FAIL'; } })()}`, `DB_NAME=${(() => { try { return new URL(value).pathname.replace(/^\//, '') || 'VAZIO'; } catch { return 'PARSE-FAIL'; } })()}`);
}
writeFileSync(resolve(here, 'env-debug.txt'), out.join('\n'));
