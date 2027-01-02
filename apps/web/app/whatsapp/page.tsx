'use client';

import { Suspense, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '../../lib/api';
import type { SettingsResponse, TenantSettings } from '../../lib/settings';
import { useCan } from '../../lib/use-access';
import type { WhatsappSession, WhatsappStats } from '../../lib/types-whatsapp';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, Notice } from '../../components/app-shell';
import { PageHeader, PanelSkeleton, StatCard, Tabs } from '../../components/ui';
import { HelpBox } from '../../components/interface';
import dynamic from 'next/dynamic';
import { Flash, friendlyError } from '../../components/whatsapp/common';

const AgentTab = dynamic(() => import('../../components/whatsapp/agent-tab').then(module => module.AgentTab), { loading: () => <PanelSkeleton lines={5} /> });
const AutoMessagesTab = dynamic(() => import('../../components/whatsapp/auto-messages-tab').then(module => module.AutoMessagesTab), { loading: () => <PanelSkeleton lines={5} /> });
const BotSettingsPanel = dynamic(() => import('../../components/whatsapp/bot-settings-panel').then(module => module.BotSettingsPanel), { loading: () => <PanelSkeleton lines={5} /> });
const CapabilitiesTab = dynamic(() => import('../../components/whatsapp/capabilities-tab').then(module => module.CapabilitiesTab), { loading: () => <PanelSkeleton lines={5} /> });
const ConnectionTab = dynamic(() => import('../../components/whatsapp/connection-tab').then(module => module.ConnectionTab), { loading: () => <PanelSkeleton lines={5} /> });
const ConversationsTab = dynamic(() => import('../../components/whatsapp/conversations-tab').then(module => module.ConversationsTab), { loading: () => <PanelSkeleton lines={5} /> });
const GeneralSwitches = dynamic(() => import('../../components/whatsapp/general-switches').then(module => module.GeneralSwitches), { loading: () => <PanelSkeleton lines={5} /> });
const KnowledgePanel = dynamic(() => import('../../components/whatsapp/knowledge-panel').then(module => module.KnowledgePanel), { loading: () => <PanelSkeleton lines={5} /> });
const OutboxTab = dynamic(() => import('../../components/whatsapp/outbox-tab').then(module => module.OutboxTab), { loading: () => <PanelSkeleton lines={5} /> });
const SimulatorTab = dynamic(() => import('../../components/whatsapp/simulator-tab').then(module => module.SimulatorTab), { loading: () => <PanelSkeleton lines={5} /> });

type WhatsappSettings = TenantSettings['whatsapp'];
// Restaurants saved before the AI attendant existed have no `agent` block: show the same defaults the server applies.
const DEFAULT_AGENT: WhatsappSettings['agent'] = { enabled: true, assistantName: '', tone: 'FRIENDLY', emojis: true, instructions: '', allowReservations: true, allowOrders: true, allowOrderChanges: true, autoConfirmReservations: false, maxPartySize: 12, maxOrderTotal: 500, orderChangeWindowMinutes: 10, greeting: '', greetingByPeriod: true, awayMessage: '', outsideHoursMessage: '', handoffMessage: '', returnMessage: '', showPrices: true, showAddonPrices: true, offerAddons: true, suggestCombos: true, acceptCoupons: true, useLoyalty: true, catalogAliases: [] };
const tabs = [
  { key: 'connection', label: 'Conexão' },
  { key: 'conversations', label: 'Conversas' },
  { key: 'capabilities', label: 'RM Inteligente' },
  { key: 'agent', label: 'Atendente de IA' },
  { key: 'auto', label: 'Mensagens automáticas' },
  { key: 'bot', label: 'Robô e conhecimento' },
  { key: 'simulator', label: 'Testar robô' },
  { key: 'outbox', label: 'Caixa de saída' },
] as const;
type TabKey = (typeof tabs)[number]['key'];
const isTab = (value: string | null): value is TabKey => tabs.some(tab => tab.key === value);
const count = (value: number | undefined) => (value === undefined ? '—' : value);

function WhatsappCenter() {
  const params = useSearchParams();
  const initial = params.get('tab');
  const [tab, setTab] = useState<TabKey>(isTab(initial) ? initial : 'connection');
  const [session, setSession] = useState<WhatsappSession | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [stats, setStats] = useState<WhatsappStats | null>(null);
  const [serviceVersion, setServiceVersion] = useState('—');
  const [wa, setWa] = useState<WhatsappSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Flash>(null);
  const waRef = useRef<WhatsappSettings | null>(null);
  const sessionInFlight = useRef(false);
  const statsInFlight = useRef(false);

  async function loadSession() {
    if (sessionInFlight.current) return;
    sessionInFlight.current = true;
    // On the connection screen an unpaired number starts connecting by itself, so the QR Code appears without pressing anything.
    try { setSession(await api<WhatsappSession>(`/whatsapp/session${tab === 'connection' ? '?autoConnect=1' : ''}`)); setSessionError(null); } catch (e) { setSessionError(friendlyError(e, 'Erro ao carregar o status da conexão')); } finally { sessionInFlight.current = false; }
  }
  async function loadStats() {
    if (statsInFlight.current) return;
    statsInFlight.current = true;
    try { setStats(await api<WhatsappStats>('/whatsapp/stats')); } catch { /* os cartões ficam com "—" */ } finally { statsInFlight.current = false; }
  }
  async function loadVersion() {
    try { setServiceVersion((await api<{ version: string }>('/health')).version); }
    catch (e) { setServiceVersion('Indisponível'); setNotice({ text: friendlyError(e, 'Não foi possível consultar a versão do serviço'), kind: 'error' }); }
  }
  async function loadSettings() {
    try {
      const result = await api<SettingsResponse>('/settings');
      const value = { ...result.settings.whatsapp, autoMessagesEnabled: result.settings.whatsapp.autoMessagesEnabled ?? true, agent: { ...DEFAULT_AGENT, ...result.settings.whatsapp.agent } };
      waRef.current = value; setWa(value);
    } catch (e) { setNotice({ text: friendlyError(e, 'Erro ao carregar as configurações do robô'), kind: 'error' }); }
  }

  const polling = tab === 'connection' && (session?.status === 'CONNECTING' || session?.status === 'QR_READY');
  useAutoLoad(loadSession, polling ? 2000 : 10000);
  useAutoLoad(loadStats, 15000);
  useAutoLoad(loadVersion);
  useAutoLoad(loadSettings);

  async function saveWhatsapp(change: Partial<WhatsappSettings>, successText = 'Configuração salva.') {
    const previous = waRef.current;
    if (!previous) return false;
    const optimistic = { ...previous, ...change };
    waRef.current = optimistic; setWa(optimistic); setSaving(true); setNotice(null);
    try {
      const result = await api<{ section: string; value: WhatsappSettings }>('/settings/whatsapp', { method: 'PUT', body: JSON.stringify(optimistic) });
      const value = { ...optimistic, ...result.value };
      waRef.current = value; setWa(value); setNotice({ text: successText, kind: 'success' });
      return true;
    } catch (e) {
      waRef.current = previous; setWa(previous); setNotice({ text: friendlyError(e, 'Não foi possível salvar a configuração'), kind: 'error' });
      return false;
    } finally { setSaving(false); }
  }

  function changeTab(next: TabKey) {
    setTab(next);
    const url = new URL(window.location.href); url.searchParams.set('tab', next);
    window.history.replaceState(null, '', url);
  }

  const can = useCan();
  // The bot and agent settings and the knowledge base have their own permissions.
  const canEdit = can('whatsapp.agent:configure');
  const canTeach = can('whatsapp.knowledge:edit');
  const autoMessagesEnabled = wa?.autoMessagesEnabled ?? true;

  return <>
    <PageHeader title="WhatsApp e robô de atendimento" subtitle="Conecte o número do restaurante, acompanhe as conversas, configure o atendente de IA, ajuste as mensagens automáticas e ensine o robô." />
    <HelpBox topic="whatsapp" />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-7">
      <StatCard label="Conversas" value={count(stats?.conversations)} />
      <StatCard label="Recebidas hoje" value={count(stats?.inboundToday)} />
      <StatCard label="Respostas do robô hoje" value={count(stats?.botRepliesToday)} />
      <StatCard label="Aguardando atendente" value={count(stats?.handoffOpen)} tone={stats && stats.handoffOpen > 0 ? 'dark' : 'default'} />
      <StatCard label="Sem resposta" value={count(stats?.unanswered)} hint="perguntas que o robô não soube" />
      <StatCard label="Na fila de envio" value={count(stats?.outboundQueued)} />
      <StatCard label="Versão do serviço" value={serviceVersion} hint="API usada pelo robô de atendimento" />
    </div>
    <GeneralSwitches settings={wa} saving={saving} canEdit={canEdit} aiConfigured={session?.aiConfigured} onChange={change => void saveWhatsapp(change)} />
    <Tabs tabs={[...tabs]} value={tab} onChange={changeTab} label="Seções do WhatsApp" />
    {tab === 'connection' && <ConnectionTab session={session} loadError={sessionError} onSession={setSession} />}
    {tab === 'conversations' && <ConversationsTab botEnabled={wa?.botEnabled} onChanged={() => void loadStats()} />}
    {tab === 'agent' && (wa ? <AgentTab settings={wa} canEdit={canEdit} saving={saving} onSave={change => saveWhatsapp(change, 'Atendente de IA salvo.')} /> : <p className="text-sm text-slate-500">Carregando configurações do atendente…</p>)}
    {tab === 'capabilities' && (wa ? <CapabilitiesTab settings={wa} session={session} canEdit={canEdit} saving={saving} onSave={change => saveWhatsapp(change, 'Permissões do vendedor salvas.')} /> : <p className="text-sm text-slate-500">Carregando permissões do vendedor…</p>)}
    {tab === 'auto' && <AutoMessagesTab autoMessagesEnabled={autoMessagesEnabled} />}
    {tab === 'bot' && <div className="grid gap-4">
      {wa ? <BotSettingsPanel settings={wa} canEdit={canEdit} saving={saving} onSave={change => saveWhatsapp(change, 'Configurações do robô salvas.')} /> : <p className="text-sm text-slate-500">Carregando configurações do robô…</p>}
      <KnowledgePanel canEdit={canTeach} onChanged={() => void loadStats()} />
    </div>}
    {tab === 'simulator' && <SimulatorTab />}
    {tab === 'outbox' && <OutboxTab onChanged={() => void loadStats()} />}
  </>;
}

export default function WhatsappPage() {
  return <AppShell title="WhatsApp">
    <Suspense fallback={<p className="text-sm text-slate-500">Carregando…</p>}><WhatsappCenter /></Suspense>
  </AppShell>;
}
