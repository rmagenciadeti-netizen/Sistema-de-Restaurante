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
import { existsSync, readFileSync } from 'node:fs';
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

// ---- Rodada 15 §2 — identidade visual de TODOS os parceiros do catálogo RM Connect ----
const providerConfig = read('apps/api/src/lib/marketplace-provider-config.ts');
// Slugs do catálogo (RM_CONNECT_PARTNERS): extração pelas chaves do objeto com label/category/mode.
const slugList = [...providerConfig.matchAll(/^\s{2,}'?([\w-]+)'?: \{ label: '(.+?)', category: '(?:MARKETPLACE|DELIVERY_HUB|ADQUIRER|BANK|PAYMENT)', mode:/gm)];
const identity = read('apps/web/lib/marketplace-credentials.ts');
// Round 15: verificação por substring simples — o mapa usa chaves com ou sem aspas (`ifood:` e `'delivery-much':`).
const hasIdentityEntry = slug => identity.includes(`'${slug}': { label:`) || identity.includes(`${slug}: { label:`);
const missingIdentity = slugList.filter(match => !hasIdentityEntry(match[1]));
check(slugList.length >= 14 && missingIdentity.length === 0, `§2 todos os ${slugList.length} parceiros do catálogo têm identidade com rótulo humano (faltam: ${missingIdentity.map(match => match[1]).join(', ') || 'nenhum'})`);
check(/'99food': \{ label: '99Food'/.test(identity) && !/'99': \{ label:/.test(identity), '§2 slug 99food mapeado corretamente (sem chave genérica 99 que caía no fallback)');
check(!/glyph: \{ text: '[A-Za-z]'/.test(identity), '§2 nenhum monograma em quadrado posando de marca (proibido pelo escopo)');
const hasTileEntry = slug => identity.includes(`'${slug}': { bg:`) || identity.includes(`${slug}: { bg:`);
const missingTiles = slugList.filter(match => !hasTileEntry(match[1]));
check(missingTiles.length === 0, `§2 todos os parceiros têm tile próprio (faltam: ${missingTiles.map(row => row[1]).join(', ') || 'nenhum'})`);
const logoRefs = [...identity.matchAll(/logo: '(\/brands\/[^']+)'/g)].map(match => match[1]);
const missingFiles = [...new Set(logoRefs)].filter(path => !existsSync(join(root, 'apps/web/public', path)));
check(missingFiles.length === 0, `§2 todos os arquivos de logo referenciados existem em /public (faltam: ${missingFiles.join(', ') || 'nenhum'})`);

// ---- Rodada 15 §4 — catálogo bancário único e fluxo "Adicionar conta" ----
const bankingLib = read('apps/web/lib/banking.ts');
const bankingPage = read('apps/web/app/banking/page.tsx');
const ddaPanel = read('apps/web/components/banking/dda-panel.tsx');
const rmConnectApi = read('apps/api/src/routes/rm-connect.ts');
check(/BANK_INSTITUTIONS: BankInstitution\[\]/.test(bankingLib) && (bankingLib.match(/slug: '/g) ?? []).length >= 14, '§4.1 catálogo único com as 14 instituições (slug estável, marca, categoria)');
check(!/OPEN_FINANCE_INSTITUTIONS/.test(rmConnectApi), '§4.1 a lista hardcoded divergente do backend foi eliminada');
check(/BANK_INSTITUTIONS/.test(ddaPanel) && !/institutions\.map/.test(ddaPanel), '§4.1 o Open Finance usa o MESMO catálogo (sem segunda lista)');
check(/openNewAccount/.test(bankingPage) && /aria-label="Adicionar conta bancária"/.test(bankingPage), '§4.2 "Adicionar conta" chama o fluxo de cadastro (openNewAccount)');
check(/scrollTo\('nova-conta'\)/.test(bankingPage), '§4.2 o destino de "Adicionar conta" é o formulário de conta, nunca o DDA');
check((bankingPage.split('Dashboard financeiro')[0] ?? '').includes('id="nova-conta"'), '§4.2 o formulário de conta fica ANTES do DDA/Open Finance na página');
check(/Instituição \(catálogo único\)/.test(bankingPage) && /Número · dígito/.test(bankingPage) && /opcional/.test(bankingPage), '§4.2 o cadastro de conta usa o catálogo único e marca os opcionais');
check(/id="dda"/.test(ddaPanel) && /id="open-finance"/.test(ddaPanel), '§4.3 DDA e Open Finance mantêm seções próprias e independentes');
check(bankingPage.includes("scrollTo('dda')") && bankingPage.includes("scrollTo('open-finance')"), '§4.3 atalhos explícitos para DDA e Open Finance (separação conceitual visível)');

if (failures.length > 0) {
  console.error(`\nFALHAS: ${failures.length} verificação(ões) reprovada(s).`);
  process.exit(1);
}
console.log('\nEscopo verificado: todas as verificações passaram.');
