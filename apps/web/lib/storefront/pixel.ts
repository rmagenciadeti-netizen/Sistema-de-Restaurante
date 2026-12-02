declare global { interface Window { fbq?: ((...args: unknown[]) => void) & { queue?: unknown[]; loaded?: boolean; callMethod?: (...args: unknown[]) => void } } }

// Loads the Meta Pixel of the store; the id is validated server-side and re-checked here so it can never inject script content.
export function loadMetaPixel(pixelId: string) {
  if (!/^\d{8,20}$/.test(pixelId) || window.fbq) return;
  const fbq = ((...args: unknown[]) => { if (fbq.callMethod) fbq.callMethod(...args); else (fbq.queue ??= []).push(args); }) as NonNullable<Window['fbq']>;
  fbq.queue = []; fbq.loaded = true; window.fbq = fbq;
  const script = document.createElement('script'); script.async = true; script.src = 'https://connect.facebook.net/en_US/fbevents.js'; document.head.appendChild(script);
  fbq('init', pixelId); fbq('track', 'PageView');
}
