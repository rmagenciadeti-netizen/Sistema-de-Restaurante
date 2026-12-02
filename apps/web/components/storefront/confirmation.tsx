'use client';

import { useEffect, useState } from 'react';
import { ApiError, formatMoney, publicApi } from '../../lib/api';
import type { OrderPayment, OrderTracking, StoreOrderResult } from '../../lib/types-store';
import { Icon } from './icons';
import { Dialog } from './parts';
import { PixBox } from './pix-box';

const POLL_MS = 10_000;
const MAX_POLL_MS = 60_000;

const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : null);

// Follows one order: asks the restaurant for its state every few seconds while the page is open and the order is not finished, and backs off when the server asks for calm.
export function OrderTracker({ slug, code, token, phone, onFinished }: { slug: string; code: string; token?: string; phone?: string; onFinished?: () => void }) {
  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    let cancelled = false; let timer: ReturnType<typeof setTimeout> | undefined; let delay = POLL_MS;
    const query = token ? `token=${encodeURIComponent(token)}` : `phone=${encodeURIComponent(phone ?? '')}`;
    async function tick() {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.hidden) { timer = setTimeout(tick, delay); return; }
      try {
        const result = await publicApi<OrderTracking>(`/public/store/${encodeURIComponent(slug)}/orders/${encodeURIComponent(code)}?${query}`);
        if (cancelled) return;
        setTracking(result); setProblem(''); delay = POLL_MS;
        if (result.finished) { onFinished?.(); return; }
      } catch (cause) {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.status === 404) { setProblem('Não encontramos este pedido para acompanhar.'); return; }
        setProblem(cause instanceof ApiError && cause.status === 429 ? 'Muitas consultas seguidas. Vamos tentar de novo em instantes.' : 'Sem conexão com o restaurante. Tentando novamente…');
        delay = Math.min(delay * 2, MAX_POLL_MS);
      }
      timer = setTimeout(tick, delay);
    }
    void tick();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [slug, code, token, phone, onFinished]);

  if (!tracking) return <div className="sf-muted" style={{ textAlign: 'center', fontSize: '.9rem' }}>{problem || 'Carregando o andamento do pedido…'}</div>;
  const eta = timeOf(tracking.estimatedAt);
  return <div style={{ width: '100%', display: 'grid', gap: 10 }}>
    <div role="status" aria-live="polite" style={{ textAlign: 'center' }}>
      <b style={{ fontSize: '1.15rem', color: tracking.cancelled ? '#fca5a5' : 'var(--sf-accent)' }}>{tracking.title}</b>
      {tracking.scheduledFor && <div className="sf-muted" style={{ fontSize: '.88rem' }}>Agendado para {new Date(tracking.scheduledFor).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</div>}
      {eta && !tracking.finished && <div className="sf-muted" style={{ fontSize: '.88rem' }}>Previsão: {eta}</div>}
      {tracking.courierName && <div className="sf-muted" style={{ fontSize: '.88rem' }}>Entregador: {tracking.courierName}</div>}
    </div>
    {!tracking.cancelled && <ol className="sf-timeline" style={{ listStyle: 'none', margin: 0 }}>{tracking.steps.map(step => <li key={step.key} className="sf-tl" data-state={step.state}><i>{step.state === 'done' ? <Icon name="check" size={14} /> : null}</i>{step.label}</li>)}</ol>}
    {tracking.cancelled && <p className="sf-alert sf-alert-error">Este pedido não seguirá adiante. Se precisar de ajuda, fale com o restaurante{tracking.contact?.phone ? ` pelo ${tracking.contact.phone}` : ''}.</p>}
    {problem && <p className="sf-muted" style={{ fontSize: '.8rem', textAlign: 'center' }}>{problem}</p>}
    {tracking.payment && !tracking.cancelled && <PaymentLine payment={tracking.payment} />}
    {tracking.pix && !tracking.finished && <PixBox pix={tracking.pix} />}
  </div>;
}

// The money of the order as the restaurant's own records say: the method the customer chose, and what the cash flow has already received.
function PaymentLine({ payment }: { payment: OrderPayment }) {
  if (payment.status === 'PAID') return <p role="status" className="sf-alert sf-alert-ok" style={{ width: '100%' }}><Icon name="check" size={18} /><span><b>Pagamento confirmado</b>{payment.label ? ` · ${payment.label}` : ''}</span></p>;
  if (payment.status === 'PARTIAL') return <p role="status" className="sf-alert" style={{ width: '100%' }}><Icon name="card" size={18} /><span><b>Pagamento parcial</b> · já recebemos {formatMoney(payment.paid)}; faltam {formatMoney(payment.remaining)}.</span></p>;
  if (!payment.label) return null;
  return <p role="status" className="sf-alert" style={{ width: '100%' }}><Icon name="card" size={18} /><span><b>Forma de pagamento:</b> {payment.label}{payment.changeFor ? ` · troco para ${formatMoney(payment.changeFor)}` : ''}</span></p>;
}

export function Confirmation({ slug, name, result, delivery, pix = false, onClose, onAccount }: { slug: string; name: string; result: StoreOrderResult; delivery: boolean; pix?: boolean; onClose: () => void; onAccount: () => void }) {
  const [copied, setCopied] = useState(false);
  const scheduled = Boolean(result.scheduledFor); const waiting = Boolean(result.awaitingAcceptance);
  const label = result.number !== null ? `#${result.number}` : result.code;
  async function copy() { try { await navigator.clipboard.writeText(result.code); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* the code is on screen */ } }
  return <Dialog label="Pedido confirmado" title={<span>{name}</span>} onClose={onClose}>
    <div className="sf-confirm" style={{ margin: '-16px -18px -22px' }}>
      <span className="sf-seal"><Icon name="check" size={42} /></span>
      <h2>{scheduled ? 'Pedido Agendado!' : waiting ? 'Pedido Recebido!' : 'Pedido Confirmado!'}</h2>
      <p className="sf-muted">{waiting ? 'Enviamos o seu pedido. Assim que o restaurante aceitar, você é avisado aqui.' : scheduled ? 'Seu pedido foi agendado com sucesso.' : 'Seu pedido foi enviado com sucesso.'}</p>
      <div className="sf-number"><small>Nº do Pedido</small><b>{label}</b>{result.number !== null && <button type="button" className="sf-link" style={{ fontSize: '.78rem', marginTop: 4 }} onClick={() => void copy()}><Icon name="copy" size={13} />{copied ? 'Código copiado' : `Código ${result.code}`}</button>}</div>
      <p style={{ fontWeight: 700 }}>Acompanhe o status em tempo real.</p>
      {result.trackingToken && <OrderTracker slug={slug} code={result.code} token={result.trackingToken} />}
      <dl className="sf-kv">
        <div><dt>Total</dt><dd className="sf-gold">{formatMoney(result.total)}</dd></div>
        {Number(result.deliveryFee) > 0 && <div><dt>Taxa de entrega</dt><dd>{formatMoney(result.deliveryFee)}</dd></div>}
      </dl>
      {result.whatsappUpdates && <p className="sf-alert" style={{ width: '100%', textAlign: 'left', fontSize: '.85rem' }}><span className="sf-fig" aria-hidden="true">💬</span>Você vai receber cada atualização do pedido no WhatsApp.</p>}
      <p className="sf-muted" style={{ fontSize: '.8rem' }}>{pix ? 'Pague pelo código Pix, direto para o restaurante.' : `O pagamento é feito na ${delivery ? 'entrega' : 'retirada'}.`} Guarde o número do pedido.</p>
      <div style={{ display: 'grid', gap: 10, width: '100%' }}>
        <button type="button" className="sf-btn sf-btn-gold sf-btn-lg sf-btn-block" onClick={onClose}><Icon name="home" size={18} />Voltar para o Início</button>
        <button type="button" className="sf-btn sf-btn-ghost sf-btn-block" onClick={onAccount}><Icon name="user" size={18} />Meus pedidos</button>
      </div>
      <p className="sf-thanks sf-script">Obrigado pela preferência!</p>
    </div>
  </Dialog>;
}
