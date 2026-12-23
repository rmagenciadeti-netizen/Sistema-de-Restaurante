// Marca oficial da instituição bancária (RM Conexão Bancária) — apresentação fiel ao arquivo original.
// Regra absoluta (escopo 22/12/2026): a imagem enviada pelo proprietário é a referência definitiva. Os arquivos de
// /public/brands são os originais copiados byte a byte (docs/RM-CONEXAO-BANCARIA/logos-recebidos) e são exibidos
// SEM filtros, sem mix-blend-mode, sem opacidade artificial e sem sombras/sobreposições sobre os pixels: apenas
// `object-fit: contain` + `object-position: center` sobre uma placa branca de apresentação dentro do cartão escuro do RM.
// Assim, fundo branco permanece branco, fundo colorido permanece exatamente como recebido e a transparência (quando
// existir no arquivo) é preservada. O tema escuro do RM nunca interfere na identidade visual do banco.
export type InstitutionMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const MARK_SIZES: Record<InstitutionMarkSize, { box: string; frame: string; pad: string; inner: string; word: string }> = {
  xs: { box: 'h-8 w-8', frame: 'p-[2px]', pad: 'p-[6%]', inner: 'rounded-[8px]', word: 'text-[6px]' },
  sm: { box: 'h-10 w-10', frame: 'p-[2px]', pad: 'p-[7%]', inner: 'rounded-[10px]', word: 'text-[8px]' },
  md: { box: 'h-12 w-12', frame: 'p-[3px]', pad: 'p-[8%]', inner: 'rounded-[11px]', word: 'text-[9px]' },
  lg: { box: 'h-16 w-16', frame: 'p-[3px]', pad: 'p-[8%]', inner: 'rounded-[14px]', word: 'text-[11px]' },
  xl: { box: 'h-20 w-20', frame: 'p-1', pad: 'p-[8%]', inner: 'rounded-[18px]', word: 'text-xs' },
};

export function InstitutionMark({ label, logo, accent, size = 'md', className = '' }: { label: string; logo: string | null; accent: string | null; size?: InstitutionMarkSize; className?: string }) {
  const s = MARK_SIZES[size];
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-amber-300/70 via-amber-500/20 to-amber-300/40 shadow-[0_14px_30px_-16px_rgba(0,0,0,0.95)] ${s.box} ${s.frame} ${s.inner} ${className}`}
      aria-label={label}
      data-institution-mark={label}
    >
      <span className={`flex h-full w-full items-center justify-center overflow-hidden bg-white ${s.inner} ${s.pad}`}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- official brand asset from /public/brands (exibido sem alterações)
          <img
            src={logo}
            alt={label}
            draggable={false}
            className="block h-full w-full object-contain object-center"
            style={{ filter: 'none', mixBlendMode: 'normal', opacity: 1, background: 'transparent' }}
          />
        ) : (
          <span className={`max-w-full truncate text-center font-black uppercase leading-tight tracking-tight ${s.word}`} style={{ color: accent ?? '#1f2937' }}>{label}</span>
        )}
      </span>
    </span>
  );
}
