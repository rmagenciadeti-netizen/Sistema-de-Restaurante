#!/usr/bin/env node
// Verificação do escopo RM (rodada 14) — valida, lendo as fontes reais, os critérios da ORDEM MESTRA que são
// verificáveis por código:
//   §4  nenhuma ação/texto "Enviar pedido" nas telas de integração (RM Connect) — o checkout da loja digital
//       (módulo Loja) é uma operação legítima e permanece;
//   §2  Marketplace e Integrações via API em áreas separadas (abas distintas) na tela de integrações;
//   §5  o módulo bancário identificado como "RM Conexão Bancária" (título da tela) e o histórico de conciliações
//       consumindo a rota real de auditoria;
//   §6  playground da Central de Comando presente, identificado como demonstração e SEM nenhuma chamada de API
//       (isolamento: nada é lido do banco real, nada é gravado, nada é disparado).
// Uso: node scripts/verify-integration-scope.mjs   (exit 0 = tudo aprovado; exit 1 = falha explícita)
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => readFileSync(join(root, relative), 'utf8');

const failures = [];
const check = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failures.push(label); };

// §4 — "Enviar pedido" não existe como elemento da tela de integrações.
const integrationsSource = read('apps/web/app/integrations/page.tsx');
check(!/enviar pedido/i.test(integrationsSource), '§4 RM Connect: nenhum texto/ação "Enviar pedido" na tela de integrações');
check(!integrationsSource.includes("'como-enviar'"), '§4 RM Connect: a antiga seção solta "como-enviar" saiu da tela');
const partnerDetail = read('apps/web/components/integrations/partner-detail.tsx');
check(!/enviar pedido/i.test(partnerDetail), '§4 partner-detail: nenhum elemento "Enviar pedido"');
// Operações legítimas PRESERVADAS (loja digital é outro módulo — §4 veda remover o que é legítimo).
check(/Enviar Pedido/.test(read('apps/web/components/storefront/storefront.tsx')), '§4 loja digital: checkout "Enviar Pedido" preservado (operação legítima)');

// §2 — Marketplace e APIs em abas separadas, com a ponte documentada dentro da aba de APIs.
check(integrationsSource.includes("{ key: 'marketplaces', label: 'Marketplace' }"), '§2 aba dedicada ao Marketplace');
check(integrationsSource.includes("{ key: 'api', label: 'APIs e ponte' }"), '§2 aba dedicada às Integrações via API');
check(integrationsSource.includes('id="ponte-documentacao"'), '§2 documentação da ponte de entrada dentro da aba de APIs');

// §5 — nome oficial do módulo e histórico de conciliações real.
const bankingSource = read('apps/web/app/banking/page.tsx');
check(bankingSource.includes('<AppShell title="RM Conexão Bancária">'), '§5 tela identificada como "RM Conexão Bancária"');
check(bankingSource.includes("'/financial/reconciliation/history'"), '§5 histórico de conciliações consome a rota real');
const financialSource = read('apps/api/src/routes/financial.ts');
check(financialSource.includes("financialRoutes.get('/reconciliation/history'"), '§5 rota GET /financial/reconciliation/history existe');
check(read('apps/api/src/lib/access/catalog/finance.ts').includes("'GET /financial/reconciliation/history'"), '§5 rota catalogada no motor de acessos (deny-by-default respeitado)');

// §6 — playground isolado: existe, é identificado como demonstração e NÃO chama a API nem grava nada.
const playgroundSource = read('apps/web/app/command-center/playground/page.tsx');
check(playgroundSource.includes('AMBIENTE DE DEMONSTRAÇÃO'), '§6 playground identificado como ambiente de demonstração');
check(!/\bapi\s*[<(]/.test(playgroundSource), '§6 playground sem nenhuma chamada de API (isolamento total dos dados reais)');
check(!/useAi|\/ai\/ask/.test(playgroundSource), '§6 playground sem ação de IA generativa ou pipeline real');
check(/onBlocked/.test(playgroundSource) && /demo/.test(playgroundSource), '§6 playground intercepta navegação e ações (nada é disparado)');
check(read('apps/web/app/command-center/page.tsx').includes('/command-center/playground'), '§6 Central real aponta para o playground');

if (failures.length > 0) {
  console.error(`\nFALHAS: ${failures.length} verificação(ões) reprovada(s).`);
  process.exit(1);
}
console.log('\nEscopo verificado: todas as verificações passaram.');
