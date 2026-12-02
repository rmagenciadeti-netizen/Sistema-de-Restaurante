import { addDays, brl, extractAmount, goalProgress, type Intent } from '../intelligence';
import { buildDiagnosis, type Insights } from '../insights';
import { localParts } from '../scheduling';
import { plural } from './text';

// Answers to questions about the restaurant's own numbers. Every figure comes from `Insights` (real, tenant-scoped queries); nothing is estimated here.
// When there is nothing to show, the answer says what is missing and what to do about it — in the context of what was asked, never as a generic "no data".
export type DataAnswer = {
  topic: Intent; text: string; notes: string[]; suggestions: string[];
  // Menu entries (href exactly as in the menu) that help with the answer.
  hrefs: string[];
  // A lesson to offer ("quer ver como fazer uma venda?").
  offer?: { kind: 'procedure'; ref: string };
};

// Intents about what is happening in the operation now (stock, bills, late orders, alerts, waste); the others analyse sales and results.
const OPERATIONAL = new Set<Intent>(['RESTOCK', 'ALERTS', 'PAYABLES', 'RECEIVABLES', 'DELAYED_ORDERS', 'WASTE']);
export const isOperational = (intent: Intent) => OPERATIONAL.has(intent);
const ANSWERED = new Set<string>(['SALES_TODAY', 'SALES_YESTERDAY', 'SALES_WEEK', 'SALES_MONTH', 'SALES_LAST_MONTH', 'SALES_SUMMARY', 'PROFIT', 'BEST_DAY', 'TOP_PRODUCTS', 'BEST_MARGIN', 'WORST_PRODUCTS', 'EXPENSES', 'WASTE', 'TOP_EMPLOYEE', 'AVG_TICKET', 'GOAL', 'RESTOCK', 'PERFORMANCE', 'FORECAST', 'CHANNELS', 'PEAK_HOURS', 'ALERTS', 'PAYABLES', 'RECEIVABLES', 'DELAYED_ORDERS', 'DIAGNOSIS']);
export const isDataIntent = (value: string | undefined): value is Intent => value !== undefined && ANSWERED.has(value);

const channelLabel: Record<string, string> = { POS: 'PDV', TABLE: 'Mesa / QR Code', DELIVERY: 'Delivery', TAKEAWAY: 'Retirada', WHATSAPP: 'WhatsApp' };
const percent = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const dateBr = (day: string) => day.split('-').reverse().join('/');

const today = (insights: Insights) => localParts(insights.now, insights.tz).day;
// Revenue and orders of the calendar days [fromOffset, toOffset] counted back from today (0 = today).
function span(insights: Insights, fromOffset: number, toOffset: number) {
  const base = today(insights); let total = 0; let orders = 0;
  for (let offset = fromOffset; offset <= toOffset; offset += 1) { const day = addDays(base, -offset); total += insights.analysis.dayTotals.get(day) ?? 0; orders += insights.analysis.dayOrders.get(day) ?? 0; }
  return { total: Math.round(total * 100) / 100, orders };
}
function previousMonth(insights: Insights) {
  const key = addDays(`${today(insights).slice(0, 7)}-01`, -1).slice(0, 7); let total = 0; let orders = 0;
  for (const [day, value] of insights.analysis.dayTotals) if (day.startsWith(key)) { total += value; orders += insights.analysis.dayOrders.get(day) ?? 0; }
  return { total: Math.round(total * 100) / 100, orders, key };
}

const NO_SALES_NEXT = 'Assim que você finalizar vendas no PDV — ou receber pedidos de delivery, mesa/QR Code e WhatsApp —, eu passo a mostrar faturamento, ticket médio, produtos mais vendidos e muito mais.';
export const SALES_NOTE = 'Considero apenas pedidos concluídos: um pedido aberto ou em preparo só entra nos números depois de finalizado.';
const PDV_OFFER = { kind: 'procedure', ref: 'pdv-vender' } as const;

// Several periods in one question ("hoje e ontem"): one line each, in the order asked.
export function answerSalesPeriods(intents: Intent[], insights: Insights): DataAnswer {
  const { analysis } = insights;
  const line = (intent: Intent) => {
    switch (intent) {
      case 'SALES_TODAY': return `• Hoje: ${brl(analysis.today)} em ${plural(analysis.ordersToday, 'pedido', 'pedidos')}`;
      case 'SALES_YESTERDAY': { const day = span(insights, 1, 1); return `• Ontem: ${brl(day.total)} em ${plural(day.orders, 'pedido', 'pedidos')}`; }
      case 'SALES_WEEK': { const week = span(insights, 0, 6); return `• Últimos 7 dias: ${brl(week.total)} em ${plural(week.orders, 'pedido', 'pedidos')}`; }
      case 'SALES_LAST_MONTH': { const last = previousMonth(insights); return `• Mês passado: ${brl(last.total)} em ${plural(last.orders, 'pedido', 'pedidos')}`; }
      default: return `• Mês até hoje: ${brl(analysis.monthToDate)} em ${plural(analysis.ordersMonth, 'pedido', 'pedidos')}`;
    }
  };
  if (analysis.daysWithSales === 0) return answerData('SALES_SUMMARY', insights, '');
  return { topic: intents[0], text: ['Aqui estão as vendas que você pediu (pedidos concluídos):', ...intents.map(line)].join('\n'), notes: [SALES_NOTE], suggestions: ['Resumo das vendas', 'Qual produto vende mais?'], hrefs: [] };
}

export function answerData(intent: Intent, insights: Insights, question: string): DataAnswer {
  const { analysis, month } = insights;
  const noSales = analysis.daysWithSales === 0;
  const answer = (text: string, extra: Partial<Omit<DataAnswer, 'topic' | 'text'>> = {}): DataAnswer => ({ topic: intent, text, notes: [], suggestions: [], hrefs: [], ...extra });
  // Sales analysis for a restaurant that never sold: explain it in the context of the question and offer the lesson that creates the first sale.
  const withoutSales = (goal: string) => answer(`Ainda não há vendas concluídas para ${goal} — não encontrei nenhuma nos últimos 90 dias. 🙂 ${NO_SALES_NEXT} Quer ver como fazer uma venda?`, { offer: PDV_OFFER, suggestions: ['Como faço uma venda?', 'Como cadastro um produto?'], hrefs: ['/pdv'] });

  switch (intent) {
    case 'SALES_TODAY': {
      if (analysis.ordersToday > 0) {
        const ticket = analysis.today / analysis.ordersToday;
        return answer(`Hoje você já concluiu ${plural(analysis.ordersToday, 'pedido', 'pedidos')}, somando ${brl(analysis.today)} em faturamento. O ticket médio de hoje está em ${brl(ticket)}.${analysis.yesterday > 0 ? ` Ontem foram ${brl(analysis.yesterday)}.` : ''}`, { notes: [SALES_NOTE], suggestions: ['E ontem?', 'Resumo das vendas', 'Qual produto vende mais?'] });
      }
      if (noSales) return withoutSales('calcular o faturamento de hoje');
      return answer(`Hoje ainda não há vendas concluídas (R$ 0,00 até agora). Ontem foram ${brl(analysis.yesterday)} e, no mês até hoje, ${brl(analysis.monthToDate)}.`, { notes: [SALES_NOTE], suggestions: ['E ontem?', 'Resumo das vendas'] });
    }
    case 'SALES_YESTERDAY': {
      const yesterday = span(insights, 1, 1);
      if (yesterday.total > 0) return answer(`Ontem você faturou ${brl(yesterday.total)} em ${plural(yesterday.orders, 'pedido concluído', 'pedidos concluídos')}${analysis.today > 0 ? `; hoje, até agora, já são ${brl(analysis.today)}` : ''}.`, { notes: [SALES_NOTE], suggestions: ['E hoje?', 'E no mês?', 'Resumo das vendas'] });
      if (noSales) return withoutSales('calcular o faturamento de ontem');
      return answer(`Ontem não houve vendas concluídas (R$ 0,00). Hoje, até agora, foram ${brl(analysis.today)}.`, { notes: [SALES_NOTE], suggestions: ['E hoje?', 'Resumo das vendas'] });
    }
    case 'SALES_WEEK': {
      const week = span(insights, 0, 6); const before = span(insights, 7, 13);
      if (week.total > 0) return answer(`Nos últimos 7 dias (hoje incluído) você faturou ${brl(week.total)} em ${plural(week.orders, 'pedido concluído', 'pedidos concluídos')}.${before.total > 0 ? ` Isso é ${percent(((week.total - before.total) / before.total) * 100)} em relação aos 7 dias anteriores (${brl(before.total)}).` : ' Não há vendas nos 7 dias anteriores para comparar.'}`, { notes: [SALES_NOTE], suggestions: ['E no mês?', 'Resumo das vendas', 'Qual foi meu melhor dia de vendas?'] });
      if (noSales) return withoutSales('calcular o faturamento da semana');
      return answer(`Nos últimos 7 dias não houve vendas concluídas (R$ 0,00). No mês até hoje foram ${brl(analysis.monthToDate)}.`, { notes: [SALES_NOTE], suggestions: ['E no mês?', 'Resumo das vendas'] });
    }
    case 'SALES_MONTH': {
      if (analysis.monthToDate > 0) return answer(`No mês até hoje você faturou ${brl(analysis.monthToDate)} em ${plural(analysis.ordersMonth, 'pedido concluído', 'pedidos concluídos')}.${analysis.monthChangePercent === null ? '' : ` Isso é ${percent(analysis.monthChangePercent)} em relação ao mesmo período do mês passado (${brl(analysis.previousMonthSamePeriod)}).`}`, { notes: [SALES_NOTE], suggestions: ['E o mês passado?', 'Qual foi o ticket médio?', 'Qual a previsão de faturamento do mês?'] });
      if (noSales) return withoutSales('calcular o faturamento do mês');
      return answer('Neste mês ainda não há vendas concluídas (R$ 0,00 até agora).', { notes: [SALES_NOTE], suggestions: ['E o mês passado?', 'Resumo das vendas'] });
    }
    case 'SALES_LAST_MONTH': {
      const last = previousMonth(insights);
      if (last.total > 0) return answer(`No mês passado (${last.key.split('-').reverse().join('/')}) você faturou ${brl(last.total)} em ${plural(last.orders, 'pedido concluído', 'pedidos concluídos')}.`, { notes: [SALES_NOTE], suggestions: ['E neste mês?', 'Qual a evolução em relação ao mês anterior?'] });
      if (noSales) return withoutSales('calcular o faturamento do mês passado');
      return answer('Não encontrei vendas concluídas no mês passado. Se o restaurante começou a usar o sistema há pouco tempo, isso é esperado.', { notes: [SALES_NOTE], suggestions: ['E neste mês?', 'Resumo das vendas'] });
    }
    case 'SALES_SUMMARY': {
      if (noSales) return withoutSales('montar o resumo das vendas');
      const week = span(insights, 0, 6); const before = span(insights, 7, 13); const yesterday = span(insights, 1, 1);
      const lines = [
        'Aqui vai um resumo das suas vendas (pedidos concluídos):',
        `• Hoje: ${brl(analysis.today)} em ${plural(analysis.ordersToday, 'pedido', 'pedidos')}`,
        `• Ontem: ${brl(yesterday.total)}`,
        `• Últimos 7 dias: ${brl(week.total)}${before.total > 0 ? ` (${percent(((week.total - before.total) / before.total) * 100)} vs. os 7 dias anteriores)` : ''}`,
        `• Mês até hoje: ${brl(analysis.monthToDate)} em ${plural(analysis.ordersMonth, 'pedido', 'pedidos')}${analysis.avgTicketMonth === null ? '' : `, ticket médio de ${brl(analysis.avgTicketMonth)}`}${analysis.monthChangePercent === null ? '' : ` (${percent(analysis.monthChangePercent)} vs. o mesmo período do mês passado)`}`,
      ];
      return answer(lines.join('\n'), { notes: [SALES_NOTE], suggestions: ['Qual produto vende mais?', 'Qual a previsão de faturamento do mês?', 'Quanto lucrei neste mês?'] });
    }
    case 'AVG_TICKET': {
      if (analysis.avgTicketMonth !== null) return answer(`O ticket médio do mês é ${brl(analysis.avgTicketMonth)} (${analysis.ordersMonth} pedidos).`, { notes: ['Ticket médio = faturamento dividido pelo número de pedidos concluídos.'], suggestions: ['Quanto vendi hoje?', 'Qual produto vende mais?'] });
      if (noSales) return withoutSales('calcular o ticket médio');
      return answer('Neste mês ainda não há pedidos concluídos para calcular o ticket médio — ele é o faturamento dividido pelo número de pedidos concluídos.', { suggestions: ['Quanto vendi hoje?', 'Resumo das vendas'] });
    }
    case 'PROFIT': {
      const notes = ['Faturamento não é lucro. O custo considera apenas produtos com custo cadastrado.', `Cobertura do custo: ${month.coverage}% do faturamento dos itens vendidos no mês.`];
      if (month.revenue === 0) {
        if (noSales) return withoutSales('calcular o lucro');
        return answer(`Neste mês ainda não há faturamento registrado, então não há lucro para calcular.${month.expensesPaid > 0 ? ` As despesas pagas no mês somam ${brl(month.expensesPaid)}.` : ''}`, { notes, suggestions: ['Resumo das vendas'] });
      }
      const asked = question.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const byDay = /\b(?:hoje|ontem|por dia|dia a dia|do dia|diari[oa])\b/.test(asked) ? 'Eu calculo o lucro pelo mês até hoje, não dia a dia. ' : '';
      const missingCost = month.coverage === 0 ? ' Nenhum produto vendido tem custo cadastrado, por isso o lucro bruto aparece zerado — cadastre o custo nos produtos para eu calcular.' : '';
      return answer(`${byDay}Faturamento do mês: ${brl(month.revenue)}. Lucro bruto estimado (apenas produtos com custo): ${brl(month.grossProfit)}. Despesas pagas no mês: ${brl(month.expensesPaid)}. Resultado operacional (faturamento − despesas pagas): ${brl(month.operatingResult)}.${missingCost}`, { notes, suggestions: ['Qual produto oferece maior margem?', 'Quais despesas aumentaram?', 'O que é CMV?'], offer: month.coverage === 0 ? { kind: 'procedure', ref: 'produto-cadastrar' } : undefined, hrefs: ['/profit'] });
    }
    case 'BEST_DAY': {
      if (analysis.bestDay) return answer(`O melhor dia dos últimos 90 dias foi ${dateBr(analysis.bestDay.day)}, com ${brl(analysis.bestDay.total)}.`, { suggestions: ['Quais são os horários de pico?', 'Resumo das vendas'] });
      return withoutSales('apontar o melhor dia de vendas');
    }
    case 'TOP_PRODUCTS': {
      if (insights.ranked.length) return answer(`Mais vendidos nos últimos 30 dias: ${insights.ranked.slice(0, 5).map((item, index) => `${index + 1}. ${item.name} (${item.quantity} un., ${brl(item.revenue)})`).join('; ')}.`, { suggestions: ['Quais produtos estão vendendo menos?', 'Qual produto oferece maior margem?'] });
      if (noSales) return withoutSales('montar o ranking de produtos');
      return answer('Não houve vendas concluídas nos últimos 30 dias para montar o ranking de produtos.', { suggestions: ['Resumo das vendas'] });
    }
    case 'WORST_PRODUCTS': {
      if (insights.lessSold.length) return answer(`Produtos ativos com menos saída em 30 dias: ${insights.lessSold.map(item => `${item.name} (${item.quantity} un.)`).join('; ')}.`, { suggestions: ['Qual produto vende mais?', 'Qual produto oferece maior margem?'] });
      return answer('Você ainda não tem produtos ativos cadastrados, então não há o que comparar. Quando cadastrar o cardápio, eu mostro o que vende mais e o que vende menos.', { offer: { kind: 'procedure', ref: 'produto-cadastrar' }, suggestions: ['Como cadastro um produto?'], hrefs: ['/products'] });
    }
    case 'BEST_MARGIN': {
      const top = [...insights.margins].sort((a, b) => b.marginPercent - a.marginPercent).slice(0, 5);
      const notes = ['Somente produtos com custo cadastrado entram no cálculo de margem.'];
      if (top.length) return answer(`Maiores margens: ${top.map(item => `${item.name} (${item.marginPercent}%, ${brl(item.marginValue)} por unidade)`).join('; ')}.`, { notes, suggestions: ['Quanto lucrei neste mês?', 'Como formo o preço dos produtos?'] });
      return answer('Nenhum produto tem custo cadastrado, então ainda não consigo calcular margens. Cadastre o custo no produto (ou a ficha técnica) e eu mostro as maiores margens.', { notes, offer: { kind: 'procedure', ref: 'produto-cadastrar' }, suggestions: ['Como cadastro um produto?'], hrefs: ['/products'] });
    }
    case 'EXPENSES': {
      const notes = ['Considera somente despesas com pagamento registrado (contas pagas).'];
      if (insights.expenses.byCategory.length === 0) return answer('Não há despesas pagas registradas neste mês nem no anterior. Quando você lançar as contas a pagar e der baixa, eu comparo as categorias mês a mês.', { notes, offer: { kind: 'procedure', ref: 'conta-pagar-receber' }, suggestions: ['Como lanço uma conta a pagar?'], hrefs: ['/financial?type=EXPENSE'] });
      const rows = insights.expenses.byCategory.filter(item => item.previous > 0 && item.current > item.previous).sort((a, b) => (b.current - b.previous) - (a.current - a.previous));
      return answer(`Despesas pagas: ${brl(insights.expenses.current)} no mês contra ${brl(insights.expenses.previous)} no mês anterior. ${rows.length ? `Categorias que aumentaram: ${rows.slice(0, 5).map(item => `${item.category} (${brl(item.previous)} → ${brl(item.current)})`).join('; ')}.` : 'Nenhuma categoria aumentou em relação ao mês anterior.'}`, { notes, suggestions: ['Quanto lucrei neste mês?', 'Tenho contas a pagar vencendo?'] });
    }
    case 'WASTE': {
      const notes = ['Só contabiliza perdas lançadas como “Perda/Desperdício” no estoque.'];
      if (insights.wasteCost > 0) return answer(`Nos últimos 30 dias foram registradas perdas de ${brl(insights.wasteCost)}.`, { notes, suggestions: ['Quais insumos estão acabando?'], hrefs: ['/inventory'] });
      return answer('Não há perdas registradas nos últimos 30 dias. ✅ (Eu só conto o que é lançado como Perda/Desperdício no estoque.)', { notes, suggestions: ['Quais insumos estão acabando?'] });
    }
    case 'TOP_EMPLOYEE': {
      if (insights.topEmployees.length) return answer(`Quem mais vendeu nos últimos 90 dias: ${insights.topEmployees.map((item, index) => `${index + 1}. ${item.name} (${item.orders} pedidos, ${brl(item.total)})`).join('; ')}.`, { suggestions: ['Resumo das vendas'] });
      if (noSales) return withoutSales('montar o ranking de vendas por funcionário');
      return answer('Nenhum pedido concluído dos últimos 90 dias tem responsável registrado, então não consigo montar o ranking de vendas por funcionário.', { suggestions: ['Resumo das vendas'] });
    }
    case 'GOAL': {
      const goal = extractAmount(question) ?? (insights.config.monthlyGoal > 0 ? insights.config.monthlyGoal : null);
      if (!goal) return answer('Você ainda não definiu uma meta mensal. Diga o valor na pergunta (ex.: “meta de 50.000”) ou cadastre em RM Inteligência › Inteligência de negócios (IA), e eu calculo quanto falta e quanto precisa vender por dia.', { suggestions: ['Qual a previsão de faturamento do mês?'], hrefs: ['/intelligence?tab=business'] });
      const progress = goalProgress(analysis.monthToDate, goal, insights.now, insights.tz);
      return answer(progress.reached ? `A meta de ${brl(goal)} já foi alcançada: faturamento do mês em ${brl(progress.monthToDate)}. 🎉` : `Para a meta de ${brl(goal)} faltam ${brl(progress.missing)}. Restam ${progress.remainingDays} dia(s) no mês, ou seja, cerca de ${brl(progress.perDay)} por dia.`, { suggestions: ['Qual a previsão de faturamento do mês?', 'Quanto vendi hoje?'] });
    }
    case 'RESTOCK': {
      if (insights.monitoredIngredients === 0) return answer('Ainda não consigo avisar o que está acabando: nenhum insumo tem “Estoque mínimo (opcional)” preenchido. Cadastre os ingredientes em Estoque e fichas e informe o mínimo de cada um — daí em diante eu aponto o que está abaixo.', { offer: { kind: 'procedure', ref: 'estoque-ingrediente' }, suggestions: ['Como controlo o estoque?'], hrefs: ['/inventory'] });
      if (insights.lowStock.length === 0) return answer('Tudo certo por aqui: nenhum insumo com estoque mínimo configurado está abaixo do mínimo. ✅', { suggestions: ['O que precisa de atenção?'], hrefs: ['/inventory'] });
      return answer(`Itens abaixo do estoque mínimo: ${insights.lowStock.slice(0, 10).map(item => `${item.name} (${item.current} ${item.unit}, mínimo ${item.minimum})`).join('; ')}.`, { notes: ['Considero apenas insumos que têm estoque mínimo configurado.'], suggestions: ['Como faço uma entrada de mercadoria?'], offer: { kind: 'procedure', ref: 'entrada-mercadoria' }, hrefs: ['/inventory', '/purchasing'] });
    }
    case 'PERFORMANCE': {
      if (analysis.monthChangePercent === null) return answer(`Faturamento do mês: ${brl(analysis.monthToDate)}. Não há vendas do mês anterior no mesmo período para comparar.`, { suggestions: ['Resumo das vendas'] });
      return answer(`Faturamento do mês até hoje: ${brl(analysis.monthToDate)} contra ${brl(analysis.previousMonthSamePeriod)} no mesmo período do mês anterior (${analysis.monthChangePercent >= 0 ? '+' : ''}${analysis.monthChangePercent}%).`, { suggestions: ['Qual a previsão de faturamento do mês?', 'Como está meu negócio?'] });
    }
    case 'FORECAST': {
      if (!insights.forecast) return answer(`Ainda não tenho histórico suficiente para estimar o faturamento do mês: preciso de pelo menos 14 dias com vendas e há ${plural(analysis.daysWithSales, 'dia', 'dias')} nos últimos 90.`, { suggestions: ['Resumo das vendas'] });
      return answer(`Estimativa para o mês: ${brl(insights.forecast.monthProjection)} (já realizado: ${brl(analysis.monthToDate)}). Média diária recente: ${brl(insights.forecast.dailyAverage)}. Base: ${insights.forecast.basis}.`, { notes: ['Valores previstos são estimativas, não resultado efetivo.'], suggestions: ['Quanto falta para a minha meta?'] });
    }
    case 'CHANNELS': {
      if (analysis.byChannel.length) return answer(`Vendas por canal (90 dias): ${analysis.byChannel.map(item => `${channelLabel[item.channel] ?? item.channel}: ${brl(item.total)} (${item.share}%)`).join('; ')}.`, { suggestions: ['Quais são os horários de pico?'] });
      return withoutSales('comparar os canais de venda');
    }
    case 'PEAK_HOURS': {
      if (analysis.peakHours.length) return answer(`Horários de maior movimento (90 dias): ${analysis.peakHours.map(item => `${String(item.hour).padStart(2, '0')}h (${item.orders} pedidos)`).join(', ')}.`, { suggestions: ['Qual foi meu melhor dia de vendas?'] });
      return withoutSales('identificar os horários de pico');
    }
    case 'ALERTS': {
      if (insights.alerts.length === 0) return answer('Nenhum alerta ativo no momento. ✅', { notes: ['Considero os alertas ligados em RM Inteligência › Preferências de alertas e meta.'], suggestions: ['Como está meu negócio?', 'Resumo das vendas'] });
      const order = ['critical', 'warning', 'info']; const label = { critical: '🔴', warning: '🟠', info: '🔵' } as const;
      const items = [...insights.alerts].sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity)).slice(0, 6);
      return answer([`Encontrei ${plural(insights.alerts.length, 'ponto de atenção', 'pontos de atenção')} agora:`, ...items.map(alert => `${label[alert.severity]} ${alert.title} — ${alert.detail}`)].join('\n'), { notes: ['Os alertas seguem os limites configurados em RM Inteligência › Preferências.'], suggestions: ['Quais insumos estão acabando?', 'Tenho contas a pagar vencendo?'], hrefs: ['/intelligence?tab=assistant'] });
    }
    case 'PAYABLES': {
      const p = insights.payables; const notes = [`Considero as contas a pagar em aberto vencidas ou que vencem em até ${p.windowDays} dia(s).`];
      if (p.count === 0) return answer(`Você não tem contas a pagar vencidas nem vencendo nos próximos ${p.windowDays} dia(s). ✅ Se ainda não lança suas contas, registre em Contas a pagar e eu passo a acompanhar os vencimentos.`, { notes, offer: { kind: 'procedure', ref: 'conta-pagar-receber' }, suggestions: ['Quais despesas aumentaram?'], hrefs: ['/financial?type=EXPENSE'] });
      return answer(`Você tem ${plural(p.count, 'conta a pagar', 'contas a pagar')} em aberto nos próximos ${p.windowDays} dia(s), somando ${brl(p.total)}.${p.overdueCount > 0 ? ` Destas, ${plural(p.overdueCount, 'está vencida', 'estão vencidas')} (${brl(p.overdueTotal)}). ⚠️` : ' Nenhuma está vencida.'}`, { notes, suggestions: ['Tenho contas a receber atrasadas?', 'Quais despesas aumentaram?'], hrefs: ['/financial?type=EXPENSE'] });
    }
    case 'RECEIVABLES': {
      const r = insights.receivables;
      if (r.overdueCount === 0) return answer('Você não tem contas a receber vencidas. ✅', { suggestions: ['Tenho contas a pagar vencendo?'], hrefs: ['/financial?type=INCOME'] });
      return answer(`Você tem ${plural(r.overdueCount, 'conta a receber vencida', 'contas a receber vencidas')}, somando ${brl(r.overdueTotal)} em atraso. ⚠️`, { suggestions: ['Tenho contas a pagar vencendo?'], hrefs: ['/financial?type=INCOME'] });
    }
    case 'DELAYED_ORDERS': {
      const minutes = insights.config.delayedMinutes;
      if (insights.delayedOrders === 0) return answer(`Nenhum pedido atrasado agora. ✅ (Considero atrasado o pedido aberto ou em preparo há mais de ${minutes} minutos.)`, { suggestions: ['O que precisa de atenção?'], hrefs: ['/kds'] });
      return answer(`Há ${plural(insights.delayedOrders, 'pedido atrasado', 'pedidos atrasados')}: abertos ou em preparo há mais de ${minutes} minutos. ⚠️ Vale conferir o painel da cozinha.`, { suggestions: ['Como opero o painel da cozinha?'], hrefs: ['/kds', '/monitor'] });
    }
    case 'DIAGNOSIS': {
      const diagnosis = buildDiagnosis(insights);
      const icon = { good: '🟢', warning: '🟠', critical: '🔴', info: '🔵' } as const;
      if (noSales && diagnosis.every(item => item.title === 'Dados insuficientes')) return withoutSales('avaliar o seu negócio');
      return answer(['Olhando os seus números reais, o panorama é este:', ...diagnosis.slice(0, 6).map(item => `${icon[item.tone]} ${item.title} — ${item.detail}`)].join('\n'), { notes: ['Diagnóstico por regras sobre os seus dados registrados; não substitui a análise do seu contador.'], suggestions: ['O que precisa de atenção?', 'Quanto lucrei neste mês?'], hrefs: ['/intelligence?tab=business'] });
    }
    default: return answer('Não encontrei uma análise para essa pergunta.');
  }
}
