'use client';

import { useEffect, useState } from 'react';
import { api, selectedUnit, selectUnit, type ListResponse, type Unit } from '../../lib/api';

// Users whose group operates in several units, without a unit of their own, choose which one they work in. The choice travels in every request (X-Unit-Id) and the API
// accepts only units the group allows; changing it reloads the screen so everything is read again for the new unit.
export function UnitSwitcher({ unitIds }: { unitIds: string[] }) {
  const [units, setUnits] = useState<Unit[]>([]);
  // Rendered only after the shell knows the user (client side), so reading the stored choice here cannot differ from the server's HTML.
  const [current] = useState(() => selectedUnit() ?? unitIds[0] ?? '');
  useEffect(() => {
    let active = true;
    api<ListResponse<Unit>>('/units').then(result => { if (active) setUnits(result.items.filter(unit => unitIds.includes(unit.id))); }).catch(() => undefined);
    return () => { active = false; };
  }, [unitIds]);
  if (units.length < 2) return null;
  return <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-neutral-300">
    <span aria-hidden="true">📍</span><span className="sr-only">Unidade de trabalho</span>
    <select aria-label="Unidade de trabalho" value={current} onChange={event => { selectUnit(event.target.value); window.location.reload(); }}
      className="max-w-32 rounded-lg border border-brand-500/50 bg-black/40 px-2 py-1.5 text-xs font-semibold text-brand-300 outline-none focus:border-brand-400 sm:max-w-44">
      {units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}
    </select>
  </label>;
}
