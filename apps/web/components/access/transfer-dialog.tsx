'use client';

import { useState } from 'react';
import type { AccessGroup } from '../../lib/types-access';
import { buttonClass, secondaryButtonClass, Select } from '../app-shell';
import { Modal } from './common';

type Props = {
  title: string;
  // What is about to happen to the group ("excluir", "desativar") and how many people it affects.
  action: string;
  users: number;
  groups: AccessGroup[];
  excludeId: string;
  confirmLabel: string;
  busy: boolean;
  error?: string;
  onConfirm: (targetGroupId: string) => void;
  onCancel: () => void;
};

// A group with users cannot go away (or be switched off) until those users are moved: the person picks the group that receives them.
export function TransferDialog({ title, action, users, groups, excludeId, confirmLabel, busy, error, onConfirm, onCancel }: Props) {
  const options = groups.filter(group => group.id !== excludeId && group.active);
  const [target, setTarget] = useState('');
  return <Modal title={title} onClose={onCancel}>
    <p className="mt-2 text-sm text-slate-600">Este grupo tem <strong>{users} usuário{users === 1 ? '' : 's'}</strong>. Para {action}, escolha o grupo que vai receber {users === 1 ? 'esse usuário' : 'esses usuários'}.
      O perfil de cada um passa a ser o do grupo escolhido e as exceções individuais continuam valendo.</p>
    <div className="mt-4"><Select label="Grupo de destino" value={target} onChange={event => setTarget(event.target.value)}>
      <option value="">Selecione…</option>
      {options.map(group => <option key={group.id} value={group.id}>{group.name}{group.systemKey ? ' (padrão)' : ''}</option>)}
    </Select></div>
    {error && <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
    <div className="mt-5 flex justify-end gap-2">
      <button type="button" className={secondaryButtonClass} onClick={onCancel} disabled={busy}>Cancelar</button>
      <button type="button" className={buttonClass} disabled={busy || !target} onClick={() => onConfirm(target)}>{busy ? 'Aguarde…' : confirmLabel}</button>
    </div>
  </Modal>;
}
