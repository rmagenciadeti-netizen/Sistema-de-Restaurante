'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '../nav-link';
import { AppShell } from '../app-shell';
import { api, errorMessage } from '../../lib/api';
import { rmGhostButton, rmPanel, rmPanelInset, rmPrimaryButton } from '../rm-central';
import { RmEmptyState, RmInlineError, RmKpiCard, RmRobotHero, RmSectionCard, RmSkeleton, rmMutedText } from '../rm-ui';
import { CATEGORY_LABEL, SEVERITY_STYLE, type Alert, type AlertsResponse, type AuditEvent, type AuditResponse, type ServicesResponse } from './kit';

type Rule = { key: string; label: string; financial: boolean };
type Config = { enabled: boolean; rules: Record<string, boolean>; emailTo: string[]; summaryHour: number };
type RunResult = { created?: number; skipped?: number; evaluated?: number } | Record<string, unknown>;

function GoldToggle({ label, hint, checked, disabled, onChange }: { label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void }) {
  return <label className={`flex items-start gap-3 rounded-xl border border-amber-400/15 bg-black/40 px-3.5 py-3 text-sm ${disabled ? 'opacity-55' : 'cursor-pointer hover:border-amber-400/40'}`}>
    <span className="relative mt-0.5 inline-flex h-5 w-9 shrink-0">
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} />
      <span className="absolute inset-0 rounded-full bg-amber-500/20 transition peer-checked:bg-amber-400 peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300/60" />
      <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-amber-50 shadow transition peer-checked:translate-x-4" />
    </span>
    <span className="min-w-0"><span className="block font-semibold text-amber-50">{label}</span>{hint && <span className="mt-0.5 block text-[11px] text-amber-100/50">{hint}</span>}</span>
  </label>;
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function ShellHeader({ title, subtitle, onRefresh, loading }: { title: string; subtitle: string; onRefresh: () => void; loading: boolean }) {
  return <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
    <div>
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80"><Link href="/command-center" className="hover:underline">RM Central</Link> · {subtitle}</p>
      <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl">{title}</h1>
    </div>
    <div className="flex items-center gap-2">
      <Link href="/command-center" className={rmGhostButton}>← Voltar à Central</Link>
      <button type="button" onClick={onRefresh} disabled={loading} className={rmGhostButton}><span aria-hidden="true">↻</span> {loading ? 'Atualizando…' : 'Atualizar'}</button>
    </div>
  </header>;
}

export function AutopilotPanel() {
  const [config, setConfig] = useState<Config | null>(null);
  const [rules, setRules] = useState<Rule[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [settings, rulesRes, alertsRes, auditRes] = await Promise.allSettled([
      api<{ settings: { automations: Config } }>('/settings'),
      api<{ items: Rule[] }>('/notifications/rules'),
      api<AlertsResponse>('/command-center/alerts'),
      api<AuditResponse>('/audit?pageSize=8'),
    ]);
    if (settings.status === 'fulfilled') setConfig(settings.value.settings.automations);
    else setError(errorMessage(settings.reason, 'Não foi possível carregar a configuração do Autopilot.'));
    if (rulesRes.status === 'fulfilled') setRules(rulesRes.value.items ?? []);
    if (alertsRes.status === 'fulfilled') setAlerts(alertsRes.value.alerts ?? []);
    if (auditRes.status === 'fulfilled') setHistory((auditRes.value.items ?? []).filter(item => /NOTIF|AUTOMAT|ALERT/i.test(item.action + item.entityType)));
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const activeRules = rules.filter(rule => config?.rules[rule.key]).length;
  const financialRules = rules.filter(rule => rule.financial);

  async function save() {
    if (!config) return;
    setSaving(true); setNotice(null);
    try {
      await api('/settings/automations', { method: 'PUT', body: JSON.stringify(config) });
      setNotice({ text: 'Configuração do Autopilot salva.', kind: 'success' });
    } catch (cause) {
      setNotice({ text: errorMessage(cause, 'Não foi possível salvar a configuração.'), kind: 'error' });
    } finally { setSaving(false); }
  }

  async function runNow() {
    setRunning(true); setNotice(null);
    try {
      const result = await api<RunResult>('/notifications/run', { method: 'POST', body: JSON.stringify({}) });
      const created = typeof result.created === 'number' ? result.created : null;
      setNotice({ text: created !== null ? `Análise executada: ${created} nova(s) notificação(ões) gerada(s).` : 'Análise executada com sucesso.', kind: 'success' });
      await load();
    } catch (cause) {
      setNotice({ text: errorMessage(cause, 'Não foi possível executar a análise agora.'), kind: 'error' });
    } finally { setRunning(false); }
  }

  return <AppShell title="RM Central · Autopilot">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <ShellHeader title="RM Autopilot" subtitle="Automação dentro do RM Central" loading={loading} onRefresh={() => void load()} />

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}
      {notice && <div className={`mb-4 rounded-xl border px-4 py-3 text-sm ${notice.kind === 'success' ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-200' : 'border-rose-400/40 bg-rose-500/10 text-rose-200'}`}>{notice.text}</div>}

      <div className="grid gap-4 lg:grid-cols-4">
        <div className="lg:row-span-2">
          <RmRobotHero
            variant="chef"
            badge="Novo"
            title="RM Autopilot"
            subtitle="Seu assistente inteligente para tomar as melhores decisões."
            points={['Analisa seus dados em tempo real', 'Previna problemas e detecte oportunidades', 'Recomenda ações com contexto e prioridade', 'Executa tarefas autorizadas e registra tudo']}
            cta={{ href: '/command-center?tab=alertas', label: 'Ver alertas detectados' }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-3 lg:grid-cols-3">
          {loading && !config ? [0, 1, 2].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
            <RmKpiCard icon="gear" label="Autopilot" value={config?.enabled ? 'Ativo' : 'Inativo'} delta={config?.enabled ? 'Monitoramento automático ligado' : 'As reglas não são executadas'} deltaTone={config?.enabled ? 'up' : 'down'} tone={config?.enabled ? 'emerald' : 'rose'} />
            <RmKpiCard icon="check" label="Regras ativas" value={`${activeRules}/${rules.length}`} delta="Monitoramento da operação" deltaTone="up" tone="sky" />
            <RmKpiCard icon="alert" label="Alertas abertos" value={alerts.length} delta={alerts.length === 0 ? 'Nada pendente' : 'Requerem acompanhamento'} deltaTone={alerts.length === 0 ? 'up' : 'down'} tone="amber" />
          </>}
        </div>

        <div className="lg:col-span-3">
          <RmSectionCard title="Regras de automação" icon="gear" action={<button type="button" onClick={() => void save()} disabled={saving || !config} className={rmPrimaryButton}>{saving ? 'Salvando…' : 'Salvar configuração'}</button>}>
            {loading && !config ? <RmSkeleton rows={5} /> : !config ? <RmEmptyState title="Configuração indisponível" hint="Tente novamente em alguns segundos." /> : <div className="space-y-3">
              <GoldToggle label="Autopilot ligado" hint="Ativa o monitoramento automático das regras selecionadas." checked={config.enabled} onChange={value => setConfig({ ...config, enabled: value })} />
              <div className="grid gap-2 sm:grid-cols-2">{rules.map(rule => <GoldToggle key={rule.key} label={rule.label} hint={rule.financial ? 'Financeira · exige aprovação humana antes de qualquer ação' : 'Operacional · pode ser executada de forma autorizada'} checked={config.rules[rule.key] ?? false} disabled={!config.enabled} onChange={value => setConfig({ ...config, rules: { ...config.rules, [rule.key]: value } })} />)}</div>
              {rules.length === 0 && <p className={rmMutedText}>Não há regras disponíveis para o seu perfil.</p>}
              {financialRules.length > 0 && <p className="rounded-lg border border-amber-400/20 bg-amber-400/5 px-3 py-2 text-[11px] text-amber-100/65">{financialRules.length} regra(s) financeira(s) apenas geram notificações e recomendações: nenhuma ação financeira, fiscal ou destrutiva é executada sem aprovação.</p>}
            </div>}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-3">
          <RmSectionCard title="Execução e oportunidades detectadas" icon="lightning" action={<button type="button" onClick={() => void runNow()} disabled={running} className={rmGhostButton}>{running ? 'Analisando…' : '⚡ Executar agora'}</button>}>
            {alerts.length === 0 ? <RmEmptyState title="Nenhuma oportunidade ou problema detectado" hint="Quando o Autopilot encontrar algo em vendas, estoque, caixa ou integrações, aparecerá aqui com a ação sugerida." action={<Link href="/zero-falhas" className={rmGhostButton}>Abrir RM Zero Falhas</Link>} /> : <ul className="space-y-2">
              {alerts.slice(0, 6).map(alert => {
                const style = SEVERITY_STYLE[alert.severity];
                return <li key={alert.key} className={`${rmPanelInset} p-3`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white">{alert.title}</p>
                      <p className="mt-0.5 text-xs text-amber-100/60">{alert.description}</p>
                      {alert.recommendation && <p className="mt-1 text-xs text-amber-200/80">Ação sugerida: {alert.recommendation}</p>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${style.badge}`}>{style.label}</span>
                      {alert.href && <Link href={alert.href} className="text-[11px] font-bold text-amber-300 hover:underline">{alert.actionLabel || 'Abrir'}</Link>}
                    </div>
                  </div>
                </li>;
              })}
            </ul>}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-1">
          <RmSectionCard title="Histórico de execuções" icon="document" action={<Link href="/audit" className="text-[11px] font-bold text-amber-300 hover:underline">Auditoría ›</Link>}>
            {loading && history.length === 0 ? <RmSkeleton rows={4} /> : history.length === 0 ? <p className="text-xs text-amber-100/50">Ainda não há execuções registradas. Clique em «Executar agora» para lançar a primeira revisão.</p> : <ul className="space-y-2">
              {history.map(item => <li key={item.id} className={`${rmPanelInset} p-2.5`}>
                <p className="text-xs font-bold text-white">{item.action.replaceAll('_', ' ').toLowerCase()}</p>
                <p className="mt-0.5 text-[11px] text-amber-100/55">{item.actor?.name ?? 'Sistema'} · {formatDateTime(item.createdAt)}</p>
              </li>)}
            </ul>}
          </RmSectionCard>
        </div>
      </div>
    </div>
  </AppShell>;
}

const FILTERS: { key: string; label: string }[] = [
  { key: 'ALL', label: 'Todas' },
  { key: 'CRITICAL', label: 'Críticas' },
  { key: 'HIGH', label: 'Altas' },
  { key: 'MEDIUM', label: 'Médias' },
  { key: 'LOW', label: 'Baixas' },
  { key: 'INFO', label: 'Informativas' },
];

export function AlertsPanel() {
  const [data, setData] = useState<AlertsResponse | null>(null);
  const [services, setServices] = useState<ServicesResponse | null>(null);
  const [filter, setFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [alertsRes, servicesRes] = await Promise.allSettled([
      api<AlertsResponse>('/command-center/alerts'),
      api<ServicesResponse>('/command-center/services'),
    ]);
    if (alertsRes.status === 'fulfilled') setData(alertsRes.value);
    else setError(errorMessage(alertsRes.reason, 'Não foi possível carregar os alertas.'));
    if (servicesRes.status === 'fulfilled') setServices(servicesRes.value);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const alerts = data?.alerts ?? [];
  const counts = useMemo(() => {
    const map: Record<string, number> = { ALL: alerts.length };
    for (const alert of alerts) map[alert.severity] = (map[alert.severity] ?? 0) + 1;
    return map;
  }, [alerts]);
  const visible = filter === 'ALL' ? alerts : alerts.filter(alert => alert.severity === filter);
  const critical = counts.CRITICAL ?? 0;
  const servicesDown = (services?.services ?? []).filter(item => item.status === 'OFFLINE' || item.status === 'DEGRADED');

  return <AppShell title="RM Central · Alertas">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <ShellHeader title="Central de Alertas" subtitle="Alertas com origem, prioridade e destino" loading={loading} onRefresh={() => void load()} />

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        {loading && !data ? [0, 1, 2].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
          <RmKpiCard icon="alert" label="Alertas abertos" value={alerts.length} delta={critical > 0 ? `${critical} crítica(s)` : 'Sem críticas'} deltaTone={critical > 0 ? 'down' : 'up'} tone={critical > 0 ? 'rose' : 'emerald'} />
          <RmKpiCard icon="cloud" label="Serviços com atenção" value={servicesDown.length} delta={servicesDown.length === 0 ? 'Tudo operacional' : servicesDown.map(item => item.name).slice(0, 2).join(', ')} deltaTone={servicesDown.length === 0 ? 'up' : 'down'} tone="sky" />
          <RmKpiCard icon="clock" label="Última verificação" value={formatDateTime(data?.generatedAt)} delta="Consolidado pelo RM Central" deltaTone="flat" tone="amber" />
        </>}
      </div>

      {(data?.blocked?.length ?? 0) > 0 && <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/5 p-3 text-xs text-amber-100/75">
        <p className="font-bold text-amber-200">Seções indisponíveis para o seu perfil</p>
        <p className="mt-1">{(data?.blocked ?? []).join(' · ')}</p>
      </div>}

      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Filtrar alertas por severidade">
        {FILTERS.map(item => <button key={item.key} type="button" role="tab" aria-selected={filter === item.key} onClick={() => setFilter(item.key)} className={`rounded-full border px-3.5 py-2 text-xs font-bold transition ${filter === item.key ? 'border-amber-400 bg-amber-400 text-neutral-950' : 'border-amber-400/20 bg-black/40 text-amber-100/75 hover:border-amber-400/50'}`}>
          {item.label} <span className="tabular-nums opacity-75">({counts[item.key] ?? 0})</span>
        </button>)}
      </div>

      {loading && !data ? <div className={rmPanel}><RmSkeleton rows={8} /></div> : visible.length === 0 ? <div className={rmPanel}>
        <RmEmptyState title={alerts.length === 0 ? 'Nenhum alerta ativo' : 'Nenhum alerta neste filtro'} hint={alerts.length === 0 ? 'A operação está sob controle. O Autopilot segue monitorando estoque, finanças, caixa, integrações e pedidos.' : 'Tente outro nível de severidade ou volte para Todas.'} action={<Link href="/command-center?tab=autopilot" className={rmGhostButton}>Configurar Autopilot</Link>} />
      </div> : <ul className="grid gap-3 lg:grid-cols-2">
        {visible.map(alert => {
          const style = SEVERITY_STYLE[alert.severity];
          return <li key={alert.key} className={`rounded-2xl border p-4 ${style.ring}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${style.badge}`}>{style.label}</span>
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-100/45">{CATEGORY_LABEL[alert.category] ?? alert.category}</span>
                  {alert.origin && <span className="text-[11px] text-amber-100/45">· {alert.origin}</span>}
                </div>
                <h2 className={`mt-2 text-base font-black ${style.text}`}>{alert.title}</h2>
              </div>
              {alert.createdAt && <span className="shrink-0 text-[11px] text-amber-100/45">{formatDateTime(alert.createdAt)}</span>}
            </div>
            <p className="mt-1.5 text-sm text-amber-50/80">{alert.description}</p>
            {alert.impact && <p className="mt-2 text-xs text-amber-100/55"><strong className="text-amber-100/80">Impacto:</strong> {alert.impact}</p>}
            {alert.recommendation && <p className="mt-1 text-xs text-amber-200/85"><strong>Ação recomendada:</strong> {alert.recommendation}</p>}
            {alert.href && <div className="mt-3"><Link href={alert.href} className={rmPrimaryButton}>{alert.actionLabel || 'Abrir tela de correção'} →</Link></div>}
          </li>;
        })}
      </ul>}

      {(data?.degraded?.length ?? 0) > 0 && <div className="mt-4 rounded-xl border border-amber-400/20 bg-black/40 p-3 text-xs text-amber-100/60">
        <p className="font-bold text-amber-200">Fontes parcialmente disponíveis</p>
        <ul className="mt-1 list-disc pl-5">{(data?.degraded ?? []).map(item => <li key={item.section}>{item.section}: {item.message}</li>)}</ul>
      </div>}
    </div>
  </AppShell>;
}

type ComunicacaoResponse = {
  generatedAt: string;
  window: { days: number; from: string; through: string };
  totals: { total: number; queued: number; sent: number; failed: number; unsent?: number; permanentFailed?: number; expired?: number; reports: number; scheduled: number };
  automations: { id: string; kind: string; frequency: string; timeOfDay: string | null; weekdays: string | null; active: boolean; lastRunAt: string | null; lastResult: string | null; updatedAt: string }[];
  byModule: { module: string; total: number; sent: number; failed: number; queued: number }[];
  failures: { id: string; to: string; template: string; error: string | null; errorCode?: string; reason?: string; guidance?: string; recoverable?: boolean; attempts?: number; at: string }[];
  campaignsWithUnsent?: number;
  session: { status: string; desired: string; phone: string | null; lastError: string | null; heartbeatAt: string | null; disconnected?: boolean; warning?: string | null } | null;
};

const REPORT_KIND_LABEL: Record<string, string> = {
  DAILY_SALES: 'Vendas do dia', WEEKLY_SALES: 'Vendas da semana', MONTHLY_SALES: 'Vendas do mês',
  DAILY_FINANCE: 'Financeiro do dia', WEEKLY_FINANCE: 'Financeiro da semana', MONTHLY_FINANCE: 'Financeiro do mês',
};

export function ComunicacaoPanel() {
  const [data, setData] = useState<ComunicacaoResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [days, setDays] = useState(7);

  const load = useCallback(async (windowDays = days) => {
    setLoading(true); setError('');
    try { setData(await api<ComunicacaoResponse>(`/command-center/comunicacao?days=${windowDays}`)); }
    catch (reason) { setError(errorMessage(reason, 'Não foi possível carregar o monitor de envios.')); }
    finally { setLoading(false); }
  }, [days]);
  useEffect(() => { void load(days); }, [days, load]);

  const totals = data?.totals;
  const deliveryRate = totals && totals.total > 0 ? Math.round((totals.sent / totals.total) * 100) : null;
  const session = data?.session ?? null;

  return <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 20% -10%, rgba(217,164,65,0.12), transparent 60%)' }}>
    <ShellHeader title="Monitor de Envios · Comunicação 360°" subtitle="Visão geral dos envios" onRefresh={() => void load()} loading={loading} />
    {error && <RmInlineError message={error} onRetry={() => void load()} />}
    <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Período do monitor">
      {[1, 7, 30].map(item => <button key={item} type="button" onClick={() => setDays(item)} aria-pressed={days === item}
        className={`rounded-md px-2.5 py-1 text-[10px] font-black uppercase tracking-wider transition-colors ${days === item ? 'bg-gradient-to-b from-amber-300 to-amber-500 text-[#1a1206]' : 'border border-amber-500/25 bg-black/40 text-amber-200/80 hover:bg-amber-500/10'}`}>{item === 1 ? 'Hoje' : `${item} dias`}</button>)}
    </div>
    {!data && loading ? <RmSkeleton rows={5} /> : data && <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <RmKpiCard icon="webhook" label="Mensagens no período" value={totals?.total ?? 0} />
        <RmKpiCard icon="check" label="Enviadas" value={totals?.sent ?? 0} delta={deliveryRate === null ? null : `${deliveryRate}% do total`} deltaTone={deliveryRate !== null && deliveryRate >= 80 ? 'up' : 'flat'} />
        <RmKpiCard icon="clock" label="Na fila (aguardando)" value={totals?.queued ?? 0} tone={totals?.queued ? 'rose' : 'emerald'} />
        <RmKpiCard icon="alert" label="Não enviadas" value={totals?.unsent ?? totals?.failed ?? 0} tone={(totals?.unsent ?? totals?.failed) ? 'rose' : 'emerald'} />
      </div>
      {(data.campaignsWithUnsent ?? 0) > 0 && <p className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">{data.campaignsWithUnsent} campanha(s) com mensagens não enviadas. Abra RM Marketing Inteligente › Não enviadas para reenviar.</p>}
      {session?.disconnected && <p className="mt-3 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">{session.warning ?? 'O WhatsApp está desconectado. Reconecte a sessão para continuar os envios.'}</p>}

      <section className="mt-4 grid gap-3 lg:grid-cols-2">
        <RmSectionCard title="WhatsApp · sessão" icon="link">
          {session ? <div className="space-y-1.5 text-sm text-amber-50/85">
            <p><strong className="text-amber-100">Status:</strong> {session.status === 'CONNECTED' ? 'Conectado' : session.status.toLowerCase()} · desejado {session.desired.toLowerCase()}</p>
            {session.phone && <p><strong className="text-amber-100">Número:</strong> {session.phone}</p>}
            {session.heartbeatAt && <p className="text-xs text-amber-100/55">Último sinal do gestor: {formatDateTime(session.heartbeatAt)}</p>}
            {session.lastError && <p className="text-xs text-rose-300">Último erro: {session.lastError}</p>}
          </div> : <RmEmptyState title="Nenhuma sessão WhatsApp" hint="Conecte um número em RM WhatsApp para os envios saírem." />}
          <p className="mt-3 text-[11px] text-amber-100/45">Relatórios no período: {totals?.reports ?? 0} · automações ativas: {totals?.scheduled ?? 0}</p>
        </RmSectionCard>
        <RmSectionCard title="Envios por módulo" icon="columns">
          {data.byModule.length === 0 ? <RmEmptyState title="Nenhum envio no período" hint="Campanhas, aniversariantes, relatórios e pedidos aparecem aqui." /> : <ul className="space-y-2">
            {data.byModule.map(row => <li key={row.module} className="rounded-xl border border-amber-400/15 bg-black/40 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-bold text-amber-50">{row.module}</span>
                <span className="text-xs tabular-nums text-amber-100/70">{row.total} no período</span>
              </div>
              <p className="mt-1 text-[11px] text-amber-100/55">Enviadas {row.sent} · falhas {row.failed} · na fila {row.queued}</p>
            </li>)}
          </ul>}
        </RmSectionCard>
      </section>

      <RmSectionCard title="Automações programadas" icon="clock" action={<Link href="/wa-reports" className={rmGhostButton}>Relatórios programados →</Link>}>
        {data.automations.length === 0 ? <RmEmptyState title="Nenhuma automação ativa" hint="Programe relatórios em Relatórios › Programação de envio." /> : <ul className="grid gap-2 lg:grid-cols-2">
          {data.automations.map(row => <li key={row.id} className="rounded-xl border border-amber-400/15 bg-black/40 px-3.5 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-amber-50">{REPORT_KIND_LABEL[row.kind] ?? row.kind}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${row.lastResult === 'FAILED' ? 'bg-rose-500/15 text-rose-300' : row.lastResult === 'SENT' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-amber-500/15 text-amber-200'}`}>{row.lastResult ?? 'AGENDADO'}</span>
            </div>
            <p className="mt-1 text-[11px] text-amber-100/55">{row.frequency.toLowerCase()} às {row.timeOfDay ?? '—'} · última execução {formatDateTime(row.lastRunAt)}</p>
          </li>)}
        </ul>}
      </RmSectionCard>

      <RmSectionCard title="Últimas falhas e motivo" icon="alert">
        {data.failures.length === 0 ? <RmEmptyState title="Nenhuma falha no período" hint="Quando um envio falhar, o motivo aparece aqui." /> : <ul className="space-y-2">
          {data.failures.map(row => <li key={row.id} className="rounded-xl border border-rose-400/20 bg-black/40 px-3.5 py-2.5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-rose-200">{row.to}</span>
              <span className="text-[11px] text-amber-100/50">{formatDateTime(row.at)}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-amber-100/80">{row.reason ?? row.error ?? 'A causa do erro não foi identificada.'}</p>
            {row.guidance && <p className="mt-0.5 text-[11px] text-amber-100/50">{row.guidance}</p>}
            <p className="mt-0.5 text-[10px] text-amber-100/40">{row.template} · tentativas {row.attempts ?? 0}{row.errorCode ? ` · ${row.errorCode}` : ''}{row.recoverable === false ? ' · falha definitiva' : ''}</p>
          </li>)}
        </ul>}
      </RmSectionCard>
    </>}
    <footer className="pb-2 pt-4 text-center text-[10px] text-amber-100/30">Som restaurantes sempre no controle! · RM Comunicação 360° — só o outbox real, nenhum dado inventado.</footer>
  </div>;
}
