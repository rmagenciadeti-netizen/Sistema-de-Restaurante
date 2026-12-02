'use client';

import { useState } from 'react';
import { formatMoney } from '../../lib/api';
import type { StoreData } from '../../lib/types-store';
import { ordersKey, profileKey, readOrders, type SavedOrder } from '../../lib/storefront/profile';
import { cartStorageKey } from '../../lib/storefront/cart';
import { Icon } from './icons';
import { Dialog } from './parts';
import { OrderTracker } from './confirmation';
import type { TableInfo } from './types';

// "Minha Conta": what the customer can do without signing in (follow the orders made from this device, forget the data saved here) and, when the restaurant
// has the points program, what it gives back.
export function Account({ scope, slug, data, table, onClose }: { scope: string; slug: string; data: StoreData; table: TableInfo | null; onClose: () => void }) {
  const [orders, setOrders] = useState<SavedOrder[]>(() => { try { return readOrders(localStorage.getItem(ordersKey(scope))); } catch { return []; } });
  const [open, setOpen] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const loyalty = data.loyalty;

  function forget() {
    try { localStorage.removeItem(profileKey(scope)); localStorage.removeItem(ordersKey(scope)); localStorage.removeItem(cartStorageKey(scope)); } catch { /* storage unavailable */ }
    setOrders([]); setOpen(null); setMessage('Os dados salvos neste aparelho foram apagados.');
  }

  return <Dialog label="Minha conta" wide title={<><Icon name="user" size={20} /><span>Minha Conta</span></>} onClose={onClose}>
    {loyalty?.enabled && <div className="sf-alert" style={{ alignItems: 'center' }}><Icon name="gift" size={22} /><div><b>Programa de fidelidade</b><br />A cada pedido você ganha {loyalty.pointsPerReal} ponto(s) por R$ 1,00 — cerca de {String(loyalty.cashbackPercent).replace('.', ',')}% de volta em desconto. {table ? 'Informe o telefone ao enviar o pedido para acumular.' : 'Use sempre o mesmo telefone nos pedidos.'}</div></div>}
    {message && <p role="status" className="sf-alert sf-alert-ok">{message}</p>}
    <section aria-labelledby="orders-title">
      <h3 id="orders-title" className="sf-section-title" style={{ fontSize: '1.05rem', marginBottom: 10 }}>Meus pedidos neste aparelho</h3>
      {orders.length === 0 ? <p className="sf-muted">Você ainda não fez pedidos por aqui. Depois do primeiro pedido, ele aparece nesta lista para você acompanhar.</p>
        : <div className="sf-history">{orders.map(order => <article key={order.code}>
          <header><span>{order.number ? `Pedido #${order.number}` : order.code}</span><span className="sf-gold">{formatMoney(order.total)}</span></header>
          <span className="sf-muted" style={{ fontSize: '.8rem' }}>{new Date(order.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
          <button type="button" className="sf-link" onClick={() => setOpen(open === order.code ? null : order.code)}>{open === order.code ? 'Ocultar andamento' : 'Acompanhar pedido'}</button>
          {open === order.code && <OrderTracker slug={slug} code={order.code} token={order.token} />}
        </article>)}</div>}
    </section>
    <section>
      <button type="button" className="sf-btn sf-btn-ghost" onClick={forget}><Icon name="trash" size={18} />Esquecer meus dados neste aparelho</button>
      <p className="sf-muted" style={{ fontSize: '.78rem', marginTop: 8 }}>Apaga nome, telefone, endereço, CPF e pedidos guardados só neste navegador. Os pedidos já feitos continuam registrados no restaurante.</p>
    </section>
  </Dialog>;
}
