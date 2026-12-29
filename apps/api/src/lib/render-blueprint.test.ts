import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

function repoRoot(): string {
  let dir = process.cwd();
  while (!fs.existsSync(path.join(dir, 'render.yaml'))) {
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('render.yaml not found');
    dir = parent;
  }
  return dir;
}

const SHARED_OPTIONAL = [
  'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'SMTP_FROM',
  'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATES',
  'WHATSAPP_AUTH_ENCRYPTION_KEY', 'AI_CONFIG_ENCRYPTION_KEY', 'INTEGRATION_ENCRYPTION_KEY',
];

test('render blueprint declares shared optional env vars on the API and forwards them to the worker', () => {
  const yaml = fs.readFileSync(path.join(repoRoot(), 'render.yaml'), 'utf8');
  const apiStart = yaml.indexOf('name: rm-restaurant-api');
  const workerStart = yaml.indexOf('name: rm-restaurant-worker');
  assert.ok(apiStart >= 0 && workerStart > apiStart, 'both Render services must exist');
  const apiBlock = yaml.slice(apiStart, workerStart);
  const workerBlock = yaml.slice(workerStart);
  for (const key of SHARED_OPTIONAL) {
    const apiEntry = new RegExp(`\\{ key: ${key}, sync: false \\}`).exec(apiBlock);
    assert.ok(apiEntry, `${key} must be declared optional on the API`);
    assert.ok(!/value:/.test(apiEntry[0]), `${key} must not hardcode a value`);
    assert.ok(
      workerBlock.includes(`{ key: ${key}, fromService: { type: web, name: rm-restaurant-api, envVarKey: ${key} } }`),
      `${key} must be forwarded to the worker from the API`,
    );
  }
});
