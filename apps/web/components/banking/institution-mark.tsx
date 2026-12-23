// Marca oficial da instituição bancária (RM Conexão Bancária) — MOLDURA QUADRADA FIXA + padrão BrandMark do RM Connect.
// Escopo 22/12/2026 (rodada 22): TODAS as 14 instituições usam a MESMA moldura QUADRADA 1:1 — nunca retângulo ou
// banner (Caixa, Inter Empresas e PagBank também ficam no quadrado; quem se ajusta é a arte). O enquadramento e o
// comportamento reproduzem o padrão já aprovado no RM Connect (BrandMark de iFood/KEETA/Delivery Much/Helpness `art`):
// tile quadrado na cor da própria marca (`bg` = fundo oficial da arte) com a arte full-colour preenchendo o quadrado
// inteiro (`object-cover`) e cantos arredondados iguais (`clipPath: inset(0 round 22%)`). As derivadas de
// /public/brands já vêm quadradas 512x512 full-bleed (originais preservados em docs/RM-CONEXAO-BANCARIA/logos-recebidos).
// A moldura dourada do RM permanece como moldura; nenhum filtro/blend/opacidade é aplicado à imagem.
export type InstitutionMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const MARK_SIZES: Record<InstitutionMarkSize, { box: string; frame: string; inner: string; word: string }> = {
  xs: { box: 'h-8 w-8', frame: 'p-[2px]', inner: 'rounded-[8px]', word: 'text-[6px]' },
  sm: { box: 'h-10 w-10', frame: 'p-[2px]', inner: 'rounded-[10px]', word: 'text-[8px]' },
  md: { box: 'h-12 w-12', frame: 'p-[3px]', inner: 'rounded-[11px]', word: 'text-[9px]' },
  lg: { box: 'h-16 w-16', frame: 'p-[3px]', inner: 'rounded-[14px]', word: 'text-[11px]' },
  xl: { box: 'h-20 w-20', frame: 'p-1', inner: 'rounded-[18px]', word: 'text-xs' },
};

export function InstitutionMark({ label, logo, accent, bg = '#FFFFFF', size = 'md', className = '' }: { label: string; logo: string | null; accent: string | null; bg?: string; size?: InstitutionMarkSize; className?: string }) {
  const s = MARK_SIZES[size];
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-amber-300/70 via-amber-500/20 to-amber-300/40 shadow-[0_14px_30px_-16px_rgba(0,0,0,0.95)] ${s.box} ${s.frame} ${s.inner} ${className}`}
      aria-label={label}
      data-institution-mark={label}
    >
      <span className={`flex h-full w-full items-center justify-center overflow-hidden ${s.inner}`} style={{ backgroundColor: logo ? bg : '#FFFFFF' }}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- official brand artwork from /public/brands (full-bleed, padrão BrandMark art)
          <img
            src={logo}
            alt={label}
            draggable={false}
            className="block h-full w-full object-cover object-center"
            style={{ filter: 'none', mixBlendMode: 'normal', opacity: 1, clipPath: 'inset(0 round 22%)' }}
          />
        ) : (
          <span className={`max-w-full truncate px-1 text-center font-black uppercase leading-tight tracking-tight ${s.word}`} style={{ color: accent ?? '#1f2937' }}>{label}</span>
        )}
      </span>
    </span>
  );
}
