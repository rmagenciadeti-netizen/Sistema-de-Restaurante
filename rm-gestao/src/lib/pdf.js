'use strict';

// Escritor de PDF mínimo e válido (PDF 1.4, fonte Helvetica padrão, WinAnsiEncoding).
// Sem dependências externas. Gera documentos de texto paginados (A4) usados em contratos e boletos/segunda via.

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 50;
const MARGIN_TOP = 56;
const MARGIN_BOTTOM = 56;

function sanitizeWinAnsi(str) {
  return String(str)
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '\u0095')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x00-\xFF]/g, '?');
}

function escapePdfText(str) {
  return sanitizeWinAnsi(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

// Quebra texto em linhas de acordo com largura aproximada em pontos para a fonte/tamanho.
function wrapLine(text, size, maxWidth) {
  const charW = size * 0.5; // Helvetica: largura média conservadora
  const maxChars = Math.max(10, Math.floor(maxWidth / charW));
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    if ((current + (current ? ' ' : '') + word).length <= maxChars) {
      current = current ? `${current} ${word}` : word;
    } else {
      if (current) lines.push(current);
      if (word.length > maxChars) {
        let rest = word;
        while (rest.length > maxChars) {
          lines.push(rest.slice(0, maxChars));
          rest = rest.slice(maxChars);
        }
        current = rest;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

/**
 * Renderiza uma lista de blocos de conteúdo em um PDF.
 * blocks: [{ type: 'title'|'heading'|'text'|'spacer'|'line'|'kv', text?, left?, right?, size?, bold? }]
 */
function renderPdf(blocks, opts = {}) {
  const title = opts.title || 'Documento';
  const pages = [[]]; // cada página: lista de operadores de texto
  let y = PAGE_H - MARGIN_TOP;

  const newPage = () => {
    pages.push([]);
    y = PAGE_H - MARGIN_TOP;
  };
  const ensure = (needed) => {
    if (y - needed < MARGIN_BOTTOM) newPage();
  };
  const drawLine = (text, x, size, bold) => {
    const font = bold ? '/F2' : '/F1';
    pages[pages.length - 1].push(
      `BT ${font} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapePdfText(text)}) Tj ET`
    );
  };

  for (const block of blocks) {
    const type = block.type || 'text';
    if (type === 'spacer') {
      y -= block.size || 10;
      continue;
    }
    if (type === 'pagebreak') {
      newPage();
      continue;
    }
    if (type === 'rule') {
      ensure(12);
      y -= 4;
      pages[pages.length - 1].push(`${MARGIN_X} ${y.toFixed(2)} m ${(PAGE_W - MARGIN_X).toFixed(2)} ${y.toFixed(2)} l S`);
      y -= 8;
      continue;
    }
    if (type === 'title' || type === 'heading') {
      const size = block.size || (type === 'title' ? 16 : 12);
      const lines = wrapLine(block.text || '', size, PAGE_W - MARGIN_X * 2);
      ensure(lines.length * (size + 5) + 6);
      for (const line of lines) {
        y -= size + 4;
        drawLine(line, MARGIN_X, size, true);
      }
      y -= 4;
      continue;
    }
    if (type === 'kv') {
      const size = block.size || 10;
      ensure(size + 6);
      y -= size + 3;
      drawLine(String(block.left || ''), MARGIN_X, size, Boolean(block.bold));
      drawLine(String(block.right || ''), PAGE_W / 2 + 4, size, Boolean(block.bold));
      continue;
    }
    // text
    const size = block.size || 10;
    const raw = String(block.text || '');
    const paragraphs = raw.split(/\r?\n/);
    for (const para of paragraphs) {
      const lines = para === '' ? [''] : wrapLine(para, size, PAGE_W - MARGIN_X * 2);
      ensure(lines.length * (size + 4));
      for (const line of lines) {
        y -= size + 4;
        if (line) drawLine(line, MARGIN_X, size, Boolean(block.bold));
      }
      y -= block.paragraphGap == null ? 3 : block.paragraphGap;
    }
  }

  return buildPdf(pages, title);
}

function buildPdf(pages, title) {
  // Objetos: 1 Catalog, 2 Pages, 3 Fonte F1, 4 Fonte F2 (+ por página: Page e Contents)
  const objects = [];
  const pageObjectIds = [];
  const contentIds = [];

  // reserva: 1 catalog, 2 pages, 3 font, 4 font
  objects[1] = null;
  objects[2] = null;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  let nextId = 5;
  for (const ops of pages) {
    const contentId = nextId++;
    const pageId = nextId++;
    contentIds.push(contentId);
    pageObjectIds.push(pageId);
    const stream = ['0.2 w 0 0 0 RG', ...ops].join('\n');
    objects[contentId] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(2)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`;
  }
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjectIds.length} >>`;

  const chunks = [];
  let offset = 0;
  const push = (str) => {
    const buf = Buffer.from(str, 'latin1');
    chunks.push(buf);
    offset += buf.length;
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [];
  for (let i = 1; i < nextId; i += 1) {
    offsets[i] = offset;
    push(`${i} 0 obj\n${objects[i]}\nendobj\n`);
  }
  const xrefOffset = offset;
  let xref = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (let i = 1; i < nextId; i += 1) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const safeTitle = escapePdfText(String(title).replace(/[^\x20-\xFF]/g, ' '));
  push(xref);
  push(
    `trailer\n<< /Size ${nextId} /Root 1 0 R /Info << /Title (${safeTitle}) /Producer (RM Gestao Empresarial) >> >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`
  );

  return Buffer.concat(chunks);
}

module.exports = { renderPdf, wrapLine };
