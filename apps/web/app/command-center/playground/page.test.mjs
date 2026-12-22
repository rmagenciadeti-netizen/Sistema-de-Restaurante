import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Garantias de isolamento do PLAYGROUND (master scope §6): a página de demonstração não chama a API, não dispara
// nada e se identifica como AMBIENTE DE DEMONSTRAÇÃO; o dataset é determinístico e nunca toca em dados reais.
const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'page.tsx'), 'utf8');

test('playground se identifica como ambiente de demonstração e não consulta dados reais', () => {
  assert.ok(source.includes('AMBIENTE DE DEMONSTRAÇÃO'), 'faixa fixa de identificação');
  assert.ok(!/[^./]api\s*[<(]/.test(source), 'nenhuma chamada da API do RM (nenhuma leitura real)');
  assert.ok(!/\/ai\/ask|useAi/.test(source), 'nenhuma ação de IA real no playground');
  assert.ok(source.includes('onBlocked'), 'navegação e ações são interceptadas');
  assert.ok(source.includes('maxWidth'), 'pré-visualização de resolução presente');
});

test('dataset fictício é determinístico, positivo e marcado como demonstração', async () => {
  const { buildDemoOverview, buildDemoAlerts } = await import('../../../lib/command-center-demo.ts');
  const first = buildDemoOverview(7);
  const second = buildDemoOverview(7);
  assert.deepEqual(first.salesTrend, second.salesTrend, 'mesma entrada → mesma saída (determinístico)');
  assert.equal(first.salesTrend.length, 7);
  assert.ok(first.salesTrend.every(point => point.total > 0), 'valores fictícios positivos');
  assert.ok(first.cards.banking.accounts.every(account => account.name.includes('demonstração')), 'contas fictícias marcadas');
  assert.ok(buildDemoAlerts().alerts.every(alert => alert.origin.includes('demonstração')), 'alertas fictícios marcados');
  const single = buildDemoOverview(1);
  assert.equal(single.salesTrend.length, 1, 'janela de 1 dia gera 1 ponto');
  assert.equal(buildDemoOverview(90).salesTrend.length, 90, 'janela de trimestre gera 90 pontos');
});
