// Marca oficial da instituição bancária (RM Conexão Bancária) — moldura RM preservada + arte tratada.
// Escopo 22/12/2026 (rodada 21): os arquivos de /public/brands são DERIVADAS TRATADAS (margens externas recortadas,
// arte ampliada e centralizada preservando a proporção, fundo uniforme) dos originais preservados em
// docs/RM-CONEXAO-BANCARIA/logos-recebidos. A moldura RM (preta/dourada) permanece; a imagem nunca recebe
// filtro/blend/opacidade/sombra — apenas `object-fit: contain` + `object-position: center` sobre placa branca.
// `layout`: 'square' = moldura quadrada (11 marcas, arte 512x512); 'wide' = faixa horizontal 12:5 (Caixa,
// Inter Empresas e PagBank, arte 768x320) que ocupa a largura da apresentação sem ser espremida em quadrado.
export type InstitutionMarkSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type InstitutionMarkLayout = 'square' | 'wide';

const MARK_SIZES: Record<InstitutionMarkSize, { box: string; frame: string; pad: string; inner: string; word: string }> = {
  xs: { box: 'h-8 w-8', frame: 'p-[2px]', pad: 'p-[8%]', inner: 'rounded-[8px]', word: 'text-[6px]' },
  sm: { box: 'h-10 w-10', frame: 'p-[2px]', pad: 'p-[8%]', inner: 'rounded-[10px]', word: 'text-[8px]' },
  md: { box: 'h-12 w-12', frame: 'p-[3px]', pad: 'p-[8%]', inner: 'rounded-[11px]', word: 'text-[9px]' },
  lg: { box: 'h-16 w-16', frame: 'p-[3px]', pad: 'p-[8%]', inner: 'rounded-[14px]', word: 'text-[11px]' },
  xl: { box: 'h-20 w-20', frame: 'p-1', pad: 'p-[8%]', inner: 'rounded-[18px]', word: 'text-xs' },
};

// Faixas horizontais (12:5): a largura define o tamanho e a altura vem da proporção — o banner preenche a faixa.
const WIDE_SIZES: Record<InstitutionMarkSize, { box: string; frame: string; inner: string; word: string }> = {
  xs: { box: 'w-16 aspect-[12/5]', frame: 'p-[2px]', inner: 'rounded-[6px]', word: 'text-[6px]' },
  sm: { box: 'w-20 aspect-[12/5]', frame: 'p-[2px]', inner: 'rounded-[7px]', word: 'text-[8px]' },
  md: { box: 'w-24 aspect-[12/5]', frame: 'p-[3px]', inner: 'rounded-[9px]', word: 'text-[9px]' },
  lg: { box: 'w-32 aspect-[12/5]', frame: 'p-[3px]', inner: 'rounded-[11px]', word: 'text-[11px]' },
  xl: { box: 'w-40 aspect-[12/5]', frame: 'p-1', inner: 'rounded-[14px]', word: 'text-xs' },
};

export function InstitutionMark({ label, logo, accent, size = 'md', layout = 'square', className = '' }: { label: string; logo: string | null; accent: string | null; size?: InstitutionMarkSize; layout?: InstitutionMarkLayout; className?: string }) {
  const wide = layout === 'wide';
  const s = MARK_SIZES[size];
  const w = WIDE_SIZES[size];
  const box = wide ? w.box : s.box;
  const frame = wide ? w.frame : s.frame;
  const inner = wide ? w.inner : s.inner;
  const word = wide ? w.word : s.word;
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center bg-gradient-to-br from-amber-300/70 via-amber-500/20 to-amber-300/40 shadow-[0_14px_30px_-16px_rgba(0,0,0,0.95)] ${box} ${frame} ${inner} ${className}`}
      aria-label={label}
      data-institution-mark={label}
      data-layout={wide ? 'wide' : 'square'}
    >
      <span className={`flex h-full w-full items-center justify-center overflow-hidden bg-white ${inner} ${wide ? '' : s.pad}`}>
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- official brand asset from /public/brands (derivada tratada)
          <img
            src={logo}
            alt={label}
            draggable={false}
            className="block h-full w-full object-contain object-center"
            style={{ filter: 'none', mixBlendMode: 'normal', opacity: 1, background: 'transparent' }}
          />
        ) : (
          <span className={`max-w-full truncate text-center font-black uppercase leading-tight tracking-tight ${word}`} style={{ color: accent ?? '#1f2937' }}>{label}</span>
        )}
      </span>
    </span>
  );
}
