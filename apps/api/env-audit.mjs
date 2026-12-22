// Read-only env audit (scope §2.1): reports WHICH PROVIDER each configured URL points to and whether both URLs exist.
// Never prints hosts, credentials or any part of the values themselves.
import { readFileSync, existsSync } from 'node:fs';
const file = new URL('../.env', import.meta.url);
if (!existsSync(file)) { console.log('ROOT_ENV=presente? NAO; nenhuma credencial lida'); process.exit(0); }
const text = readFileSync(file, 'utf8');
const keys = ['DATABASE_URL', 'DATABASE_DIRECT_URL'];
for (const key of keys) {
  const match = text.match(new RegExp(`^\\s*${key}=(.*)$`, 'm'));
  if (!match) { console.log(`${key}=AUSENTE`); continue; }
  const raw = match[1].trim().replace(/^["']|["']$/g, '');
  const host = (() => { try { return new URL(raw).host; } catch { return 'INVALID-URL'; } })();
  const provider = /supabase/i.test(host) ? 'SUPABASE' : /neon/i.test(host) ? 'NEON' : /localhost|127\.0\.0\.1/.test(host) ? 'LOCAL' : 'OUTRO(host oculto por seguranca)';
  console.log(`${key}=CONFIGURADA provider=${provider}`);
}
