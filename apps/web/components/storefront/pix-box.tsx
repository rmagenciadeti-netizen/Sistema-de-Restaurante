'use client';

import { useEffect, useState } from 'react';
import { formatMoney } from '../../lib/api';
import type { OrderPix } from '../../lib/types-store';
import { Icon } from './icons';

// How the customer pays an order by Pix: the QR Code and the "copia e cola" code of the restaurant's own key, with the value of the order inside. The code is drawn here, in the
// browser, from the text the API sent; nothing is sent to a third party. The restaurant sees the payment in its bank and confirms it.
export function PixBox({ pix }: { pix: OrderPix }) {
  const [image, setImage] = useState('');
  const [copied, setCopied] = useState(false);
  const code = pix.ready ? pix.code : '';
  useEffect(() => {
    if (!code) return undefined;
    let cancelled = false;
    // The QR library is only fetched when there is something to pay.
    void import('qrcode').then(module => module.default.toDataURL(code, { width: 360, margin: 1, errorCorrectionLevel: 'M' })).then(url => { if (!cancelled) setImage(url); }).catch(() => { if (!cancelled) setImage(''); });
    return () => { cancelled = true; };
  }, [code]);

  if (!pix.ready) return <div className="sf-alert" style={{ width: '100%', textAlign: 'left' }}><Icon name="pix" size={20} /><div><b>Pagamento por Pix</b><br />O código Pix aparece aqui assim que o restaurante aceitar o seu pedido.</div></div>;
  async function copy() { try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* the code is on screen to select */ } }
  return <section className="sf-pix" aria-label="Pagamento por Pix">
    <div className="sf-pix-head"><Icon name="pix" size={22} /><div><b>Pague com Pix</b><small>Valor do pedido: {formatMoney(pix.amount)}</small></div></div>
    {image
      // eslint-disable-next-line @next/next/no-img-element
      ? <img className="sf-pix-qr" src={image} alt="QR Code do Pix para pagar o pedido" width={180} height={180} />
      : <div className="sf-pix-qr sf-pix-wait" aria-hidden />}
    <p className="sf-muted" style={{ fontSize: '.85rem' }}>Abra o app do seu banco, escolha Pix e leia o QR Code — ou use o código abaixo em “Pix copia e cola”.</p>
    <textarea className="sf-pix-code" readOnly rows={3} value={code} aria-label="Código Pix copia e cola" onFocus={event => event.currentTarget.select()} />
    <button type="button" className="sf-btn sf-btn-gold sf-btn-block" onClick={() => void copy()}><Icon name="copy" size={18} />{copied ? 'Código copiado!' : 'Copiar código Pix'}</button>
    <p className="sf-muted" style={{ fontSize: '.78rem' }}>O pagamento vai direto para o restaurante, que confirma o recebimento. Guarde o comprovante.</p>
  </section>;
}
