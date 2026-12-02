'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icons';

// Modal used for the product sheet, checkout, account and mobile menu. Escape closes it, the page behind does not scroll, and focus returns to what opened it.
export function Dialog({ title, onClose, children, footer, drawer = false, wide = false, label }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; drawer?: boolean; wide?: boolean; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close.current(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; previous?.focus?.(); };
  }, []);
  return <div className={`sf-overlay${drawer ? ' sf-drawer' : ''}`} onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div ref={ref} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} className={`sf-dialog${wide ? ' sf-dialog-wide' : ''}`}>
      <div className="sf-dialog-head"><div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>{title}</div><button type="button" className="sf-x" aria-label="Fechar" onClick={onClose}><Icon name="close" size={18} /></button></div>
      <div className="sf-dialog-body">{children}</div>
      {footer && <div className="sf-dialog-foot">{footer}</div>}
    </div>
  </div>;
}

// A photo from the API that falls back to a placeholder when the restaurant has none (or it fails to load).
export function Photo({ src, alt = '', fallback }: { src: string | null; alt?: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return <span className="sf-ph">{fallback}</span>;
  // eslint-disable-next-line @next/next/no-img-element -- served by the API with its own cache headers
  return <img src={src} alt={alt} loading="lazy" decoding="async" onError={() => setFailed(src)} />;
}
