'use client';

import { useState } from 'react';
import { api, errorMessage, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Field, Notice, Select, Check, secondaryButtonClass } from '../../components/app-shell';
import { Badge, DataTable, EmptyState, PageHeader, Toggle } from '../../components/ui';
import { ActiveBadge, deleteMessage, FormCard, SearchBar } from '../../components/registry-ui';
import { paymentEquivalentLabels, type DeleteResult, type PaymentEquivalent, type PaymentMethodConfig } from '../../lib/types-registry';
import { isValidPixKey } from '../../lib/settings-helpers';
import { methodHint } from '../../lib/storefront/payment';

const emptyForm = { name: '', equivalent: 'OTHER' as PaymentEquivalent, active: true, showLocal: true, showStore: true, showApp: true, allowChange: false, requireDocument: false, sortOrder: '0', storeDelivery: true, storePickup: true, storeNote: '', pixKey: '' };

// How the method will look under its name in the digital menu: the same text rule the checkout uses.
function StorePreview({ form }: { form: typeof emptyForm }) {
  const payOnline = form.equivalent === 'PIX' && form.pixKey.trim() !== '' && isValidPixKey(form.pixKey);
  const hint = methodHint({ equivalent: form.equivalent, note: form.storeNote, payOnline }, form.storeDelivery || !form.storePickup);
  return <div aria-label="Prévia no cardápio digital" className="rounded-xl border border-amber-500/40 bg-neutral-950 p-3 text-white">
    <p className="text-[11px] font-bold uppercase tracking-wider text-amber-300">Prévia na loja virtual</p>
    {!form.showStore ? <p className="mt-2 text-sm text-neutral-400">Esta forma não aparece na loja virtual.</p>
      : <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-amber-400/40 bg-white/5 px-3 py-2">
        <div className="min-w-0"><b className="block truncate">{form.name.trim() || 'Nome da forma'}</b><small className="block text-neutral-300">{hint}{form.requireDocument ? ' · pede CPF' : ''}</small></div>
        <span className="shrink-0 text-xs text-amber-300">{form.storeDelivery && form.storePickup ? 'Entrega e retirada' : form.storeDelivery ? 'Só entrega' : form.storePickup ? 'Só retirada' : 'Nenhum atendimento'}</span>
      </div>}
  </div>;
}

export default function PaymentMethodsPage() {
  const [items, setItems] = useState<PaymentMethodConfig[]>([]);
  const [q, setQ] = useState(''); const [active, setActive] = useState('');
  const [editing, setEditing] = useState<PaymentMethodConfig | 'new' | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load(next: { q?: string; active?: string } = {}) {
    const params = new URLSearchParams();
    const query = (next.q ?? q).trim(); const status = next.active ?? active;
    if (query) params.set('q', query);
    if (status) params.set('active', status);
    try { setItems((await api<ListResponse<PaymentMethodConfig>>(`/payment-methods?${params}`)).items); } catch (e) { fail(e, 'Erro ao carregar formas de pagamento'); } finally { setLoaded(true); }
  }
  useAutoLoad(() => load());

  function open(method: PaymentMethodConfig | 'new') {
    setNotice(null); setEditing(method);
    setForm(method === 'new' ? emptyForm : { name: method.name, equivalent: method.equivalent, active: method.active, showLocal: method.showLocal, showStore: method.showStore, showApp: method.showApp, allowChange: method.allowChange, requireDocument: method.requireDocument, sortOrder: String(method.sortOrder), storeDelivery: method.storeDelivery, storePickup: method.storePickup, storeNote: method.storeNote ?? '', pixKey: method.pixKey ?? '' });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    if (form.equivalent === 'PIX' && !isValidPixKey(form.pixKey)) { setNotice({ text: 'Chave Pix inválida. Use CPF, CNPJ, e-mail, telefone com +55 e DDD ou chave aleatória.', kind: 'error' }); return; }
    setSaving(true);
    // The key only exists on a method equivalent to PIX; an empty message or key means "none".
    const body = JSON.stringify({ ...form, sortOrder: Number(form.sortOrder) || 0, storeNote: form.storeNote.trim() || null, pixKey: form.equivalent === 'PIX' ? form.pixKey.trim() || null : null });
    try {
      if (editing === 'new') await api('/payment-methods', { method: 'POST', body }); else await api(`/payment-methods/${editing!.id}`, { method: 'PATCH', body });
      ok('Forma de pagamento salva.'); setEditing(null); await load();
    } catch (e) { fail(e, 'Erro ao salvar forma de pagamento'); } finally { setSaving(false); }
  }
  async function toggle(method: PaymentMethodConfig) {
    try { await api(`/payment-methods/${method.id}`, { method: 'PATCH', body: JSON.stringify({ active: !method.active }) }); await load(); } catch (e) { fail(e, 'Erro ao atualizar forma de pagamento'); }
  }
  async function remove(method: PaymentMethodConfig) {
    if (!window.confirm(`Excluir a forma de pagamento ${method.name}? Pagamentos já registrados não são afetados.`)) return;
    try { ok(deleteMessage(await api<DeleteResult>(`/payment-methods/${method.id}`, { method: 'DELETE' }), 'Forma de pagamento')); await load(); } catch (e) { fail(e, 'Erro ao excluir forma de pagamento'); }
  }
  async function createDefaults() {
    try { const result = await api<{ created: number }>('/payment-methods/defaults', { method: 'POST' }); ok(`${result.created} forma(s) padrão cadastrada(s).`); await load(); } catch (e) { fail(e, 'Erro ao cadastrar formas padrão'); }
  }

  return <AppShell title="Formas de pagamento">
    <PageHeader title="Formas de pagamento" subtitle="Defina os nomes exibidos no caixa, no PDV, na loja virtual e no app. A forma equivalente indica como o pagamento é registrado; em Cardápio digital você escolhe o que o cliente vê e a chave Pix." actions={<button className={buttonClass} onClick={() => open('new')}>Adicionar</button>} />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    {editing && <FormCard title={editing === 'new' ? 'Nova forma de pagamento' : 'Editar forma de pagamento'} onSubmit={save} onCancel={() => setEditing(null)} saving={saving}>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label="Nome" required minLength={2} maxLength={60} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
        <Select label="Forma equivalente" value={form.equivalent} onChange={e => setForm({ ...form, equivalent: e.target.value as PaymentEquivalent })}>{Object.entries(paymentEquivalentLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select>
        <Field label="Ordem de exibição" type="number" min="0" max="9999" step="1" value={form.sortOrder} onChange={e => setForm({ ...form, sortOrder: e.target.value })} />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <Toggle label="Ativo" checked={form.active} onChange={value => setForm({ ...form, active: value })} />
        <Toggle label="Mostrar no atendimento local" hint="Caixa, PDV, mesas e comandas." checked={form.showLocal} onChange={value => setForm({ ...form, showLocal: value })} />
        <Toggle label="Mostrar no app" checked={form.showApp} onChange={value => setForm({ ...form, showApp: value })} />
      </div>
      <div className="flex flex-wrap gap-6">
        <Check label="Permitir troco" checked={form.allowChange} onChange={e => setForm({ ...form, allowChange: e.target.checked })} />
        <Check label="Obrigar CPF/CNPJ" checked={form.requireDocument} onChange={e => setForm({ ...form, requireDocument: e.target.checked })} />
      </div>
      <fieldset className="grid gap-4 rounded-xl border border-slate-200 p-4">
        <legend className="px-2 text-sm font-bold uppercase tracking-wider text-slate-600">Cardápio digital (loja virtual)</legend>
        <p className="text-xs text-slate-500">O que o cliente vê ao escolher como pagar na loja virtual, no QR Code da mesa e no WhatsApp. É a mesma forma do Caixa e do PDV: o pedido guarda a escolha do cliente (e o troco) e o pagamento recebido entra nos pagamentos do sistema.</p>
        <Toggle label="Mostrar na loja" hint="Cardápio online / loja virtual." checked={form.showStore} onChange={value => setForm({ ...form, showStore: value })} />
        <div className="flex flex-wrap gap-6">
          <Check label="Oferecer na entrega" disabled={!form.showStore} checked={form.storeDelivery} onChange={e => setForm({ ...form, storeDelivery: e.target.checked })} />
          <Check label="Oferecer na retirada" disabled={!form.showStore} checked={form.storePickup} onChange={e => setForm({ ...form, storePickup: e.target.checked })} />
        </div>
        {form.equivalent === 'PIX' && <div>
          <Field label="Chave Pix da loja" maxLength={77} placeholder="CPF, CNPJ, e-mail, +55 (DDD) telefone ou chave aleatória" value={form.pixKey} aria-invalid={!isValidPixKey(form.pixKey)} onChange={e => setForm({ ...form, pixKey: e.target.value })} />
          <p className="mt-1 text-xs text-slate-500">Opcional. Com a chave, quem escolhe esta forma na loja recebe o QR Code e o “copia e cola” com o valor do pedido; o dinheiro cai direto na conta do restaurante, que confere no banco e registra o recebimento no Caixa. Sem a chave, o Pix é apenas informado e pago na entrega ou retirada.</p>
        </div>}
        <Field label="Mensagem ao cliente (opcional)" maxLength={200} placeholder="Ex.: Levamos a maquininha · aceitamos todas as bandeiras" value={form.storeNote} onChange={e => setForm({ ...form, storeNote: e.target.value })} />
        <StorePreview form={form} />
      </fieldset>
    </FormCard>}
    <SearchBar q={q} onQ={setQ} active={active} onActive={value => { setActive(value); void load({ active: value }); }} onSubmit={() => void load()} placeholder="Nome da forma de pagamento" />
    {loaded && items.length === 0 ? <EmptyState icon="💳" title="Não há registros" hint="Sem cadastro, o sistema usa as formas padrão (Dinheiro, PIX, cartões, Vale e Outro) no Caixa, no PDV e na loja virtual. Cadastre-as para personalizar nomes, visibilidade, o que aparece no cardápio digital e a chave Pix." action={<button className={buttonClass} onClick={() => void createDefaults()}>Cadastrar formas padrão</button>} /> :
      <DataTable columns={[{ label: 'Nome' }, { label: 'Equivalente' }, { label: 'Exibição' }, { label: 'Opções' }, { label: 'Situação' }, { label: 'Ações', className: 'text-right' }]} footer={`${items.length} registro(s)`}>
        {items.map(method => <tr key={method.id}>
          <td className="font-medium text-slate-900">{method.name}</td><td>{paymentEquivalentLabels[method.equivalent]}</td>
          <td><div className="flex flex-wrap gap-1">{method.showLocal && <Badge tone="blue">Local</Badge>}{method.showStore && <Badge tone="blue">Loja</Badge>}{method.showStore && method.storeDelivery && !method.storePickup && <Badge tone="gold">só entrega</Badge>}{method.showStore && !method.storeDelivery && method.storePickup && <Badge tone="gold">só retirada</Badge>}{method.showApp && <Badge tone="blue">App</Badge>}{!method.showLocal && !method.showStore && !method.showApp && '—'}</div></td>
          <td><div className="flex flex-wrap gap-1">{method.allowChange && <Badge tone="gold">Troco</Badge>}{method.requireDocument && <Badge tone="amber">CPF/CNPJ</Badge>}{method.pixKey && <Badge tone="gold">Pix copia e cola</Badge>}{!method.allowChange && !method.requireDocument && !method.pixKey && '—'}</div></td>
          <td><ActiveBadge active={method.active} /></td>
          <td><div className="flex flex-wrap justify-end gap-2"><button className={secondaryButtonClass} onClick={() => open(method)}>Editar</button><button className={secondaryButtonClass} onClick={() => void toggle(method)}>{method.active ? 'Desativar' : 'Ativar'}</button><button className={secondaryButtonClass} onClick={() => void remove(method)}>Excluir</button></div></td>
        </tr>)}
      </DataTable>}
  </AppShell>;
}
