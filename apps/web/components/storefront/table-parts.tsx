'use client';

import { useCallback, useState } from 'react';
import { ApiError, formatMoney, publicApi } from '../../lib/api';
import type { StoreProduct } from '../../lib/types-store';
import { useAutoLoad } from '../../lib/use-auto-load';
import { cartItems, lineProblem, type CartLine } from '../../lib/storefront/cart';
import { friendly } from '../../lib/storefront/messages';
import { isValidPhone, maskPhone } from '../../lib/storefront/mask';
import { tableName } from '../../lib/storefront/table';
import { Icon } from './icons';
import { Dialog } from './parts';
import type { TableInfo } from './types';

export type TableOrderResult = { id: string; code: string; number?: number | null; status: string; total: string | number; serviceFee: string | number; awaitingConfirmation?: boolean };

const ITEM_LABEL: Record<string, string> = { PENDING: 'Recebido', PREPARING: 'Em preparo', READY: 'Pronto', DELIVERED: 'Entregue', CANCELLED: 'Cancelado' };
const POLL_MS = 10_000;

type Account = {
  table: string; accountTotal: string; requests: ('WAITER' | 'BILL')[];
  orders: { id: string; code: string; status: 'OPEN' | 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED'; awaitingConfirmation: boolean; refused: boolean; total: string | number; createdAt: string; items: { name: string; quantity: string | number; status: string }[] }[];
};

// The customer's view of the table: open orders with their live status, the running account and the two calls (waiter, bill). Mount it with a new key to refresh at once.
export function TableAccount({ token }: { token: string }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'WAITER' | 'BILL' | null>(null);
  const load = useCallback(async () => {
    try { setAccount(await publicApi<Account>(`/public/tables/${encodeURIComponent(token)}/orders`)); } catch { /* the menu itself reports an invalid table */ }
  }, [token]);
  useAutoLoad(load, POLL_MS);

  async function call(type: 'WAITER' | 'BILL') {
    setBusy(type); setMessage('');
    try {
      const result = await publicApi<{ duplicate: boolean }>(`/public/tables/${encodeURIComponent(token)}/requests`, { method: 'POST', body: JSON.stringify({ type }) });
      setMessage(result.duplicate ? 'Seu chamado já foi enviado. Em instantes alguém virá até você.' : type === 'WAITER' ? 'Garçom chamado. Já estamos a caminho!' : 'Conta solicitada. Já vamos trazer.');
      await load();
    } catch (cause) { setMessage(cause instanceof ApiError && cause.status === 429 ? 'Muitos chamados seguidos. Aguarde um instante.' : 'Não foi possível enviar o chamado. Chame um atendente.'); } finally { setBusy(null); }
  }
  const waiting = account?.requests ?? [];
  return <section id="conta" aria-label="Sua mesa" className="sf-panel" style={{ marginTop: 22, padding: 18, scrollMarginTop: 90 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <h2 style={{ fontSize: '1.15rem', fontWeight: 900, display: 'flex', gap: 8, alignItems: 'center' }}><Icon name="receipt" size={22} className="sf-gold" />Sua conta</h2>
      {account && Number(account.accountTotal) > 0 && <span className="sf-gold" style={{ fontWeight: 900 }}>Total em aberto: {formatMoney(account.accountTotal)}</span>}
    </div>
    <div className="sf-call" style={{ marginTop: 12 }}>
      <button type="button" className="sf-btn sf-btn-ghost" disabled={busy !== null || waiting.includes('WAITER')} onClick={() => void call('WAITER')}><span className="sf-fig" aria-hidden="true">🔔</span>{waiting.includes('WAITER') ? 'Garçom chamado' : 'Chamar garçom'}</button>
      <button type="button" className="sf-btn sf-btn-ghost" disabled={busy !== null || waiting.includes('BILL')} onClick={() => void call('BILL')}><span className="sf-fig" aria-hidden="true">🧾</span>{waiting.includes('BILL') ? 'Conta solicitada' : 'Pedir a conta'}</button>
    </div>
    {message && <p role="status" className="sf-alert sf-alert-ok" style={{ marginTop: 12 }}>{message}</p>}
    {account && account.orders.length > 0 && <div className="sf-history" style={{ marginTop: 14 }}>{account.orders.map(order => <article key={order.id}>
      <header><span>Pedido {order.code}</span><span className="sf-tag" style={{ background: order.refused ? 'rgb(127 29 29 / 65%)' : order.awaitingConfirmation ? 'rgb(120 53 15 / 65%)' : 'var(--sf-gold-soft)', border: '1px solid var(--sf-gold-line)' }}>{order.refused ? 'Recusado pelo restaurante' : order.awaitingConfirmation ? 'Aguardando confirmação' : order.status === 'READY' ? 'Pronto' : order.status === 'PREPARING' ? 'Em preparo' : order.status === 'COMPLETED' ? 'Entregue' : 'Recebido'}</span></header>
      {order.items.map((item, index) => <div key={index} className="sf-muted" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: '.88rem' }}><span>{Number(item.quantity)}× {item.name}</span><span style={{ fontSize: '.78rem' }}>{order.refused || order.awaitingConfirmation ? '' : ITEM_LABEL[item.status] ?? item.status}</span></div>)}
      {order.refused && <p style={{ color: '#fca5a5', fontSize: '.8rem' }}>Este pedido não foi aceito. Fale com um atendente ou faça um novo pedido.</p>}
    </article>)}</div>}
  </section>;
}

export function TableCheckout({ table, serviceName, lines, byId, subtotal, onClose, onPlaced }: {
  table: TableInfo; serviceName: string; lines: CartLine[]; byId: Record<string, StoreProduct>; subtotal: number; onClose: () => void; onPlaced: (result: TableOrderResult) => void;
}) {
  const [name, setName] = useState(''); const [phone, setPhone] = useState(''); const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const fee = Math.round(subtotal * table.serviceFeePercent) / 100;

  async function submit() {
    setError('');
    for (const line of lines) { const product = byId[line.productId]; const issue = product ? lineProblem(product, line) : 'Um item saiu do cardápio.'; if (issue) { setError(issue); return; } }
    if (phone.trim() && !name.trim()) { setError('Informe seu nome para registrar o telefone.'); return; }
    if (phone.trim() && !isValidPhone(phone)) { setError('Informe um telefone válido com DDD.'); return; }
    setBusy(true);
    try {
      const identified = name.trim().length > 0;
      const result = await publicApi<TableOrderResult>(`/public/tables/${encodeURIComponent(table.token)}/orders`, { method: 'POST', body: JSON.stringify({
        customerName: identified ? name.trim() : undefined, customerPhone: identified && phone.trim() ? phone.trim() : undefined, marketingConsent: identified && phone.trim() ? consent : undefined,
        items: cartItems(lines, byId).map(({ weightKg: _weight, ...item }) => item),
      }) });
      onPlaced(result);
    } catch (cause) { setError(cause instanceof ApiError && cause.status === 429 ? 'Muitos pedidos em aberto nesta mesa. Aguarde um instante ou chame um garçom.' : friendly(cause)); } finally { setBusy(false); }
  }

  return <Dialog label="Enviar pedido da mesa" onClose={onClose} title={<><Icon name="table" size={20} /><span>{tableName(table.label)}</span></>} footer={<>
    {error && <div role="alert" className="sf-alert sf-alert-error">{error}</div>}
    <button type="button" className="sf-btn sf-btn-gold sf-btn-lg sf-btn-block" disabled={busy} onClick={() => void submit()}>{busy ? 'Enviando…' : `Enviar pedido · ${formatMoney(subtotal + fee)}`}<Icon name="arrow" size={18} /></button>
  </>}>
    <div className="sf-kv" style={{ gap: 6 }}>
      <div><dt>Subtotal</dt><dd>{formatMoney(subtotal)}</dd></div>
      {table.serviceFeePercent > 0 && <div><dt>{serviceName} estimada ({table.serviceFeePercent}%)</dt><dd>{formatMoney(fee)}</dd></div>}
      <div style={{ fontSize: '1.1rem' }}><dt>Total estimado</dt><dd className="sf-gold">{formatMoney(subtotal + fee)}</dd></div>
    </div>
    <fieldset className="sf-fieldset"><legend><Icon name="user" size={20} />Identificação (opcional)</legend>
      <label className="sf-field">Nome<input autoComplete="name" maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
      <label className="sf-field">Telefone / WhatsApp<input type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} onChange={event => setPhone(maskPhone(event.target.value))} /><small>Com o telefone você acumula pontos e recebe avisos do pedido.</small></label>
      {phone.trim() && <label className="sf-check"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} /><span>Aceito receber promoções e novidades por WhatsApp. Seus dados (nome e telefone) identificam seu pedido e, somente com este consentimento, servem para comunicações de marketing, conforme a LGPD. Você pode revogar a qualquer momento pedindo ao restaurante.</span></label>}
    </fieldset>
    <p className="sf-muted" style={{ fontSize: '.82rem', textAlign: 'center' }}>{table.awaitingConfirmation ? 'O pedido vai para a cozinha assim que um atendente confirmar.' : 'O pedido segue direto para a cozinha.'} O valor final e o pagamento são confirmados no atendimento.</p>
  </Dialog>;
}

export function TableConfirmation({ table, result, onClose }: { table: TableInfo; result: TableOrderResult; onClose: () => void }) {
  return <Dialog label="Pedido enviado" title={<span>{tableName(table.label)}</span>} onClose={onClose}>
    <div className="sf-confirm" style={{ margin: '-16px -18px -22px' }}>
      <span className="sf-seal"><Icon name="check" size={42} /></span>
      <h2>{result.awaitingConfirmation ? 'Pedido Recebido!' : 'Pedido Enviado!'}</h2>
      <p className="sf-muted">{result.awaitingConfirmation ? 'Recebemos seu pedido. Ele será enviado para a cozinha assim que um atendente confirmar; acompanhe abaixo.' : 'Seu pedido foi enviado para a cozinha. O pagamento é feito no atendimento.'}</p>
      <div className="sf-number"><small>Nº do Pedido</small><b>{result.number ? `#${result.number}` : result.code}</b></div>
      <dl className="sf-kv"><div><dt>Mesa</dt><dd>{table.label}</dd></div><div><dt>Total</dt><dd className="sf-gold">{formatMoney(result.total)}</dd></div>{Number(result.serviceFee) > 0 && <div><dt>Inclui taxa de serviço</dt><dd>{formatMoney(result.serviceFee)}</dd></div>}</dl>
      <p style={{ fontWeight: 700 }}>Acompanhe o status em tempo real em &ldquo;Sua conta&rdquo;.</p>
      <button type="button" className="sf-btn sf-btn-gold sf-btn-lg sf-btn-block" onClick={onClose}><Icon name="home" size={18} />Voltar para o Cardápio</button>
      <p className="sf-thanks sf-script">Obrigado pela preferência!</p>
    </div>
  </Dialog>;
}
