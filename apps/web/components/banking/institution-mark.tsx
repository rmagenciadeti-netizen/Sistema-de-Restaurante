// Marca oficial da instituição bancária (RM Conexão Bancária — renderização premium).
// Composição: superfície escura elegante com contorno dourado discreto (identidade preta/dourada do RM), placa clara
// centralizada para o logotipo oficial, object-contain (proporção original preservada) e centralização horizontal e
// vertical exatas. A identidade da instituição nunca é alterada: cores, símbolos e tipografia são os do arquivo oficial
// de /public/brands (o mesmo para todas as telas — fonte única: BANK_INSTITUTIONS).
export type InstitutionMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const MARK_SIZES: Record<InstitutionMarkSize, { box: string; pad: string; inner: string; word: string }> = {
  xs: { box: 'h-8 w-8', pad: 'p-[2px]', inner: 'rounded-[9px]', word: 'text-[6px]' },
  sm: { box: 'h-10 w-10', pad: 'p-[2px]', inner: 'rounded-[11px]', word: 'text-[8px]' },
  md: { box: 'h-12 w-12', pad: 'p-[3px]', inner: 'rounded-[13px]', word: 'text-[9px]' },
  lg: { box: 'h-16 w-16', pad: 'p-[3px]', inner: 'rounded-[17px]', word: 'text-[11px]' },
  xl: { box: 'h-20 w-20', pad: 'p-1', inner: 'rounded-[21px]', word: 'text-xs' },
};

export function InstitutionMark({ label, logo, accent, size = 'md', className = '' }: { label: string; logo: string | null; accent: string | null; size?: InstitutionMarkSize; className?: string }) {
  const s = MARK_SIZES[size];
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-amber-300/70 via-amber-500/20 to-amber-300/40 shadow-[0_14px_30px_-16px_rgba(0,0,0,0.95)] transition-shadow duration-200 ${s.box} ${s.pad} ${s.inner} ${className}`}
      aria-label={label}
      data-institution-mark={label}
    >
      <span className={`flex h-full w-full items-center justify-center overflow-hidden bg-gradient-to-b from-[#1a1610] to-[#0a0906] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] ${s.inner}`}>
        {logo ? (
          <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit] bg-white p-[12%] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]">
            {/* eslint-disable-next-line @next/next/no-img-element -- official brand asset from /public/brands */}
            <img src={logo} alt={label} draggable={false} className="block h-full w-full object-contain object-center" />
          </span>
        ) : (
          <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit] bg-white px-1 text-center shadow-[inset_0_0_0_1px_rgba(0,0,0,0.06)]">
            <span className={`max-w-full truncate font-black uppercase leading-tight tracking-tight ${s.word}`} style={{ color: accent ?? '#1f2937' }}>{label}</span>
          </span>
        )}
      </span>
    </span>
  );
}
