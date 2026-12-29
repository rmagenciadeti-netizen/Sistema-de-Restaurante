import { useId } from 'react';

// RM Restaurant brand mark: gold crown over the "RM" monogram. `full` adds the RESTAURANT wordmark (uses currentColor).
export function RmLogo({ variant = 'full', className = '' }: { variant?: 'full' | 'mark'; className?: string }) {
  const id = useId();
  const full = variant === 'full';
  return <svg viewBox={full ? '0 0 120 122' : '20 0 80 92'} role="img" aria-label="RM Restaurant" className={className}>
    <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#f3dd9b" /><stop offset="55%" stopColor="#d4a935" /><stop offset="100%" stopColor="#8f6a17" /></linearGradient></defs>
    <g fill={`url(#${id})`}>
      <path d="M27 38 20 11l20 15L60 4l20 22 20-15-7 27z" />
      <circle cx="20" cy="9" r="4" /><circle cx="60" cy="4" r="4.5" /><circle cx="100" cy="9" r="4" />
      <rect x="26" y="42" width="68" height="8" rx="2" />
      <text x="60" y="92" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="900" fontSize="42" letterSpacing="1">RM</text>
    </g>
    {full && <text x="60" y="116" textAnchor="middle" fontFamily="Arial, Helvetica, sans-serif" fontWeight="700" fontSize="11" letterSpacing="3.2" fill="currentColor">RESTAURANT</text>}
  </svg>;
}
