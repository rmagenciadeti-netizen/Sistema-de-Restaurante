'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from './nav-link';
import { api } from '../lib/api';
import { useCan } from '../lib/use-access';
import { ALERT_SOUND_KEYS, ALERT_SOUND_LABELS, loadAlertSoundPrefs, onAlertSoundsUnlock, playAlertSound, saveAlertSoundPrefs, testAlertSound, unlockAlertSounds, type AlertSoundKey, type AlertSoundPrefs } from '../lib/alert-sounds';

type WaiterCall = { id: string; type: 'WAITER' | 'BILL'; table: string; note: string | null; createdAt: string; waitingMinutes: number };
type PendingOrder = { id: string; code: string; number: number | null; channel: string; tableLabel: string | null; customerName: string | null; total: number; createdAt: string; address: string | null; items: { name: string; quantity: number; notes: string | null }[] };
type HumanHandoff = { id: string; name: string | null; phone: string | null; unread: number; waitingMinutes: number; lastMessageAt: string; lastMessage: string | null };
type PrintFailure = { id: string; orderId: string | null; orderRef: string | null; error: string | null; attempts: number; printer: string | null; sector: string | null; createdAt: string };
type PrintedJob = { id: string; orderId: string | null; orderRef: string | null; printer: string | null; sector: string | null; printedAt: string | null };
type StockAlert = { id: string; name: string; measureUnit: string; stockQuantity: number; stockMin: number | null; kind: 'OUT_OF_STOCK' | 'LOW_STOCK' };
type Feed = { serverTime: string; waiterCalls: WaiterCall[]; pendingOrders: PendingOrder[]; humanHandoffs: HumanHandoff[]; printFailures: PrintFailure[]; printedSince: PrintedJob[]; stockAlerts?: StockAlert[] };
type Toast = { key: string; kind: AlertSoundKey; title: string; body: string; href: string };

const SEEN_KEY = 'rm.alert-seen.v1';
const seen = new Set<string>();
try { for (const id of JSON.parse(sessionStorage.getItem(SEEN_KEY) ?? '[]') as string[]) seen.add(id); } catch { /* first visit */ }
const markSeen = (ids: string[]) => {
  for (const id of ids) seen.add(id);
  try { sessionStorage.setItem(SEEN_KEY, JSON.stringify(Array.from(seen).slice(-400))); } catch { /* session only */ }
};

const orderRef = (order: { number: number | null; code: string }) => (order.number ? `#${order.number}` : order.code);
const itemNames = (order: PendingOrder) => order.items.map(item => `${item.quantity}x ${item.name}`).join(', ').slice(0, 120);

// Central Global de Atendimento e Alertas — mounted on the authenticated layout (app-shell), so waiter calls, human-handoff requests, orders waiting
// for acceptance and printing events reach the staff on ANY screen, with a distinct sound per event. Polling stays light (one indexed feed call) and
// survives reloads: pending alerts keep coming back until they are resolved on the server.
export function AlertCenter() {
  const can = useCan();
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failed, setFailed] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [prefs, setPrefs] = useState<AlertSoundPrefs>(() => loadAlertSoundPrefs());
  const [soundReady, setSoundReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const cursor = useRef<string | null>(null);
  const first = useRef(true);
  const lastUrgent = useRef(0);
  const prefsRef = useRef(prefs);
  useEffect(() => { prefsRef.current = prefs; }, [prefs]);

  // Sounds need one real user interaction in the browser; every click/keypress on any screen arms the context.
  useEffect(() => {
    const arm = () => unlockAlertSounds();
    window.addEventListener('pointerdown', arm, { passive: true });
    window.addEventListener('keydown', arm);
    const off = onAlertSoundsUnlock(setSoundReady);
    return () => { window.removeEventListener('pointerdown', arm); window.removeEventListener('keydown', arm); off(); };
  }, []);

  const announce = useCallback((next: Feed) => {
    const groups: { kind: AlertSoundKey; ids: string[]; toasts: Toast[] }[] = [
      { kind: 'waiterCall', ids: next.waiterCalls.map(item => item.id), toasts: next.waiterCalls.filter(item => !seen.has(item.id)).map(item => ({ key: `waiter:${item.id}`, kind: 'waiterCall' as const, title: `${item.type === 'BILL' ? 'Conta pedida' : 'Garçom solicitado'} — mesa ${item.table}`, body: item.note ? `“${item.note}”` : 'Cliente solicitou atendimento.', href: '/tables' })) },
      { kind: 'humanHandoff', ids: next.humanHandoffs.map(item => item.id), toasts: next.humanHandoffs.filter(item => !seen.has(item.id)).map(item => ({ key: `handoff:${item.id}`, kind: 'humanHandoff' as const, title: `${item.name ?? item.phone ?? 'Cliente'} pediu atendente`, body: item.lastMessage ? `WhatsApp: “${item.lastMessage}”` : 'Cliente deseja falar com uma pessoa.', href: '/whatsapp?tab=conversations' })) },
      { kind: 'newOrder', ids: next.pendingOrders.map(item => item.id), toasts: next.pendingOrders.filter(item => !seen.has(item.id)).map(item => ({ key: `pending:${item.id}`, kind: 'newOrder' as const, title: `Novo pedido ${orderRef(item)} aguardando aceite`, body: `${item.customerName ?? 'Cliente'} — ${itemNames(item)}`, href: '/monitor' })) },
      { kind: 'printFailure', ids: next.printFailures.map(item => item.id), toasts: next.printFailures.filter(item => !seen.has(item.id)).map(item => ({ key: `printfail:${item.id}`, kind: 'printFailure' as const, title: `Falha de impressão${item.orderRef ? ` — pedido ${item.orderRef}` : ''}`, body: [item.printer, item.sector].filter(Boolean).join(' · ') || (item.error ?? 'Verifique a fila de impressão.'), href: '/comandas' })) },
    ];
    for (const group of groups) {
      const freshIds = group.ids.filter(id => !seen.has(id));
      if (freshIds.length === 0) continue;
      markSeen(freshIds);
      if (group.toasts.length) setToasts(current => [...group.toasts, ...current].slice(0, 4));
      // One sound per event kind per poll; the visual alert always fires.
      playAlertSound(group.kind, prefsRef.current);
    }
    // Som 2 only when the service really confirmed the print (PRINTED), never on a mere queue attempt.
    const printedIds = next.printedSince.map(item => item.id).filter(id => !seen.has(id));
    if (printedIds.length) { markSeen(printedIds); playAlertSound('printDone', prefsRef.current); }
  }, []);

  const load = useCallback(async () => {
    try {
      const next = await api<Feed>(`/alerts/feed${cursor.current ? `?since=${encodeURIComponent(cursor.current)}` : ''}`);
      cursor.current = next.serverTime;
      setFailed(false);
      setFeed(next);
      if (first.current) { first.current = false; markSeen([...next.waiterCalls, ...next.humanHandoffs, ...next.pendingOrders, ...next.printFailures].map(item => item.id)); }
      else announce(next);
    } catch { setFailed(true); }
  }, [announce]);

  // Optimized polling: paused while the tab is hidden (one catch-up refresh when it comes back), like the rest of the app.
  useEffect(() => {
    void load();
    let missed = false;
    const id = setInterval(() => { if (document.hidden) { missed = true; return; } void load(); }, 10_000);
    const onVisible = () => { if (!document.hidden && missed) { missed = false; void load(); } };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', onVisible); };
  }, [load]);

  // Urgent calls may repeat while pending (configurable), so nobody misses a table waiting with the sound off on its first ring.
  const waiterPending = feed?.waiterCalls.length ?? 0;
  const handoffPending = feed?.humanHandoffs.length ?? 0;
  useEffect(() => {
    if (!prefs.repeatUrgent || (waiterPending === 0 && handoffPending === 0)) return;
    const id = setInterval(() => {
      if (document.hidden || Date.now() - lastUrgent.current < 25_000) return;
      const kind: AlertSoundKey = waiterPending > 0 ? 'waiterCall' : 'humanHandoff';
      if (playAlertSound(kind, prefsRef.current)) lastUrgent.current = Date.now();
    }, 30_000);
    return () => clearInterval(id);
  }, [prefs.repeatUrgent, waiterPending, handoffPending]);

  async function finishWaiterCall(item: WaiterCall) {
    try { await api(`/table-requests/${item.id}/done`, { method: 'POST' }); await load(); } catch { /* the alert stays pending; retried on the next poll */ }
  }
  async function retryPrint(item: PrintFailure) {
    try { await api(`/printing/jobs/${item.id}/retry`, { method: 'POST' }); await load(); } catch { /* without permission or already retried: the queue screen explains */ }
  }
  function dismiss(key: string) { setToasts(current => current.filter(item => item.key !== key)); }
  function updatePrefs(change: Partial<AlertSoundPrefs>) { setPrefs(current => { const next = { ...current, ...change }; saveAlertSoundPrefs(next); return next; }); }

  const total = waiterPending + handoffPending + (feed?.pendingOrders.length ?? 0) + (feed?.printFailures.length ?? 0) + (feed?.stockAlerts?.length ?? 0);

  return <>
    <div className="pointer-events-none fixed right-3 top-20 z-[60] flex w-[min(92vw,360px)] flex-col gap-2 print:hidden">
      {toasts.map(toast => <div key={toast.key} className="pointer-events-auto rounded-xl border border-brand-500/50 rm-chrome p-3 text-sm text-white shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold text-brand-300">{toast.title}</p>
            <p className="mt-0.5 text-xs text-neutral-200">{toast.body}</p>
          </div>
          <button type="button" aria-label="Fechar aviso" className="shrink-0 rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" onClick={() => dismiss(toast.key)}>✕</button>
        </div>
        <div className="mt-2 flex gap-2">
          <Link href={toast.href} onClick={() => dismiss(toast.key)} className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950">Abrir</Link>
          <button type="button" className="rounded-lg border border-white/15 px-3 py-1 text-xs text-neutral-200 hover:bg-white/10" onClick={() => dismiss(toast.key)}>Ok</button>
        </div>
      </div>)}
    </div>
    <div className="fixed bottom-3 right-3 z-[60] hidden print:hidden md:block">
      {(panelOpen || settingsOpen) && <div className="mb-2 w-[min(94vw,420px)] overflow-hidden rounded-2xl border border-brand-500/50 rm-chrome text-sm text-white shadow-2xl">
        {settingsOpen ? <div className="p-4">
          <div className="flex items-center justify-between"><strong className="text-brand-300">Sons dos alertas</strong><button type="button" aria-label="Fechar sons" className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" onClick={() => setSettingsOpen(false)}>✕</button></div>
          {!soundReady && <p className="mt-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">O navegador bloqueia o áudio até a primeira interação: clique em qualquer lugar da tela (ou use “Testar”) para liberar o som.</p>}
          <ul className="mt-3 space-y-3">
            {ALERT_SOUND_KEYS.map(key => <li key={key} className="rounded-xl border border-white/10 bg-black/20 p-3">
              <label className="flex items-center gap-2 text-xs font-semibold"><input type="checkbox" className="h-4 w-4 accent-brand-500" checked={prefs.enabled[key]} onChange={event => updatePrefs({ enabled: { ...prefs.enabled, [key]: event.target.checked } })} />{ALERT_SOUND_LABELS[key]}</label>
              <div className="mt-2 flex items-center gap-2">
                <input type="range" min={0} max={1} step={0.05} value={prefs.volume[key]} aria-label={`Volume de ${ALERT_SOUND_LABELS[key]}`} className="h-1 flex-1 accent-brand-500" onChange={event => updatePrefs({ volume: { ...prefs.volume, [key]: Number(event.target.value) } })} />
                <button type="button" className="rounded-lg border border-white/15 px-2 py-0.5 text-[11px] text-neutral-200 hover:bg-white/10" onClick={() => void testAlertSound(key, prefs)}>Testar</button>
              </div>
            </li>)}
          </ul>
          <label className="mt-3 flex items-center gap-2 text-xs"><input type="checkbox" className="h-4 w-4 accent-brand-500" checked={prefs.repeatUrgent} onChange={event => updatePrefs({ repeatUrgent: event.target.checked })} />Repetir som de garçom/atendente a cada 30 s enquanto houver chamada pendente</label>
          <p className="mt-2 text-[11px] text-neutral-400">Preferências ficam neste dispositivo. O som não substitui o aviso visual: com o navegador minimizado ou o áudio bloqueado, o alerta continua aparecendo aqui.</p>
        </div> : <div className="max-h-[60vh] overflow-y-auto p-4">
          <div className="flex items-center justify-between"><strong className="text-brand-300">Central de alertas</strong><span className="flex gap-1"><button type="button" aria-label="Configurar sons" className="rounded p-1 hover:bg-white/10" onClick={() => setSettingsOpen(true)}>🔊</button><button type="button" aria-label="Fechar central" className="rounded p-1 text-neutral-400 hover:bg-white/10 hover:text-white" onClick={() => setPanelOpen(false)}>✕</button></span></div>
          {failed && <p role="status" className="mt-2 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">Sem conexão com o feed de alertas. Reconectando automaticamente — alertas pendentes aparecem ao voltar.</p>}
          <ul className="mt-3 space-y-3">
            {(feed?.waiterCalls ?? []).map(item => <li key={item.id} className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3">
              <p className="text-xs font-bold text-amber-200">🔔 {item.type === 'BILL' ? 'Conta pedida' : 'Garçom solicitado'} — mesa {item.table}</p>
              <p className="mt-0.5 text-xs text-neutral-200">{item.note ? `“${item.note}” · ` : ''}aguardando há {item.waitingMinutes} min</p>
              <div className="mt-2 flex flex-wrap gap-2">{can('table-requests:finalize') && <button type="button" className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950" onClick={() => void finishWaiterCall(item)}>Marcar atendido</button>}<Link href="/tables" className="rounded-lg border border-white/15 px-3 py-1 text-xs hover:bg-white/10">Abrir mesas</Link></div>
            </li>)}
            {(feed?.humanHandoffs ?? []).map(item => <li key={item.id} className="rounded-xl border border-sky-400/40 bg-sky-500/10 p-3">
              <p className="text-xs font-bold text-sky-200">💬 {item.name ?? item.phone ?? 'Cliente'} pediu atendente (WhatsApp)</p>
              <p className="mt-0.5 text-xs text-neutral-200">{item.lastMessage ? `“${item.lastMessage}” · ` : ''}aguardando há {item.waitingMinutes} min{item.unread ? ` · ${item.unread} nova(s)` : ''}</p>
              <div className="mt-2"><Link href="/whatsapp?tab=conversations" className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950">Abrir conversas</Link></div>
            </li>)}
            {(feed?.pendingOrders ?? []).map(item => <li key={item.id} className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 p-3">
              <p className="text-xs font-bold text-emerald-200">🧾 Pedido {orderRef(item)} aguardando aceite</p>
              <p className="mt-0.5 text-xs text-neutral-200">{item.customerName ?? 'Cliente'} — {itemNames(item)} · {item.tableLabel ? `mesa ${item.tableLabel}` : item.channel === 'DELIVERY' ? 'entrega' : 'retirada'}</p>
              <div className="mt-2"><Link href="/monitor" className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950">Abrir monitor</Link></div>
            </li>)}
            {(feed?.printFailures ?? []).map(item => <li key={item.id} className="rounded-xl border border-red-400/40 bg-red-500/10 p-3">
              <p className="text-xs font-bold text-red-200">⚠️ Falha de impressão{item.orderRef ? ` — pedido ${item.orderRef}` : ''}</p>
              <p className="mt-0.5 text-xs text-neutral-200">{[item.printer, item.sector].filter(Boolean).join(' · ') || 'setor não identificado'}{item.error ? ` — ${item.error}` : ''}</p>
              <div className="mt-2 flex flex-wrap gap-2">{can('printing.jobs:edit') && <button type="button" className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950" onClick={() => void retryPrint(item)}>Tentar novamente</button>}<Link href="/comandas" className="rounded-lg border border-white/15 px-3 py-1 text-xs hover:bg-white/10">Abrir fila</Link></div>
            </li>)}
            {(feed?.stockAlerts ?? []).map(item => <li key={`stock:${item.id}`} className={`rounded-xl border p-3 ${item.kind === 'OUT_OF_STOCK' ? 'border-red-400/40 bg-red-500/10' : 'border-amber-400/40 bg-amber-500/10'}`}>
              <p className={`text-xs font-bold ${item.kind === 'OUT_OF_STOCK' ? 'text-red-200' : 'text-amber-200'}`}>📦 {item.kind === 'OUT_OF_STOCK' ? 'Produto sem estoque' : 'Estoque baixo'} — {item.name}</p>
              <p className="mt-0.5 text-xs text-neutral-200">Saldo central: {item.stockQuantity} {item.measureUnit}{item.stockMin != null ? ` (mínimo ${item.stockMin})` : ''}.{item.kind === 'OUT_OF_STOCK' ? ' Indisponível nos canais até entrada de estoque.' : ''}</p>
              <div className="mt-2"><Link href={`/products?edit=${item.id}`} className="rm-btn-gold rounded-lg px-3 py-1 text-xs font-semibold text-neutral-950">Abrir produto</Link></div>
            </li>)}
            {total === 0 && <li className="rounded-xl border border-white/10 bg-black/20 p-3 text-center text-xs text-neutral-400">Nenhum alerta pendente. Chamadas de garçom, pedidos aguardando aceite, atendente humano e falhas de impressão aparecem aqui em qualquer tela.</li>}
          </ul>
          <Link href="/command-center" className="mt-3 block rounded-xl border border-white/10 px-3 py-2 text-center text-xs text-brand-300 hover:bg-white/10">Abrir RM Central de Comando</Link>
        </div>}
      </div>}
      {!panelOpen && !settingsOpen && <button type="button" onClick={() => setPanelOpen(true)} className={`flex items-center gap-2 rounded-full border px-4 py-2.5 text-xs font-semibold shadow-xl ${total > 0 ? 'border-brand-400/60 rm-chrome text-brand-200' : 'border-white/15 rm-chrome text-neutral-300 hover:text-white'}`}>
        <span aria-hidden="true">🔔</span> Central de alertas{total > 0 && <span className="min-w-5 rounded-full bg-red-500 px-1.5 text-center text-[10px] font-bold leading-5 text-white">{total > 99 ? '99+' : total}</span>}
      </button>}
    </div>
  </>;
}