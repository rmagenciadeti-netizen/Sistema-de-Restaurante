import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// A tela de integrações lida aqui pela FONTE (o teste do escopo §2/§4): separação real entre Marketplace e
// Integrações via API, a ponte documentada dentro da aba de APIs e NENHUM elemento "Enviar pedido" no RM Connect.
const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, 'page.tsx'), 'utf8');
const partnerDetail = readFileSync(join(here, '../../components/integrations/partner-detail.tsx'), 'utf8');

test('RM Connect: Marketplace e Integrações via API ficam em abas separadas (master scope §2)', () => {
  assert.ok(source.includes("{ key: 'marketplaces', label: 'Marketplace' }"), 'aba própria do Marketplace');
  assert.ok(source.includes("{ key: 'api', label: 'APIs e ponte' }"), 'aba própria das Integrações via API');
  // A coluna "APIs" não divide mais o mesmo bloco da vitrine de marketplaces.
  assert.ok(!source.includes('Coluna APIs'), 'a antiga coluna dupla Marketplace×API saiu');
  assert.ok(source.includes('id="ponte-documentacao"'), 'a documentação da ponte vive dentro da aba de APIs');
  assert.ok(!source.includes("'como-enviar'"), 'a antiga seção solta "como-enviar" do rodapé saiu da tela');
});

test('RM Connect: nenhum elemento "Enviar pedido" (master scope §4) — e o checkout da loja permanece legítimo', () => {
  assert.doesNotMatch(source, /enviar pedido/i, 'nenhum texto/ação "Enviar pedido" na tela de integrações');
  assert.doesNotMatch(partnerDetail, /enviar pedido/i, 'nenhum elemento "Enviar pedido" na página do parceiro');
  // A ação legítima da loja digital (outro módulo) permanece intacta.
  const storefront = readFileSync(join(here, '../../components/storefront/storefront.tsx'), 'utf8');
  assert.ok(storefront.includes('Enviar Pedido'), 'checkout da loja digital preservado (operação legítima, não é RM Connect)');
});

test('rodada 15 §2: identidade visual de todos os parceiros com rótulo humano e sem monogramas falsos', () => {
  const identity = readFileSync(join(here, '../../lib/marketplace-credentials.ts'), 'utf8');
  const catalog = readFileSync(join(here, '../../../../apps/api/src/lib/marketplace-provider-config.ts'), 'utf8');
  const slugs = [...catalog.matchAll(/^\s{2,}'?([\w-]+)'?: \{ label: '[^']+', category: '(?:MARKETPLACE|DELIVERY_HUB|ADQUIRER|BANK|PAYMENT)', mode:/gm)].map(match => match[1]);
  assert.ok(slugs.length >= 14, `o catálogo tem ${slugs.length} parceiros`);
  for (const slug of slugs) {
    const mapped = identity.includes(`'${slug}': { label:`) || identity.includes(`${slug}: { label:`);
    assert.ok(mapped, `parceiro ${slug} tem identidade com rótulo humano (nunca o slug cru)`);
    const tiled = identity.includes(`'${slug}': { bg:`) || identity.includes(`${slug}: { bg:`);
    assert.ok(tiled, `parceiro ${slug} tem tile próprio`);
  }
  // O slug do 99Food é 99food (a chave antiga 99 fazia o parceiro cair no fallback genérico).
  assert.ok(identity.includes("'99food': { label: '99Food'"), '99Food mapeado pelo slug correto do catálogo');
  assert.ok(!identity.includes("'99': { label:"), 'sem chave genérica 99');
  // Nenhum monograma em quadrado posando de marca (o escopo veda letras no lugar de logotipo).
  assert.doesNotMatch(identity, /glyph: \{ text: '[A-Za-z]'/, 'nenhum monograma falso');
  // A vitrine e os chips do cabeçalho usam o slug do catálogo.
  assert.ok(!source.includes('provider="99"'), 'o cabeçalho usa 99food, não 99');
});
