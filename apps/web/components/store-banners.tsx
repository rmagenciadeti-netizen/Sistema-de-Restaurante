'use client';

import { useState } from 'react';
import { api, errorMessage } from '../lib/api';
import { fileToDataUrl } from '../lib/image-resize';
import { useAutoLoad } from '../lib/use-auto-load';
import { BANNER_SLOTS, firstFreeSlot, MODEL_GROUPS, modelImage, modelsOf, modelThumb, slotName, type BannerKind, type BannerModel, type ModelGroup } from '../lib/storefront/models';
import { secondaryButtonClass } from './app-shell';

const readAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
  reader.readAsDataURL(blob);
});

const smallButton = `${secondaryButtonClass} !px-2.5 !py-1.5 !text-xs`;

// The banners of the carousel at the top of the virtual store and of the table QR menu: up to five, the first one is the cover. Like the logo, each change is saved at once through its own endpoint.
export function StoreBanners({ disabled }: { disabled: boolean }) {
  const [images, setImages] = useState<Partial<Record<BannerKind, string>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [group, setGroup] = useState<ModelGroup | 'all'>('all');
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  useAutoLoad(async () => {
    try {
      const settings = await api<{ storeImages?: Partial<Record<string, number>> }>('/settings');
      for (const kind of BANNER_SLOTS) {
        if (settings.storeImages?.[kind]) api<{ dataUrl: string }>(`/settings/store-image/${kind}`).then(result => setImages(current => ({ ...current, [kind]: result.dataUrl }))).catch(e => setMessage({ text: errorMessage(e, 'Erro ao carregar os banners da loja'), ok: false }));
      }
    } catch (e) { setMessage({ text: errorMessage(e, 'Erro ao carregar os banners da loja'), ok: false }); }
  });

  async function save(kind: BannerKind, dataUrl: string, done: string) {
    await api(`/settings/store-image/${kind}`, { method: 'PUT', body: JSON.stringify({ dataUrl }) });
    setImages(current => ({ ...current, [kind]: dataUrl }));
    setMessage({ text: done, ok: true });
  }
  async function upload(kind: BannerKind, file: File | undefined) {
    if (!file) return;
    setBusy(kind); setMessage(null);
    try { await save(kind, await fileToDataUrl(file, 1200), `${slotName(kind)} atualizado.`); }
    catch (e) { setMessage({ text: errorMessage(e, 'Erro ao enviar a imagem'), ok: false }); } finally { setBusy(null); }
  }
  async function applyModel(model: BannerModel) {
    const kind = firstFreeSlot(images);
    if (!kind) { setMessage({ text: 'Os 5 banners estão em uso. Remova um para adicionar outro modelo.', ok: false }); return; }
    setBusy(`model:${model.id}`); setMessage(null);
    try {
      const response = await fetch(modelImage(model.id));
      if (!response.ok) throw new Error('Não foi possível carregar o modelo.');
      await save(kind, await readAsDataUrl(await response.blob()), `“${model.name}” adicionado em ${slotName(kind)}.`);
    } catch (e) { setMessage({ text: errorMessage(e, 'Erro ao usar o modelo'), ok: false }); } finally { setBusy(null); }
  }
  async function remove(kind: BannerKind) {
    setBusy(kind); setMessage(null);
    try { await api(`/settings/store-image/${kind}`, { method: 'DELETE' }); setImages(current => ({ ...current, [kind]: undefined })); setMessage({ text: `${slotName(kind)} removido.`, ok: true }); }
    catch (e) { setMessage({ text: errorMessage(e, 'Erro ao remover o banner'), ok: false }); } finally { setBusy(null); }
  }

  const used = BANNER_SLOTS.filter(kind => images[kind]).length;
  const locked = disabled || busy !== null;
  return <div>
    <p className="text-sm text-slate-600">Aparecem no carrossel do topo da loja virtual e do cardápio da mesa (QR Code), um de cada vez. Use até 5 imagens horizontais (ex.: 1200×420); a primeira é a capa. Sem nenhuma, a loja mostra a foto de um produto ou um fundo elegante padrão.</p>
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {BANNER_SLOTS.map(kind => <div key={kind} className="rounded-xl border border-slate-200 p-2">
        <p className="mb-1 text-xs font-semibold text-slate-700">{slotName(kind)}</p>
        <div className="flex aspect-[1200/420] items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-slate-50 text-xs text-slate-400">
          {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a data URL */}
          {images[kind] ? <img src={images[kind]} alt={slotName(kind)} className="h-full w-full object-cover" /> : 'Vazio'}
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <label className={`${smallButton} cursor-pointer`}>{busy === kind ? 'Enviando...' : images[kind] ? 'Trocar' : 'Enviar imagem'}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" aria-label={`${images[kind] ? 'Trocar' : 'Enviar imagem para'} ${slotName(kind)}`} disabled={locked} onChange={event => { void upload(kind, event.target.files?.[0]); event.target.value = ''; }} /></label>
          {images[kind] && <button type="button" className={smallButton} disabled={locked} aria-label={`Remover ${slotName(kind)}`} onClick={() => void remove(kind)}>Remover</button>}
        </div>
      </div>)}
    </div>

    <div className="mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id="banner-models-title" className="text-sm font-medium text-slate-700">Modelos prontos <span className="font-normal text-slate-500">· clique em um para adicioná-lo aos banners</span></p>
        <span className="text-xs text-slate-500">{used} de {BANNER_SLOTS.length} banners em uso</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-labelledby="banner-models-title">
        {(['all', ...MODEL_GROUPS] as const).map(item => <button key={item} type="button" aria-pressed={group === item} onClick={() => setGroup(item)} className={`rounded-full border px-3 py-1 text-xs font-semibold ${group === item ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-300 text-slate-600 hover:border-brand-400'}`}>{item === 'all' ? 'Todos' : item}</button>)}
      </div>
      <div className="mt-3 grid max-h-[26rem] grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 xl:grid-cols-4">
        {modelsOf(group).map(model => <button key={model.id} type="button" disabled={locked} onClick={() => void applyModel(model)} aria-label={`Usar o modelo ${model.name}`} className="overflow-hidden rounded-xl border border-slate-200 text-left transition hover:border-brand-500 disabled:opacity-60">
          {/* eslint-disable-next-line @next/next/no-img-element -- static preview shipped with the app */}
          <img src={modelThumb(model.id)} alt="" loading="lazy" className="aspect-[1200/420] w-full object-cover" />
          <span className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs"><span className="font-medium text-slate-700">{model.name}</span><span className="shrink-0 rounded bg-brand-50 px-1.5 py-0.5 font-semibold text-brand-700">{busy === `model:${model.id}` ? '...' : 'Usar'}</span></span>
        </button>)}
      </div>
    </div>
    {message && <p role="status" className={`mt-3 text-sm ${message.ok ? 'text-emerald-700' : 'text-red-700'}`}>{message.text}</p>}
  </div>;
}
