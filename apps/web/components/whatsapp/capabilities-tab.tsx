'use client';

import { useState } from 'react';
import { api } from '../../lib/api';
import type { TenantSettings } from '../../lib/settings';
import type { FiscalSettingsView } from '../../lib/types-fiscal';
import type { AgentStatus, WhatsappSession } from '../../lib/types-whatsapp';
import { useAutoLoad } from '../../lib/use-auto-load';
import { buttonClass, panelClass, secondaryButtonClass } from '../app-shell';
import { Badge, StatCard, Toggle } from '../ui';
import { orderBlockers, PERMISSION_GROUPS, PERMISSIONS, readPermission, writePermissions } from './capabilities';

type WhatsappSettings = TenantSettings['whatsapp'];
const warningClass = 'mt-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900';

export function CapabilitiesTab({ settings, session, canEdit, saving, onSave }: { settings: WhatsappSettings; session: WhatsappSession | null; canEdit: boolean; saving: boolean; onSave: (change: Partial<WhatsappSettings>) => Promise<boolean> }) {
  const saved: Record<string, boolean> = Object.fromEntries(PERMISSIONS.map(item => [item.key, readPermission(settings.agent, item)]));
  // Only what was touched is kept here, so the screen always follows what the server has.
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [fiscal, setFiscal] = useState<FiscalSettingsView | null>(null);
  useAutoLoad(async () => { try { setStatus(await api<AgentStatus>('/whatsapp/agent/status')); } catch { /* o cartão fica com "—" */ } }, 15000);
  useAutoLoad(async () => { try { setFiscal(await api<FiscalSettingsView>('/fiscal/settings')); } catch { /* sem permissão fiscal: o estado não aparece */ } });

  const values = { ...saved, ...touched };
  const active = enabled ?? settings.agent.enabled;
  const changes = PERMISSIONS.filter(item => values[item.key] !== saved[item.key]).length + (active !== settings.agent.enabled ? 1 : 0);
  const blockers = orderBlockers(values);
  const setAll = (value: boolean) => setTouched(Object.fromEntries(PERMISSIONS.map(item => [item.key, value])));
  const locked = !canEdit || saving;

  async function save() {
    if (await onSave({ agent: { ...writePermissions(settings.agent, values), enabled: active } })) { setTouched({}); setEnabled(null); }
  }

  const actions = <div className="flex flex-wrap items-center gap-2">
    <button type="button" className={secondaryButtonClass} disabled={locked} onClick={() => setAll(true)}>Selecionar todas</button>
    <button type="button" className={secondaryButtonClass} disabled={locked} onClick={() => setAll(false)}>Desmarcar todas</button>
    <button type="button" className={buttonClass} disabled={locked || changes === 0} onClick={() => void save()}>{saving ? 'Salvando…' : 'Salvar permissões'}</button>
    <span className="text-sm text-slate-600">{changes > 0 ? `${changes} alteração(ões) não salva(s)` : 'Tudo salvo'}</span>
  </div>;

  return <div className="grid gap-4">
    <section className={panelClass}>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-semibold text-slate-900">RM Inteligente — O que o vendedor pode fazer</h2>{active ? <Badge tone="green">Ativado</Badge> : <Badge tone="neutral">Desativado</Badge>}</div>
      <p className="mt-2 text-sm text-slate-600">Cada permissão é verificada pelo sistema no momento da ação. O cliente não consegue mudar nada disto por mensagem.</p>
      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Permissões ligadas" value={`${PERMISSIONS.filter(item => values[item.key]).length}/${PERMISSIONS.length}`} />
        <StatCard label="WhatsApp" value={<span className="text-base">{session ? session.status === 'CONNECTED' ? 'Conectado' : 'Não conectado' : '—'}</span>} />
        <StatCard label="Operações hoje" value={status?.operationsToday ?? '—'} hint="registro completo na aba Atendente de IA" />
        <StatCard label="NFC-e" value={<span className="text-base">{fiscal ? fiscal.readiness.NFCE.length === 0 ? 'Pronta' : `${fiscal.readiness.NFCE.length} pendência(s)` : '—'}</span>} hint="Configurações › Fiscal" />
      </div>
      <div className="mt-4"><Toggle label="Ativar RM Inteligente" hint={settings.botEnabled ? 'Desativado, só o robô de palavras-chave responde.' : 'O robô de atendimento está desligado no topo da página: ligue-o para o vendedor responder.'} checked={active} disabled={locked} onChange={setEnabled} /></div>
      <div className="mt-4">{actions}</div>
      {blockers.length > 0 && <p role="alert" className={warningClass}>Com esta seleção o vendedor não conclui pedidos. Falta ligar: {blockers.join(', ')}. O restante do atendimento continua.</p>}
      {values['cap.autoNfce'] && fiscal && fiscal.readiness.NFCE.length > 0 && <p role="alert" className={warningClass}>A NFC-e automática não vai funcionar até a configuração fiscal ser concluída. Os pedidos são criados normalmente.</p>}
      {values['cap.autoNfe'] && fiscal && fiscal.readiness.NFE.length > 0 && <p role="alert" className={warningClass}>A NF-e automática não vai funcionar até a configuração fiscal ser concluída. Os pedidos são criados normalmente.</p>}
      {!canEdit && <p className="mt-3 text-sm text-slate-500">Seu perfil pode apenas visualizar estas permissões.</p>}
    </section>
    {PERMISSION_GROUPS.map(group => <section key={group.title} className={panelClass}>
      <h3 className="font-semibold text-slate-900">{group.title} <span className="text-sm font-normal text-slate-500">({group.items.filter(item => values[item.key]).length} de {group.items.length})</span></h3>
      <div className="mt-3 grid gap-3 md:grid-cols-2">{group.items.map(item => <Toggle key={item.key} label={item.label} hint={item.hint} checked={values[item.key]} disabled={locked} onChange={value => setTouched(current => ({ ...current, [item.key]: value }))} />)}</div>
      {group.title === 'Fiscal' && <p className="mt-2 text-xs text-slate-500">Para NF-e automática, preencha CPF/CNPJ e endereço fiscal completo (logradouro, número, bairro, município, código IBGE, UF e CEP) no cadastro do cliente em Clientes (CRM). Se faltarem dados ou a SEFAZ rejeitar, o pedido continua criado normalmente.</p>}
    </section>)}
    <section className={panelClass}>{actions}</section>
  </div>;
}
