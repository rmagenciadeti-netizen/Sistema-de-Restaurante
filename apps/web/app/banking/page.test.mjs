import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// O módulo bancário da tela é "RM Conexão Bancária" (master scope §5) — a conciliação é uma funcionalidade interna,
// não o nome do módulo — e o histórico de conciliações consome a rota REAL de auditoria (nada reconstruído).
const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'page.tsx'), 'utf8');

test('tela identificada como RM Conexão Bancária (master scope §5)', () => {
  assert.ok(source.includes('<AppShell title="RM Conexão Bancária">'), 'título da tela (AppShell)');
  assert.ok(source.includes('Conexão Bancária</span>'), 'título visual (H1)');
  assert.ok(!source.includes('RM Bancário'), 'nenhum resquício do nome antigo na tela');
});

test('histórico de conciliações integrado como funcionalidade do módulo (master scope §5)', () => {
  assert.ok(source.includes("'/financial/reconciliation/history'"), 'consome a rota real');
  assert.ok(source.includes('Histórico de conciliações'), 'painel presente na aba Conciliação');
  assert.ok(source.includes('Cada confirmação fica registrada na auditoria'), 'deixa claro que o registro vem da auditoria');
});
