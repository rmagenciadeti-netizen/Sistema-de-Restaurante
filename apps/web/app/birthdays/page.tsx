'use client';

import { useState } from 'react';
import { api, errorMessage } from '../../lib/api';
import { AppShell, buttonClass, Field, Notice, panelClass } from '../../components/app-shell';

export default function BirthdaysPage() {
  const [when, setWhen] = useState('');
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true); setNotice(null);
    try {
      const result = await api<{ queued: number }>(`/whatsapp/comunicacao/birthdays${when ? `?when=${when}` : ''}`);
      setNotice({ text: result.queued > 0 ? `${result.queued} mensagem(ns) de aniversário na fila de envio.` : 'Nenhum aniversariante com consentimento de marketing para essa data (ou as mensagens já foram enfileiradas).', kind: 'success' });
    } catch (e) { setNotice({ text: errorMessage(e, 'Erro ao disparar mensagens de aniversário'), kind: 'error' }); }
    finally { setBusy(false); }
  }

  return <AppShell title="Aniversariantes">
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <section className={panelClass}>
      <h2 className="mb-2 text-lg font-semibold">Mensagem automática de aniversário</h2>
      <p className="mb-4 text-sm opacity-80">Todo dia o sistema envia um parabéns pelo WhatsApp para os clientes que fazem aniversário naquela data, têm data de nascimento cadastrada e aceitaram receber mensagens promocionais. Cada cliente recebe no máximo uma vez por dia — reexecutar nunca duplica o envio.</p>
      <div className="grid max-w-md gap-4">
        <Field label="Data de referência (opcional; vazio = hoje)" type="date" value={when} onChange={e => setWhen(e.target.value)} />
        <div><button type="button" className={buttonClass} disabled={busy} onClick={run}>{busy ? 'Enfileirando...' : 'Enviar parabéns pela data'}</button></div>
      </div>
    </section>
  </AppShell>;
}
