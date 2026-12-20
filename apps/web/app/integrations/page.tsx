'use client';

import { Suspense, useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { API_BASE, api, errorMessage, formatDateTime, Integration, ListResponse, storedUser, Unit } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { Badge, PanelSkeleton, Tabs } from '../../components/ui';
import dynamic from 'next/dynamic';

const TefPanel = dynamic(() => import('../../components/tef/tef-panel').then(module => module.TefPanel), { loading: () => <PanelSkeleton lines={5} /> });

interface IntegrationStats {
  total: number;
  connected: number;
  disconnected: number;
  paused: number;
  failed: number;
  pending: number;
  ordersReceived: number;
  ordersSent: number;
  lastSync: string | null;
}

const MarketplaceCard = ({ name, icon, status, orders, onConnect }: { name: string, icon: string, status: 'connected' | 'available' | 'error', orders?: number, onConnect: () => void }) => {
  const statusColors = {
    connected: 'bg-emerald-500 text-white',
    available: 'bg-slate-700 text-slate-300',
    error: 'bg-red-500 text-white'
  };

  const statusLabels = {
    connected: 'Conectado',
    available: 'Conectar',
    error: 'Erro'
  };

  return (
    <div className="group relative overflow-hidden rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 p-4 shadow-lg ring-1 ring-white/10 transition-all hover:scale-[1.02] hover:ring-brand-500/50">
      <div className="flex items-center justify-between gap-4">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/5 p-2 text-2xl shadow-inner">
          {icon}
        </div>
        <div className="flex flex-col items-end">
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${statusColors[status]}`}>
            {statusLabels[status]}
          </span>
          {orders !== undefined && <span className="mt-1 text-[10px] text-slate-400">{orders} pedidos hoje</span>}
        </div>
      </div>
      <div className="mt-4">
        <h3 className="text-sm font-bold text-white">{name}</h3>
        <button 
          onClick={onConnect}
          className="mt-3 w-full rounded-lg bg-white/5 py-2 text-xs font-semibold text-slate-300 transition-colors hover:bg-brand-500 hover:text-black"
        >
          {status === 'connected' ? 'Gerenciar' : 'Conectar Agora'}
        </button>
      </div>
    </div>
  );
};

const ApiCard = ({ title, description, icon, action, onAction }: { title: string, description: string, icon: string, action: string, onAction: () => void }) => (
  <div className="flex items-center gap-4 rounded-2xl bg-white/5 p-4 ring-1 ring-white/10 transition-all hover:bg-white/10">
    <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-500/20 text-2xl text-brand-400">
      {icon}
    </div>
    <div className="flex-1">
      <h3 className="text-sm font-bold text-white">{title}</h3>
      <p className="text-[11px] text-slate-400">{description}</p>
    </div>
    <button onClick={onAction} className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-bold text-black transition-transform hover:scale-105 active:scale-95">
      {action}
    </button>
  </div>
);


type PosDevice = { id: string; provider: string; name: string; serial: string; unitId: string | null; active: boolean; unit?: { name: string } | null };

const example = `{
  "externalId": "PEDIDO-123",
  "customer": { "name": "Maria Silva", "phone": "11999998888" },
  "address": "Rua das Flores, 100 - Centro",
  "deliveryFee": 6.5,
  "items": [
    { "code": "PROD-001", "quantity": 2, "notes": "sem cebola" }
  ]
}`;

function IntegrationsContent() {
  const initialTab = useSearchParams().get('tab');
  const [items, setItems] = useState<Integration[]>([]); 
  const [units, setUnits] = useState<Unit[]>([]);
  const [form, setForm] = useState({ provider: '', name: '', unitId: '' });
  const [created, setCreated] = useState<{ provider: string; name: string; key: string } | null>(null);
  const [origin, setOrigin] = useState('');
  const [tab, setTab] = useState<'marketplaces' | 'payments' | 'pos' | 'tef'>(initialTab === 'payments' || initialTab === 'pos' || initialTab === 'tef' ? initialTab : 'marketplaces');
  const [pos, setPos] = useState<PosDevice[]>([]); 
  const [posProviders, setPosProviders] = useState<{ items: string[]; adapters: string[] }>({ items: [], adapters: [] });
  const [posForm, setPosForm] = useState({ provider: 'Stone', name: '', serial: '', unitId: '' });
  const [providers, setProviders] = useState<{ payment: string[]; fiscal: string[]; email: string[] } | null>(null);
  const [stats, setStats] = useState<IntegrationStats>({
    total: 0, connected: 0, disconnected: 0, paused: 0, failed: 0, pending: 0, ordersReceived: 0, ordersSent: 0, lastSync: null
  });
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try {
      const [list, unitList] = await Promise.all([api<ListResponse<Integration>>('/integrations'), api<ListResponse<Unit>>('/units')]);
      setItems(list.items); setUnits(unitList.items);
      setProviders(await api<{ payment: string[]; fiscal: string[]; email: string[] }>('/integrations/providers').catch(() => null));
      setOrigin(window.location.origin);
      const [devices, kinds] = await Promise.all([api<ListResponse<PosDevice>>('/integrations/pos').catch(() => null), api<{ items: string[]; adapters: string[] }>('/integrations/pos/providers').catch(() => null)]);
      if (devices) setPos(devices.items); 
      if (kinds) { setPosProviders(kinds); setPosForm(current => ({ ...current, provider: kinds.items.includes(current.provider) ? current.provider : kinds.items[0] ?? '', unitId: current.unitId || (storedUser().unitId ?? unitList.items[0]?.id ?? '') })); }
      const own = storedUser().unitId; setForm(current => current.unitId ? current : { ...current, unitId: own ?? unitList.items[0]?.id ?? '' });
      
      setStats({
        total: list.items.length,
        connected: list.items.filter(i => i.active).length,
        disconnected: list.items.filter(i => !i.active).length,
        paused: 0, failed: 0, pending: 0, ordersReceived: 0, ordersSent: 0,
        lastSync: list.items[0]?.lastUsedAt || null
      });
    } catch (e) { fail(e, 'Erro ao carregar integrações'); }
  }
  useAutoLoad(load);

  async function create(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    try {
      const result = await api<Integration & { key: string }>('/integrations', { method: 'POST', body: JSON.stringify({ provider: form.provider.trim().toLowerCase(), name: form.name, unitId: form.unitId }) });
      setCreated({ provider: result.provider, name: result.name, key: result.key }); setForm({ ...form, provider: '', name: '' }); await load();
    } catch (e) { fail(e, 'Erro ao criar integração'); }
  }
  async function createPos(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    try { await api('/integrations/pos', { method: 'POST', body: JSON.stringify(posForm) }); setPosForm({ ...posForm, name: '', serial: '' }); ok('Maquininha cadastrada.'); await load(); } catch (e) { fail(e, 'Erro ao cadastrar maquininha'); }
  }
  async function togglePos(device: PosDevice) {
    try { await api(`/integrations/pos/${device.id}`, { method: 'PATCH', body: JSON.stringify({ active: !device.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar maquininha'); }
  }
  async function removePos(device: PosDevice) {
    if (!window.confirm(`Excluir a maquininha ${device.name} (${device.serial})?`)) return;
    try { await api(`/integrations/pos/${device.id}`, { method: 'DELETE' }); ok('Maquininha excluída.'); await load(); } catch (e) { fail(e, 'Erro ao excluir maquininha'); }
  }
  async function toggle(item: Integration) {
    try { await api(`/integrations/${item.id}`, { method: 'PATCH', body: JSON.stringify({ active: !item.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar integração'); }
  }
  async function copy(text: string, label: string) {
    try { await navigator.clipboard.writeText(text); ok(`${label} copiado.`); } catch { setNotice({ text: 'Não foi possível copiar; selecione o texto manualmente.', kind: 'error' }); }
  }
  const inboundUrl = (provider: string) => `${origin}${API_BASE}/inbound/${provider}/orders`;
  const unitName = (id?: string | null) => units.find(unit => unit.id === id)?.name ?? '—';

  const providerRow = (label: string, hint: string, names: string[] | undefined) => <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3"><div><p className="font-semibold text-slate-900">{label}</p><p className="text-xs text-slate-500">{hint}</p></div><div className="flex flex-wrap gap-2">{names && names.length > 0 ? names.map(name => <Badge key={name} tone="green">{name}</Badge>) : <Badge tone="amber">Nenhum adaptador registrado</Badge>}</div></div>;

  return <AppShell title="RM Connect">
    <div className="min-h-screen bg-[#0a0a0b] p-4 text-slate-200 lg:p-8">
      {/* Header - Referência Visual */}
      <div className="mb-8 flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-3xl text-black shadow-lg shadow-brand-500/20">
            🔗
          </div>
          <div>
            <h1 className="text-3xl font-black tracking-tight text-white lg:text-4xl">Integrações</h1>
            <p className="text-slate-400">Conecte seu restaurante aos principais canais de vendas e parceiros.</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2">
          <div className="text-right">
            <p className="text-2xl font-black text-brand-500">RM <span className="text-white">Connect</span></p>
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Mais vendas. Mais agilidade.</p>
          </div>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="mb-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: 'Total', value: stats.total, color: 'text-white' },
          { label: 'Conectadas', value: stats.connected, color: 'text-emerald-400' },
          { label: 'Falhas', value: stats.failed, color: 'text-red-400' },
          { label: 'Pedidos Rec.', value: stats.ordersReceived, color: 'text-brand-400' },
          { label: 'Pedidos Env.', value: stats.ordersSent, color: 'text-blue-400' },
          { label: 'Última Sinc.', value: stats.lastSync ? new Date(stats.lastSync).toLocaleTimeString() : '--:--', color: 'text-slate-400' },
        ].map((stat, i) => (
          <div key={i} className="rounded-xl bg-white/5 p-3 ring-1 ring-white/10">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">{stat.label}</p>
            <p className={`mt-1 text-xl font-black ${stat.color}`}>{stat.value}</p>
          </div>
        ))}
      </div>

      <Tabs 
        label="Integrações" 
        value={tab} 
        onChange={setTab} 
        tabs={[
          { key: 'marketplaces', label: 'Marketplaces e API' }, 
          { key: 'payments', label: 'PIX e fiscal' }, 
          { key: 'pos', label: 'POS (maquininhas)' }, 
          { key: 'tef', label: 'TEF' }
        ]} 
      />

      {notice && <div className="my-4"><Notice message={notice.text} kind={notice.kind} /></div>}
      {tab === 'payments' && <section className="mt-8 rounded-3xl bg-slate-900/50 p-6 ring-1 ring-white/10 backdrop-blur-sm">
        <h2 className="text-lg font-semibold text-white">Provedores registrados neste ambiente</h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">PIX, maquininhas e emissão fiscal dependem de um adaptador certificado do provedor, com credenciais e homologação próprias.</p>
        <div className="grid gap-3">
          {providerRow('Pagamentos (PIX e cartão)', 'Cobranças online e webhooks assinados', providers?.payment)}
          {providerRow('Documentos fiscais (NFC-e/NF-e)', 'Emissão, cancelamento e consulta', providers?.fiscal)}
          {providerRow('E-mail transacional', 'Recuperação de senha e avisos', providers?.email)}
        </div>
      </section>}
      {tab === 'tef' && <div className="mt-8"><TefPanel /></div>}
      {tab === 'pos' && <section className="mt-8 rounded-3xl bg-slate-900/50 p-6 ring-1 ring-white/10 backdrop-blur-sm">
        <h2 className="text-lg font-semibold text-white">Integradora POS</h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">Cadastre as maquininhas de cada unidade. O cadastro organiza os equipamentos; cobrar pela maquininha exige o adaptador do provedor.</p>
        <form onSubmit={createPos} className="mb-6 grid gap-4 md:grid-cols-5">
          <Select label="Tipo" value={posForm.provider} onChange={e => setPosForm({ ...posForm, provider: e.target.value })}>{posProviders.items.map(name => <option key={name} value={name}>{name}</option>)}</Select>
          <Field label="Dispositivo" required value={posForm.name} onChange={e => setPosForm({ ...posForm, name: e.target.value })} />
          <Field label="Série" required value={posForm.serial} onChange={e => setPosForm({ ...posForm, serial: e.target.value })} />
          <Select label="Unidade" required value={posForm.unitId} onChange={e => setPosForm({ ...posForm, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
          <div className="flex items-end"><button className={buttonClass}>Adicionar</button></div>
        </form>
      </section>}
      {tab === 'marketplaces' && (
        <div className="mt-8 grid gap-8 lg:grid-cols-2">
          {/* Coluna Marketplaces */}
          <section className="rounded-3xl bg-slate-900/50 p-6 ring-1 ring-white/10 backdrop-blur-sm">
            <div className="mb-6 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="text-2xl">🛍️</div>
                <div>
                  <h2 className="text-xl font-bold text-white">Marketplaces</h2>
                  <p className="text-xs text-slate-400">Receba pedidos dos principais aplicativos de delivery.</p>
                </div>
              </div>
              <button className="text-xs font-bold text-brand-500 hover:underline">Ver todos →</button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <MarketplaceCard 
                name="iFood" 
                icon="🔴" 
                status={items.find(i => i.provider === 'ifood')?.active ? 'connected' : 'available'} 
                onConnect={() => {}}
              />
              <MarketplaceCard 
                name="Delivery Much" 
                icon="🔵" 
                status="available" 
                onConnect={() => {}}
              />
              <MarketplaceCard 
                name="Rappi" 
                icon="🟠" 
                status="available" 
                onConnect={() => {}}
              />
              <MarketplaceCard 
                name="99Food" 
                icon="🟡" 
                status="available" 
                onConnect={() => {}}
              />
            </div>

            <div className="mt-6 flex items-center justify-between rounded-2xl bg-black/40 p-4 ring-1 ring-white/5">
              <div className="flex items-center gap-3">
                <div className="h-2 w-2 animate-pulse rounded-full bg-emerald-500"></div>
                <p className="text-[11px] text-slate-300">Pedidos integrados automaticamente com o seu sistema.</p>
              </div>
              <button className="rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-[10px] font-bold hover:bg-white/10">
                ⚙️ Gerenciar conexões
              </button>
            </div>
          </section>

          {/* Coluna APIs */}
          <section className="rounded-3xl bg-slate-900/50 p-6 ring-1 ring-white/10 backdrop-blur-sm">
            <div className="mb-6 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="text-2xl">⚡</div>
                <div>
                  <h2 className="text-xl font-bold text-white">APIs</h2>
                  <p className="text-xs text-slate-400">Integrações técnicas e conexões externas.</p>
                </div>
              </div>
              <button className="text-xs font-bold text-brand-500 hover:underline">Ver todas →</button>
            </div>

            <div className="grid gap-4">
              <ApiCard 
                title="API de Conexão" 
                description="Configurar conexão de entrada e saída." 
                icon="🔌" 
                action="Configurar"
                onAction={() => {}}
              />
              <ApiCard 
                title="Webhooks" 
                description="Configurar URLs de notificação em tempo real." 
                icon="🔗" 
                action="Configurar"
                onAction={() => {}}
              />
              <ApiCard 
                title="Documentação" 
                description="Acessar guia técnico para desenvolvedores." 
                icon="📄" 
                action="Acessar"
                onAction={() => {}}
              />
            </div>

            <div className="mt-6 flex items-center justify-between rounded-2xl bg-black/40 p-4 ring-1 ring-white/5">
              <p className="text-[11px] text-slate-300">Gerencie chaves, tokens e consulte o histórico de requisições.</p>
              <button className="rounded-lg bg-brand-500 px-4 py-1.5 text-[10px] font-black text-black shadow-lg shadow-brand-500/20 hover:scale-105 transition-transform">
                Acessar APIs ›
              </button>
            </div>
          </section>
        </div>
      )}

    <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Nova integração</h2>
      <form onSubmit={create} className="grid gap-4 md:grid-cols-4">
        <Field label="Provedor (slug, ex.: ifood)" required pattern="[a-z0-9\-]{2,30}" title="2 a 30 caracteres: letras minúsculas, números e hífen" value={form.provider} onChange={e => setForm({ ...form, provider: e.target.value })} />
        <Field label="Nome" required minLength={2} maxLength={100} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <Select label="Unidade que recebe os pedidos" required value={form.unitId} onChange={e => setForm({ ...form, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>
        <div className="flex items-end"><button className={buttonClass}>Criar integração</button></div>
      </form></section>

    <section className={`${panelClass} mb-6`}><h2 className="mb-4 text-lg font-semibold">Integrações ({items.length})</h2><div className="grid gap-3 md:grid-cols-2">{items.map(item => <article key={item.id} className="rounded-lg border border-slate-800 p-4"><div className="flex items-start justify-between gap-3"><div><h3 className="font-semibold">{item.name} <span className="text-xs font-normal text-slate-400">({item.provider})</span> <span className={`text-xs ${item.active ? 'text-emerald-300' : 'text-red-300'}`}>{item.active ? 'ativa' : 'inativa'}</span></h3><p className="mt-1 text-sm text-slate-400">Unidade: {unitName(item.unitId)} · último uso: {formatDateTime(item.lastUsedAt)}</p><p className="mt-1 break-all text-xs text-slate-500">POST {inboundUrl(item.provider)}</p></div><button className={secondaryButtonClass} onClick={() => void toggle(item)}>{item.active ? 'Desativar' : 'Ativar'}</button></div></article>)}</div>{items.length === 0 && <p className="text-slate-400">Nenhuma integração cadastrada.</p>}</section>

    <section className={panelClass}><h2 className="mb-2 text-lg font-semibold">Como enviar pedidos</h2>
      <p className="text-sm text-slate-300">O marketplace deve chamar <code className="text-blue-300">POST {origin}{API_BASE}/inbound/&lt;provedor&gt;/orders</code> com a chave da integração. A URL precisa ser acessível pelo marketplace. Os itens são associados aos produtos pelo <strong>código do produto</strong> (campo “Código” em Produtos); códigos desconhecidos são recusados com erro 422. Os preços do catálogo prevalecem; a taxa de entrega informada é registrada no pedido. Reenvios com o mesmo <code className="text-blue-300">externalId</code> não duplicam o pedido.</p>
      <pre className="mt-3 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs text-slate-200">{example}</pre></section>
    </>}
  </AppShell>;
}

export default function IntegrationsPage() {
  return <Suspense fallback={null}><IntegrationsContent /></Suspense>;
}
