import type { DocBlock } from '../../lib/types-contracts';

// Renders the structured contract document (the same blocks the PDF is drawn from) as accessible, responsive HTML: used for the on-screen preview and the signing page.
const alignClass = { L: 'text-left', R: 'text-right', C: 'text-center' } as const;

export function DocView({ blocks, className = '' }: { blocks: DocBlock[]; className?: string }) {
  return <article className={`rm-contract-doc text-sm leading-relaxed text-slate-800 ${className}`}>
    {blocks.map((block, index) => {
      switch (block.t) {
        case 'title': return <h2 key={index} className="mt-1 text-center text-lg font-bold uppercase tracking-tight text-slate-900 sm:text-xl">{block.text}</h2>;
        case 'subtitle': return <p key={index} className="mb-3 mt-1 border-b-2 border-brand-500 pb-3 text-center text-xs text-slate-500 sm:text-sm">{block.text}</p>;
        case 'heading': return <h3 key={index} className="mb-1 mt-6 border-l-4 border-brand-500 pl-2.5 text-[13px] font-bold uppercase tracking-wide text-slate-900">{block.text}</h3>;
        case 'para': return <p key={index} className={`mt-2 text-justify ${block.bold ? 'font-bold text-slate-900' : ''}`}>{block.text}</p>;
        case 'list': return <ol key={index} className="ml-6 mt-2 list-[lower-alpha] space-y-1">{block.items.map((item, i) => <li key={i} className="pl-1">{item}</li>)}</ol>;
        case 'kv': return <dl key={index} className="mt-2 overflow-hidden rounded-lg border border-slate-200">{block.rows.map(([label, value], i) => <div key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] border-b border-slate-100 last:border-0"><dt className="bg-brand-50/60 px-3 py-1.5 text-xs font-semibold text-slate-700">{label}</dt><dd className="px-3 py-1.5 text-xs">{value}</dd></div>)}</dl>;
        case 'table': return <div key={index} className="mt-2 overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[420px] text-left text-xs">
          <thead className="bg-neutral-950 text-brand-300"><tr>{block.head.map((cell, i) => <th key={i} scope="col" className={`px-3 py-2 font-semibold ${alignClass[block.align?.[i] ?? 'L']}`}>{cell}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, r) => <tr key={r} className={r % 2 === 0 ? 'bg-brand-50/50' : ''}>{row.map((cell, i) => <td key={i} className={`px-3 py-1.5 ${alignClass[block.align?.[i] ?? 'L']}`}>{cell}</td>)}</tr>)}</tbody>
        </table></div>;
        case 'signatures': return <div key={index} className="mt-8 grid gap-6 sm:grid-cols-2">{block.parties.map((party, i) => <div key={i} className="border-t-2 border-slate-800 pt-2 text-xs"><p className="font-bold">{party.role}</p><p>{party.name}</p><p className="text-slate-500">{party.detail}</p></div>)}</div>;
        case 'spacer': return <div key={index} style={{ height: block.h }} />;
        default: return null;
      }
    })}
  </article>;
}
