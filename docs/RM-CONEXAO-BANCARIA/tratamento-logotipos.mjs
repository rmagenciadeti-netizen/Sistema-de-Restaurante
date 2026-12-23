// Tratamento dos 14 logotipos oficiais (escopo 22/12/2026, rodada 21) — script de referência do procedimento aplicado.
// Uso (da raiz do repositório, dependências instaladas): `node docs/RM-CONEXAO-BANCARIA/tratamento-logotipos.mjs`
// Entrada: docs/RM-CONEXAO-BANCARIA/logos-recebidos/* (originais preservados — nunca são alterados)
// Saída:   apps/web/public/brands/* (derivadas: 11 quadradas 512x512 + 3 faixas horizontais 12:5 768x320)
// Regras: recorte da área útil (margens externas), ampliação individual preservando a proporção, centralização exata
// e fundo uniforme (branco do arquivo, cor sólida da marca ou continuação da degradação pelas colunas de borda).
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
const WT = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]+$/, '');
const require = createRequire(`${WT}/package.json`);
const sharp = require('sharp');
const SRC = `${WT}/docs/RM-CONEXAO-BANCARIA/logos-recebidos`;
const OUT = `${WT}/apps/web/public/brands`;
const SQ = 512, WD_W = 768, WD_H = 320;
const RECIPES = [
  { slug: 'sicredi', out: 'sicredi.png', src: 'sicredi.jpg', group: 'square', kind: 'white' },
  { slug: 'sicoob', out: 'sicoob.png', src: 'Sicoob.jpg', group: 'square', kind: 'tile' },
  { slug: 'bb', out: 'bb.png', src: 'Banco do Brasil.png', group: 'square', kind: 'tile' },
  { slug: 'itau', out: 'itau.png', src: 'Itau.png', group: 'square', kind: 'tile-trim' },
  { slug: 'bradesco', out: 'bradesco.png', src: 'Bradesco.jpg', group: 'square', kind: 'tile' },
  { slug: 'santander', out: 'santander.png', src: 'Santander.png', group: 'square', kind: 'white' },
  { slug: 'nubank', out: 'nubank.png', src: 'nubank.png', group: 'square', kind: 'tile' },
  { slug: 'c6', out: 'c6.png', src: 'c6 bank.jpg', group: 'square', kind: 'tile' },
  { slug: 'btg', out: 'btg.png', src: 'btg pactual.png', group: 'square', kind: 'flat-mark', fill: [1, 34, 106] },
  { slug: 'mercadopago', out: 'mercado-pago.png', src: 'mercado pago.png', group: 'square', kind: 'white' },
  { slug: 'picpay', out: 'picpay.png', src: 'PicPay.png', group: 'square', kind: 'flat-mark', fill: [1, 62, 39] },
  { slug: 'caixa', out: 'caixa.webp', src: 'caixa.webp', group: 'wide', kind: 'banner' },
  { slug: 'inter', out: 'inter-empresas.png', src: 'inter.jpg', group: 'wide', kind: 'white' },
  { slug: 'pagbank', out: 'pagbank.webp', src: 'pagbank.jpg', group: 'wide', kind: 'banner' },
];
const raw = async (buf) => { const r = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, w: r.info.width, h: r.info.height, ch: r.info.channels }; };
const pxAt = (img, x, y) => { const i = (y * img.w + x) * img.ch; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
const bboxOf = (img, isContent) => {
  let minX = img.w, minY = img.h, maxX = -1, maxY = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (isContent(pxAt(img, x, y))) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
};
const diff = (a, b, T) => Math.abs(a[0] - b[0]) > T || Math.abs(a[1] - b[1]) > T || Math.abs(a[2] - b[2]) > T;
const report = [];
const originals = {};
const WHITE = { r: 255, g: 255, b: 255 };
for (const r of RECIPES) {
  const srcBuf = readFileSync(`${SRC}/${r.src}`);
  originals[r.src] = createHash('sha256').update(srcBuf).digest('hex');
  const meta = await sharp(srcBuf).metadata();
  const img = await raw(srcBuf);
  const W = r.group === 'square' ? SQ : WD_W, H = r.group === 'square' ? SQ : WD_H;
  let pipeline;
  if (r.kind === 'tile') {
    pipeline = sharp(srcBuf).resize(W, H, { fit: 'fill' }).flatten({ background: WHITE });
    report.push(`${r.slug}: tile ${meta.width}x${meta.height} -> ${W}x${H} (full-bleed, sem recorte)`);
  } else if (r.kind === 'tile-trim') {
    const bg = pxAt(img, 0, 0);
    const box = bboxOf(img, p => p[3] >= 8 && diff(p, bg, 26));
    const cut = await sharp(srcBuf).extract(box).png().toBuffer();
    pipeline = sharp(cut).resize(W, H, { fit: 'contain', background: { ...WHITE, alpha: 1 } }).flatten({ background: WHITE });
    report.push(`${r.slug}: tile-trim bbox=${box.left},${box.top} ${box.width}x${box.height} (de ${img.w}x${img.h}) -> contido em ${W}x${H}`);
  } else if (r.kind === 'white') {
    const whitePx = [255, 255, 255, 255];
    const box = bboxOf(img, p => p[3] >= 8 && diff(p, whitePx, 24) && !(p[0] > 244 && p[1] > 244 && p[2] > 244));
    const trimmed = await sharp(srcBuf).extract(box).png().toBuffer();
    const maxW = Math.round(W * 0.95), maxH = Math.round(H * (r.group === 'square' ? 0.95 : 0.92));
    const art = await sharp(trimmed).resize(maxW, maxH, { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    pipeline = sharp({ create: { width: W, height: H, channels: 4, background: { ...WHITE, alpha: 1 } } })
      .composite([{ input: art.data, left: Math.round((W - art.info.width) / 2), top: Math.round((H - art.info.height) / 2) }]).flatten({ background: WHITE });
    report.push(`${r.slug}: white bbox=${box.left},${box.top} ${box.width}x${box.height} (de ${img.w}x${img.h}) -> arte ${art.info.width}x${art.info.height} em ${W}x${H}`);
  } else if (r.kind === 'flat-mark') {
    const fill = r.fill;
    const bgPx = pxAt(img, 0, 0);
    const box = bboxOf(img, p => p[3] >= 8 && diff(p, bgPx, 24));
    const pad = 2;
    const l = Math.max(0, box.left - pad), t = Math.max(0, box.top - pad);
    const cropBox = { left: l, top: t, width: Math.min(img.w - l, box.width + pad * 2), height: Math.min(img.h - t, box.height + pad * 2) };
    const trimmed = await sharp(srcBuf).extract(cropBox).png().toBuffer();
    const art = await sharp(trimmed).resize(Math.round(W * 0.94), Math.round(H * 0.94), { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    pipeline = sharp({ create: { width: W, height: H, channels: 4, background: { r: fill[0], g: fill[1], b: fill[2], alpha: 1 } } })
      .composite([{ input: art.data, left: Math.round((W - art.info.width) / 2), top: Math.round((H - art.info.height) / 2) }]).flatten({ background: { r: fill[0], g: fill[1], b: fill[2] } });
    report.push(`${r.slug}: flat-mark bbox=${box.left},${box.top} ${box.width}x${box.height} cor=rgb(${fill.join(',')}) -> arte ${art.info.width}x${art.info.height} em ${W}x${H}`);
  } else if (r.kind === 'banner') {
    const scaled = await sharp(srcBuf).resize(WD_W, WD_H, { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    const sw = scaled.info.width, sh = scaled.info.height;
    const gapL = Math.floor((WD_W - sw) / 2), gapR = WD_W - sw - gapL, top = Math.round((WD_H - sh) / 2);
    const stripW = Math.min(24, sw);
    const leftStrip = await sharp(scaled.data).extract({ left: 0, top: 0, width: stripW, height: sh }).resize(gapL || 1, sh, { fit: 'fill', kernel: 'cubic' }).png().toBuffer();
    const rightStrip = await sharp(scaled.data).extract({ left: sw - stripW, top: 0, width: stripW, height: sh }).resize(gapR || 1, sh, { fit: 'fill', kernel: 'cubic' }).png().toBuffer();
    const comps = [];
    if (gapL > 0) comps.push({ input: leftStrip, left: 0, top });
    comps.push({ input: scaled.data, left: gapL, top });
    if (gapR > 0) comps.push({ input: rightStrip, left: gapL + sw, top });
    pipeline = sharp({ create: { width: WD_W, height: WD_H, channels: 4, background: { ...WHITE, alpha: 1 } } }).composite(comps).flatten({ background: WHITE });
    report.push(`${r.slug}: banner ${meta.width}x${meta.height} -> ${sw}x${sh} + continuação lateral ${gapL}/${gapR}px = ${WD_W}x${WD_H}`);
  }
  const outBuf = r.out.endsWith('.webp')
    ? await pipeline.webp({ quality: 92, effort: 6 }).toBuffer()
    : await pipeline.png({ compressionLevel: 9 }).toBuffer();
  writeFileSync(`${OUT}/${r.out}`, outBuf);
  const om = await sharp(outBuf).metadata();
  report.push(`  => ${r.out} ${om.width}x${om.height} ${om.format} ${outBuf.length}B`);
  const oimg = await raw(outBuf);
  const corner = pxAt(oimg, 0, 0);
  const nearWhite = p => p[0] > 244 && p[1] > 244 && p[2] > 244;
  const ob = bboxOf(oimg, p => p[3] >= 8 && !nearWhite(p) && diff(p, corner, 22));
  if (ob) report.push(`  fill: arte ${ob.width}x${ob.height} (${(ob.width / oimg.w * 100).toFixed(1)}% larg x ${(ob.height / oimg.h * 100).toFixed(1)}% alt; area ${(ob.width * ob.height / (oimg.w * oimg.h) * 100).toFixed(1)}%)`);
  else report.push('  fill: full-bleed (arte = quadro inteiro)');
}
writeFileSync(`${tmpdir()}/cb_process.txt`, report.join('\n') + '\n\nORIGINAL_SHA256\n' + JSON.stringify(originals, null, 1), 'utf8');
console.log(report.join('\n'));
