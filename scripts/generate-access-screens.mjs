#!/usr/bin/env node
// Copies the screen -> permission map of the access catalog (apps/api/src/lib/access/catalog) into the web app, so the menus, the page guard and the
// Next proxy decide which screens a user may open with exactly the rules the API enforces. The API stays the authority: this file only shapes the UI.
//   node --import tsx scripts/generate-access-screens.mjs          writes apps/web/lib/access-screens.generated.json
//   node --import tsx scripts/generate-access-screens.mjs --check  fails when the file is out of date (used by the API test / CI)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'apps/web/lib/access-screens.generated.json');
const access = join(root, 'apps/api/src/lib/access');
const catalog = await import(pathToFileURL(join(access, 'catalog/index.ts')).href);
const policy = await import(pathToFileURL(join(access, 'policy.ts')).href);
const { ACTION_LABELS } = await import(pathToFileURL(join(access, 'types.ts')).href);

const { SETTINGS_SECTIONS } = await import(pathToFileURL(join(root, 'apps/api/src/lib/settings.ts')).href);

// Permission that lets a user save each tab of "Configurações da empresa" (PUT /settings/:section); null = the section is not classified (administrators only).
const settingsSections = Object.fromEntries(Object.keys(SETTINGS_SECTIONS).sort().map(section => [section, policy.matchRule({ method: 'PUT', path: `/settings/${section}` })?.permission ?? null]));
const screens = Object.fromEntries([...catalog.SCREEN_PERMISSIONS.entries()].sort(([a], [b]) => a.localeCompare(b)));
// Readable name of every permission ("Pedidos — Cancelar"), used in refusal messages and the access-denied screen.
const labels = Object.fromEntries([...catalog.PERMISSIONS.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, `${entry.label} — ${ACTION_LABELS[entry.action]}`]));
const output = `${JSON.stringify({
  generatedFrom: 'apps/api/src/lib/access/catalog',
  screens, settingsSections, labels, universal: [...catalog.UNIVERSAL_SCREENS], broader: Object.fromEntries(Object.entries(policy.BROADER).sort(([a], [b]) => a.localeCompare(b))),
}, null, 1)}\n`;

if (process.argv.includes('--check')) {
  if (!existsSync(OUT) || readFileSync(OUT, 'utf8') !== output) { console.error('access screens are out of date: run `node --import tsx scripts/generate-access-screens.mjs` and commit the result'); process.exit(1); }
  console.log(`access screens up to date (${Object.keys(screens).length} screens)`);
} else { writeFileSync(OUT, output); console.log(`access screens written: ${Object.keys(screens).length} screens`); }
