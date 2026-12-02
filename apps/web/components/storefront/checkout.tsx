'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatMoney, publicApi } from '../../lib/api';
import type { StoreData, StoreOrderResult, StoreProduct, StoreQuote } from '../../lib/types-store';
import { cartItems, lineProblem, type CartLine } from '../../lib/storefront/cart';
import type { ZoneResolution } from '../../lib/storefront/delivery';
import { friendly, problemMessage } from '../../lib/storefront/messages';
import { isValidDocument, isValidPhone, maskCep, maskDocument, maskPhone, onlyDigits } from '../../lib/storefront/mask';
import { methodHint, offeredFor } from '../../lib/storefront/payment';
import { localInput, scheduleProblem } from '../../lib/storefront/schedule';
import { weeklyLines } from '../../lib/storefront/hours';
import { addressComplete, addressLine, fromViaCep } from '../../lib/storefront/zones';
import { Icon, paymentIcon } from './icons';
import { Dialog } from './parts';
import type { OrderDraft } from './types';

type Patch = (patch: Partial<OrderDraft>) => void;

const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

function Totals({ quote, fallback, quoting }: { quote: StoreQuote | null; fallback: { subtotal: number; total: number }; quoting: boolean }) {
  const subtotal = quote ? Number(quote.subtotal) : fallback.subtotal;
  const total = quote ? Number(quote.total) : fallback.total;
  return <div className="sf-totals" aria-busy={quoting} style={{ padding: '12px 0', margin: 0 }}>
    <div><span className="sf-muted">Subtotal</span><span>{formatMoney(subtotal)}</span></div>
    {quote && Number(quote.discount) > 0 && <div className="sf-discount"><span>Desconto{quote.coupon ? ` (${quote.coupon.code})` : ''}</span><span>− {formatMoney(quote.discount)}</span></div>}
    {quote && (Number(quote.baseDeliveryFee) > 0 || quote.freeDelivery) && <div><span className="sf-muted">Entrega</span><span className={quote.freeDelivery ? 'sf-discount' : ''}>{quote.freeDelivery ? 'Grátis' : formatMoney(quote.deliveryFee)}</span></div>}
    <div className="sf-total"><span>Total</span><b>{formatMoney(total)}</b></div>
  </div>;
}

export function Checkout({ slug, data, lines, byId, draft, patch, quote, quoting, zone, loadedAt, fallback, onClose, onPlaced }: {
  slug: string; data: StoreData; lines: CartLine[]; byId: Record<string, StoreProduct>; draft: OrderDraft; patch: Patch; quote: StoreQuote | null; quoting: boolean; zone: ZoneResolution; loadedAt: number;
  fallback: { subtotal: number; total: number }; onClose: () => void; onPlaced: (result: StoreOrderResult) => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cepNote, setCepNote] = useState('');
  const requestId = useRef(newRequestId());
  const { fulfillment, address } = draft;
  const delivery = fulfillment === 'DELIVERY';
  const f = data.fulfillment;
  const closedOnly = !data.open && !data.allowBuyWhenClosed;
  const canSchedule = data.scheduling.enabled;
  const scheduling = canSchedule && (draft.schedule || closedOnly);
  // The payment methods of the system that the restaurant offers for this way of receiving (edited in "Formas de pagamento").
  const offered = offeredFor(data.paymentMethods, delivery);
  const method = offered.find(item => item.id === draft.paymentId);
  const minInput = localInput(new Date(loadedAt + 10 * 60_000));
  const maxInput = localInput(new Date(loadedAt + (data.scheduling.maxDaysAhead > 0 ? data.scheduling.maxDaysAhead : 30) * 86_400_000));
  const problems = quote?.problems ?? [];
  const money = (value: number) => formatMoney(value);

  // CEP → street, neighborhood and city (ViaCEP). The customer can always type the address by hand.
  const cep = onlyDigits(address.cep);
  useEffect(() => {
    if (cep.length !== 8 || !delivery) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
        const found = response.ok ? fromViaCep(await response.json()) : null;
        if (cancelled) return;
        if (found) { setCepNote(''); patch({ address: { ...address, ...found } }); } else setCepNote('Não encontramos esse CEP. Preencha o endereço manualmente.');
      } catch { if (!cancelled) setCepNote('Não foi possível buscar o CEP agora. Preencha o endereço manualmente.'); }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new CEP triggers a lookup
  }, [cep, delivery]);

  const stepOneProblem = (): string => {
    if (!fulfillment) return 'Esta loja não está recebendo pedidos online no momento.';
    for (const line of lines) { const product = byId[line.productId]; const issue = product ? lineProblem(product, line) : 'Um item saiu do cardápio.'; if (issue) return issue; }
    if (closedOnly && !scheduling) return problemMessage({ code: 'STORE_CLOSED' }, money);
    if (draft.name.trim().length < 2) return 'Informe seu nome.';
    if (!isValidPhone(draft.phone)) return 'Informe um telefone válido com DDD.';
    if (draft.document.trim() && !isValidDocument(draft.document)) return 'O CPF/CNPJ informado não é válido.';
    if (delivery) {
      if (!addressComplete(address)) return 'Informe a rua, o número e o bairro da entrega.';
      if (zone.needsChoice) return 'Escolha a região de entrega.';
    }
    if (scheduling) { const issue = scheduleProblem(data, draft.scheduledAt); if (issue) return issue; }
    if (data.minorControl && !draft.adult) return 'Confirme que você tem idade legal para fazer este pedido.';
    const blocking = problems.find(problem => !['COUPON_UNAVAILABLE', 'COUPON_MIN_ORDER', 'PAYMENT_METHOD_UNAVAILABLE'].includes(problem.code) && !(problem.code === 'DELIVERY_ZONE_REQUIRED' && zone.needsChoice));
    return blocking ? problemMessage(blocking, money) : '';
  };
  const stepTwoProblem = (): string => {
    if (offered.length > 0 && !method) return 'Escolha a forma de pagamento.';
    if (method?.requireDocument && !isValidDocument(draft.document)) return 'Esta forma de pagamento exige o CPF (ou CNPJ). Informe no passo anterior.';
    const change = Number(draft.changeFor.replace(',', '.'));
    if (method?.allowChange && method.equivalent === 'CASH' && draft.changeFor.trim() && (!(change > 0) || change < Number(quote?.total ?? fallback.total))) return 'O valor do troco precisa ser maior ou igual ao total do pedido.';
    return problems.length > 0 ? problemMessage(problems[0], money) : '';
  };

  function next() { const issue = stepOneProblem(); setError(issue); if (!issue) setStep(2); }

  async function submit() {
    const issue = stepOneProblem() || stepTwoProblem();
    setError(issue);
    if (issue || !fulfillment) { if (issue && stepOneProblem()) setStep(1); return; }
    const change = Number(draft.changeFor.replace(',', '.'));
    setBusy(true);
    try {
      const result = await publicApi<StoreOrderResult>(`/public/store/${encodeURIComponent(slug)}/orders`, { method: 'POST', body: JSON.stringify({
        fulfillment, customer: { name: draft.name.trim(), phone: draft.phone.trim(), document: draft.document.trim() ? onlyDigits(draft.document) : undefined },
        address: delivery ? addressLine(address) : undefined, deliveryZoneId: delivery && zone.zone ? zone.zone.id : undefined,
        couponCode: draft.coupon.trim() || undefined, scheduledFor: scheduling ? new Date(draft.scheduledAt).toISOString() : undefined, notes: draft.notes.trim() || undefined,
        paymentMethodId: method?.id, changeFor: method?.allowChange && method.equivalent === 'CASH' && change > 0 ? change : undefined,
        adultConfirmed: data.minorControl ? draft.adult : undefined, requestId: requestId.current, items: cartItems(lines, byId),
      }) });
      onPlaced(result);
    } catch (cause) {
      setError(friendly(cause));
    } finally { setBusy(false); }
  }

  const steps = <div className="sf-steps" aria-label="Etapas do pedido">
    <span aria-current={step === 1 ? 'step' : undefined}><b>1</b>Entrega</span><hr /><span aria-current={step === 2 ? 'step' : undefined}><b>2</b>Pagamento</span>
  </div>;
  const hours = data.hours.mode === 'SCHEDULE' ? weeklyLines(data.hours.weekly) : [];
  const zoneCard: ReactNode = (() => {
    if (!delivery) return null;
    const fee = quote ? Number(quote.deliveryFee) : 0;
    if (zone.zone) return <div className="sf-zone"><div><b>{zone.zone.name}</b><small>Taxa de Entrega: {quote ? (quote.freeDelivery ? 'Grátis' : formatMoney(quote.deliveryFee)) : formatMoney(zone.zone.fee)}{zone.zone.estimatedMinutes ? ` · ~${zone.zone.estimatedMinutes} min` : ''}</small></div><span className="sf-tag sf-tag-ok"><Icon name="check" size={14} />Atendida</span></div>;
    if (zone.singleFee) return <div className="sf-zone"><div><b>Entrega</b><small>Taxa de Entrega: {quote ? (quote.freeDelivery ? 'Grátis' : formatMoney(fee)) : formatMoney(f.singleFee)}{f.estimatedTime ? ` · ~${f.deliveryMinutes} min` : ''}</small></div><span className="sf-tag sf-tag-ok"><Icon name="check" size={14} />Atendida</span></div>;
    if (zone.needsChoice) return <div className={`sf-zone${zone.askDistrict ? '' : ' sf-zone-bad'}`}><div><b>{zone.askDistrict ? 'Informe seu bairro' : 'Bairro não encontrado'}</b><small>{zone.askDistrict ? 'Com o bairro calculamos a taxa de entrega.' : 'Escolha abaixo a região que atende o seu endereço.'}</small></div>{zone.askDistrict ? <span className="sf-tag"><Icon name="pin" size={14} />Aguardando</span> : <span className="sf-tag sf-tag-bad">Escolha a região</span>}</div>;
    return null;
  })();

  return <Dialog label="Finalizar pedido" wide onClose={onClose} title={<><Icon name="lock" size={20} /><span>Finalizar pedido</span></>} footer={<>
    {error && <div role="alert" className="sf-alert sf-alert-error">{error}</div>}
    {step === 1
      ? <button type="button" className="sf-btn sf-btn-gold sf-btn-lg sf-btn-block" onClick={next}>Continuar<Icon name="arrow" size={18} /></button>
      : <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 10 }}>
        <button type="button" className="sf-btn sf-btn-ghost sf-btn-lg" onClick={() => { setError(''); setStep(1); }}>Voltar</button>
        <button type="button" className="sf-btn sf-btn-gold sf-btn-lg" disabled={busy || quoting} onClick={() => void submit()}>{busy ? 'Enviando…' : scheduling ? 'Agendar Pedido' : 'Confirmar Pedido'}<Icon name="arrow" size={18} /></button>
      </div>}
  </>}>
    {steps}
    {!data.open && <div role="status" className="sf-alert"><Icon name="clock" size={20} /><div><b>Estamos fechados no momento.</b><br />{closedOnly ? (canSchedule ? 'Você ainda pode agendar seu pedido para outro dia ou horário.' : 'Não estamos aceitando pedidos agora. Volte mais tarde.') : 'Mesmo fechados, estamos aceitando pedidos.'}{hours.length > 0 && <><br /><small>Horário: {hours.join(' · ')}</small></>}</div></div>}

    {step === 1 && <>
      <fieldset className="sf-fieldset"><legend><Icon name="bike" size={20} />Como você quer receber?</legend>
        <div className="sf-seg">
          {([['DELIVERY', 'Entrega', f.allowDelivery, '🛵'], ['TAKEAWAY', 'Retirada no Local', f.allowPickup, '🛍️']] as const).map(([value, label, allowed, icon]) => <label key={value}>
            <input type="radio" name="fulfillment" value={value} disabled={!allowed} checked={fulfillment === value} onChange={() => patch({ fulfillment: value })} /><span><span className="sf-fig" aria-hidden="true">{icon}</span>{label}</span>
          </label>)}
        </div>
        {!f.allowDelivery && !f.allowPickup && <p className="sf-alert sf-alert-error">Esta loja não está recebendo pedidos online no momento.</p>}
      </fieldset>

      {delivery ? <fieldset className="sf-fieldset"><legend><Icon name="pin" size={20} />Endereço de Entrega</legend>
        <label className="sf-field">CEP (opcional)<input inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={address.cep} onChange={event => patch({ address: { ...address, cep: maskCep(event.target.value) } })} /><small>{cepNote || 'Digite o CEP e preenchemos rua, bairro e cidade.'}</small></label>
        <label className="sf-field">Rua / Avenida<input autoComplete="address-line1" maxLength={120} value={address.street} onChange={event => patch({ address: { ...address, street: event.target.value } })} /></label>
        <div className="sf-row">
          <label className="sf-field">Número<input autoComplete="off" maxLength={12} value={address.number} onChange={event => patch({ address: { ...address, number: event.target.value } })} /></label>
          <label className="sf-field">Complemento<input maxLength={60} placeholder="Apto, bloco, referência" value={address.complement} onChange={event => patch({ address: { ...address, complement: event.target.value } })} /></label>
        </div>
        <div className="sf-row">
          <label className="sf-field">Bairro<input autoComplete="address-level3" maxLength={80} value={address.district} onChange={event => patch({ address: { ...address, district: event.target.value } })} /></label>
          <label className="sf-field">Cidade<input autoComplete="address-level2" maxLength={80} value={address.city} onChange={event => patch({ address: { ...address, city: event.target.value } })} /></label>
        </div>
        {zoneCard}
        {zone.needsChoice && <label className="sf-field">Região de entrega<select value={draft.zoneId} onChange={event => patch({ zoneId: event.target.value })}><option value="">Selecione…</option>{data.deliveryZones.map(entry => <option key={entry.id} value={entry.id}>{entry.name} — {formatMoney(entry.fee)}{entry.minOrder ? ` (mín. ${formatMoney(entry.minOrder)})` : ''}</option>)}</select></label>}
        {f.minDelivery > 0 && <small className="sf-muted">Pedido mínimo para entrega: {formatMoney(f.minDelivery)}.</small>}
      </fieldset> : fulfillment === 'TAKEAWAY' && <div className="sf-zone"><div><b>Retire no local</b><small>{data.restaurant.address || 'O endereço fica no rodapé da loja.'}{f.estimatedTime ? ` · pronto em ~${f.pickupMinutes} min` : ''}</small></div><span className="sf-fig" aria-hidden="true">🛍️</span></div>}

      <fieldset className="sf-fieldset"><legend><Icon name="user" size={20} />Seus dados</legend>
        <label className="sf-field">Nome<input autoComplete="name" maxLength={160} value={draft.name} onChange={event => patch({ name: event.target.value })} /></label>
        <div className="sf-row">
          <label className="sf-field">Telefone / WhatsApp<input type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" value={draft.phone} onChange={event => patch({ phone: maskPhone(event.target.value) })} /></label>
          <label className="sf-field">CPF na nota (opcional)<input inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" value={draft.document} aria-invalid={draft.document.trim() !== '' && !isValidDocument(draft.document)} onChange={event => patch({ document: maskDocument(event.target.value) })} /></label>
        </div>
      </fieldset>

      {canSchedule && <fieldset className="sf-fieldset"><legend><Icon name="clock" size={20} />Agendar pedido</legend>
        <label className="sf-check"><input type="checkbox" checked={scheduling} disabled={closedOnly} onChange={event => patch({ schedule: event.target.checked })} /><span>{closedOnly ? 'Estamos fechados: o pedido será agendado' : 'Quero agendar para outro dia ou horário'}</span></label>
        {scheduling && <label className="sf-field">Data e horário<input type="datetime-local" min={minInput} max={maxInput} value={draft.scheduledAt} onChange={event => patch({ scheduledAt: event.target.value })} /><small>Agendamentos com até {data.scheduling.maxDaysAhead > 0 ? data.scheduling.maxDaysAhead : 30} dia(s) de antecedência.{data.scheduling.slots.length > 0 && ` Faixas: ${weeklyLines(data.scheduling.slots).join(' · ')}.`}</small></label>}
      </fieldset>}

      {data.minorControl && <label className="sf-check"><input type="checkbox" checked={draft.adult} onChange={event => patch({ adult: event.target.checked })} /><span>Confirmo que tenho idade legal para realizar este pedido.</span></label>}
    </>}

    {step === 2 && <>
      <fieldset className="sf-fieldset"><legend><Icon name="card" size={20} />Forma de Pagamento</legend>
        {offered.length > 0
          ? <div className="sf-options" role="radiogroup" aria-label="Forma de pagamento">{offered.map(item => <button key={item.id} type="button" role="radio" aria-checked={draft.paymentId === item.id} className="sf-option" onClick={() => patch({ paymentId: item.id })}>
            <span className="sf-ico"><Icon name={paymentIcon(item.equivalent)} size={18} /></span><span>{item.name}<small>{methodHint(item, delivery)}{item.requireDocument ? ' · pede CPF' : ''}</small></span><span className="sf-tick"><Icon name="check" size={14} /></span>
          </button>)}</div>
          : <p className="sf-muted">O pagamento é combinado com o restaurante na {delivery ? 'entrega' : 'retirada'}.</p>}
        {method?.allowChange && method.equivalent === 'CASH' && <label className="sf-field">Troco para (opcional)<input inputMode="decimal" placeholder="Ex.: 100,00" value={draft.changeFor} onChange={event => patch({ changeFor: event.target.value })} /></label>}
        {method?.requireDocument && !isValidDocument(draft.document) && <label className="sf-field">CPF ou CNPJ<input inputMode="numeric" placeholder="000.000.000-00" value={draft.document} onChange={event => patch({ document: maskDocument(event.target.value) })} /><small>Esta forma de pagamento exige o documento do cliente.</small></label>}
      </fieldset>
      <fieldset className="sf-fieldset"><legend><Icon name="tag" size={20} />Cupom e observações</legend>
        <label className="sf-field">Cupom de desconto (opcional)<input maxLength={40} autoComplete="off" style={{ textTransform: 'uppercase' }} value={draft.coupon} onChange={event => patch({ coupon: event.target.value })} /></label>
        {draft.coupon.trim() && quote && (quote.coupon
          ? <div role="status" className="sf-alert sf-alert-ok"><Icon name="check" size={18} />Cupom {quote.coupon.code} aplicado: − {formatMoney(quote.discount)}.</div>
          : problems.some(problem => problem.code.startsWith('COUPON')) && <div role="status" className="sf-alert sf-alert-error">{problemMessage(problems.find(problem => problem.code.startsWith('COUPON'))!, money)}</div>)}
        <label className="sf-field">Observações do pedido (opcional)<textarea rows={2} maxLength={300} value={draft.notes} onChange={event => patch({ notes: event.target.value })} /></label>
        <label className="sf-check"><input type="checkbox" checked={draft.save} onChange={event => patch({ save: event.target.checked })} /><span>Salvar meus dados neste aparelho para o próximo pedido.</span></label>
      </fieldset>
    </>}

    <Totals quote={quote} fallback={fallback} quoting={quoting} />
    {quote && quote.freeDeliveryRemaining !== null && delivery && quote.freeDeliveryMin > 0 && <p className="sf-muted" style={{ fontSize: '.84rem' }}>Faltam {formatMoney(quote.freeDeliveryRemaining)} para a entrega grátis.</p>}
    <p className="sf-muted" style={{ fontSize: '.8rem', textAlign: 'center' }}>{method?.payOnline ? 'Você paga pelo código Pix logo depois de confirmar o pedido' : `O pagamento é feito na ${delivery ? 'entrega' : 'retirada'}`}; o valor final confirma o desconto do cupom.</p>
  </Dialog>;
}
