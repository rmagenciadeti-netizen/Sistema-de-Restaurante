// Read-only credential-availability audit: scans candidate files and reports ONLY which keys exist and
// the provider family of URL values (supabase/neon/other). NEVER prints or logs any value, host or key content.
// Lines without a `KEY=` prefix are ignored entirely (a bare URL in a note file is never echoed).
import { readFileSync, existsSync, statSync } from 'node:fs';
const files = process.argv.slice(2);
const keyHints = ['DATABASE_URL', 'DATABASE_DIRECT_URL', 'DIRECT_URL', 'POSTGRES', 'SUPABASE'];
for (const file of files) {
  if (!existsSync(file) || !statSync(file).isFile()) { console.log(`SKIP ${file} (inexistente)`); continue; }
  if (statSync(file).size > 2_000_000) { console.log(`SKIP ${file} (grande demais)`); continue; }
  const text = readFileSync(file, 'utf8');
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue; // no KEY= prefix -> never touch this line
    const name = trimmed.slice(0, eq).trim();
    if (!keyHints.some(hint => name.toUpperCase().includes(hint))) continue;
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    let provider = 'formato-desconhecido';
    if (/supabase/i.test(value)) provider = 'supabase';
    else if (/neon/i.test(value)) provider = 'neon';
    else if (/postgres(ql)?:\/\//i.test(value)) provider = 'postgres-outro';
    else if (!value) provider = 'valor-vazio';
    found.push(`${name} -> ${provider}`);
  }
  console.log(`${file}: ${found.length ? found.join(' | ') : 'nenhuma chave de banco'}`);
}
