import { ADMIN_ONLY, ALL, FIN, MGMT, NOBODY } from '../types';
import type { CatalogNode } from '../types';
import { feat, menu, mod } from './dsl';

// RM INTELIGÊNCIA — central, RM Assistente, especialistas por área, painéis clássicos, controle de lucro e configuração da IA.
// [key, label, legacy roles that could use it, hint]. A test compares this list with the specialists of lib/ai/domains.ts: a new specialist must be added here
// (until then its panel and export stay blocked for everyone but the administrator).
export const AI_DOMAIN_ACCESS = [
  ['finance', 'Análise inteligente de gestão financeira', FIN],
  ['stock', 'Análise inteligente de estoque', 'AMFK'],
  ['profit', 'Controle de lucro e rentabilidade', FIN],
  ['sales', 'Inteligência de vendas', FIN],
  ['purchasing', 'Inteligência de compras e reposição', FIN],
  ['customers', 'Inteligência de clientes', 'AMC'],
  ['delivery', 'Inteligência de delivery', 'AMCD'],
  ['production', 'Inteligência de produção', 'AMCWK'],
  ['waste', 'Inteligência de desperdícios', 'AMFK'],
  ['management', 'Inteligência gerencial', FIN],
] as const;

const specialist = ([key, label, legacy]: readonly [string, string, string]): CatalogNode => feat(`intelligence.${key}`, label, { screens: [`/ai/${key}`], requires: ['intelligence.central:query'] }, {
  view: [legacy],
  query: [legacy, `GET /ai/domains/${key}/panel`],
  export: { legacy, routes: [`GET /ai/domains/${key}/export.csv`], label: 'Exportar os dados do painel (CSV)' },
});

export const intelligence = mod('intelligence', 'RM Inteligência', '🧠', [
  menu('intelligence.central', 'Central e assistente', [
    feat('intelligence.central', 'Central de Inteligência Empresarial', { screens: ['/ai'], description: 'Perguntas, diagnóstico integrado e histórico de conversas. Cada especialista tem a própria permissão.' }, {
      view: [ALL],
      query: [ALL, 'GET /ai/domains', 'POST /ai/ask', 'POST /ai/estimate', 'GET /ai/conversations', 'GET /ai/conversations/:id'],
      delete: { legacy: ALL, routes: ['DELETE /ai/conversations/:id'], label: 'Apagar o próprio histórico de conversas' },
    }),
    feat('intelligence.assistant', 'RM Assistente', { screens: ['/intelligence?tab=assistant'], description: 'Conversa e ensina o uso do sistema. As respostas com números dependem das permissões de dados de quem pergunta.' }, {
      view: [ALL], query: { legacy: ALL, routes: ['POST /assistant/chat'], label: 'Conversar com o RM Assistente' },
    }),
    feat('intelligence.teacher', 'Modo Professor RM', { description: 'Explica o RM Restaurant passo a passo a partir da base de conhecimento do RM, com exemplos e revisão.' }, {
      query: { legacy: ALL, routes: ['POST /ai/teacher/ask'], label: 'Perguntar ao Modo Professor' },
    }),
    feat('intelligence.support', 'Suporte e coordenação inteligente', { screens: ['/ai?tab=support'], description: 'Orienta o uso do RM, diagnostica problemas com os dados permitidos e encaminha aos especialistas ou ao suporte humano, sem executar ações críticas.' }, {
      view: [ALL], query: { legacy: ALL, routes: ['POST /ai/support/ask'], label: 'Conversar com o suporte e coordenação' },
    }),
    feat('intelligence.classic', 'Painéis clássicos e diagnóstico de negócios', { screens: ['/intelligence', '/intelligence?tab=sales', '/intelligence?tab=stock', '/intelligence?tab=business'] }, {
      view: [FIN], query: [FIN, 'GET /intelligence/summary', 'GET /intelligence/stock', 'POST /intelligence/ask', 'POST /intelligence/business'],
    }),
    feat('intelligence.usage', 'Consumo e custo da IA', {}, { query: [MGMT, 'GET /ai/usage', 'GET /ai/usage/compare'] }),
    feat('intelligence.settings', 'Configuração da IA', {}, { query: [MGMT, 'GET /ai/settings'], configure: [ADMIN_ONLY, 'PUT /ai/settings'] }),
  ]),
  menu('intelligence.specialists', 'Especialistas por área', [
    ...AI_DOMAIN_ACCESS.map(specialist),
    feat('intelligence.other', 'Especialistas novos (ainda não classificados)', { description: 'Especialistas criados depois desta configuração nascem bloqueados.' }, {
      query: [NOBODY, 'GET /ai/domains/:key/panel'], export: [NOBODY, 'GET /ai/domains/:key/export.csv'],
    }),
  ]),
  menu('intelligence.profit', 'Controle de lucro', [
    feat('profit', 'RM Controle de Lucro', { screens: ['/profit'], requires: ['products:query', 'inventory.recipes:query'] }, {
      view: [FIN],
      query: [FIN, 'GET /profit/cost-history', 'GET /profit/recipes', 'GET /profit/simulate', 'GET /profit/summary', 'GET /profit/waste', 'GET /profit/business-simulator'],
      approve: { legacy: MGMT, routes: ['POST /profit/recipes/:productId/apply-cost'], label: 'Aplicar o custo da ficha técnica ao produto' },
    }),
  ]),
]);
