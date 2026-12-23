'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell } from '../../components/app-shell';
import { BrandMark } from '../../components/integrations/brand-mark';
import { bankInstitution, matchBankInstitution } from '../../lib/banking';
import { CentralHeader, IconTile, money, RmIcon, rmPanelTitle, SystemStatusPill } from '../../components/rm-central';
import {
  AlertsResponse, AlertItem, AuditResponse, CATEGORY_LABEL, gold, linkMore, Locked,
  Overview, panel, panelTitle, PanelLink, PERIODS, RmConnectOverview, SafeLink, SalesChart, sectionHeading,
  SERVICE_STYLE, ServicesResponse, StatCard,
} from '../../components/command-center/kit';

// RM Central de Comando — reprodução da referência visual nº 1 na área de conteúdo (a coluna esquerda/AppShell não
// é alterada): cabeçalho com ícone dourado e "Sistema Online", indicadores (Vendas Hoje, Pedidos, Clientes Ativos,
// Lucro Estimado), Vendas dos Últimos Dias + Alertas Importantes e a faixa Integrações · Conexões Bancárias ·
// Status Fiscal. Tudo continua REAL: os cards leem o endpoint de consolidação (pedidos, financeiro, bancário,
// estoque, fiscal), os alertas são derivados de fontes reais e cada painel aponta para o módulo dono do dado.
// Uma seção sem permissão aparece bloqueada e o módulo sem licença é barrado pela própria API — a Central nunca
// inventa números. Os recursos que não aparecem na fotografia continuam disponíveis logo abaixo, organizados em
// "Mais da sua operação". // §6: o kit visual (components/command-center/kit) também é o que o PLAYGROUND
// renderiza com dados fictícios.

type PeriodKey = (typeof PERIODS)[number]['key'];
type SourceState = 'OK' | 'PERMISSION' | 'DEGRADED';
type CatalogPartner = { provider: string; label: string; category: 'MARKETPLACE' | 'DELIVERY_HUB'; status: string; statusLabel: string };

function BankLogoTile({ label, logo, accent, layout = 'square' }: { label: string; logo: string | null; accent: string | null; layout?: 'square' | 'wide' }) {
  // Faixa horizontal 12:5 para banners (Caixa, Inter Empresas, PagBank); quadrado para as demais — arte tratada.
  const wide = layout === 'wide';
  return <span className={`inline-flex ${wide ? 'aspect-[12/5] w-24' : 'h-12 w-12'} shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white ring-1 ring-black/20`} aria-label={label} title={label}>
    {logo
      // eslint-disable-next-line @next/next/no-img-element -- official brand asset from /public/brands (derivada tratada)
      ? <img src={logo} alt={label} className={`${wide ? 'h-full w-full' : 'h-[86%] w-[86%]'} object-contain`} />
      : <span className="max-w-full truncate px-1 text-center text-[9px] font-black uppercase leading-tight tracking-tight" style={{ color: accent ?? '#334155' }}>{label}</span>}
  </span>;
}

export default function CommandCenterPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [alertsData, setAlertsData] = useState<AlertsResponse | null>(null);
  const [services, setServices] = useState<ServicesResponse | null>(null);
  const [rmOverview, setRmOverview] = useState<RmConnectOverview | null>(null);
  const [rmState, setRmState] = useState<SourceState>('OK');
  const [partners, setPartners] = useState<CatalogPartner[] | null>(null);
  const [partnersState, setPartnersState] = useState<SourceState>('OK');
  const [audit, setAudit] = useState<AuditResponse | null>(null);
  const [auditState, setAuditState] = useState<SourceState>('OK');
  const [period, setPeriod] = useState<PeriodKey>('7d');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [refreshedAt, setRefreshedAt] = useState<Date | null>(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [clock, setClock] = useState<string>('');
  const periodRef = useRef(period);
  useEffect(() => { periodRef.current = period; }, [period]);

  // Promise.allSettled on purpose: one endpoint failing (a degraded section, a hiccup) must never blank the whole
  // panel — each block gets its own state and the failures surface with readable, per-endpoint messages. Real
  // sources (pedidos/delivery pelo overview do RM Connect, catálogo de parceiros e o histórico de eventos pela
  // auditoria) degradam sozinhas e uma recusa 403 aparece como seção bloqueada, nunca como dado falso.
  const load = useCallback(async (days?: number) => {
    const windowDays = days ?? PERIODS.find(item => item.key === periodRef.current)?.days ?? 7;
    const [one, two, three, four, five, six] = await Promise.allSettled([
      api<Overview>(`/command-center/overview?days=${windowDays}`),
      api<AlertsResponse>('/command-center/alerts'),
      api<ServicesResponse>('/command-center/services'),
      api<RmConnectOverview>(`/rm-connect/overview?days=${windowDays}`),
      api<AuditResponse>('/audit?pageSize=8'),
      api<{ items: CatalogPartner[] }>('/rm-connect/catalog'),
    ]);
    const failures: Record<string, string> = {};
    if (one.status === 'fulfilled') setOverview(one.value); else failures['Indicadores'] = errorMessage(one.reason, 'Falha ao carregar os indicadores');
    if (two.status === 'fulfilled') setAlertsData(two.value); else failures['Alertas'] = errorMessage(two.reason, 'Falha ao carregar os alertas');
    if (three.status === 'fulfilled') setServices(three.value); else failures['Monitoramento'] = errorMessage(three.reason, 'Falha ao carregar o monitoramento');
    if (four.status === 'fulfilled') { setRmOverview(four.value); setRmState('OK'); }
    else { setRmOverview(null); setRmState((four.reason as { status?: number })?.status === 403 ? 'PERMISSION' : 'DEGRADED'); }
    if (five.status === 'fulfilled') { setAudit(five.value); setAuditState('OK'); }
    else { setAudit(null); setAuditState((five.reason as { status?: number })?.status === 403 ? 'PERMISSION' : 'DEGRADED'); }
    if (six.status === 'fulfilled') { setPartners(six.value.items); setPartnersState('OK'); }
    else { setPartners(null); setPartnersState((six.reason as { status?: number })?.status === 403 ? 'PERMISSION' : 'DEGRADED'); }
    setErrors(failures);
    setRefreshedAt(new Date());
  }, []);

  useEffect(() => { void load(PERIODS.find(item => item.key === period)?.days ?? 7); }, [load, period]);
  // Smart polling: the panels refresh quietly every 60 s so "Sistema Online" and the clocks stay honest.
  useAutoLoad(load, 60_000);
  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', ' -'));
    tick(); const timer = setInterval(tick, 30_000); return () => clearInterval(timer);
  }, []);

  const cards = overview?.cards;
  const alerts = alertsData?.alerts ?? [];
  const visibleAlerts = showAllAlerts ? alerts : alerts.slice(0, 4);
  const criticalCount = alerts.filter(alert => alert.severity === 'CRITICAL').length;
  const days = PERIODS.find(item => item.key === period)?.days ?? 7;
  // Degraded blocks reported by the API (a pending migration, a failed lookup): consolidated once, shown once.
  const seen = new Set<string>();
  const degraded = [...(overview?.degraded ?? []), ...(alertsData?.degraded ?? []), ...(services?.degraded ?? [])].filter(item => (seen.has(item.section) ? false : (seen.add(item.section), true)));
  const failedKeys = Object.keys(errors);
  // The "Sistema Online" pill is proved, not decorative: it follows the real database check of /services.
  const database = services?.services.find(service => service.key === 'database');
  const online: boolean | null = database ? database.status === 'ONLINE' : null;
  // Marketplaces do catálogo REAL do RM Connect (mesma fonte do módulo Integrações) para a faixa inferior.
  const marketplaces = (partners ?? []).filter(item => item.category === 'MARKETPLACE');
  // Contas reais agrupadas por instituição do catálogo único — saldo real por banco, nunca inventado.
  const bankTiles: { key: string; label: string; logo: string | null; accent: string | null; layout: 'square' | 'wide'; total: number; accounts: number }[] = [];
  for (const account of cards?.banking?.accounts ?? []) {
    const slug = matchBankInstitution(account.bank);
    const institution = slug ? bankInstitution(slug) : undefined;
    const key = slug ?? `outro:${account.bank}`;
    const existing = bankTiles.find(tile => tile.key === key);
    if (existing) { existing.total += account.balance; existing.accounts += 1; }
    else bankTiles.push({ key, label: institution?.label ?? account.bank, logo: institution?.logo ?? null, accent: institution?.accent ?? null, layout: institution?.logoLayout ?? 'square', total: account.balance, accounts: 1 });
  }

  // RM Intelligence executive summary (§5.5): the EXISTING /ai/ask pipeline with the management specialist — the
  // answer reads only what the user's profile is allowed to see, and the generative model is optional (the backend
  // enforces the tenant's external-consent setting). Nothing here claims an action was executed.
  const [aiBusy, setAiBusy] = useState(false);
  const [aiText, setAiText] = useState<string | null>(null);
  const [aiGenerative, setAiGenerative] = useState(false);
  const askExecutive = async () => {
    setAiBusy(true); setAiText(null);
    try {
      const result = await api<{ answer: string; ai?: { text: string } | null }>('/ai/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: 'Resumo executivo de agora: como estão vendas, caixa, estoque e integrações? O que precisa de atenção primeiro?',
          domain: 'management',
          useAi: aiGenerative,
          from: overview ? overview.window.from.slice(0, 10) : undefined,
          to: overview ? overview.window.through.slice(0, 10) : undefined,
        }),
      });
      setAiText([result.answer, result.ai?.text].filter(Boolean).join('\n'));
    } catch (error) { setAiText(errorMessage(error, 'A RM Intelligence não conseguiu responder agora.')); }
    finally { setAiBusy(false); }
  };

  return <AppShell title="RM Central de Comando">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 20% -10%, rgba(217,164,65,0.12), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <CentralHeader icon="monitor" title={<><span className="text-amber-300">RM</span> Central de Comando</>} subtitle="Acompanhe sua operação em tempo real">
        <SystemStatusPill online={online} clock={clock} />
        <div className="flex flex-wrap items-center justify-end gap-1" role="group" aria-label="Período dos indicadores">
          <span className="mr-1 text-[9px] font-bold uppercase tracking-wider text-amber-100/40">Período</span>
          {PERIODS.map(item => <button key={item.key} type="button" onClick={() => setPeriod(item.key)} aria-pressed={period === item.key}
            className={`rounded-md px-2 py-1 text-[10px] font-black uppercase tracking-wider transition-colors ${period === item.key ? 'bg-gradient-to-b from-amber-300 to-amber-500 text-[#1a1206]' : 'border border-amber-500/25 bg-black/40 text-amber-200/80 hover:bg-amber-500/10'}`}>{item.label}</button>)}
        </div>
        <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-wider">
          <SafeLink href="/command-center/playground" label="🧪 Playground" className="text-amber-100/50 hover:text-amber-300" />
          <button type="button" onClick={() => void load(days)} className="text-amber-100/50 hover:text-amber-300">⟳ Atualizar{refreshedAt ? ` · ${refreshedAt.toLocaleTimeString('pt-BR')}` : ''}</button>
        </div>
      </CentralHeader>

      {failedKeys.length > 0 && <div className={`mb-4 rounded-xl border p-3 text-sm ${failedKeys.length >= 3 ? 'border-red-400/30 bg-red-400/10 text-red-200' : 'border-amber-400/30 bg-amber-400/10 text-amber-100'}`} role="alert">
        <p className="text-xs font-black uppercase tracking-wider">Falha ao carregar {failedKeys.length >= 3 ? 'a Central inteira' : 'parte da Central'}</p>
        <ul className="mt-1 space-y-0.5 text-[13px]">
          {failedKeys.map(key => <li key={key}><b>{key}:</b> {errors[key]}</li>)}
        </ul>
      </div>}

      {degraded.length > 0 && <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10 p-3" role="status">
        <p className="text-xs font-black uppercase tracking-wider text-amber-300">Alguns blocos estão degradados (os demais continuam com dados reais)</p>
        <ul className="mt-1 space-y-1 text-[12px] leading-snug text-amber-100/80">
          {degraded.map(item => <li key={item.section}><b>{item.section}:</b> {item.message}</li>)}
        </ul>
      </div>}

      {!overview ? <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 4 }, (_, index) => <div key={index} className={`${panel} h-24 animate-pulse`} />)}</div> : <>
        {/* Indicadores principais — composição da referência nº 1 */}
        <section aria-label="Indicadores" className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon="cart" title="Vendas Hoje" value={cards?.salesToday ? money(cards.salesToday.value) : null} status={overview.sectionStatus.sales} permissionLabel="Financeiro/Operação" hint={cards?.salesToday ? `${cards.salesToday.orders} pedido(s) hoje` : undefined} href="/history" />
          <StatCard icon="cutlery" title="Pedidos" value={cards?.ordersPeriod ? String(cards.ordersPeriod.count) : null} status={overview.sectionStatus.orders} permissionLabel="Operação" change={cards?.ordersPeriod?.change ?? undefined} hint={cards?.ordersPeriod && cards.openOrders !== null ? `${cards.openOrders} em andamento · ${days === 1 ? 'hoje' : `últimos ${days} dias`}` : undefined} href="/monitor" />
          <StatCard icon="users" title="Clientes Ativos" value={cards?.customers ? String(cards.customers.active) : null} status={overview.sectionStatus.customers} permissionLabel="Operação" hint={cards?.customers ? `${cards.customers.new} novo(s) no período · ${cards.customers.total} cadastrados` : undefined} href="/customers" />
          <StatCard icon="moneybag" title="Lucro Estimado" value={cards?.estimatedProfit ? money(cards.estimatedProfit.value) : null} status={overview.sectionStatus.finance} permissionLabel="Financeiro" hint={cards?.estimatedProfit ? `Recebido − pago · ${days === 1 ? 'hoje' : `últimos ${days} dias`}` : undefined} href="/financial" />
        </section>
        {/* Vendas dos Últimos Dias + Alertas Importantes — composição da referência nº 1 */}
        <section className="mb-4 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} p-4 lg:col-span-2`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}><IconTile name="chart" size="sm" /> Vendas dos Últimos {days === 1 ? 'Dia' : `${days} Dias`}</h2>
              <PanelLink href="/reports" label="Ver Detalhes" />
            </div>
            <SalesChart points={overview.salesTrend} degraded={overview.sectionStatus.sales === 'DEGRADED'} />
            <p className="mt-2 text-[10px] text-amber-100/40">
              Canais no período: {overview.channels ? (overview.channels.length > 0 ? overview.channels.map(channel => `${channel.label} ${money(channel.total)} (${channel.orders})`).join(' · ') : 'nenhuma venda concluída no período') : 'fonte de canais indisponível neste momento'}.
            </p>
          </div>

          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}><IconTile name="bell" size="sm" /> Alertas Importantes</h2>
              {alerts.length > 4
                ? <button type="button" onClick={() => setShowAllAlerts(value => !value)} className={linkMore}>{showAllAlerts ? 'Ver Menos' : `Ver Todos (${alerts.length})`} →</button>
                : <SafeLink href="/audit" label="Ver Todos →" className={linkMore} />}
            </div>
            {criticalCount > 0 && <p className="mb-2 inline-flex w-fit items-center gap-1 rounded-full border border-red-400/40 bg-red-400/10 px-2 py-0.5 text-[10px] font-black text-red-300">⚠ {criticalCount} alerta(s) crítico(s)</p>}
            {alerts.length === 0 ? <div className="flex flex-1 items-center justify-center rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-center">
              <p className="text-sm font-black text-emerald-300">✓ Nenhum alerta aberto</p>
            </div> : <ul className="space-y-2">{visibleAlerts.map(alert => <AlertItem key={alert.key} alert={alert} />)}</ul>}
            <p className="mt-3 text-[10px] text-amber-100/40">Derivados de dados reais do sistema — cada alerta abre o módulo que resolve a pendência.</p>
          </div>
        </section>
        {/* Faixa inferior: Integrações · Conexões Bancárias · Status Fiscal (referência nº 1) */}
        <section aria-label="Integrações, bancos e fiscal" className="mb-6 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}><IconTile name="link" size="sm" /> Integrações</h2>
              <PanelLink href="/integrations" label="Ver Todas" />
            </div>
            {partnersState === 'PERMISSION' ? <p className="text-[11px] text-amber-100/40">🔒 Requer permissão do módulo Integrações.</p>
              : partnersState === 'DEGRADED' ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Catálogo de parceiros indisponível neste momento.</p>
              : !partners ? <div className="flex gap-2">{[0, 1, 2, 3].map(index => <span key={index} className="h-12 w-12 animate-pulse rounded-xl bg-white/5" />)}</div>
              : <>
                <div className="flex flex-wrap items-center gap-2">
                  {marketplaces.slice(0, 4).map(item => <BrandMark key={item.provider} provider={item.provider} size="md" />)}
                  {marketplaces.length > 4 && <span className="grid h-12 w-12 place-items-center rounded-xl border border-amber-500/30 bg-black/50 text-sm font-black text-amber-200" title={marketplaces.slice(4).map(item => item.label).join(', ')}>+{marketplaces.length - 4}</span>}
                </div>
                <p className="mt-3 flex flex-wrap items-center gap-x-1.5 text-[11px] text-amber-100/50">
                  <RmIcon name="link" className="h-3.5 w-3.5 text-amber-300" />
                  <span>Marketplaces e entregas</span>
                  {rmState === 'OK' && rmOverview
                    ? <span>· <b className="text-white">{rmOverview.partners.connected}</b> de {rmOverview.partners.total} canal(is) conectado(s)</span>
                    : rmState === 'PERMISSION' ? <span>· 🔒 indicadores exigem permissão de Integrações</span> : <span>· ⚠️ fonte de canais indisponível</span>}
                </p>
              </>}
            <p className="mt-2 text-[10px] text-amber-100/35">Status real de cada parceiro no módulo Integrações — nada é exibido como conectado sem o retorno do parceiro.</p>
          </div>

          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}><IconTile name="bank" size="sm" /> Conexões Bancárias</h2>
              <PanelLink href="/banking" label="Ver Detalhes" />
            </div>
            {cards?.banking ? cards.banking.accounts.length === 0
              ? <p className="rounded-xl border border-sky-400/30 bg-sky-400/10 p-3 text-xs text-sky-200">Nenhuma conta cadastrada — cadastre no RM Conexão Bancária para acompanhar saldos reais.</p>
              : <>
                <div className="flex flex-wrap items-center gap-2">
                  {bankTiles.slice(0, 4).map(tile => <BankLogoTile key={tile.key} label={tile.label} logo={tile.logo} accent={tile.accent} layout={tile.layout} />)}
                  {bankTiles.length > 4 && <span className="grid h-12 w-12 place-items-center rounded-xl border border-amber-500/30 bg-black/50 text-sm font-black text-amber-200">+{bankTiles.length - 4}</span>}
                </div>
                <ul className="mt-3 space-y-1 text-[11px] text-amber-100/55">
                  {bankTiles.slice(0, 2).map(tile => <li key={tile.key} className="flex items-center justify-between gap-2"><span className="truncate"><span className="text-emerald-300">●</span> {tile.label}{tile.accounts > 1 ? ` (${tile.accounts} contas)` : ''}</span><b className="shrink-0 text-white">{money(tile.total)}</b></li>)}
                  {bankTiles.length > 2 && <li className="text-amber-100/35">+ {bankTiles.length - 2} instituição(ões) com conta cadastrada</li>}
                </ul>
                <p className="mt-2 flex flex-wrap items-center gap-x-3 text-[10px] text-amber-100/45">
                  <span><span className="text-emerald-400">●</span> {cards.banking.accounts.length} conta(s) com saldo real</span>
                  <span><span className={cards.banking.unreconciled > 0 ? 'text-amber-300' : 'text-emerald-400'}>●</span> {cards.banking.unreconciled} sem conciliação</span>
                </p>
              </>
              : overview.sectionStatus.banking === 'DEGRADED'
                ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte bancária indisponível neste momento — veja o diagnóstico abaixo.</p>
                : <Locked label="Financeiro (bancário)" />}
            <p className="mt-3 text-[10px] text-amber-100/40">Conciliação automática depende de credenciamento externo (Open Finance); hoje a conciliação é feita por extrato importado.</p>
          </div>
          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}><IconTile name="document" size="sm" /> Status Fiscal</h2>
              <PanelLink href="/fiscal" label="Ver Detalhes" />
            </div>
            {overview.fiscal ? <div>
              {overview.fiscal.rejected === 0 && overview.fiscal.pending === 0
                ? <div className="flex items-center gap-3 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3">
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-500 text-white shadow-[0_0_18px_rgba(16,185,129,0.4)]"><RmIcon name="check" className="h-6 w-6" /></span>
                    <span>
                      <span className="block text-base font-black text-emerald-300">Tudo em dia!</span>
                      <span className="block text-[11px] text-emerald-100/70">{overview.fiscal.provider ? 'NF-e e NFC-e funcionando normalmente.' : 'Nenhum documento rejeitado ou pendente · provedor fiscal ainda não configurado.'}</span>
                    </span>
                  </div>
                : <p className={`mb-3 rounded-xl border p-3 text-sm font-black ${overview.fiscal.rejected > 0 ? 'border-red-400/30 bg-red-400/10 text-red-300' : 'border-amber-400/30 bg-amber-400/10 text-amber-300'}`}>
                  {overview.fiscal.rejected > 0 ? `⚠ ${overview.fiscal.rejected} documento(s) rejeitado(s)` : '⏳ Documentos aguardando autorização'}
                </p>}
              <ul className="mt-3 space-y-1 text-[11px] text-amber-100/60">
                <li>✓ {overview.fiscal.authorized} autorizado(s) nos últimos 30 dias</li>
                <li>⏳ {overview.fiscal.pending} pendente(s) / processando</li>
                <li>🧯 {overview.fiscal.contingency} em contingência</li>
                <li>⚙️ Provedor: {overview.fiscal.provider ?? 'não configurado'} · ambiente {overview.fiscal.environment.toLowerCase()}</li>
              </ul>
            </div> : overview.sectionStatus.fiscal === 'DEGRADED'
              ? <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte fiscal indisponível neste momento — veja o diagnóstico abaixo.</p>
              : <Locked label="Fiscal" />}
          </div>
        </section>

        {/* ---- Mais da sua operação: recursos da Central que não aparecem na fotografia, preservados abaixo ---- */}
        <div className={`${sectionHeading} mt-8`}>
          <span className="text-lg" aria-hidden="true">🧭</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-300">Mais da sua operação</h2>
          <span className="ml-auto text-[10px] uppercase tracking-wider text-amber-100/40">Período: {PERIODS.find(item => item.key === period)?.label}</span>
        </div>
        <section aria-label="Indicadores complementares" className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard icon="chart" title="Vendas do Mês" value={cards?.salesMonth ? money(cards.salesMonth.value) : null} status={overview.sectionStatus.sales} permissionLabel="Operação" href="/reports" />
          <StatCard icon="target" title="Ticket Médio" value={cards?.averageTicket ? money(cards.averageTicket.value) : null} status={overview.sectionStatus.sales} permissionLabel="Operação" href="/reports?r=profit-margin" />
          <StatCard icon="bank" title="Saldo Bancário Consolidado" value={cards?.banking ? money(cards.banking.consolidated) : null} status={overview.sectionStatus.banking} permissionLabel="Financeiro (bancário)" hint={cards?.banking ? `${cards.banking.accounts.length} conta(s) · ${cards.banking.unreconciled} sem conciliação` : undefined} href="/banking" />
          <StatCard icon="box" title="Estoque Baixo" value={cards?.stock ? `${cards.stock.low.count} produto(s)` : null} status={overview.sectionStatus.stock} permissionLabel="Estoque" hint={cards?.stock ? `${cards.stock.out.count} zerado(s) de ${cards.stock.controlled} controlados` : undefined} href="/inventory" />
        </section>
        <section className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} flex flex-col p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>🍽️ Mesas e Comandas</h2>
              <span className="flex gap-2">
                <SafeLink href="/tables" label="Mesas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
                <SafeLink href="/comandas" label="Comandas" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
              </span>
            </div>
            {cards?.tables ? <div className="grid grid-cols-3 gap-2">
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ativas</p><p className="text-xl font-black text-white">{cards.tables.active}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Ocupadas</p><p className="text-xl font-black text-amber-300">{cards.tables.occupied}</p></div>
              <div className="rounded-xl bg-black/40 p-3 text-center"><p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Livres</p><p className="text-xl font-black text-emerald-300">{cards.tables.available}</p></div>
            </div> : <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte de mesas indisponível neste momento — os demais blocos continuam com dados reais.</p>}
            <p className="mt-3 text-[10px] text-amber-100/40">O mapa do salão e as comandas abertas ficam nos módulos Mesas e Comandas.</p>
          </div>
          <div className={`${panel} p-4 lg:col-span-2`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className={panelTitle}>🚴 Pedidos e Delivery</h2>
              <span className="flex flex-wrap gap-3">
                <SafeLink href="/monitor" label="Monitor de pedidos" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
                <SafeLink href="/delivery" label="Delivery" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
                <SafeLink href="/integrations" label="Integrações" className="text-[10px] font-black uppercase tracking-wider text-amber-200 hover:underline" />
              </span>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Em andamento agora</p>
                <p className={`text-2xl font-black ${cards?.openOrders ? 'text-amber-300' : 'text-white'}`}>{cards?.openOrders ?? '—'}</p>
                <p className="text-[10px] text-amber-100/40">{cards?.openOrders ? 'pedido(s) ainda não concluídos' : 'nenhum pedido em andamento'}</p>
              </div>
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Canais no período</p>
                {(() => {
                  const channels = overview.channels;
                  if (!channels) return <p className="mt-1 text-[11px] text-amber-100/40">fonte de canais indisponível neste momento</p>;
                  if (channels.length === 0) return <p className="mt-1 text-[11px] text-amber-100/40">nenhuma venda concluída no período</p>;
                  const maxOrders = Math.max(...channels.map(item => item.orders), 1);
                  return <ul className="mt-1 space-y-1">{channels.slice(0, 4).map(channel => <li key={channel.channel}>
                    <div className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-amber-100/70">{channel.label}</span><span className="font-bold text-white">{channel.orders} · {money(channel.total)}</span></div>
                    <div className="mt-0.5 h-1.5 rounded-full bg-white/10" role="img" aria-label={`${channel.label}: ${channel.orders} pedido(s), ${money(channel.total)}`}><div className="h-1.5 rounded-full bg-amber-400/80" style={{ width: `${Math.max(4, Math.round((channel.orders / maxOrders) * 100))}%` }} /></div>
                  </li>)}</ul>;
                })()}
              </div>
              <div className="rounded-xl bg-black/40 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100/50">Marketplaces (canais externos)</p>
                {rmState === 'OK' && rmOverview ? <>
                  <p className="mt-1 text-2xl font-black text-white">{rmOverview.ordersTotal}</p>
                  <p className="text-[10px] text-amber-100/40">pedido(s) de fontes externas no período{rmOverview.lastSync?.at ? ` · última sincronização ${new Date(rmOverview.lastSync.at).toLocaleTimeString('pt-BR')}` : ''}</p>
                  {rmOverview.ordersBySource.length > 0 && <ul className="mt-1 space-y-0.5">{rmOverview.ordersBySource.slice(0, 3).map(row => <li key={row.source} className="flex items-center justify-between gap-2 text-[11px]"><span className="truncate text-amber-100/70">{row.source}</span><span className="font-bold text-white">{row.orders}</span></li>)}</ul>}
                  {rmOverview.webhook.failed7d > 0 && <p className="mt-1 text-[10px] font-bold text-red-300">{rmOverview.webhook.failed7d} webhook(s) com erro em 7 dias</p>}
                </> : rmState === 'PERMISSION'
                  ? <p className="mt-1 text-[11px] text-amber-100/40">🔒 Requer permissão do módulo Integrações.</p>
                  : <p className="mt-1 text-[11px] text-amber-100/40">⚠️ Fonte de marketplaces indisponível neste momento.</p>}
              </div>
            </div>
          </div>
        </section>
        <section aria-label="Pendências, monitoramento e histórico" className="mb-5 grid gap-4 lg:grid-cols-3">
          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>⏳ Central de Pendências</h2>
              <PanelLink href="/financial" label="Financeiro" />
            </div>
            {alertsData && alertsData.blocked.length > 0 && <p className="mb-2 text-[10px] text-amber-100/40">Fontes sem permissão para o seu perfil: {alertsData.blocked.join(', ').toLowerCase()}.</p>}
            {alertsData && alertsData.pending.length === 0
              ? <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-black text-emerald-300">✓ Nenhuma pendência aberta nas fontes monitoradas.</p>
              : <ul className="space-y-1.5">
                {(alertsData?.pending ?? []).map(group => <li key={group.category} className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className="text-xs font-black text-white">{CATEGORY_LABEL[group.category]}</span>
                  <span className="flex items-center gap-2">
                    {group.critical > 0 && <span className="rounded-full bg-red-400/15 px-2 py-0.5 text-[10px] font-black text-red-300">{group.critical} crítico(s)</span>}
                    <span className="text-xs font-black text-amber-300">{group.total}</span>
                  </span>
                </li>)}
              </ul>}
            <p className="mt-3 text-[10px] text-amber-100/40">Cada alerta abre o módulo que resolve a pendência — resolvida a causa, o alerta sai da lista.</p>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📡 Monitoramento do Sistema</h2>
              <PanelLink href="/integrations" label="Diagnóstico" />
            </div>
            <ul className="space-y-1.5">
              {(services?.services ?? []).map(service => {
                const style = SERVICE_STYLE[service.status];
                return <li key={service.key} className="flex items-start gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${style.dot}`} aria-hidden="true"></span>
                  <span className="min-w-0">
                    <a href={service.href} className="block text-xs font-black text-white hover:text-amber-300">{service.name}</a>
                    <span className={`block text-[10px] font-bold uppercase tracking-wider ${style.tone}`}>{style.label}</span>
                    <span className="block text-[10px] leading-snug text-amber-100/40">{service.detail}</span>
                  </span>
                </li>;
              })}
              {!services && <li className="p-2 text-xs text-amber-100/40">Carregando monitoramento…</li>}
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className={panelTitle}>📜 Histórico de Eventos</h2>
              <PanelLink href="/audit" label="Auditoria" />
            </div>
            {auditState === 'OK' && audit ? (audit.items.length === 0
              ? <p className="rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-xs font-black text-emerald-300">✓ Nenhum evento registrado ainda.</p>
              : <ul className="space-y-1.5">
                {audit.items.map(event => <li key={event.id} className="flex items-start justify-between gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-3 py-2">
                  <span className="min-w-0">
                    <span className="block truncate text-[11px] font-black text-white">{event.action}{event.entityType ? ` · ${event.entityType}` : ''}</span>
                    <span className="block text-[10px] text-amber-100/40">{event.actor?.name ?? 'Sistema'}</span>
                  </span>
                  <span className="shrink-0 text-[10px] text-amber-100/40">{new Date(event.createdAt).toLocaleString('pt-BR')}</span>
                </li>)}
              </ul>)
              : auditState === 'PERMISSION'
                ? <Locked label="Auditoria (administração)" />
                : <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-xs font-bold text-amber-200">⚠️ Fonte de auditoria indisponível neste momento — os demais blocos continuam com dados reais.</p>}
            <p className="mt-3 text-[10px] text-amber-100/40">Últimas ações registradas na trilha de auditoria do restaurante (quem fez, o que fez e quando).</p>
          </div>
        </section>
        <div className={sectionHeading}>
          <span className="text-lg" aria-hidden="true">🧠</span>
          <h2 className="text-sm font-black uppercase tracking-wider text-amber-300">RM Intelligence · recomendações</h2>
        </div>
        <section aria-label="RM Intelligence" className={`${panel} mb-5 p-4`}>
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-[11px] text-amber-100/50">Os especialistas analisam os dados reais do sistema, respeitam a permissão de cada perfil e apontam prioridade, impacto e ação — nunca executam nada sem decisão humana.</p>
            <PanelLink href="/ai" label="Abrir Central" />
          </div>
          <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {overview.ai.map(domain => <li key={domain.key}>
              {domain.mayOpen
                ? <a href={domain.href} className="flex items-center gap-2 rounded-xl border border-amber-500/10 bg-black/40 px-2.5 py-2 hover:bg-amber-500/5" title={domain.description}>
                  <span aria-hidden="true">{domain.icon}</span>
                  <span className="truncate text-[11px] font-bold text-amber-50/90">{domain.name.replace('RM Inteligência ', '')}</span>
                </a>
                : <span className="flex items-center gap-2 rounded-xl border border-white/5 bg-black/20 px-2.5 py-2 opacity-60" title="Sem permissão para este especialista">
                  <span aria-hidden="true">🔒</span>
                  <span className="truncate text-[11px] font-bold text-amber-100/40">{domain.name.replace('RM Inteligência ', '')}</span>
                </span>}
            </li>)}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-white/5 pt-2">
            <button type="button" onClick={() => void askExecutive()} disabled={aiBusy} className={linkMore}>{aiBusy ? 'Analisando…' : '🧠 Resumo executivo agora'}</button>
            <label className="flex items-center gap-1.5 text-[10px] text-amber-100/60"><input type="checkbox" checked={aiGenerative} onChange={event => setAiGenerative(event.target.checked)} className="h-3 w-3 accent-amber-500" />usar IA generativa</label>
          </div>
          {aiText && <div className="mt-2 whitespace-pre-line rounded-xl border border-amber-500/25 bg-black/50 p-2.5 text-[11px] leading-snug text-amber-100/90" role="status">{aiText}</div>}
        </section>
      </>}

      <footer className="pb-2 text-center text-[10px] text-amber-100/30">Som restaurantes sempre no controle! · RM Central de Comando consolida os módulos oficiais — nenhum dado é inventado nesta tela.</footer>
    </div>
  </AppShell>;
}

