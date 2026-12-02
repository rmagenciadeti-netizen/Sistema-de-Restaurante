'use client';

import { useState } from 'react';
import { ApiError, formatMoney, publicApi } from '../../lib/api';
import type { AccountView, StoreData, StoreProduct } from '../../lib/types-store';
import { useAutoLoad } from '../../lib/use-auto-load';
import { accountKey, newSession, orderStateTone, readSession, redeemProgress, reorderPlan, type ReorderPlan, type StoredSession } from '../../lib/storefront/account';
import { cartStorageKey } from '../../lib/storefront/cart';
import { friendly } from '../../lib/storefront/messages';
import { isValidDocument, isValidPhone, maskDocument, maskPhone } from '../../lib/storefront/mask';
import { ordersKey, profileKey, readOrders, type SavedOrder } from '../../lib/storefront/profile';
import { OrderTracker } from './confirmation';
import { Icon } from './icons';
import { Dialog } from './parts';

type Step = 'phone' | 'code';
const SESSION_FALLBACK_HOURS = 12;

// "Minha Conta": the customer proves the phone with a code sent on WhatsApp and then sees their own record at the restaurant — class (VIP…), cashback, coupons, orders — and can
// fix their data or order again. Without signing in, it still follows the orders made from this device. The page keeps nothing but the session, and only for as long as the API allows.
export function Account({ scope, slug, data, byId, onClose, onReorder, onUseCoupon, onSignedIn }: {
  scope: string; slug: string; data: StoreData; byId: Record<string, StoreProduct>; onClose: () => void;
  onReorder: (plan: ReorderPlan) => void; onUseCoupon: (code: string) => void; onSignedIn: (customer: { name: string; phone: string }) => void;
}) {
  const [session, setSession] = useState<StoredSession | null>(() => { try { return readSession(localStorage.getItem(accountKey(scope))); } catch { return null; } });
  const [account, setAccount] = useState<AccountView | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [step, setStep] = useState<Step>('phone');
  const [phone, setPhone] = useState(''); const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [local, setLocal] = useState<SavedOrder[]>(() => { try { return readOrders(localStorage.getItem(ordersKey(scope))); } catch { return []; } });
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', document: '', address: '' });
  const [coupon, setCoupon] = useState<{ code: string; value: number } | null>(null);
  const base = `/public/store/${encodeURIComponent(slug)}/account`;
  const withToken = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });

  function applyAccount(view: AccountView) {
    setAccount(view); setForm({ name: view.customer.name, document: '', address: view.customer.address });
    onSignedIn({ name: view.customer.name, phone: view.customer.phone });
  }
  function forgetSession() {
    try { localStorage.removeItem(accountKey(scope)); } catch { /* storage unavailable */ }
    setSession(null); setAccount(null); setStep('phone'); setCode(''); setCoupon(null); setOpen(null);
  }
  async function loadWith(token: string) {
    try { applyAccount(await publicApi<AccountView>(base, withToken(token))); setError(''); } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) { forgetSession(); setMessage('Sua sessão terminou. Entre de novo com o código do WhatsApp.'); } else setError(friendly(cause));
    }
  }
  useAutoLoad(async () => {
    if (session) { await loadWith(session.token); return; }
    try { setAvailable((await publicApi<{ codeByWhatsapp: boolean }>(`${base}/availability`)).codeByWhatsapp); } catch { setAvailable(false); }
  });

  async function requestCode() {
    if (!isValidPhone(phone)) { setError('Informe o telefone com DDD, o mesmo dos seus pedidos.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      await publicApi(`${base}/code`, { method: 'POST', body: JSON.stringify({ phone }) });
      setStep('code'); setCode(''); setMessage('Se este telefone tem cadastro, enviamos agora um código de 6 dígitos para o WhatsApp dele. Ele vale por 10 minutos.');
    } catch (cause) { setError(friendly(cause)); } finally { setBusy(false); }
  }
  async function signIn() {
    if (!/^\d{6}$/.test(code.trim())) { setError('O código tem 6 dígitos.'); return; }
    setBusy(true); setError('');
    try {
      const result = await publicApi<{ token: string; expiresInHours: number }>(`${base}/session`, { method: 'POST', body: JSON.stringify({ phone, code: code.trim() }) });
      const stored = newSession(result.token, result.expiresInHours || SESSION_FALLBACK_HOURS);
      try { localStorage.setItem(accountKey(scope), JSON.stringify(stored)); } catch { /* the session lasts until the page closes */ }
      setSession(stored); setMessage('');
      await loadWith(result.token);
    } catch (cause) { setError(friendly(cause)); } finally { setBusy(false); }
  }
  async function saveProfile() {
    if (!session) return;
    if (form.document.trim() && !isValidDocument(form.document)) { setError('O CPF/CNPJ informado não é válido.'); return; }
    if (form.name.trim().length < 2) { setError('Informe seu nome.'); return; }
    setBusy(true); setError('');
    try {
      const view = await publicApi<AccountView>(base, { method: 'PATCH', ...withToken(session.token), body: JSON.stringify({ name: form.name.trim(), address: form.address.trim(), ...(form.document.trim() ? { document: form.document } : {}) }) });
      applyAccount(view); setMessage('Dados atualizados.');
    } catch (cause) { setError(friendly(cause)); } finally { setBusy(false); }
  }
  async function redeem() {
    if (!session || !account) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await publicApi<{ coupon: { code: string; value: string | number }; account: AccountView }>(`${base}/redeem`, { method: 'POST', ...withToken(session.token), body: JSON.stringify({ points: account.loyalty.points }) });
      applyAccount(result.account); setCoupon({ code: result.coupon.code, value: Number(result.coupon.value) });
    } catch (cause) { setError(friendly(cause)); } finally { setBusy(false); }
  }
  async function copy(text: string) { try { await navigator.clipboard.writeText(text); setMessage('Código copiado.'); } catch { setMessage(`Código: ${text}`); } }
  function again(orderId: string) {
    const order = account?.orders.find(item => item.id === orderId);
    if (order) onReorder(reorderPlan(order.items, byId));
  }
  function forgetDevice() {
    try { localStorage.removeItem(profileKey(scope)); localStorage.removeItem(ordersKey(scope)); localStorage.removeItem(cartStorageKey(scope)); localStorage.removeItem(accountKey(scope)); } catch { /* storage unavailable */ }
    setLocal([]); forgetSession(); setMessage('Os dados salvos neste aparelho foram apagados.');
  }

  const loyalty = data.loyalty;
  const placeholderDocument = account?.customer.document ? `Cadastrado: ${account.customer.document}` : '000.000.000-00';

  return <Dialog label="Minha conta" wide title={<><Icon name="user" size={20} /><span>Minha Conta</span></>} onClose={onClose}>
    {error && <div role="alert" className="sf-alert sf-alert-error">{error}</div>}
    {message && <p role="status" className="sf-alert sf-alert-ok">{message}</p>}

    {account && session ? <>
      <section className="sf-acc-hero" aria-label="Seu cadastro">
        <span className="sf-avatar" aria-hidden>{account.customer.name.trim().slice(0, 1).toUpperCase() || 'C'}</span>
        <div style={{ minWidth: 0, flex: 1 }}>
          <b style={{ fontSize: '1.3rem', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis' }}>{account.customer.name}</b>
          <span className="sf-muted">{maskPhone(account.customer.phone)}</span>
        </div>
        <span className="sf-vip" data-vip={account.segment.key === 'VIP'} title={account.segment.rule}><Icon name={account.segment.key === 'VIP' ? 'crown' : 'star'} size={16} />{account.segment.label}</span>
      </section>

      {account.loyalty.enabled && <section className="sf-cash" aria-label="Cashback">
        <div className="sf-cash-top">
          <div><span className="sf-muted">Seu cashback</span><b className="sf-cash-value">{formatMoney(account.loyalty.cashback)}</b></div>
          <div style={{ textAlign: 'right' }}><span className="sf-muted">Pontos</span><b className="sf-cash-points">{account.loyalty.points}</b></div>
        </div>
        <div className="sf-meter" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={redeemProgress(account.loyalty)} aria-label="Pontos para o primeiro resgate"><i style={{ width: `${redeemProgress(account.loyalty)}%` }} /></div>
        <p className="sf-muted" style={{ fontSize: '.9rem' }}>{account.loyalty.canRedeem ? `Você já pode transformar seus pontos em cupom de ${formatMoney(account.loyalty.cashback)} (vale por ${account.loyalty.couponValidDays} dias).` : `Faltam ${account.loyalty.missingPoints} pontos para o primeiro resgate (mínimo de ${account.loyalty.minRedeemPoints}).`}</p>
        {account.loyalty.canRedeem && <button type="button" className="sf-btn sf-btn-gold" disabled={busy} onClick={() => void redeem()}><Icon name="gift" size={18} />Resgatar {formatMoney(account.loyalty.cashback)} em cupom</button>}
        {coupon && <div className="sf-alert sf-alert-ok" style={{ alignItems: 'center' }}><Icon name="check" size={20} /><div style={{ flex: 1 }}>Cupom <b>{coupon.code}</b> de {formatMoney(coupon.value)} gerado.</div></div>}
        {account.coupons.length > 0 && <div className="sf-coupons">{account.coupons.map(item => <div key={item.code} className="sf-coupon">
          <div><b>{item.code}</b><small>{formatMoney(item.value)}{item.validUntil ? ` · até ${new Date(item.validUntil).toLocaleDateString('pt-BR')}` : ''}</small></div>
          <button type="button" className="sf-btn sf-btn-ghost" aria-label={`Copiar ${item.code}`} onClick={() => void copy(item.code)}><Icon name="copy" size={16} /></button>
          <button type="button" className="sf-btn sf-btn-gold" onClick={() => onUseCoupon(item.code)}>Usar no pedido</button>
        </div>)}</div>}
      </section>}

      <section aria-labelledby="orders-title">
        <h3 id="orders-title" className="sf-section-title" style={{ fontSize: '1.05rem', marginBottom: 10 }}>Meus pedidos{account.segment.orders > 0 ? ` · ${account.segment.orders} concluído(s), ${formatMoney(account.segment.spent)}` : ''}</h3>
        {account.orders.length === 0 ? <p className="sf-muted">Você ainda não tem pedidos neste restaurante.</p>
          : <div className="sf-history">{account.orders.map(order => <article key={order.id}>
            <header><span>{order.number ? `Pedido #${order.number}` : order.code}</span><span className="sf-gold">{formatMoney(order.total)}</span></header>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={`sf-tag${orderStateTone(order.state) === 'ok' ? ' sf-tag-ok' : orderStateTone(order.state) === 'bad' ? ' sf-tag-bad' : ''}`}>{order.title}</span>
              <span className="sf-muted" style={{ fontSize: '.8rem' }}>{new Date(order.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
            </div>
            <span className="sf-muted" style={{ fontSize: '.85rem' }}>{order.items.map(item => `${Number(item.quantity)}× ${item.name}`).join(' · ')}</span>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              {!order.finished && <button type="button" className="sf-link" onClick={() => setOpen(open === order.id ? null : order.id)}>{open === order.id ? 'Ocultar andamento' : 'Acompanhar pedido'}</button>}
              <button type="button" className="sf-link" onClick={() => again(order.id)}>Pedir de novo</button>
            </div>
            {open === order.id && <OrderTracker slug={slug} code={order.code} token={order.trackingToken} />}
          </article>)}</div>}
      </section>

      <section aria-labelledby="data-title">
        <h3 id="data-title" className="sf-section-title" style={{ fontSize: '1.05rem', marginBottom: 10 }}>Meus dados</h3>
        <div style={{ display: 'grid', gap: 12 }}>
          <label className="sf-field">Nome<input value={form.name} maxLength={160} autoComplete="name" onChange={event => setForm({ ...form, name: event.target.value })} /></label>
          <label className="sf-field">CPF ou CNPJ<input inputMode="numeric" value={form.document} placeholder={placeholderDocument} aria-invalid={form.document.trim() !== '' && !isValidDocument(form.document)} onChange={event => setForm({ ...form, document: maskDocument(event.target.value) })} />
            <small>{account.customer.hasDocument ? `Já temos o seu documento (${account.customer.document}). Preencha só para trocar.` : 'Opcional. Usado na nota fiscal e nas formas de pagamento que pedem documento.'}</small></label>
          <label className="sf-field">Endereço de entrega preferido<input value={form.address} maxLength={300} autoComplete="street-address" placeholder="Rua, número, bairro, cidade" onChange={event => setForm({ ...form, address: event.target.value })} /></label>
          <button type="button" className="sf-btn sf-btn-gold" disabled={busy} onClick={() => void saveProfile()}>{busy ? 'Salvando…' : 'Salvar meus dados'}</button>
        </div>
      </section>

      <section style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="sf-btn sf-btn-ghost" onClick={() => { forgetSession(); setMessage('Você saiu da sua conta.'); }}><Icon name="logout" size={18} />Sair da conta</button>
      </section>
    </> : <>
      {loyalty?.enabled && <div className="sf-alert" style={{ alignItems: 'center' }}><Icon name="gift" size={22} /><div><b>Programa de fidelidade</b><br />A cada pedido você ganha {loyalty.pointsPerReal} ponto(s) por R$ 1,00 — cerca de {String(loyalty.cashbackPercent).replace('.', ',')}% de volta. Entre para ver seu saldo e resgatar em cupom.</div></div>}
      {session && !account && !error ? <p className="sf-muted" role="status">Abrindo a sua conta…</p> : <section aria-labelledby="login-title" className="sf-fieldset" style={{ display: 'grid', gap: 12 }}>
        <h3 id="login-title" className="sf-section-title" style={{ fontSize: '1.05rem' }}>Entrar com o WhatsApp</h3>
        {available === false && <p className="sf-alert">O envio do código pelo WhatsApp está indisponível neste restaurante agora. Você ainda pode acompanhar abaixo os pedidos feitos neste aparelho.</p>}
        {available !== false && step === 'phone' && <>
          <label className="sf-field">Telefone / WhatsApp<input type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={phone} onChange={event => setPhone(maskPhone(event.target.value))} onKeyDown={event => { if (event.key === 'Enter') void requestCode(); }} /><small>Use o mesmo telefone dos seus pedidos. Enviamos um código de 6 dígitos para ele.</small></label>
          <button type="button" className="sf-btn sf-btn-gold" disabled={busy || available === null} onClick={() => void requestCode()}><Icon name="chat" size={18} />{busy ? 'Enviando…' : 'Receber código no WhatsApp'}</button>
        </>}
        {available !== false && step === 'code' && <>
          <label className="sf-field">Código de 6 dígitos<input inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} onKeyDown={event => { if (event.key === 'Enter') void signIn(); }} /></label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="sf-btn sf-btn-gold" disabled={busy} onClick={() => void signIn()}><Icon name="lock" size={18} />{busy ? 'Entrando…' : 'Entrar'}</button>
            <button type="button" className="sf-btn sf-btn-ghost" disabled={busy} onClick={() => { setStep('phone'); setCode(''); setError(''); setMessage(''); }}>Trocar telefone</button>
          </div>
        </>}
      </section>}

      <section aria-labelledby="local-title">
        <h3 id="local-title" className="sf-section-title" style={{ fontSize: '1.05rem', marginBottom: 10 }}>Pedidos feitos neste aparelho</h3>
        {local.length === 0 ? <p className="sf-muted">Você ainda não fez pedidos por aqui. Depois do primeiro pedido, ele aparece nesta lista para você acompanhar.</p>
          : <div className="sf-history">{local.map(order => <article key={order.code}>
            <header><span>{order.number ? `Pedido #${order.number}` : order.code}</span><span className="sf-gold">{formatMoney(order.total)}</span></header>
            <span className="sf-muted" style={{ fontSize: '.8rem' }}>{new Date(order.at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
            <button type="button" className="sf-link" onClick={() => setOpen(open === order.code ? null : order.code)}>{open === order.code ? 'Ocultar andamento' : 'Acompanhar pedido'}</button>
            {open === order.code && <OrderTracker slug={slug} code={order.code} token={order.token} />}
          </article>)}</div>}
      </section>
    </>}

    <section>
      <button type="button" className="sf-btn sf-btn-ghost" onClick={forgetDevice}><Icon name="trash" size={18} />Esquecer meus dados neste aparelho</button>
      <p className="sf-muted" style={{ fontSize: '.78rem', marginTop: 8 }}>Apaga nome, telefone, endereço, CPF, pedidos guardados e a sessão só neste navegador. Os pedidos já feitos continuam registrados no restaurante.</p>
    </section>
  </Dialog>;
}
