'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { api, ListResponse, Order, Unit } from '../../lib/api';
import { OnlineCharges } from '../../components/online-charges';
import { AppShell, buttonClass, Field, Notice, panelClass } from '../../components/app-shell';
import { TefPaymentDialog } from '../../components/tef/tef-payment-dialog';
import type { TefProvider, TefStartResponse, TefTransaction } from '../../lib/types-tef';
import { chosenPayment, localMethods, methodChosenBy, paymentName } from '../../lib/payment-display';
import { DEFAULT_PAYMENT_METHODS, type PaymentMethodOption } from '../../lib/types-ops';

type OrderWithPayments = Order & {
  unitId: string | null;
  payments: Array<{ amount: string | number }>;
};

type CashSession = {
  id: string;
  unitId: string | null;
  openingAmount: string | number;
  closingAmount?: string | number | null;
  expectedAmount?: string | number | null;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  closedAt?: string | null;
  payments: Array<{ amount: string | number; method: string; status: string }>;
};

type Payment = {
  id: string;
  orderId: string | null;
  cashSessionId: string | null;
  method: string;
  methodLabel?: string | null;
  amount: string | number;
  status: string;
  paidAt: string;
  order?: { code: string } | null;
};

function money(value: number | string) {
  return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function paidAmount(order: OrderWithPayments) {
  return order.payments.reduce((sum, payment) => sum + Number(payment.amount), 0);
}

export default function CashPage() {
  const [orders, setOrders] = useState<OrderWithPayments[]>([]);
  const [sessions, setSessions] = useState<CashSession[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [openAmount, setOpenAmount] = useState('0.00');
  const [closingAmount, setClosingAmount] = useState('');
  const [openUnitId, setOpenUnitId] = useState('');
  const [selectedSessionId, setSelectedSessionId] = useState('');
  const [orderId, setOrderId] = useState('');
  // The payment methods of the system ("Formas de pagamento"): the same list the PDV and the digital menu use. What the cashier picks by hand wins over what the customer chose.
  const [methods, setMethods] = useState<PaymentMethodOption[]>(DEFAULT_PAYMENT_METHODS);
  const [methodOverride, setMethodOverride] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [message, setMessage] = useState<{ text: string; kind: 'success' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  // Card payments go through the TEF when a usable provider is enabled for the method; otherwise the manual record is unchanged.
  const [tefProviders, setTefProviders] = useState<TefProvider[]>([]);
  const [tefPending, setTefPending] = useState<{ transaction: TefTransaction; orderLabel: string } | null>(null);
  const [tefKey, setTefKey] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [orderResult, sessionResult, paymentResult, unitResult, tefResult, methodResult] = await Promise.all([
        api<ListResponse<OrderWithPayments>>('/orders?scope=unpaid&pageSize=100'),
        api<ListResponse<CashSession>>('/cash/sessions'),
        api<ListResponse<Payment>>('/cash/payments'),
        api<ListResponse<Unit>>('/units'),
        api<{ items: TefProvider[] }>('/tef/providers').catch(() => ({ items: [] as TefProvider[] })),
        api<{ items: PaymentMethodOption[] }>('/payment-methods/options').catch(() => ({ items: [] as PaymentMethodOption[] })),
      ]);
      setMethods(methodResult.items.length > 0 ? methodResult.items : DEFAULT_PAYMENT_METHODS);
      setTefProviders(tefResult.items.filter(item => ['IN_TESTING', 'HOMOLOGATED', 'PRODUCTION_ENABLED'].includes(item.integrationStatus)));
      setOrders(orderResult.items);
      setSessions(sessionResult.items);
      setPayments(paymentResult.items);
      setUnits(unitResult.items);
      setSelectedSessionId(current => current || sessionResult.items.find(session => session.status === 'OPEN')?.id || '');
      setOrderId(current => current || orderResult.items.find(order => order.status !== 'CANCELLED' && Number(order.total) > paidAmount(order))?.id || '');
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Erro ao carregar caixa', kind: 'error' });
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function initialLoad() {
      try {
        const [orderResult, sessionResult, paymentResult, unitResult, tefResult, methodResult] = await Promise.all([
          api<ListResponse<OrderWithPayments>>('/orders?scope=unpaid&pageSize=100'),
          api<ListResponse<CashSession>>('/cash/sessions'),
          api<ListResponse<Payment>>('/cash/payments'),
          api<ListResponse<Unit>>('/units'),
          api<{ items: TefProvider[] }>('/tef/providers').catch(() => ({ items: [] as TefProvider[] })),
          api<{ items: PaymentMethodOption[] }>('/payment-methods/options').catch(() => ({ items: [] as PaymentMethodOption[] })),
        ]);
        if (!active) return;
        setMethods(methodResult.items.length > 0 ? methodResult.items : DEFAULT_PAYMENT_METHODS);
        setTefProviders(tefResult.items.filter(item => ['IN_TESTING', 'HOMOLOGATED', 'PRODUCTION_ENABLED'].includes(item.integrationStatus)));
        setOrders(orderResult.items);
        setSessions(sessionResult.items);
        setPayments(paymentResult.items);
        setUnits(unitResult.items);
        setSelectedSessionId(current => current || sessionResult.items.find(session => session.status === 'OPEN')?.id || '');
        const requestedOrder = new URLSearchParams(window.location.search).get('orderId');
        if (requestedOrder) {
          const order = orderResult.items.find(item => item.id === requestedOrder && item.status !== 'CANCELLED' && Number(item.total) > paidAmount(item));
          if (order) setOrderId(order.id);
          else setMessage({ text: 'Pedido indisponível nesta lista ou sem saldo pendente. Selecione um pedido para continuar.', kind: 'error' });
        } else {
          setOrderId(current => current || orderResult.items.find(order => order.status !== 'CANCELLED' && Number(order.total) > paidAmount(order))?.id || '');
        }
      } catch (error) {
        if (active) setMessage({ text: error instanceof Error ? error.message : 'Erro ao carregar caixa', kind: 'error' });
      }
    }
    void initialLoad();
    return () => { active = false; };
  }, []);

  const unpaidOrders = useMemo(() => orders.filter(order => order.status !== 'CANCELLED' && Number(order.total) > paidAmount(order)), [orders]);
  const openSessions = sessions.filter(session => session.status === 'OPEN');
  const selectedOrder = unpaidOrders.find(order => order.id === orderId);
  const remainingBalance = selectedOrder ? Math.max(0, Number(selectedOrder.total) - paidAmount(selectedOrder)) : 0;
  const selectedSession = openSessions.find(session => session.id === selectedSessionId);
  const matchingCashSession = openSessions.find(session => session.unitId === selectedOrder?.unitId);
  // The method of the payment: the one the cashier picked, else the one the customer chose when ordering online, else the first of the system's list.
  const localList = useMemo(() => localMethods(methods), [methods]);
  const method = localList.find(item => item.id === methodOverride) ?? (selectedOrder ? methodChosenBy(selectedOrder, localList) : null) ?? localList[0];
  const paymentMethod: string = method?.equivalent ?? 'CASH';
  const customerChoice = selectedOrder ? chosenPayment(selectedOrder, money) : null;
  const tenantUnassigned = units.some(unit => unit.id === openUnitId);

  async function openSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      await api('/cash/sessions', {
        method: 'POST',
        body: JSON.stringify({ openingAmount: Number(openAmount), ...(tenantUnassigned && openUnitId ? { unitId: openUnitId } : {}) }),
      });
      setOpenAmount('0.00');
      setMessage({ text: 'Caixa aberto.', kind: 'success' });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Erro ao abrir caixa', kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function closeSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSessionId) return;
    setBusy(true);
    setMessage(null);
    try {
      const closed = await api<CashSession>(`/cash/sessions/${selectedSessionId}/close`, {
        method: 'POST',
        body: JSON.stringify({ closingAmount: Number(closingAmount) }),
      });
      const difference = Number(closed.closingAmount) - Number(closed.expectedAmount);
      setClosingAmount('');
      setMessage({ text: `Caixa fechado. Diferença apurada: ${money(difference)}.`, kind: 'success' });
      setSelectedSessionId('');
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Erro ao fechar caixa', kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function recordPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedOrder || Number(paymentAmount) <= 0 || Number(paymentAmount) > remainingBalance) {
      setMessage({ text: 'Informe um valor positivo que não ultrapasse o saldo pendente.', kind: 'error' });
      return;
    }
    if (paymentMethod === 'CASH' && !matchingCashSession) {
      setMessage({ text: 'Abra um caixa para a unidade deste pedido antes de registrar pagamento em dinheiro.', kind: 'error' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const tefProvider = paymentMethod === 'CREDIT_CARD' || paymentMethod === 'DEBIT_CARD' ? tefProviders.find(item => item.enabledMethods.includes(paymentMethod) && item.capabilities.methods.includes(paymentMethod)) : undefined;
      if (tefProvider) {
        // The key lives until the attempt ends: repeating the click returns the same transaction instead of charging the card twice.
        const key = tefKey ?? `cash-${crypto.randomUUID()}`; if (!tefKey) setTefKey(key);
        const result = await api<TefStartResponse>('/tef/transactions', { method: 'POST', body: JSON.stringify({ orderId: selectedOrder.id, provider: tefProvider.provider, method: paymentMethod, amount: Number(paymentAmount), idempotencyKey: key, ...(matchingCashSession ? { cashSessionId: matchingCashSession.id } : {}) }) });
        if (result.paid) { setTefKey(null); setMessage({ text: 'Pagamento aprovado no TEF e registrado. Imprima o comprovante em Integrações › TEF.', kind: 'success' }); setPaymentAmount(''); }
        else { if (!['PENDING', 'TIMEOUT', 'UNKNOWN'].includes(result.transaction.status)) setTefKey(null); setTefPending({ transaction: result.transaction, orderLabel: selectedOrder.code }); }
        await load();
        return;
      }
      await api('/cash/payments', {
        method: 'POST',
        body: JSON.stringify({
          orderId: selectedOrder.id,
          method: paymentMethod,
          ...(method ? { methodId: method.id } : {}),
          amount: Number(paymentAmount),
          ...(paymentMethod === 'CASH' && matchingCashSession ? { cashSessionId: matchingCashSession.id } : {}),
        }),
      });
      setMessage({ text: 'Pagamento registrado.', kind: 'success' });
      setPaymentAmount('');
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Erro ao registrar pagamento', kind: 'error' });
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function refund(payment: Payment) {
    if (!window.confirm(`Estornar o pagamento de ${money(payment.amount)} do pedido ${payment.order?.code ?? ''}? O estorno é apenas contábil; a devolução do dinheiro deve ser feita fora do sistema.`)) return;
    try {
      await api(`/cash/payments/${payment.id}/refund`, { method: 'POST' });
      setMessage({ text: 'Pagamento estornado.', kind: 'success' });
      await load();
    } catch (error) {
      setMessage({ text: error instanceof Error ? error.message : 'Erro ao estornar pagamento', kind: 'error' });
    }
  }

  return <AppShell title="Caixa e pagamentos">
    {message && <Notice message={message.text} kind={message.kind} />}

    <div className="grid gap-6 xl:grid-cols-2">
      <section className={panelClass}>
        <h2 className="mb-4 text-lg font-semibold">Abrir caixa</h2>
        <form onSubmit={openSession} className="grid gap-4 md:grid-cols-2">
          <Field label="Valor inicial (R$)" type="number" min="0" max="9999999999.99" step="0.01" required value={openAmount} onChange={event => setOpenAmount(event.target.value)} />
          {units.length > 0 && <label className="text-sm text-slate-300">Unidade (administrador sem unidade vinculada)<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" value={openUnitId} onChange={event => setOpenUnitId(event.target.value)}><option value="">Unidade padrão da conta</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></label>}
          <div className="flex items-end"><button className={buttonClass} disabled={busy}>Abrir caixa</button></div>
        </form>
      </section>

      <section className={panelClass}>
        <h2 className="mb-4 text-lg font-semibold">Fechar caixa</h2>
        {openSessions.length === 0 ? <p className="text-sm text-slate-400">Não há caixa aberto no escopo da sua conta.</p> : <form onSubmit={closeSession} className="grid gap-4 md:grid-cols-2">
          <label className="text-sm text-slate-300">Caixa<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" required value={selectedSessionId} onChange={event => setSelectedSessionId(event.target.value)}>{openSessions.map(session => <option key={session.id} value={session.id}>{session.unitId ? units.find(unit => unit.id === session.unitId)?.name ?? 'Unidade' : 'Sem unidade'} · abertura {new Date(session.openedAt).toLocaleString('pt-BR')}</option>)}</select></label>
          <Field label="Valor contado (R$)" type="number" min="0" max="9999999999.99" step="0.01" required value={closingAmount} onChange={event => setClosingAmount(event.target.value)} />
          <div className="text-sm text-slate-400 md:col-span-2">Saldo esperado: {selectedSession ? money(Number(selectedSession.openingAmount) + selectedSession.payments.filter(payment => payment.status === 'CONFIRMED' && payment.method === 'CASH').reduce((sum, payment) => sum + Number(payment.amount), 0)) : '—'}</div>
          <div className="flex items-end"><button className={`${buttonClass} bg-red-700 hover:bg-red-600`} disabled={busy}>Fechar caixa</button></div>
        </form>}
      </section>

      <section id="pagamento" className={`${panelClass} scroll-mt-4 xl:col-span-2`}>
        <h2 className="mb-4 text-lg font-semibold">Receber pagamento</h2>
        <form onSubmit={recordPayment} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <label className="text-sm text-slate-300 xl:col-span-2">Pedido com saldo pendente<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" required value={orderId} onChange={event => { setOrderId(event.target.value); setPaymentAmount(''); setMethodOverride(''); }}><option value="">Selecione</option>{unpaidOrders.map(order => <option key={order.id} value={order.id}>{order.code} · {order.items.map(item => `${item.quantity}× ${item.product.name}`).join(', ')} · pendente {money(Number(order.total) - paidAmount(order))}</option>)}</select></label>
          <label className="text-sm text-slate-300">Forma de pagamento<select className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2" value={method?.id ?? ''} onChange={event => setMethodOverride(event.target.value)}>{localList.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <Field label="Valor recebido (R$)" type="number" min="0.01" max={remainingBalance.toFixed(2)} step="0.01" required value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)} />
          {selectedOrder && <p className="text-sm text-slate-400 md:col-span-2 xl:col-span-3">Total: {money(selectedOrder.total)} · pago: {money(paidAmount(selectedOrder))} · saldo: {money(remainingBalance)}{paymentMethod === 'CASH' ? (matchingCashSession ? ' · será vinculado ao caixa aberto da unidade' : ' · nenhum caixa compatível está aberto') : ''}</p>}
          {customerChoice && <p role="status" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200 md:col-span-2 xl:col-span-4">Pedido online: o cliente escolheu pagar com <b>{customerChoice}</b>.{selectedOrder?.paymentEquivalent === 'PIX' ? ' Confira o recebimento do Pix no banco antes de registrar.' : ''}</p>}
          <div className="flex items-end"><button className={buttonClass} disabled={busy || !selectedOrder || (paymentMethod === 'CASH' && !matchingCashSession)}>{busy ? 'Processando...' : 'Registrar pagamento'}</button></div>
          <p className="text-xs text-slate-500 md:col-span-2 xl:col-span-4">{tefProviders.length > 0 ? 'Cartão de crédito/débito habilitado no TEF é cobrado pelo provedor e só entra como pago após a aprovação. PIX e as demais formas continuam como registro manual.' : 'PIX e cartões são apenas registros manuais; nenhuma cobrança ou confirmação é enviada a provedores externos.'} Pagamento misto: registre uma forma por vez; o saldo é recalculado a cada pagamento.</p>
        </form>
      </section>

      <OnlineCharges key={orderId} orderId={orderId} onPaid={load} />

      <section className={`${panelClass} xl:col-span-2`}>
        <h2 className="mb-4 text-lg font-semibold">Pedidos com saldo pendente ({orders.length})</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-400"><tr><th className="p-3">Pedido</th><th className="p-3">Estado</th><th className="p-3">Total</th><th className="p-3">Pago</th><th className="p-3">Pendente</th></tr></thead><tbody>{orders.map(order => <tr key={order.id} className="border-t border-slate-800"><td className="p-3">{order.code}</td><td className="p-3">{order.status}</td><td className="p-3">{money(order.total)}</td><td className="p-3">{money(paidAmount(order))}</td><td className="p-3">{money(Math.max(0, Number(order.total) - paidAmount(order)))}</td></tr>)}</tbody></table>{orders.length === 0 && <p className="p-4 text-slate-400">Nenhum pedido encontrado.</p>}</div>
      </section>

      <section className={`${panelClass} xl:col-span-2`}>
        <h2 className="mb-4 text-lg font-semibold">Pagamentos recentes ({payments.length})</h2>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-400"><tr><th className="p-3">Data</th><th className="p-3">Pedido</th><th className="p-3">Forma</th><th className="p-3">Valor</th><th className="p-3">Estado</th><th className="p-3">Ações</th></tr></thead><tbody>{payments.map(payment => <tr key={payment.id} className="border-t border-slate-800"><td className="p-3">{new Date(payment.paidAt).toLocaleString('pt-BR')}</td><td className="p-3">{payment.order?.code ?? '—'}</td><td className="p-3">{paymentName(payment)}</td><td className="p-3">{money(payment.amount)}</td><td className="p-3">{payment.status}</td><td className="p-3">{payment.status === 'CONFIRMED' && <button className="rounded-lg border border-red-500/50 px-3 py-1 text-xs text-red-200 hover:bg-red-500/10" onClick={() => void refund(payment)}>Estornar</button>}</td></tr>)}</tbody></table>{payments.length === 0 && <p className="p-4 text-slate-400">Nenhum pagamento registrado.</p>}</div>
      </section>
    </div>
  {tefPending && <TefPaymentDialog transaction={tefPending.transaction} orderLabel={tefPending.orderLabel} onClose={() => setTefPending(null)} onApproved={() => { setTefKey(null); setMessage({ text: `Pagamento TEF do pedido ${tefPending.orderLabel} aprovado.`, kind: 'success' }); setTefPending(null); void load(); }} />}
  </AppShell>;
}
