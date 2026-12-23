// Tratamento dos 14 logotipos oficiais (escopo 22/12/2026, rodadas 22–23) — script de referência do procedimento aplicado.
// Uso (da raiz do repositório, dependências instaladas): `node docs/RM-CONEXAO-BANCARIA/tratamento-logotipos.mjs`
// Entrada: docs/RM-CONEXAO-BANCARIA/logos-recebidos/* (originais preservados — nunca são alterados)
// Saída:   apps/web/public/brands/* — TODAS quadradas 512x512 full-bleed (moldura 1:1 para todas as instituições,
//          padrão BrandMark do RM Connect: arte = quadrado inteiro). Cantos brancos de ícones arredondados são
//          preenchidos com a própria cor da marca (Sicoob, Itaú, Nubank, C6); banners (Caixa, PagBank) são compostos
//          no quadrado por recorte central mantendo a marca inteira e sem deformar; BTG/PicPay têm a marca ampliada
//          sobre a cor original; marcas de fundo próprio (Sicredi, Santander, Mercado Pago e Inter Empresas — este
//          último a nova arte "inter empresas.png", fundo creme rgb(255,249,239) — rodada 23) preservam o fundo do arquivo.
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
const S = 512;
const WHITE = { r: 255, g: 255, b: 255 };
const RECIPES = [
  { slug: 'sicredi', out: 'sicredi.png', src: 'sicredi.jpg', kind: 'own-bg' },
  { slug: 'sicoob', out: 'sicoob.png', src: 'Sicoob.jpg', kind: 'corner-fill' },
  { slug: 'bb', out: 'bb.png', src: 'Banco do Brasil.png', kind: 'tile' },
  { slug: 'caixa', out: 'caixa.webp', src: 'caixa.webp', kind: 'banner-square' },
  { slug: 'itau', out: 'itau.png', src: 'Itau.png', kind: 'corner-fill-trim' },
  { slug: 'bradesco', out: 'bradesco.png', src: 'Bradesco.jpg', kind: 'tile' },
  { slug: 'santander', out: 'santander.png', src: 'Santander.png', kind: 'own-bg' },
  // Inter Empresas: nova arte recebida pelo proprietário em 22/12 (rodada 23) — "inter empresas.png" (fundo creme próprio).
  { slug: 'inter', out: 'inter-empresas-2.png', src: 'inter empresas.png', kind: 'own-bg' },
  { slug: 'nubank', out: 'nubank.png', src: 'nubank.png', kind: 'corner-fill' },
  { slug: 'c6', out: 'c6.png', src: 'c6 bank.jpg', kind: 'corner-fill' },
  { slug: 'btg', out: 'btg.png', src: 'btg pactual.png', kind: 'flat-mark', fill: [1, 34, 106] },
  { slug: 'mercadopago', out: 'mercado-pago.png', src: 'mercado pago.png', kind: 'own-bg' },
  { slug: 'pagbank', out: 'pagbank.webp', src: 'pagbank.jpg', kind: 'banner-square' },
  { slug: 'picpay', out: 'picpay.png', src: 'PicPay.png', kind: 'flat-mark', fill: [1, 62, 39] },
];
const rawOf = async buf => { const r = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return { data: r.data, w: r.info.width, h: r.info.height }; };
const rawPng = (data, w, h) => sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
const diff = (a, b, T) => Math.abs(a[0] - b[0]) > T || Math.abs(a[1] - b[1]) > T || Math.abs(a[2] - b[2]) > T;
const bboxOf = (img, isContent) => {
  let minX = img.w, minY = img.h, maxX = -1, maxY = -1;
  const px = (x, y) => { const i = (y * img.w + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2], img.data[i + 3]]; };
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (isContent(px(x, y))) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
};
// Preenche com a cor da marca os cantos claros/brancos conectados às bordas (ícones arredondados sobre branco).
function fillCorners(data, w, h) {
  const idx = (x, y) => (y * w + x) * 4;
  const samples = [];
  for (const [x, y] of [[w >> 1, 4], [w >> 1, h - 5], [4, h >> 1], [w - 5, h >> 1]]) {
    const i = idx(x, y); const c = [data[i], data[i + 1], data[i + 2]];
    if (!(c[0] > 200 && c[1] > 200 && c[2] > 200)) samples.push(c);
  }
  const brand = [0, 1, 2].map(k => Math.round(samples.reduce((s, c) => s + c[k], 0) / Math.max(1, samples.length)));
  const visited = new Uint8Array(w * h);
  const isWhiteish = (x, y) => { const i = idx(x, y); const r = data[i], g = data[i + 1], b = data[i + 2]; const mn = Math.min(r, g, b), mx = Math.max(r, g, b); return mn > 110 && (mx - mn) < 110; };
  const stack = [];
  for (const [x, y] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]]) if (isWhiteish(x, y)) { stack.push([x, y]); visited[y * w + x] = 1; }
  let filled = 0;
  while (stack.length) {
    const [x, y] = stack.pop(); const i = idx(x, y);
    data[i] = brand[0]; data[i + 1] = brand[1]; data[i + 2] = brand[2]; data[i + 3] = 255; filled++;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || visited[ny * w + nx]) continue;
      if (isWhiteish(nx, ny)) { visited[ny * w + nx] = 1; stack.push([nx, ny]); }
    }
  }
  return { brand, filled };
}
const hex = c => '#' + c.slice(0, 3).map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const report = []; const marks = {}; const originals = {};
for (const r of RECIPES) {
  const srcBuf = readFileSync(`${SRC}/${r.src}`);
  originals[r.src] = createHash('sha256').update(srcBuf).digest('hex');
  const meta = await sharp(srcBuf).metadata();
  const srcRaw = await rawOf(srcBuf);
  let pipeline;
  if (r.kind === 'tile') {
    pipeline = sharp(srcBuf).resize(S, S, { fit: 'fill' }).flatten({ background: WHITE });
    report.push(`${r.slug}: tile full-bleed ${meta.width}x${meta.height} -> ${S}x${S}`);
  } else if (r.kind === 'corner-fill' || r.kind === 'corner-fill-trim') {
    let buf = srcBuf; let w = srcRaw.w, h = srcRaw.h; let raw = srcRaw.data;
    if (r.kind === 'corner-fill-trim') {
      const box = bboxOf(srcRaw, p => p[3] >= 8 && !(p[0] > 244 && p[1] > 244 && p[2] > 244));
      buf = await sharp(srcBuf).extract(box).png().toBuffer();
      const rr = await rawOf(buf); raw = rr.data; w = rr.w; h = rr.h;
      report.push(`${r.slug}: recorte da área útil ${box.width}x${box.height} (de ${srcRaw.w}x${srcRaw.h})`);
    }
    const { brand, filled } = fillCorners(raw, w, h);
    const fixed = await rawPng(raw, w, h);
    pipeline = sharp(fixed).resize(S, S, { fit: 'fill' }).flatten({ background: WHITE });
    report.push(`${r.slug}: cantos brancos preenchidos com rgb(${brand.join(',')}) — ${filled}px -> ${S}x${S}`);
  } else if (r.kind === 'own-bg') {
    // Fundo próprio do arquivo (branco ou creme, conforme a arte recebida): a cor do canto é preservada como fundo uniforme.
    const bg = [srcRaw.data[0], srcRaw.data[1], srcRaw.data[2]];
    const box = bboxOf(srcRaw, p => p[3] >= 8 && diff(p, bg, 24));
    const trimmed = await sharp(srcBuf).extract(box).png().toBuffer();
    const maxDim = Math.round(S * 0.95);
    const art = await sharp(trimmed).resize(maxDim, maxDim, { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    pipeline = sharp({ create: { width: S, height: S, channels: 4, background: { r: bg[0], g: bg[1], b: bg[2], alpha: 1 } } })
      .composite([{ input: art.data, left: Math.round((S - art.info.width) / 2), top: Math.round((S - art.info.height) / 2) }]).flatten({ background: { r: bg[0], g: bg[1], b: bg[2] } });
    report.push(`${r.slug}: fundo próprio rgb(${bg.join(',')}) — arte ${art.info.width}x${art.info.height} centralizada em ${S}x${S}`);
  } else if (r.kind === 'flat-mark') {
    const fill = r.fill;
    const bgPx = [srcRaw.data[0], srcRaw.data[1], srcRaw.data[2], srcRaw.data[3]];
    const box = bboxOf(srcRaw, p => p[3] >= 8 && diff(p, bgPx, 24));
    const l = Math.max(0, box.left - 2), t = Math.max(0, box.top - 2);
    const cropBox = { left: l, top: t, width: Math.min(srcRaw.w - l, box.width + 4), height: Math.min(srcRaw.h - t, box.height + 4) };
    const trimmed = await sharp(srcBuf).extract(cropBox).png().toBuffer();
    const art = await sharp(trimmed).resize(Math.round(S * 0.94), Math.round(S * 0.94), { fit: 'inside', kernel: 'lanczos3' }).png().toBuffer({ resolveWithObject: true });
    pipeline = sharp({ create: { width: S, height: S, channels: 4, background: { r: fill[0], g: fill[1], b: fill[2], alpha: 1 } } })
      .composite([{ input: art.data, left: Math.round((S - art.info.width) / 2), top: Math.round((S - art.info.height) / 2) }]).flatten({ background: { r: fill[0], g: fill[1], b: fill[2] } });
    report.push(`${r.slug}: marca ${box.width}x${box.height} ampliada para ${art.info.width}x${art.info.height} sobre rgb(${fill.join(',')}) em ${S}x${S}`);
  } else if (r.kind === 'banner-square') {
    const img = srcRaw;
    let minX = img.w, minY = img.h, maxX = -1, maxY = -1;
    for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
      const i = (y * img.w + x) * 4; const rr = img.data[i], gg = img.data[i + 1], bb = img.data[i + 2];
      const whiteish = rr > 170 && gg > 170 && bb > 170;
      const orange = rr > 190 && gg > 90 && gg < 190 && bb < 90;
      const yellow = rr > 200 && gg > 180 && bb < 140;
      if (whiteish || orange || yellow) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
    }
    const side = img.h;
    const x0 = Math.round((img.w - side) / 2);
    const marginL = minX - x0, marginR = x0 + side - 1 - maxX;
    if (marginL < 8 || marginR < 8) throw new Error(`${r.slug}: corte quadrado encostaria na marca (margens ${marginL}/${marginR})`);
    const cut = await sharp(srcBuf).extract({ left: x0, top: 0, width: side, height: side }).png().toBuffer();
    pipeline = sharp(cut).resize(S, S, { fit: 'fill' }).flatten({ background: WHITE });
    report.push(`${r.slug}: banner ${img.w}x${img.h} — quadrado central ${side}x${side} (x ${x0}..${x0 + side - 1}; marca ${maxX - minX + 1}x${maxY - minY + 1}, margens ${marginL}/${marginR}px) -> ${S}x${S}, fundo próprio`);
  }
  const outBuf = r.out.endsWith('.webp')
    ? await pipeline.webp({ quality: 92, effort: 6 }).toBuffer()
    : await pipeline.png({ compressionLevel: 9 }).toBuffer();
  writeFileSync(`${OUT}/${r.out}`, outBuf);
  const om = await sharp(outBuf).metadata();
  const o = await rawOf(outBuf);
  const at = (x, y) => { const i = (y * o.w + x) * 4; return [o.data[i], o.data[i + 1], o.data[i + 2]]; };
  const corners = [at(0, 0), at(o.w - 1, 0), at(0, o.h - 1), at(o.w - 1, o.h - 1)];
  const mids = [at(o.w >> 1, 6), at(o.w >> 1, o.h - 7), at(6, o.h >> 1), at(o.w - 7, o.h >> 1)];
  const bg = [0, 1, 2].map(k => Math.round(mids.reduce((s, c) => s + c[k], 0) / mids.length));
  marks[r.slug] = hex(bg);
  report.push(`  => ${r.out} ${om.width}x${om.height} ${om.format} ${outBuf.length}B | markBg=${hex(bg)} | cantos=${corners.map(c => c.join(',')).join(' | ')}`);
}
writeFileSync(`${tmpdir()}/cb_process3.txt`, report.join('\n') + '\n\nMARK_BG\n' + JSON.stringify(marks, null, 1) + '\n\nORIGINAL_SHA256\n' + JSON.stringify(originals, null, 1), 'utf8');
console.log(report.join('\n'));
