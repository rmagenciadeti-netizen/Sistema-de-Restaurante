// RM Central de Comando — pure consolidation helpers (see routes/command-center.ts for the live queries).
// Everything here works on plain data so it is unit-testable without a database: percentages, trend completion,
// alert derivation and the pending-work grouping of the mega dashboard.

export type TrendPoint = { day: string; total: number };

// Growth between two periods: null when there is nothing to compare, so the UI shows "sem comparativo"
// instead of a made-up percentage.
export const percentChange = (current: number, previous: number): number | null => {
  if (previous <= 0) return current > 0 ? 100 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
};

// Fills the gaps of a per-day series with zeros so the chart always shows a continuous window.
export function completeTrend(points: TrendPoint[], days: number, throughISO: string): TrendPoint[] {
  const through = new Date(throughISO);
  const byDay = new Map(points.map(point => [point.day.slice(0, 10), point.total]));
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(through);
    day.setUTCDate(day.getUTCDate() - (days - 1 - index));
    const key = day.toISOString().slice(0, 10);
    return { day: key, total: byDay.get(key) ?? 0 };
  });
}

export type AlertSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
export type AlertCategory = 'OPERATION' | 'FINANCE' | 'BANKING' | 'FISCAL' | 'STOCK' | 'INTEGRATION' | 'MONITORING' | 'SECURITY';

export type CCAlert = {
  key: string;
  severity: AlertSeverity;
  category: AlertCategory;
  origin: string;
  title: string;
  description: string;
  impact: string;
  recommendation: string;
  href: string;
  actionLabel: string;
  createdAt: string | null;
};

export type AlertSource = {
  accountsOverdue: { count: number; total: number; nearestDueAt: string | null };
  accountsDueSoon: { count: number; total: number };
  stockLow: { count: number; items: { name: string; stock: number; minimum: number }[] };
  stockOut: { count: number };
  fiscalRejected: { count: number; items: { number: string | null; kind: string; error: string | null; createdAt: string }[] };
  fiscalPending: { count: number };
  fiscalContingency: { count: number };
  worker: { status: string; reason: string | null } | null;
  whatsappLive: number | null;
  ifoodFailing: { consecutiveFailures: number; lastError: string | null } | null;
  bankUnreconciled: { count: number };
  bankAccounts: { count: number };
  ordersStalled: { count: number; oldestMinutes: number | null };
  ddaOverdue: { count: number; total: number };
  ddaUnidentified: { count: number };
  // RM Connect partners (real state derived from the stored setup/credential rows — never a claimed connection).
  partners: { awaitingCredentials: { slug: string; label: string }[]; testFailed: { slug: string; label: string }[]; awaitingHomologation: { slug: string; label: string }[] };
};

// Derives every alert of the Central from real data sources. An alert only exists when its source says so —
// nothing is invented to fill the panel, and every alert carries the screen where it can be resolved.
export function buildAlerts(source: AlertSource): CCAlert[] {
  const alerts: CCAlert[] = [];
  const push = (alert: CCAlert) => alerts.push(alert);

  if (source.stockOut.count > 0) push({ key: 'stock.out', severity: 'CRITICAL', category: 'STOCK', origin: 'Estoque',
    title: `Estoque zerado: ${source.stockOut.count} produto(s)`,
    description: `${source.stockOut.count} produto(s) controlados estão sem estoque.`,
    impact: 'Pedidos desses itens não podem ser atendidos.', recommendation: 'Reponha o estoque ou registre uma compra.',
    href: '/inventory', actionLabel: 'Abrir Estoque', createdAt: null });
  if (source.stockLow.count > 0) push({ key: 'stock.low', severity: source.stockLow.count > 5 ? 'HIGH' : 'MEDIUM', category: 'STOCK', origin: 'Estoque',
    title: `Estoque baixo: ${source.stockLow.count} produto(s)`,
    description: source.stockLow.items.slice(0, 3).map(item => `${item.name} (${item.stock} de ${item.minimum})`).join('; ') + (source.stockLow.items.length > 3 ? '…' : ''),
    impact: 'Risco de ruptura nos próximos atendimentos.', recommendation: 'Gere a reposição pelo módulo de Estoque e Compras.',
    href: '/inventory', actionLabel: 'Abrir Estoque', createdAt: null });
  if (source.accountsOverdue.count > 0) push({ key: 'finance.overdue', severity: 'CRITICAL', category: 'FINANCE', origin: 'Financeiro',
    title: `Contas vencidas: ${source.accountsOverdue.count}`,
    description: `${source.accountsOverdue.count} conta(s) em aberto venceram (total ${source.accountsOverdue.total.toFixed(2)}).`,
    impact: 'Juros, multas e risco com fornecedores.', recommendation: 'Baixe as contas em RM Financeiro ou renegocie.',
    href: '/financial?type=PAYABLE', actionLabel: 'Abrir Financeiro', createdAt: source.accountsOverdue.nearestDueAt });
  if (source.accountsDueSoon.count > 0) push({ key: 'finance.due-soon', severity: 'MEDIUM', category: 'FINANCE', origin: 'Financeiro',
    title: `Contas a vencer em 7 dias: ${source.accountsDueSoon.count}`,
    description: `${source.accountsDueSoon.count} conta(s) vencem nos próximos 7 dias (total ${source.accountsDueSoon.total.toFixed(2)}).`,
    impact: 'Movimentação prevista de caixa.', recommendation: 'Confira o saldo e programe os pagamentos.',
    href: '/financial', actionLabel: 'Abrir Financeiro', createdAt: null });

  if (source.fiscalRejected.count > 0) push({ key: 'fiscal.rejected', severity: 'CRITICAL', category: 'FISCAL', origin: 'Fiscal',
    title: `Documentos fiscais rejeitados: ${source.fiscalRejected.count}`,
    description: source.fiscalRejected.items.slice(0, 3).map(item => `${item.kind} ${item.number ?? 'sem número'} — ${item.error ?? 'sem detalhe do provedor'}`).join(' · '),
    impact: 'Receita sem documento fiscal válido.', recommendation: 'Abra o documento, corrija o motivo da rejeição e reenvie.',
    href: '/fiscal', actionLabel: 'Abrir Fiscal', createdAt: source.fiscalRejected.items[0]?.createdAt ?? null });
  if (source.fiscalContingency.count > 0) push({ key: 'fiscal.contingency', severity: 'MEDIUM', category: 'FISCAL', origin: 'Fiscal',
    title: `Documentos em contingência: ${source.fiscalContingency.count}`,
    description: `${source.fiscalContingency.count} documento(s) emitidos em contingência aguardando transmissão.`,
    impact: 'Validade fiscal garantida, transmissão pendente.', recommendation: 'Transmita pela tela de contingências quando o provedor responder.',
    href: '/contingency', actionLabel: 'Abrir Contingências', createdAt: null });
  if (source.fiscalPending.count > 0) push({ key: 'fiscal.pending', severity: 'LOW', category: 'FISCAL', origin: 'Fiscal',
    title: `Documentos pendentes de autorização: ${source.fiscalPending.count}`,
    description: `${source.fiscalPending.count} documento(s) continuam PENDING no provedor.`,
    impact: 'Confirmação de emissão pendente.', recommendation: 'Consulte o status junto ao provedor fiscal.',
    href: '/fiscal', actionLabel: 'Abrir Fiscal', createdAt: null });
  if (source.worker && (source.worker.status === 'down' || source.worker.status === 'absent')) push({ key: 'monitor.worker-down', severity: 'CRITICAL', category: 'MONITORING', origin: 'Monitoramento',
    title: `Worker ${source.worker.status === 'absent' ? 'sem registro de execução' : 'parado'}`,
    description: source.worker.reason ?? 'O worker não reporta saúde.',
    impact: 'Agendamentos, automações e polling de integrações param.', recommendation: 'Verifique o serviço do worker (Render/Processo).',
    href: '/settings', actionLabel: 'Abrir Configurações', createdAt: null });
  else if (source.worker && source.worker.status === 'degraded') push({ key: 'monitor.worker-degraded', severity: 'HIGH', category: 'MONITORING', origin: 'Monitoramento',
    title: 'Worker degradado', description: source.worker.reason ?? 'O worker está ativo com tarefas falhando ou paradas.',
    impact: 'Rotinas automáticas podem atrasar.', recommendation: 'Abra o diagnóstico do worker e verifique as tarefas.',
    href: '/settings', actionLabel: 'Abrir Configurações', createdAt: null });
  if (source.whatsappLive !== null && source.whatsappLive === 0) push({ key: 'integration.whatsapp', severity: 'HIGH', category: 'INTEGRATION', origin: 'WhatsApp',
    title: 'WhatsApp sem sessão ativa', description: 'Nenhuma sessão de WhatsApp está conectada agora.',
    impact: 'Pedidos e atendimento pelo WhatsApp param.', recommendation: 'Reconecte as sessões no módulo WhatsApp.',
    href: '/whatsapp', actionLabel: 'Reconectar WhatsApp', createdAt: null });
  if (source.ifoodFailing && source.ifoodFailing.consecutiveFailures > 0) push({ key: 'integration.ifood', severity: source.ifoodFailing.consecutiveFailures >= 3 ? 'HIGH' : 'MEDIUM', category: 'INTEGRATION', origin: 'iFood',
    title: `Polling iFood com ${source.ifoodFailing.consecutiveFailures} falha(s) seguida(s)`,
    description: source.ifoodFailing.lastError ?? 'O ciclo de polling iFood está falhando.',
    impact: 'Pedidos do iFood podem chegar com atraso.', recommendation: 'Verifique as credenciais do aplicativo e o status do Portal do Parceiro.',
    href: '/integrations', actionLabel: 'Abrir Integrações', createdAt: null });

  if (source.bankUnreconciled.count > 0) push({ key: 'bank.unreconciled', severity: 'MEDIUM', category: 'BANKING', origin: 'RM Conexão Bancária',
    title: `Conciliação pendente: ${source.bankUnreconciled.count} lançamento(s)`,
    description: `${source.bankUnreconciled.count} movimentação(ões) paga(s) sem conciliação bancária.`,
    impact: 'Divergência entre o extrato e os lançamentos.', recommendation: 'Concilie pelo extrato importado (OFX/CSV).',
    href: '/bank-reconciliation', actionLabel: 'Abrir Conciliação', createdAt: null });
  if (source.bankAccounts.count === 0) push({ key: 'bank.no-accounts', severity: 'INFO', category: 'BANKING', origin: 'RM Conexão Bancária',
    title: 'Nenhuma conta bancária cadastrada', description: 'Cadastre as contas para acompanhar saldos e conciliação.',
    impact: 'A Central Bancária fica sem dados.', recommendation: 'Cadastre as contas reais no RM Conexão Bancária.',
    href: '/banking', actionLabel: 'Abrir RM Conexão Bancária', createdAt: null });
  if (source.ordersStalled.count > 0) push({ key: 'operation.stalled', severity: 'HIGH', category: 'OPERATION', origin: 'Operação',
    title: `Pedidos em andamento há mais de 2h: ${source.ordersStalled.count}`,
    description: `${source.ordersStalled.count} pedido(s) continuam abertos/preparando há mais de 2 horas.`,
    impact: 'Risco de atraso e cancelamento pelo cliente.', recommendation: 'Abra o Monitor e resolva os pedidos parados.',
    href: '/monitor', actionLabel: 'Abrir Monitor', createdAt: null });
  if (source.ddaOverdue.count > 0) push({ key: 'dda.overdue', severity: 'HIGH', category: 'FINANCE', origin: 'RM Conexão Bancária · DDA',
    title: `Boletos DDA vencidos: ${source.ddaOverdue.count}`,
    description: `${source.ddaOverdue.count} boleto(s) DDA venceram sem pagamento (total ${source.ddaOverdue.total.toFixed(2)}).`,
    impact: 'Juros e multa acumulando com fornecedores.', recommendation: 'Confirme o pagamento no DDA do RM Conexão Bancária ou renegocie.',
    href: '/banking', actionLabel: 'Abrir DDA', createdAt: null });
  if (source.ddaUnidentified.count > 0) push({ key: 'dda.unidentified', severity: 'MEDIUM', category: 'FINANCE', origin: 'RM Conexão Bancária · DDA',
    title: `Boletos DDA sem fornecedor: ${source.ddaUnidentified.count}`,
    description: `${source.ddaUnidentified.count} boleto(s) aguardam a identificação do fornecedor pelo CNPJ/CPF.`,
    impact: 'Sem fornecedor, o boleto não vira conta a pagar nem entra na conciliação.',
    recommendation: 'Identifique os beneficiários na aba DDA do RM Conexão Bancária.',
    href: '/banking', actionLabel: 'Abrir DDA', createdAt: null });

  // RM Connect partners: only flows the restaurant already started generate alerts (no noise for a fresh catalog).
  const partnerList = (partners: { slug: string; label: string }[]) => partners.map(partner => partner.label).join(', ') || '';
  const partnerHref = (partners: { slug: string; label: string }[]) => `/integrations?tab=marketplaces&partner=${encodeURIComponent(partners[0]?.slug ?? '')}`;
  if (source.partners.testFailed.length > 0) push({ key: 'rm-connect.test-failed', severity: 'HIGH', category: 'INTEGRATION', origin: 'RM Connect',
    title: `Teste de conexão reprovado: ${partnerList(source.partners.testFailed)}`,
    description: `O último teste de conexão do(s) parceiro(s) ${partnerList(source.partners.testFailed)} falhou.`,
    impact: 'Pedidos/credenciais deste canal podem estar com problema.',
    recommendation: 'Abra o parceiro no RM Connect, corrija as credenciais e rode "Testar integração" novamente.',
    href: partnerHref(source.partners.testFailed), actionLabel: 'Abrir parceiro', createdAt: null });
  if (source.partners.awaitingCredentials.length > 0) push({ key: 'rm-connect.awaiting-credentials', severity: 'MEDIUM', category: 'INTEGRATION', origin: 'RM Connect',
    title: `Credenciais faltantes: ${partnerList(source.partners.awaitingCredentials)}`,
    description: `O fluxo de integração foi iniciado, mas faltam credenciais do(s) parceiro(s) ${partnerList(source.partners.awaitingCredentials)}.`,
    impact: 'Nada circula com o parceiro enquanto as credenciais não forem cadastradas.',
    recommendation: 'Cadastre as credenciais no painel do parceiro (dados fornecidos por eles).',
    href: partnerHref(source.partners.awaitingCredentials), actionLabel: 'Abrir parceiro', createdAt: null });
  if (source.partners.awaitingHomologation.length > 0) push({ key: 'rm-connect.awaiting-homologation', severity: 'LOW', category: 'INTEGRATION', origin: 'RM Connect',
    title: `Homologação aguardando o parceiro: ${partnerList(source.partners.awaitingHomologation)}`,
    description: `Protocolos entregues ao(s) parceiro(s) ${partnerList(source.partners.awaitingHomologation)} aguardam retorno externo.`,
    impact: 'O canal só entra em operação após a aprovação externa.',
    recommendation: 'Cobre o protocolo pelo contato oficial do parceiro e registre o retorno no painel dele.',
    href: partnerHref(source.partners.awaitingHomologation), actionLabel: 'Abrir parceiro', createdAt: null });

  return alerts;
}

// Central de Pendências: groups the derived alerts by category with the counts the panel shows.
export function pendingGroups(alerts: CCAlert[]): { category: AlertCategory; total: number; critical: number; items: CCAlert[] }[] {
  const order: AlertCategory[] = ['OPERATION', 'FINANCE', 'BANKING', 'FISCAL', 'STOCK', 'INTEGRATION', 'MONITORING', 'SECURITY'];
  return order
    .map(category => {
      const items = alerts.filter(alert => alert.category === category);
      return { category, total: items.length, critical: items.filter(alert => alert.severity === 'CRITICAL').length, items };
    })
    .filter(group => group.total > 0);
}

// Severity order used by the alert panel sort (critical first, informational last).
export const severityRank: Record<AlertSeverity, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3, INFO: 4 };
export const sortAlerts = (alerts: CCAlert[]) => [...alerts].sort((a, b) => severityRank[a.severity] - severityRank[b.severity]);

// ---- Degradation helper of the Central ----
// One broken section (a pending migration, a hiccup of connection, anything unexpected) degrades to `null` plus a
// readable reason instead of taking the whole dashboard down. Stacks stay in the server logs; the panel shows the
// section as degraded with the action that fixes it.
export type DegradedSection = { section: string; message: string };
export async function safeSection<T>(section: string, fn: () => Promise<T>, fallback: T, degraded: DegradedSection[]): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const reason = error instanceof Error ? error.message.split('\n')[0].slice(0, 200) : 'falha inesperada';
    const pendingMigration = /does not exist in the (current )?database|relation .* does not exist|column .* does not exist/i.test(reason);
    degraded.push({
      section,
      message: pendingMigration
        ? 'Estrutura do banco pendente: aplique as migrations (`npm run db:deploy` no Shell do serviço da API na Render, ou pelo pipeline). Este bloco volta a carregar logo após a migration.'
        : reason,
    });
    console.error(`[command-center] seção ${section} degradada:`, error instanceof Error ? error.stack : error);
    return fallback;
  }
}

