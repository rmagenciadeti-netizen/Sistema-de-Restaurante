import { useId } from 'react';

// RM Restaurant brand marks. CROWN (current) keeps the gold crown over the "RM" monogram; CHEF restores the original
// chef-hat logo. `full` adds the RESTAURANT wordmark (uses currentColor). Chosen globally by settings.branding.identity.
export function RmLogo({ variant = 'full', className = '' }: { variant?: 'full' | 'mark'; className?: string }) {
  const id = useId();
  const full = variant === 'full';
  return <svg viewBox={full ? '0 0 120 122' : '20 0 80 92'} role="img" aria-label="RM Restaurant" className={className}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#f3dd9b" /><stop offset="55%" stopColor="#d4a935" /><stop offset="100%" stopColor="#b8861f" /></linearGradient></defs>
    <g fill={`url(#${id})`}>
      <path d="M27 38 20 11l20 15L60 4l20 22 20-15-7 27z" />
      <circle cx="20" cy="9" r="4" /><circle cx="60" cy="4" r="4.5" /><circle cx="100" cy="9" r="4" />
      <rect x="26" y="42" width="68" height="8" rx="2" />
      <text x="60" y="92" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="900" fontSize="42" letterSpacing="1">RM</text>
    </g>
    {full && <text x="60" y="116" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontSize="11" letterSpacing="3.2" fill="currentColor">RESTAURANT</text>}
  </svg>;
}

// Original RM Restaurant mark: gold chef hat over the "RM" monogram (recovered from the early brand, kept as a selectable identity).
export function RmChefLogo({ variant = 'full', className = '' }: { variant?: 'full' | 'mark'; className?: string }) {
  const id = useId();
  const full = variant === 'full';
  return <svg viewBox={full ? '0 0 120 122' : '20 0 80 92'} role="img" aria-label="RM Restaurant" className={className}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#f3dd9b" /><stop offset="55%" stopColor="#d4a935" /><stop offset="100%" stopColor="#b8861f" /></linearGradient></defs>
    <g fill={`url(#${id})`}>
      {/* Chef hat: puffed crown, band and brim. */}
      <path d="M60 6c-9 0-16.5 5.5-19 13-8.5-1-17 4.5-17 13.5C24 41 31 47 40 47h40c9 0 16-6 16-14.5 0-9-8.5-14.5-17-13.5C76.5 11.5 69 6 60 6z" />
      <rect x="34" y="51" width="52" height="7" rx="2" />
      <rect x="38" y="62" width="44" height="5" rx="2" />
      <text x="60" y="98" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="900" fontSize="42" letterSpacing="1">RM</text>
    </g>
    {full && <text x="60" y="118" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontSize="11" letterSpacing="3.2" fill="currentColor">RESTAURANT</text>}
  </svg>;
}
