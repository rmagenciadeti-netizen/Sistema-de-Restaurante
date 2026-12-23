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

test('rodada 15 §4.1: UMA única fonte de catálogo de instituições (grade, formulário e Open Finance)', () => {
  assert.ok(source.includes('BANK_INSTITUTIONS'), 'a página usa o catálogo único');
  const ddaPanel = readFileSync(join(here, '../../components/banking/dda-panel.tsx'), 'utf8');
  assert.ok(ddaPanel.includes("import { BANK_INSTITUTIONS } from '../../lib/banking';"), 'o Open Finance importa o MESMO catálogo');
  assert.ok(!ddaPanel.includes('institutions.map'), 'o Open Finance não consome mais lista própria da API');
  const apiRoute = readFileSync(join(here, '../../../../apps/api/src/routes/rm-connect.ts'), 'utf8');
  assert.ok(!apiRoute.includes('OPEN_FINANCE_INSTITUTIONS'), 'a lista hardcoded divergente do backend foi eliminada');
  // A grade e o formulário listam exatamente o catálogo: o select do formulário mapeia BANK_INSTITUTIONS.
  assert.ok(source.includes('BANK_INSTITUTIONS.map(institution => <option'), 'o select de instituição do cadastro vem do catálogo único');
});

test('renderização premium: marca compartilhada centralizada (object-contain) e painel de homologação PJ', () => {
  assert.ok(source.includes("from '../../components/banking/institution-mark'"), 'usa o componente compartilhado de marca');
  assert.ok(!source.includes('function BrandTile('), 'a marca local antiga foi substituída');
  const mark = readFileSync(join(here, '../../components/banking/institution-mark.tsx'), 'utf8');
  assert.ok(mark.includes('object-contain') && mark.includes('object-center'), 'object-fit contain preservando a proporção oficial');
  assert.ok(mark.includes('items-center justify-center'), 'centralização horizontal e vertical exatas');
  assert.ok(source.includes('id="homologacao-pj"') && source.includes('Homologação PJ · padrão empresarial'), 'painel de homologação PJ presente');
  assert.ok(source.includes('PJ_STATUS') && source.includes('pjServiceLabels'), 'estado real e serviços PJ do catálogo único');
});

test('fidelidade das logos: placa branca + imagem exibida sem filtros, blends ou alteração de pixels (escopo 22/12/2026)', () => {
  const mark = readFileSync(join(here, '../../components/banking/institution-mark.tsx'), 'utf8');
  assert.ok(mark.includes('bg-white'), 'placa branca de apresentação — fundo branco do arquivo continua branco');
  assert.ok(mark.includes("filter: 'none'") && mark.includes("mixBlendMode: 'normal'"), 'imagem protegida contra filtro/blend');
  assert.ok(mark.includes('object-contain object-center'), 'object-fit contain centralizado, sem corte nem distorção');
  const markNoComments = mark.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/(mix-blend|blend-|backdrop-|brightness-|grayscale|invert|sepia|saturate|contrast-|opacity-)/.test(markNoComments), 'nenhuma classe de efeito visual sobre a imagem no componente');
  assert.ok(!/(brightness-|grayscale|invert|mix-blend|blend-)/.test(source), 'nenhum efeito visual sobre logotipos na tela banking');
  assert.ok(!/InstitutionMark[\s\S]{0,400}?group-hover:scale/.test(source), 'marca sem zoom/escala no hover — imagem exibida intocada');
  // Os arquivos finais são derivadas tratadas (margens recortadas/ampliadas) dos originais preservados — provado em lib/banking.test.mjs.
  assert.ok(source.includes("from '../../components/banking/institution-mark'"), 'a tela usa a marca compartilhada');
  assert.ok(mark.includes('aspect-[12/5]') && mark.includes('data-layout'), 'faixa horizontal 12:5 para os banners (Caixa, Inter Empresas, PagBank)');
  assert.ok(source.includes('layout={institution.logoLayout}'), 'faixa de cartões, catálogo e painel PJ respeitam o layout do catálogo');
  assert.ok(source.includes("layout={formInstitution?.logoLayout ?? 'square'}"), 'seletor do cadastro de conta respeita o layout');
});

test('rodada 15 §4.2: "Adicionar conta" abre o cadastro de conta — NUNCA o DDA', () => {
  assert.ok(source.includes('openNewAccount'), 'handler dedicado ao fluxo de cadastro');
  assert.ok(/aria-label="Adicionar conta bancária"/.test(source), 'o botão da grade é de ADICIONAR CONTA');
  // O formulário fica ANTES do DDA/Open Finance na página: o scroll de "Adicionar conta" não cai na área do DDA.
  const beforeDashboard = source.split('Dashboard financeiro')[0] ?? '';
  assert.ok(beforeDashboard.includes('id="nova-conta"'), 'formulário de conta acima dos dashboards');
  assert.ok(beforeDashboard.includes('id="contas"'), 'gerenciamento de contas acima dos dashboards');
  // O DDA é seção própria, com id e aria próprios (independente do cadastro de contas).
  const ddaPanel = readFileSync(join(here, '../../components/banking/dda-panel.tsx'), 'utf8');
  assert.ok(ddaPanel.includes('id="dda"') && ddaPanel.includes('aria-label="DDA — Débito Direto Autorizado"'), 'DDA é seção própria');
  // O salvamento usa o endpoint oficial de contas bancárias.
  assert.ok(source.includes("api('/financial/bank-accounts'"), 'salva pelo endpoint oficial');
});
