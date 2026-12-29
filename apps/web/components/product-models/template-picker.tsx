'use client';

import React from 'react';
import { productTemplates, type ProductTemplate } from '../../lib/product-templates';

// Illustration of a template: the model's own image (açaí, pastel) or its emoji, in the same square so every card lines up.
export function TemplateArt({ template, size = 'md' }: { template: ProductTemplate; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-20 w-20 sm:h-24 sm:w-24' : 'h-16 w-16 sm:h-20 sm:w-20';
  if (template.image) {
    // eslint-disable-next-line @next/next/no-img-element -- fixed brand illustration served from /public (already a small WebP), not a user upload
    return <img src={template.image.src} alt={template.image.alt} width={96} height={96} loading="lazy" decoding="async" className={`${box} shrink-0 rounded-xl object-cover ring-2 ring-brand-500/60`} />;
  }
  return <span aria-hidden="true" className={`${box} grid shrink-0 place-items-center rounded-xl bg-slate-100 ${template.icon.length > 2 ? 'text-3xl' : 'text-4xl'}`}>{template.icon}</span>;
}

// Visual choice of the model a new product starts from. Native radio buttons keep the keyboard (arrows, Tab) and screen readers working.
export function TemplatePicker({ label, value, onChange, templates = productTemplates }: { label: string; value: string; onChange: (key: string) => void; templates?: ProductTemplate[] }) {
  return <fieldset className="min-w-0">
    <legend className="mb-2 text-sm font-medium text-slate-700">{label}</legend>
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {templates.map(template => {
        const checked = value === template.key;
        return <label key={template.key} className="relative block cursor-pointer">
          <input type="radio" name="product-template" value={template.key} checked={checked} onChange={() => onChange(template.key)} className="peer sr-only" />
          <span className={`flex h-full flex-col items-center gap-2 rounded-xl border p-3 text-center shadow-sm transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-500 peer-focus-visible:ring-offset-2 ${checked ? 'border-brand-500 bg-neutral-950 text-white shadow-[0_0_18px_rgb(var(--b-500)/0.35)]' : 'border-slate-200 bg-white text-slate-800 hover:border-brand-400 hover:bg-brand-50'}`}>
            <TemplateArt template={template} />
            <span className={`text-sm font-semibold leading-tight ${checked ? 'text-brand-300' : ''}`}>{template.label}</span>
            {checked && <span className="rounded-full bg-brand-500 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-neutral-950">Selecionado</span>}
          </span>
        </label>;
      })}
    </div>
  </fieldset>;
}

// Header of the form of a model with its own illustration: the image and the title that identify the model while the product is filled in.
export function ModelBanner({ template, editing }: { template: ProductTemplate; editing?: boolean }) {
  return <div className="rm-gold-card mb-4 flex items-center gap-4 bg-neutral-950/90 p-3 text-white sm:p-4" data-testid="model-banner">
    <TemplateArt template={template} size="lg" />
    <div className="min-w-0">
      <p className="rm-eyebrow">{editing ? 'Editando com o' : 'Cadastro com o'} modelo</p>
      <h3 className="text-lg font-bold tracking-tight text-white sm:text-xl">{template.label}</h3>
      <p className="mt-1 text-sm text-neutral-300">{template.hint}</p>
    </div>
  </div>;
}
