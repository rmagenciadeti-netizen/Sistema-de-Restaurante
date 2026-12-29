'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from '../../components/nav-link';
import { AppShell } from '../../components/app-shell';
import { api, errorMessage } from '../../lib/api';
import { IconTile, rmGhostButton, rmPanel, rmPanelInset, rmPanelTitle, rmPrimaryButton } from '../../components/rm-central';
import { RmEmptyState, RmInlineError, RmKpiCard, RmModuleStatus, RmQuickActions, RmRobotHero, RmSectionCard, RmSkeleton, rmMutedText } from '../../components/rm-ui';

type ServiceStatus = 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'AWAITING_SETUP' | string;
type Service = { key: string; name: string; status: ServiceStatus; detail: string; href: string };
type ServicesResponse = { services: Service[]; degraded: string[]; generatedAt: string };
type Alert = { key: string; severity: string; title: string; detail: string; href: string };
type IntelligenceSummary = { alerts?: Alert[] };
type AuditLog = { id: string; action: string; entityType: string; createdAt: string; actor?: { name?: string } | null };
type AuditResponse = { items: AuditLog[] };

const statusMeta: Record<string, { label: string; cls: string; dot: string }> = {
  ONLINE: { label: 'Operacional', cls: 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300', dot: 'bg-emerald-400' },
  DEGRADED: { label: 'Degradado', cls: 'border-amber-400/40 bg-amber-500/10 text-amber-300', dot: 'bg-amber-400' },
  OFFLINE: { label: 'Fora do ar', cls: 'border-rose-400/40 bg-rose-500/10 text-rose-300', dot: 'bg-rose-400' },
  AWAITING_SETUP: { label: 'Aguardando configuração', cls: 'border-sky-400/40 bg-sky-500/10 text-sky-300', dot: 'bg-sky-400' },
};
const metaFor = (status: string) => statusMeta[status] ?? { label: status, cls: 'border-amber-400/30 bg-black/40 text-amber-200', dot: 'bg-amber-300' };

function formatClock(value: string | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export default function ZeroFalhasPage() {
  const [services, setServices] = useState<ServicesResponse | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    const [svc, intel, audit] = await Promise.allSettled([
      api<ServicesResponse>('/command-center/services'),
      api<IntelligenceSummary>('/intelligence/summary'),
      api<AuditResponse>('/audit?pageSize=6'),
    ]);
    if (svc.status === 'fulfilled') setServices(svc.value);
    else setError(errorMessage(svc.reason, 'Não foi possível carregar o monitoramento.'));
    if (intel.status === 'fulfilled') setAlerts(intel.value.alerts ?? []);
    if (audit.status === 'fulfilled') setLogs(audit.value.items ?? []);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const list = services?.services ?? [];
  const online = list.filter(service => service.status === 'ONLINE').length;
  const awaiting = list.filter(service => service.status === 'AWAITING_SETUP').length;
  const failing = list.filter(service => service.status === 'OFFLINE' || service.status === 'DEGRADED');
  const healthy = services !== null && failing.length === 0;
  const checks = [
    `${online} de ${list.length} serviços verificados agora`,
    `${awaiting} integrações aguardam credenciais`,
    'Última varredura ' + formatClock(services?.generatedAt),
  ];

  return <AppShell title="RM Zero Falhas">
    <div className="min-h-screen bg-[#0b0a08] p-4 text-amber-50 lg:p-6" style={{ backgroundImage: 'radial-gradient(1200px 500px at 15% -10%, rgba(217,164,65,0.14), transparent 60%), radial-gradient(900px 400px at 90% 0%, rgba(217,164,65,0.07), transparent 55%)' }}>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-300/80">Proteção total para o seu restaurante</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-white sm:text-3xl"><span className="text-amber-300">RM</span> Zero Falhas</h1>
          <p className="mt-1 max-w-xl text-sm text-amber-100/60">Monitoramento inteligente 24h: previne, detecta e resolve problemas automaticamente, mantendo sua operação segura.</p>
        </div>
        <button type="button" onClick={() => void load()} className={rmGhostButton} disabled={loading}>
          <span aria-hidden="true">↻</span> {loading ? 'Verificando…' : 'Verificar agora'}
        </button>
      </header>

      {error && <div className="mb-4"><RmInlineError message={error} onRetry={() => void load()} /></div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:row-span-2">
          <RmRobotHero
            variant="analyst"
            badge="Monitoramento inteligente 24h"
            title="Zero Falhas"
            subtitle="Seu restaurante protegido, sempre online."
            points={['Verificação contínua dos serviços e integrações', 'Detecção de falhas antes que virem prejuízo', 'Alertas com origem, prioridade e tela de correção', 'Histórico completo das ações registradas']}
            cta={{ href: '/command-center?tab=alertas', label: 'Ver alertas da operação' }}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-2 lg:grid-cols-3">
          {loading && !services ? [0, 1, 2].map(i => <div key={i} className={rmPanel}><RmSkeleton rows={2} /></div>) : <>
            <RmKpiCard icon="check" label="Serviços operacionais" value={`${online}/${list.length}`} delta={failing.length === 0 ? 'Nenhuma falha ativa' : `${failing.length} com atenção`} deltaTone={failing.length === 0 ? 'up' : 'down'} tone="emerald" />
            <RmKpiCard icon="link" label="Aguardando configuração" value={awaiting} delta="Integrações pendentes de credenciais" deltaTone="flat" tone="sky" />
            <RmKpiCard icon="alert" label="Alertas inteligentes" value={alerts.length} delta={alerts.length === 0 ? 'Nada exige ação agora' : 'Requerem acompanhamento'} deltaTone={alerts.length === 0 ? 'up' : 'down'} tone="rose" />
          </>}
        </div>

        <div className="lg:col-span-2">
          {loading && !services ? <div className={rmPanel}><RmSkeleton rows={6} /></div> : <RmSectionCard title="Verificações e Diagnóstico" icon="monitor" action={<span className={rmMutedText}>Atualizado {formatClock(services?.generatedAt)}</span>}>
            {list.length === 0 ? <RmEmptyState title="Nenhum serviço monitorado" hint="Assim que a API responder, os serviços aparecem aqui." /> : <ul className="space-y-2">
              {list.map(service => {
                const meta = metaFor(service.status);
                return <li key={service.key} className={`${rmPanelInset} flex flex-wrap items-center justify-between gap-3 p-3`}>
                  <div className="flex min-w-0 items-center gap-3">
                    <IconTile name={service.key === 'database' ? 'bank' : service.key === 'whatsapp' || service.key === 'ifood' ? 'link' : service.key === 'fiscal' ? 'document' : 'cloud'} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-white">{service.name}</p>
                      <p className="truncate text-xs text-amber-100/55">{service.detail}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold ${meta.cls}`}><span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />{meta.label}</span>
                    {service.href && <Link href={service.href} className="text-[11px] font-bold text-amber-300 underline-offset-2 hover:underline">Abrir</Link>}
                  </div>
                </li>;
              })}
            </ul>}
          </RmSectionCard>}
        </div>

        <div className="space-y-4 lg:col-span-1">
          <RmModuleStatus
            ok={healthy}
            title={healthy ? 'Tudo Funcionando!' : 'Atenção necessária'}
            subtitle={healthy ? 'Todos os serviços monitorados estão operando normalmente.' : `${failing.length} serviço(s) com falha ou degradação detectada.`}
            checks={checks}
          />
          <RmQuickActions
            title="Ações de Correção"
            actions={[
              { href: '/integrations', icon: 'link', label: 'Integrações', hint: 'Conectar parceiros' },
              { href: '/whatsapp', icon: 'cloud', label: 'WhatsApp', hint: 'Sessão e atendimento' },
              { href: '/banking', icon: 'bank', label: 'Bancário', hint: 'Open Finance e contas' },
              { href: '/settings', icon: 'gear', label: 'Configurações', hint: 'Ambiente e fiscal' },
            ]}
          />
        </div>

        <div className="lg:col-span-2">
          <RmSectionCard title="Alertas Inteligentes" icon="bell" action={<Link href="/command-center?tab=alertas" className={rmPrimaryButton}>Central de alertas</Link>}>
            {alerts.length === 0 ? <RmEmptyState title="Nenhum alerta ativo" hint="Quando estoque, financeiro ou integrações saírem do esperado, o alerta aparece aqui com a tela de correção." action={<Link href="/command-center" className={rmGhostButton}>Ir para o RM Central</Link>} /> : <ul className="space-y-2">
              {alerts.slice(0, 6).map(alert => <li key={alert.key} className={rmPanelInset}>
                <Link href={alert.href || '/command-center'} className="flex items-start justify-between gap-3 p-3 transition hover:bg-amber-400/5">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white">{alert.title}</p>
                    <p className="text-xs text-amber-100/60">{alert.detail}</p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${alert.severity === 'critical' ? 'border-rose-400/40 text-rose-300' : 'border-amber-400/40 text-amber-300'}`}>{alert.severity === 'critical' ? 'Crítico' : 'Atenção'}</span>
                </Link>
              </li>)}
            </ul>}
          </RmSectionCard>
        </div>

        <div className="lg:col-span-1">
          <RmSectionCard title="Últimos Registros" icon="document" action={<Link href="/audit" className="text-[11px] font-bold text-amber-300 hover:underline">Auditoria ›</Link>}>
            {logs.length === 0 ? <p className="text-xs text-amber-100/50">Sem eventos recentes registrados.</p> : <ul className="space-y-2">
              {logs.map(log => <li key={log.id} className={`${rmPanelInset} p-2.5`}>
                <p className={rmPanelTitle + ' !text-xs'}>{log.action.replaceAll('_', ' ').toLowerCase()}</p>
                <p className="mt-0.5 text-[11px] text-amber-100/55">{log.actor?.name ?? 'Sistema'} · {log.entityType} · {formatClock(log.createdAt)}</p>
              </li>)}
            </ul>}
          </RmSectionCard>
        </div>
      </div>
    </div>
  </AppShell>;
}
