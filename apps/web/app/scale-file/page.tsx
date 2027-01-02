'use client';

import { useState } from 'react';
import Link from '../../components/nav-link';
import { API_BASE, api, errorMessage, formatMoney, ListResponse } from '../../lib/api';
import { useAutoLoad } from '../../lib/use-auto-load';
import { SCALE_BRAND_OPTIONS, type ScaleBrandValue, type ScaleProduct } from '../../lib/types-catalog';
import { AppShell, buttonClass, Field, Notice, panelClass, Select } from '../../components/app-shell';
import { Badge, DataTable, EmptyState, PageHeader } from '../../components/ui';
import { HelpBox } from '../../components/interface';

type ScaleSimulation = {
  barcode: string; valid: boolean; message?: string;
  parsed?: { scaleCode: number; kind: 'WEIGHT' | 'PRICE'; weightKg?: string; total?: string };
  config: { prefix: string; codeLength: number; barcodeLength: number; saleType: 'WEIGHT' | 'PRICE' };
};

type ScaleSimulation = {
  barcode: string; valid: boolean; message?: string;
  parsed?: { scaleCode: number; kind: 'WEIGHT' | 'PRICE'; weightKg?: string; total?: string };
  config: { prefix: string; codeLength: number; barcodeLength: number; saleType: 'WEIGHT' | 'PRICE' };
};

export default function ScaleFilePage() {
  const [brand, setBrand] = useState<ScaleBrandValue>('TOLEDO');
  const [items, setItems] = useState<ScaleProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [notice, setNotice] = useState<{ text: string; kind: 'error' | 'success' } | null>(null);
  const [simBarcode, setSimBarcode] = useState('');
  const [simScaleCode, setSimScaleCode] = useState('123');
  const [simValue, setSimValue] = useState('1250');
  const [simPrefix, setSimPrefix] = useState('2');
  const [simCodeLength, setSimCodeLength] = useState('6');
  const [simBarcodeLength, setSimBarcodeLength] = useState('13');
  const [simSaleType, setSimSaleType] = useState<'WEIGHT' | 'PRICE'>('WEIGHT');
  const [simulation, setSimulation] = useState<ScaleSimulation | null>(null);
  const [simulating, setSimulating] = useState(false);

  useAutoLoad(async () => {
    try { setItems((await api<ListResponse<ScaleProduct>>('/scale/products')).items); }
    catch (e) { setNotice({ text: errorMessage(e, 'Erro ao carregar os produtos da balança'), kind: 'error' }); }
    finally { setLoading(false); }
  });

  async function generate() {
    setNotice(null); setGenerating(true);
    try {
      const response = await fetch(`${API_BASE}/scale/export?brand=${brand}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({} as { message?: string }));
        throw new Error(payload.message ?? 'Não foi possível gerar o arquivo');
      }
      const blob = await response.blob();
      const fileName = /filename="?([^";]+)"?/i.exec(response.headers.get('Content-Disposition') ?? '')?.[1] ?? 'balanca.txt';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = fileName;
      document.body.appendChild(link); link.click(); link.remove();
      URL.revokeObjectURL(url);
      setNotice({ text: `Arquivo ${fileName} gerado com ${items.length} produto(s).`, kind: 'success' });
    } catch (e) { setNotice({ text: errorMessage(e, 'Não foi possível gerar o arquivo'), kind: 'error' }); }
    finally { setGenerating(false); }
  }

  async function simulate(build: boolean) {
    setNotice(null); setSimulating(true);
    try {
      const result = await api<ScaleSimulation>('/scale/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(build ? { scaleCode: Number(simScaleCode), value: Number(simValue) } : { barcode: simBarcode.trim() }),
          prefix: simPrefix, codeLength: Number(simCodeLength), barcodeLength: Number(simBarcodeLength), saleType: simSaleType,
        }),
      });
      setSimulation(result);
      if (build) setSimBarcode(result.barcode);
    } catch (e) { setNotice({ text: errorMessage(e, 'Não foi possível simular a etiqueta'), kind: 'error' }); }
    finally { setSimulating(false); }
  }

  return <AppShell title="Arquivo para balança">
    <PageHeader title="Arquivo para balança" subtitle="Gera o arquivo de itens (.txt) com os produtos marcados como “Enviar para balança”, para importar na balança de etiquetas."
      actions={<Link href="/products" className="text-sm font-semibold text-brand-700 hover:text-brand-600">Cadastrar produtos ›</Link>} />
    <HelpBox topic="scale" />
    {notice && <Notice message={notice.text} kind={notice.kind} />}
    <div role="note" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <strong>Valide o layout antes de usar.</strong> Os arquivos seguem formatos de itens comumente documentados, mas cada modelo e firmware de balança pode exigir ajustes.
      Teste a importação com poucos itens no seu equipamento. O sistema não se comunica diretamente com a balança: o arquivo é gerado aqui e importado por você.
    </div>
    <section className={`${panelClass} mb-4`}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-64"><Select label="Marca da balança" value={brand} onChange={event => setBrand(event.target.value as ScaleBrandValue)}>{SCALE_BRAND_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</Select></div>
        <button type="button" className={buttonClass} disabled={generating || items.length === 0} onClick={() => void generate()}>{generating ? 'Gerando...' : 'Gerar arquivo'}</button>
      </div>
      <p className="mt-3 text-xs text-slate-500">Somente produtos ativos com código de balança entram no arquivo. Os preços e nomes são os do cadastro atual.</p>
    </section>
    <section className={`${panelClass} mb-4`}>
      <h2 className="text-base font-semibold text-slate-900">Simulador de etiqueta</h2>
      <p className="mt-1 text-sm text-slate-600">Confira como o sistema lê uma etiqueta da balança ou gere um código de exemplo com o seu layout (prefixo, código do produto, peso em gramas ou preço em centavos e dígito verificador).</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Prefixo" value={simPrefix} onChange={event => setSimPrefix(event.target.value)} />
        <Field label="Dígitos do código" type="number" value={simCodeLength} onChange={event => setSimCodeLength(event.target.value)} />
        <Field label="Total de dígitos" type="number" value={simBarcodeLength} onChange={event => setSimBarcodeLength(event.target.value)} />
        <Select label="Tipo de etiqueta" value={simSaleType} onChange={event => setSimSaleType(event.target.value as 'WEIGHT' | 'PRICE')}>
          <option value="WEIGHT">Peso (kg)</option><option value="PRICE">Preço (R$)</option>
        </Select>
        <div className="sm:col-span-2 lg:col-span-4"><Field label="Código de barras" value={simBarcode} onChange={event => setSimBarcode(event.target.value)} placeholder="Digite ou gere um código de 13 dígitos" /></div>
        <Field label="Código do produto (para gerar)" type="number" value={simScaleCode} onChange={event => setSimScaleCode(event.target.value)} />
        <Field label={simSaleType === 'WEIGHT' ? 'Peso em gramas (para gerar)' : 'Preço em centavos (para gerar)'} type="number" value={simValue} onChange={event => setSimValue(event.target.value)} />
      </div>
      <div className="mt-4 flex flex-wrap gap-3">
        <button type="button" className={buttonClass} disabled={simulating || !simBarcode.trim()} onClick={() => void simulate(false)}>{simulating ? 'Simulando...' : 'Analisar código'}</button>
        <button type="button" className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50" disabled={simulating} onClick={() => void simulate(true)}>Gerar e analisar</button>
      </div>
      {simulation && <div className={`mt-4 rounded-xl border px-4 py-3 text-sm ${simulation.valid ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-900'}`}>
        <p className="font-semibold">{simulation.valid ? 'Etiqueta válida' : 'Etiqueta inválida'}</p>
        <p className="mt-1 break-all font-mono">{simulation.barcode}</p>
        {simulation.valid && simulation.parsed
          ? <p className="mt-2">Produto {simulation.parsed.scaleCode} · {simulation.parsed.kind === 'WEIGHT' ? `Peso ${Number(simulation.parsed.weightKg).toLocaleString('pt-BR', { minimumFractionDigits: 3 })} kg` : `Total ${formatMoney(simulation.parsed.total ?? '0')}`}</p>
          : <p className="mt-2">{simulation.message}</p>}
      </div>}
    </section>
    {loading ? <p className="p-4 text-sm text-slate-500">Carregando...</p>
      : items.length === 0 ? <EmptyState icon="⚖️" title="Nenhum produto será enviado" hint="Marque “Enviar para balança” e informe o código da balança na aba Balança do cadastro de produto." action={<Link href="/products" className={buttonClass}>Ir para produtos</Link>} />
        : <DataTable columns={[{ label: 'Código' }, { label: 'Produto' }, { label: 'Tipo' }, { label: 'Preço' }, { label: 'Depto.' }, { label: 'Validade' }]} footer={`${items.length} produto(s) no arquivo`}>
          {items.map(item => <tr key={item.id}>
            <td className="font-mono">{item.scaleCode}</td><td className="font-semibold">{item.name}</td>
            <td>{item.soldByWeight ? <Badge tone="blue">Peso (kg)</Badge> : <Badge>Unidade</Badge>}</td>
            <td>{formatMoney(item.price)}{item.soldByWeight ? '/kg' : ''}</td><td>{item.scaleDepartment ?? '—'}</td><td>{item.shelfLifeDays == null ? '—' : `${item.shelfLifeDays} dia(s)`}</td>
          </tr>)}
        </DataTable>}
  </AppShell>;
}
