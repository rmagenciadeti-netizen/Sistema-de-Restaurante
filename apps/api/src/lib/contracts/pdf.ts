import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ContractDocument, DocBlock } from './types';

// A4, black/gold/white identity of the RM Restaurant. Text is laid out here (wrapping, justification, tables, page breaks); header and footer are painted last,
// when the page count is known, so every page says "Página X de Y".
const W = 595.28; const H = 841.89;
const M = { l: 56, r: 56, top: 100, bottom: 70 };
const CONTENT_W = W - M.l - M.r;
const BLACK = rgb(0.07, 0.07, 0.07); const GOLD = rgb(0.72, 0.55, 0.13); const GRAY = rgb(0.38, 0.38, 0.38); const LIGHT = rgb(0.97, 0.95, 0.9); const LINE = rgb(0.8, 0.8, 0.8); const WHITE = rgb(1, 1, 1);

// Standard PDF fonts only encode WinAnsi: anything else is mapped to a safe look-alike instead of failing the whole document.
const WIN_EXTRA = new Set([0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178]);
const FALLBACK: Record<string, string> = { '→': '->', '←': '<-', '≥': '>=', '≤': '<=', '✓': 'x', '✔': 'x', '☐': '[ ]', '−': '-', '‑': '-', '\u202f': ' ', '\u2009': ' ' };
export function winAnsi(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    if (code === 0x0a || code === 0x0d || code === 0x09) out += ' ';
    else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_EXTRA.has(code)) out += ch;
    else if (FALLBACK[ch]) out += FALLBACK[ch];
    else { const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); out += base && base.charCodeAt(0) >= 0x20 && base.charCodeAt(0) <= 0x7e ? base[0] : ''; }
  }
  return out;
}

type Fonts = { regular: PDFFont; bold: PDFFont };

class Layout {
  pages: PDFPage[] = [];
  page!: PDFPage; y = 0;
  private widths = new Map<string, number>();
  constructor(readonly pdf: PDFDocument, readonly fonts: Fonts) {}
  newPage() { this.page = this.pdf.addPage([W, H]); this.pages.push(this.page); this.y = H - M.top; return this.page; }
  ensure(height: number) { if (!this.page || this.y - height < M.bottom) this.newPage(); }
  // Viewers do not apply kerning to plain text-showing operators, while pdf-lib's own measure subtracts kerning pairs: widths are summed glyph by glyph so
  // what is measured is exactly what is drawn (otherwise justified lines get cramped gaps and can overflow the margin).
  width(text: string, font: PDFFont, size: number) {
    let total = 0;
    for (const ch of winAnsi(text)) {
      const key = `${font.name}|${ch}`; let w = this.widths.get(key);
      if (w === undefined) { w = font.widthOfTextAtSize(ch, 1000) / 1000; this.widths.set(key, w); }
      total += w;
    }
    return total * size;
  }

  wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const lines: string[] = []; let line = '';
    for (const word of winAnsi(text).split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.width(candidate, font, size) <= maxWidth) { line = candidate; continue; }
      if (line) lines.push(line);
      let rest = word;
      while (this.width(rest, font, size) > maxWidth) {
        let cut = rest.length - 1; while (cut > 1 && this.width(rest.slice(0, cut), font, size) > maxWidth) cut -= 1;
        lines.push(rest.slice(0, cut)); rest = rest.slice(cut);
      }
      line = rest;
    }
    if (line) lines.push(line);
    return lines.length ? lines : [''];
  }

  text(value: string, x: number, y: number, font: PDFFont, size: number, color = BLACK) { this.page.drawText(winAnsi(value), { x, y, font, size, color }); }

  paragraph(text: string, o: { size?: number; bold?: boolean; indent?: number; justify?: boolean; color?: ReturnType<typeof rgb>; after?: number; center?: boolean } = {}) {
    const size = o.size ?? 10; const font = o.bold ? this.fonts.bold : this.fonts.regular; const lead = size * 1.45; const x0 = M.l + (o.indent ?? 0); const maxW = CONTENT_W - (o.indent ?? 0);
    const lines = this.wrap(text, font, size, maxW);
    lines.forEach((line, index) => {
      this.ensure(lead + 2); this.y -= lead;
      const last = index === lines.length - 1;
      if (o.center) this.text(line, x0 + (maxW - this.width(line, font, size)) / 2, this.y, font, size, o.color);
      else if (o.justify !== false && !last && !o.bold) {
        const words = line.split(' '); const natural = this.width(line, font, size);
        if (words.length > 1 && natural > maxW * 0.7) {
          const gap = (maxW - (natural - (words.length - 1) * this.width(' ', font, size))) / (words.length - 1);
          let x = x0; words.forEach(word => { this.text(word, x, this.y, font, size, o.color); x += this.width(word, font, size) + gap; });
        } else this.text(line, x0, this.y, font, size, o.color);
      } else this.text(line, x0, this.y, font, size, o.color);
    });
    this.y -= o.after ?? 5;
  }

  heading(text: string) {
    this.ensure(70); this.y -= 14;
    this.page.drawRectangle({ x: M.l, y: this.y - 3, width: 3, height: 13, color: GOLD });
    this.text(text, M.l + 9, this.y, this.fonts.bold, 10.5, BLACK); this.y -= 6;
  }

  list(items: string[]) {
    items.forEach((item, index) => {
      const marker = `${String.fromCharCode(97 + (index % 26))})`; const lines = this.wrap(item, this.fonts.regular, 10, CONTENT_W - 30);
      lines.forEach((line, i) => { this.ensure(15); this.y -= 14.5; if (i === 0) this.text(marker, M.l + 12, this.y, this.fonts.regular, 10); this.text(line, M.l + 30, this.y, this.fonts.regular, 10); });
    });
    this.y -= 5;
  }

  kv(rows: [string, string][]) {
    const labelW = CONTENT_W * 0.4; const valueW = CONTENT_W - labelW - 12;
    for (const [label, value] of rows) {
      const labelLines = this.wrap(label, this.fonts.bold, 9, labelW - 10); const valueLines = this.wrap(value, this.fonts.regular, 9, valueW);
      const rowH = Math.max(labelLines.length, valueLines.length) * 12.5 + 7;
      this.ensure(rowH + 2);
      this.page.drawRectangle({ x: M.l, y: this.y - rowH, width: labelW, height: rowH, color: LIGHT });
      this.page.drawLine({ start: { x: M.l, y: this.y - rowH }, end: { x: M.l + CONTENT_W, y: this.y - rowH }, thickness: 0.4, color: LINE });
      labelLines.forEach((line, i) => this.text(line, M.l + 6, this.y - 12 - i * 12.5, this.fonts.bold, 9, BLACK));
      valueLines.forEach((line, i) => this.text(line, M.l + labelW + 6, this.y - 12 - i * 12.5, this.fonts.regular, 9, BLACK));
      this.y -= rowH;
    }
    this.y -= 8;
  }

  table(head: string[], widths: number[], rows: string[][], align: ('L' | 'R' | 'C')[] = []) {
    const cols = widths.map(w => w * CONTENT_W);
    const drawHead = () => {
      this.ensure(24);
      this.page.drawRectangle({ x: M.l, y: this.y - 20, width: CONTENT_W, height: 20, color: BLACK });
      let x = M.l; head.forEach((cell, i) => { this.text(cell, x + 5, this.y - 13.5, this.fonts.bold, 8.5, WHITE); x += cols[i]; });
      this.y -= 20;
    };
    drawHead();
    rows.forEach((row, rowIndex) => {
      const cells = row.map((cell, i) => this.wrap(cell, this.fonts.regular, 8.5, cols[i] - 10));
      const rowH = Math.max(...cells.map(lines => lines.length)) * 11.5 + 8;
      if (this.y - rowH < M.bottom) { this.newPage(); drawHead(); }
      if (rowIndex % 2 === 0) this.page.drawRectangle({ x: M.l, y: this.y - rowH, width: CONTENT_W, height: rowH, color: LIGHT });
      this.page.drawLine({ start: { x: M.l, y: this.y - rowH }, end: { x: M.l + CONTENT_W, y: this.y - rowH }, thickness: 0.4, color: LINE });
      let x = M.l;
      cells.forEach((lines, i) => {
        lines.forEach((line, k) => {
          const w = this.width(line, this.fonts.regular, 8.5); const a = align[i] ?? 'L';
          const tx = a === 'R' ? x + cols[i] - 5 - w : a === 'C' ? x + (cols[i] - w) / 2 : x + 5;
          this.text(line, tx, this.y - 12 - k * 11.5, this.fonts.regular, 8.5, BLACK);
        });
        x += cols[i];
      });
      this.y -= rowH;
    });
    this.y -= 8;
  }

  signatures(parties: { role: string; name: string; detail: string }[]) {
    this.ensure(150); this.y -= 30;
    const colW = (CONTENT_W - 30) / parties.length;
    parties.forEach((party, i) => {
      const x = M.l + i * (colW + 30);
      this.page.drawLine({ start: { x, y: this.y }, end: { x: x + colW, y: this.y }, thickness: 0.8, color: BLACK });
      this.text(party.role, x, this.y - 13, this.fonts.bold, 9, BLACK);
      this.wrap(party.name, this.fonts.regular, 9, colW).forEach((line, k) => this.text(line, x, this.y - 25 - k * 11, this.fonts.regular, 9, BLACK));
      this.wrap(party.detail, this.fonts.regular, 7.5, colW).forEach((line, k) => this.text(line, x, this.y - 25 - 11 - k * 9.5, this.fonts.regular, 7.5, GRAY));
    });
    this.y -= 80;
  }

  block(block: DocBlock) {
    switch (block.t) {
      case 'title': this.paragraph(block.text, { size: 14, bold: true, center: true, after: 3 }); break;
      case 'subtitle': this.paragraph(block.text, { size: 10, center: true, color: GRAY, after: 8 }); this.page.drawLine({ start: { x: M.l + 120, y: this.y + 2 }, end: { x: W - M.r - 120, y: this.y + 2 }, thickness: 1.2, color: GOLD }); this.y -= 8; break;
      case 'heading': this.heading(block.text); break;
      case 'para': this.paragraph(block.text, { bold: block.bold }); break;
      case 'list': this.list(block.items); break;
      case 'table': this.table(block.head, block.widths, block.rows, block.align); break;
      case 'kv': this.kv(block.rows); break;
      case 'signatures': this.signatures(block.parties); break;
      case 'spacer': this.y -= block.h; break;
    }
  }

  // Header, footer and (for drafts) the watermark; called once all pages exist.
  decorate(o: { headerLeft: string; headerSub: string; headerRight: string; footerLeft: string; pageLabel: (index: number, total: number) => string; watermark?: string }) {
    const total = this.pages.length;
    this.pages.forEach((page, index) => {
      const draw = (value: string, x: number, y: number, font: PDFFont, size: number, color = BLACK) => page.drawText(winAnsi(value), { x, y, font, size, color });
      draw(o.headerLeft, M.l, H - 48, this.fonts.bold, 12, BLACK); draw(o.headerSub, M.l, H - 61, this.fonts.regular, 8, GRAY);
      const right = winAnsi(o.headerRight); draw(right, W - M.r - this.width(right, this.fonts.regular, 8.5), H - 48, this.fonts.regular, 8.5, BLACK);
      page.drawLine({ start: { x: M.l, y: H - 72 }, end: { x: W - M.r, y: H - 72 }, thickness: 1.4, color: GOLD });
      page.drawLine({ start: { x: M.l, y: 50 }, end: { x: W - M.r, y: 50 }, thickness: 0.6, color: GOLD });
      draw(o.footerLeft, M.l, 36, this.fonts.regular, 7.5, GRAY);
      const label = winAnsi(o.pageLabel(index + 1, total)); draw(label, W - M.r - this.width(label, this.fonts.bold, 8), 36, this.fonts.bold, 8, BLACK);
      if (o.watermark) page.drawText(winAnsi(o.watermark), { x: 95, y: 250, size: 40, font: this.fonts.bold, color: rgb(0.85, 0.2, 0.2), opacity: 0.1, rotate: degrees(40) });
    });
  }
}

async function newDocument(meta: { title: string; author: string; createdAt: Date }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(winAnsi(meta.title)); pdf.setAuthor(winAnsi(meta.author)); pdf.setSubject('Contrato de licenciamento de uso de software (SaaS) — RM Restaurant');
  pdf.setCreator('RM Restaurant'); pdf.setProducer('RM Restaurant'); pdf.setCreationDate(meta.createdAt); pdf.setModificationDate(meta.createdAt);
  return { pdf, fonts: { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) } };
}

// The original PDF of a version: generated once and stored, never rendered again for the same version.
export async function renderContractPdf(document: ContractDocument): Promise<Buffer> {
  const { meta } = document; const createdAt = new Date(meta.issuedAt);
  const { pdf, fonts } = await newDocument({ title: `${meta.title} - ${meta.client.name}`, author: meta.provider.legalName, createdAt });
  const layout = new Layout(pdf, fonts); layout.newPage();
  for (const block of document.blocks) layout.block(block);
  layout.decorate({
    headerLeft: meta.provider.name, headerSub: 'Licenciamento de software SaaS — RM Restaurant', headerRight: `${meta.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} nº ${meta.number} · v${meta.version}`,
    footerLeft: `${meta.number} · v${meta.version} · ${meta.client.name} · CNPJ ${meta.client.cnpj}`, pageLabel: (i, n) => `Página ${i} de ${n}`,
    watermark: meta.legalReviewed ? undefined : 'MINUTA - SEM VALIDADE',
  });
  return Buffer.from(await pdf.save());
}

export type CertificateData = {
  contractNumber: string; kind: 'CONTRACT' | 'ADDENDUM'; version: number; clientName: string; clientCnpj: string; originalPdfHash: string; contentHash: string;
  provider: { legalName: string; cnpj: string; representative: string; sentBy: string; sentAt: string; ip: string | null };
  signer: { name: string; role: string; cpfMasked: string; email: string };
  signedAt: string; ip: string; userAgent: string;
  authentication: string[]; timeline: { at: string; label: string }[];
  signatureHash: string; seal: string; legalNotice: string;
};
const brTime = (iso: string) => `${new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (Brasília) · ${iso}`;

// Signed PDF = the stored original, untouched, plus the certificate pages. The original pages keep their exact content.
export async function appendCertificate(originalPdf: Buffer, data: CertificateData): Promise<Buffer> {
  const pdf = await PDFDocument.load(originalPdf);
  const fonts: Fonts = { regular: await pdf.embedFont(StandardFonts.Helvetica), bold: await pdf.embedFont(StandardFonts.HelveticaBold) };
  const originalPages = pdf.getPageCount();
  const layout = new Layout(pdf, fonts); layout.newPage();
  layout.paragraph('CERTIFICADO DE ASSINATURA ELETRÔNICA', { size: 14, bold: true, center: true, after: 3 });
  layout.paragraph(`${data.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} nº ${data.contractNumber} — versão ${data.version}`, { size: 10, center: true, color: GRAY, after: 10 });
  layout.heading('DOCUMENTO');
  layout.kv([['Documento', `${data.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} nº ${data.contractNumber} (v${data.version})`], ['Cliente', `${data.clientName} — CNPJ ${data.clientCnpj}`], ['Páginas do documento original', String(originalPages)], ['SHA-256 do PDF original', data.originalPdfHash], ['SHA-256 do conteúdo', data.contentHash]]);
  layout.heading('SIGNATÁRIOS');
  layout.kv([
    ['RM AGÊNCIA DE TI', `${data.provider.legalName} — CNPJ ${data.provider.cnpj}. Representada por ${data.provider.representative}; envio autorizado por ${data.provider.sentBy} em ${brTime(data.provider.sentAt)}${data.provider.ip ? `, IP ${data.provider.ip}` : ''}.`],
    ['CLIENTE', `${data.signer.name} (${data.signer.role}) — CPF ${data.signer.cpfMasked} — ${data.signer.email}`],
    ['Assinado em', brTime(data.signedAt)], ['Endereço IP', data.ip || 'não informado'], ['Dispositivo (user-agent)', data.userAgent || 'não informado'],
  ]);
  layout.heading('AUTENTICAÇÃO E EVIDÊNCIAS');
  layout.list(data.authentication);
  layout.heading('HISTÓRICO DE EVENTOS');
  layout.table(['Data e hora', 'Evento'], [0.38, 0.62], data.timeline.map(item => [brTime(item.at).split(' · ')[0], item.label]));
  layout.ensure(190);
  layout.heading('INTEGRIDADE');
  layout.kv([['Hash da assinatura (SHA-256)', data.signatureHash], ['Selo de integridade (HMAC-SHA256)', data.seal]]);
  layout.paragraph(data.legalNotice, { size: 8.5, color: GRAY });
  layout.decorate({
    headerLeft: data.provider.legalName, headerSub: 'Certificado de assinatura eletrônica', headerRight: `Nº ${data.contractNumber} · v${data.version}`,
    footerLeft: `Certificado de assinatura · ${data.contractNumber} · v${data.version}`, pageLabel: (i, n) => `Certificado — página ${i} de ${n}`,
  });
  return Buffer.from(await pdf.save());
}

export async function pdfPageCount(bytes: Buffer): Promise<number> { return (await PDFDocument.load(bytes)).getPageCount(); }
