'use client';

import QRCode from 'qrcode';
import Link from '../../components/nav-link';
import { useEffect, useState } from 'react';
import { api, errorMessage, ListResponse, publicApi, RestaurantTable, storedUser, Unit } from '../../lib/api';
import type { StoreData } from '../../lib/types-store';
import { storeImageUrl } from '../../lib/storefront/urls';
import { useAutoLoad } from '../../lib/use-auto-load';
import { AppShell, buttonClass, Check, Field, Notice, panelClass, secondaryButtonClass, Select } from '../../components/app-shell';
import { TableQrCard, type QrCardBrand, type QrCardData } from '../../components/tables/qr-card';
import { TableRequestsPanel } from '../../components/tables/requests';

const emptyForm = { label: '', seats: '4', unitId: '', active: true };
const qrImage = (url: string) => QRCode.toDataURL(url, { width: 480, margin: 1, errorCorrectionLevel: 'M' });

export default function TablesPage() {
  const [tables, setTables] = useState<RestaurantTable[]>([]); const [units, setUnits] = useState<Unit[]>([]); const [userUnitId, setUserUnitId] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm); const [editingId, setEditingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [qr, setQr] = useState<{ table: RestaurantTable; card: QrCardData } | null>(null);
  const [sheet, setSheet] = useState<QrCardData[] | null>(null);
  const [light, setLight] = useState(false);
  const [brand, setBrand] = useState<QrCardBrand>({ name: '', tagline: '', logoUrl: null, color: null });
  const ok = (text: string) => setNotice({ text, kind: 'success' });
  const fail = (e: unknown, fallback: string) => setNotice({ text: errorMessage(e, fallback), kind: 'error' });

  async function load() {
    try {
      const [list, unitList] = await Promise.all([api<ListResponse<RestaurantTable>>('/tables'), api<ListResponse<Unit>>('/units')]);
      setTables(list.items); setUnits(unitList.items); setUserUnitId(storedUser().unitId ?? null);
      setForm(current => current.unitId || !unitList.items[0] ? current : { ...current, unitId: unitList.items[0].id });
    } catch (e) { fail(e, 'Erro ao carregar mesas'); }
  }
  useAutoLoad(load);

  // The card wears the store's own identity (logo, name, colour); without a public store it still prints with the restaurant name.
  async function loadBrand() {
    try {
      const me = await api<{ user: { tenant?: { name?: string; slug?: string } | null } }>('/auth/me');
      const slug = me.user.tenant?.slug ?? '';
      const store = slug ? await publicApi<StoreData>(`/public/store/${encodeURIComponent(slug)}`).catch(() => null) : null;
      setBrand({ name: store?.restaurant.name ?? me.user.tenant?.name ?? '', tagline: store?.restaurant.tagline ?? '', logoUrl: store ? storeImageUrl(slug, 'LOGO', store.restaurant.logoVersion) : null, color: store?.brandColor ?? null });
    } catch { /* the card still prints with the table number and the QR Code */ }
  }
  useAutoLoad(loadBrand);

  // Printing all cards: the sheet renders first, then the browser's print dialog opens on it.
  useEffect(() => {
    if (!sheet) return undefined;
    const timer = setTimeout(() => window.print(), 400);
    return () => clearTimeout(timer);
  }, [sheet]);

  const cardFor = async (table: RestaurantTable): Promise<QrCardData> => {
    const url = `${window.location.origin}/m/${table.qrToken}`;
    return { label: table.label, url, image: await qrImage(url) };
  };
  async function showQr(table: RestaurantTable) {
    try { setSheet(null); setQr({ table, card: await cardFor(table) }); } catch (e) { fail(e, 'Erro ao gerar QR Code'); }
  }
  async function printAll() {
    const active = tables.filter(table => table.active);
    if (active.length === 0) { setNotice({ text: 'Não há mesas ativas para imprimir.', kind: 'error' }); return; }
    try { setQr(null); setSheet(await Promise.all(active.map(cardFor))); } catch (e) { fail(e, 'Erro ao gerar os QR Codes'); }
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); setNotice(null);
    const seats = Number(form.seats);
    try {
      if (editingId) await api(`/tables/${editingId}`, { method: 'PATCH', body: JSON.stringify({ label: form.label, seats, active: form.active }) });
      else await api('/tables', { method: 'POST', body: JSON.stringify({ label: form.label, seats, ...(userUnitId ? {} : { unitId: form.unitId }) }) });
      ok(editingId ? 'Mesa atualizada.' : 'Mesa cadastrada.'); setEditingId(null); setForm({ ...emptyForm, unitId: form.unitId }); await load();
    } catch (e) { fail(e, 'Erro ao salvar mesa'); }
  }
  async function rotate(table: RestaurantTable) {
    if (!window.confirm(`Girar o QR Code da mesa ${table.label}? O QR Code impresso atual deixará de funcionar.`)) return;
    try { const updated = await api<RestaurantTable>(`/tables/${table.id}/rotate-qr`, { method: 'POST' }); ok(`QR Code da mesa ${table.label} renovado. Imprima o novo código.`); setSheet(null); await load(); if (qr?.table.id === table.id) await showQr(updated); } catch (e) { fail(e, 'Erro ao girar QR Code'); }
  }
  const unitName = (id: string) => units.find(unit => unit.id === id)?.name ?? '';

  return <AppShell title="Mesas e QR Code">
    <TableRequestsPanel />
    <div className="print:hidden">{notice && <Notice message={notice.text} kind={notice.kind} />}</div>
    <section className={`${panelClass} mb-6 print:hidden`}><h2 className="mb-4 text-lg font-semibold">{editingId ? 'Editar mesa' : 'Nova mesa'}</h2>
      <form onSubmit={save} className="grid gap-4 md:grid-cols-4">
        <Field label="Identificação" required maxLength={30} value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} />
        <Field label="Lugares" type="number" min="1" max="100" required value={form.seats} onChange={e => setForm({ ...form, seats: e.target.value })} />
        {!userUnitId && !editingId && <Select label="Unidade" required value={form.unitId} onChange={e => setForm({ ...form, unitId: e.target.value })}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</Select>}
        {editingId && <div className="flex items-end"><Check label="Mesa ativa" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} /></div>}
        <div className="flex items-end gap-2"><button className={buttonClass}>{editingId ? 'Salvar' : 'Adicionar mesa'}</button>{editingId && <button type="button" className={secondaryButtonClass} onClick={() => { setEditingId(null); setForm({ ...emptyForm, unitId: form.unitId }); }}>Cancelar</button>}</div>
      </form></section>

    {qr && <section className={`${panelClass} mb-6 flex flex-col items-center gap-4 print:m-0 print:border-0 print:bg-white print:bg-none print:p-0`}>
      <div className="w-full max-w-[340px] print:max-w-[11cm]"><TableQrCard brand={brand} card={qr.card} light={light} /></div>
      <div className="flex flex-wrap items-center justify-center gap-2 print:hidden">
        <button className={buttonClass} onClick={() => window.print()}>Imprimir cartão</button>
        <button className={secondaryButtonClass} onClick={() => setQr(null)}>Fechar</button>
        <Check label="Fundo branco (gasta menos tinta)" checked={light} onChange={e => setLight(e.target.checked)} />
      </div>
    </section>}

    {sheet && <section className="mb-6 print:m-0" aria-label="Cartões das mesas">
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <button className={buttonClass} onClick={() => window.print()}>Imprimir novamente</button>
        <button className={secondaryButtonClass} onClick={() => setSheet(null)}>Fechar</button>
        <Check label="Fundo branco (gasta menos tinta)" checked={light} onChange={e => setLight(e.target.checked)} />
        <span className="text-sm text-slate-500">{sheet.length} {sheet.length === 1 ? 'cartão' : 'cartões'} — um por mesa ativa.</span>
      </div>
      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3 print:grid-cols-2 print:gap-4">{sheet.map(card => <div key={card.url} className="mx-auto w-full max-w-[340px] print:break-inside-avoid"><TableQrCard brand={brand} card={card} light={light} /></div>)}</div>
    </section>}

    <section className={`${panelClass} print:hidden`}><div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Mesas ({tables.length})</h2>{tables.some(table => table.active) && <button className={secondaryButtonClass} onClick={() => void printAll()}>Imprimir QR de todas as mesas</button>}</div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{tables.map(table => <article key={table.id} className="rounded-2xl border border-slate-200 bg-gradient-to-br from-white to-brand-50 p-4"><div className="flex items-start justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wider text-brand-700">Atendimento</p><h3 className="mt-1 text-lg font-bold">Mesa {table.label}</h3></div><span className={`rounded-full px-2.5 py-1 text-xs font-medium ${table.active ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}`}>{table.active ? 'Ativa' : 'Inativa'}</span></div><p className="mt-1 text-sm text-slate-500">{table.seats} lugares{units.length > 1 && unitName(table.unitId) ? ` · ${unitName(table.unitId)}` : ''}</p><div className="mt-4 flex flex-wrap gap-2">{table.active && <Link href={`/orders?tableId=${encodeURIComponent(table.id)}`} className={buttonClass}>Abrir pedido</Link>}<button className={secondaryButtonClass} onClick={() => void showQr(table)}>Ver QR Code</button><button className={secondaryButtonClass} onClick={() => { setEditingId(table.id); setForm({ label: table.label, seats: String(table.seats), unitId: table.unitId, active: table.active }); }}>Editar</button><button className={secondaryButtonClass} onClick={() => void rotate(table)}>Girar QR</button></div></article>)}</div>{tables.length === 0 && <p className="text-slate-400">Nenhuma mesa cadastrada.</p>}</section>
  </AppShell>;
}
