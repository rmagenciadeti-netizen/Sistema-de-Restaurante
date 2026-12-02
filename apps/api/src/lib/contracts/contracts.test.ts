import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { canonicalJson, formatCpf, hashOtp, hashToken, hmacHex, isValidCpf, maskCpf, maskEmail, newOtp, newToken, normalizeName, openBytes, openText, sealBytes, sealText, sha256Hex } from './crypto';
import { buildDocument, emptyContext, KNOWN_PLACEHOLDERS } from './document';
import { invitationMail, otpMail } from './mailer';
import { clientIp } from './net';
import { appendCertificate, pdfPageCount, renderContractPdf, winAnsi, type CertificateData } from './pdf';
import { sampleContext, sampleInput } from './sample.fixture';
import { DEFAULT_CLAUSES, DEFAULT_SETTINGS } from './default-template';
import { placeholderProblems } from './template';
import { loyaltyPenalty, remainingInstallments, loyaltyEnd, formatMoneyBr, addMonthsYmd } from './terms';
import type { DocBlock } from './types';

process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
const textOf = (blocks: DocBlock[]) => JSON.stringify(blocks);

test('loyalty penalty = remaining installments × monthly fee × 30% (art. 412/413: proportional, never above what is still owed)', () => {
  const terms = sampleContext().terms;
  // Cancellation effective on the first day: installments due Jan..Nov/2027 (Dec 10 falls after the 09/12 end) = 11.
  const full = loyaltyPenalty(terms, '2026-12-10');
  assert.equal(full.applicable, true);
  assert.equal(full.remainingInstallments, 11);
  assert.equal(full.amount, 1483.52);
  // Mid-way the balance shrinks: Jul..Nov = 5 installments.
  const half = loyaltyPenalty(terms, '2027-06-15');
  assert.equal(half.remainingInstallments, 5);
  assert.equal(half.amount, 674.33);
  assert.ok(half.amount < full.amount);
  // Fulfilled loyalty or the end date itself: no penalty.
  assert.equal(loyaltyPenalty(terms, '2027-12-09').applicable, false);
  assert.equal(loyaltyPenalty(terms, '2028-03-01').amount, 0);
  // Without loyalty there is no penalty at all.
  const none = loyaltyPenalty(sampleContext({ loyalty: false }).terms, '2027-01-01');
  assert.equal(none.applicable, false);
  assert.match(none.reason ?? '', /não possui fidelidade/);
  // The percentage is configurable.
  assert.equal(loyaltyPenalty({ ...terms, loyalty: { ...terms.loyalty, penaltyPercent: 50 } }, '2026-12-10').amount, 2472.53);
});

test('installments respect the due day in short months and the loyalty end date', () => {
  assert.equal(remainingInstallments('2027-03-31', '2027-01-15', 31), 3);
  assert.equal(remainingInstallments('2027-03-30', '2027-01-15', 31), 2, 'March 31 is after the end');
  assert.equal(remainingInstallments('2027-12-09', '2027-12-09', 10), 0);
  assert.equal(remainingInstallments('2027-12-09', '2027-12-10', 10), 0);
  assert.equal(loyaltyEnd('2026-12-10', 12, null), '2027-12-09');
  assert.equal(loyaltyEnd('2026-12-10', 12, '2027-11-30'), '2027-11-30');
  assert.equal(addMonthsYmd('2026-01-31', 1), '2026-02-28');
  assert.equal(formatMoneyBr(1234567.8), 'R$ 1.234.567,80');
});

test('sealing: AES-256-GCM round trip, purpose-bound, tamper-evident; hashes are reproducible', () => {
  const sealed = sealText('legal-rep-cpf', '52998224725');
  assert.equal(sealed.includes('52998224725'), false);
  assert.equal(openText('legal-rep-cpf', sealed), '52998224725');
  assert.throws(() => openText('legal-rep-rg', sealed), 'a value sealed for one purpose cannot be opened as another');
  const bytes = Buffer.from('%PDF-1.7 conteúdo binário');
  const box = sealBytes('contract-pdf', bytes);
  assert.deepEqual(openBytes('contract-pdf', box), bytes);
  const flipped = Buffer.from(box); flipped[flipped.length - 1] ^= 1;
  assert.throws(() => openBytes('contract-pdf', flipped));
  assert.equal(canonicalJson({ b: 1, a: { d: [3, { y: 1, x: undefined }], c: null } }), canonicalJson({ a: { c: null, d: [3, { x: undefined, y: 1 }] }, b: 1 }));
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.notEqual(hmacHex('evidence', 'x'), hmacHex('otp', 'x'));
});

test('signing tokens and one-time codes', () => {
  const token = newToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/, '256 bits, URL safe');
  assert.notEqual(newToken(), token);
  assert.notEqual(hashToken(token), token);
  const code = newOtp();
  assert.match(code, /^\d{6}$/);
  assert.equal(hashOtp(token, code), hashOtp(token, ` ${code} `));
  assert.notEqual(hashOtp(token, code), hashOtp(newToken(), code), 'a code is only valid for its own link');
});

test('CPF validation, masking and name comparison', () => {
  assert.equal(isValidCpf('529.982.247-25'), true);
  assert.equal(isValidCpf('52998224726'), false);
  assert.equal(isValidCpf('11111111111'), false);
  assert.equal(formatCpf('52998224725'), '529.982.247-25');
  assert.equal(maskCpf('52998224725'), '***.982.247-**');
  assert.equal(maskCpf('123'), '');
  assert.equal(maskEmail('joao@sabordacasa.com.br'), 'j***@sabordacasa.com.br');
  assert.equal(normalizeName('  JOÃO   da Silva  '), normalizeName('joao da silva'));
});

test('the client IP is the one the proxy recorded, never a spoofable leftmost header', () => {
  assert.equal(clientIp({ ip: '10.0.0.1', headers: { 'x-vercel-forwarded-for': '203.0.113.9' } }), '203.0.113.9');
  assert.equal(clientIp({ ip: '10.0.0.1', headers: { 'x-forwarded-for': '1.2.3.4, 203.0.113.9, 76.76.21.21' } }), '203.0.113.9', 'entry before the last hop');
  assert.equal(clientIp({ ip: '::ffff:198.51.100.2', headers: {} }), '198.51.100.2');
  assert.equal(clientIp({ ip: undefined, headers: { 'x-vercel-forwarded-for': 'not-an-ip' } }), null);
});

test('the contract carries every clause, the data of both parties and the negotiated numbers', () => {
  const { document, unknownPlaceholders } = buildDocument(sampleInput());
  assert.deepEqual(unknownPlaceholders, []);
  const all = textOf(document.blocks);
  for (let n = 1; n <= 12; n += 1) assert.ok(all.includes(`CLÁUSULA ${n} —`), `clause ${n}`);
  for (const expected of ['RESTAURANTE SABOR DA CASA LTDA', '12.345.678/0001-95', '00.000.000/0001-91', 'João da Silva Pereira', '529.982.247-25', 'R$ 1.500,00', 'R$ 300,00', 'R$ 1.200,00', 'R$ 449,55', 'Dia 10', 'PIX', '10/12/2026', 'PDV e Pedidos', 'Delivery', 'Multa = parcelas restantes × mensalidade contratada × 30%']) assert.ok(all.includes(expected), expected);
  assert.ok(all.includes('não significa contratação automática'), 'a new module is never an automatic contract');
  assert.ok(all.includes('aviso prévio'), 'notice period');
  assert.ok(all.includes('MP 2.200-2') || all.includes('Medida Provisória nº 2.200-2'), 'electronic validity');
  const modules = document.blocks.find(block => block.t === 'table' && block.head[0] === 'Módulo');
  assert.ok(modules && modules.t === 'table');
  assert.deepEqual(modules.head, ['Módulo', 'Contratado', 'Valor mensal', 'Situação']);
  assert.equal(modules.rows.find(row => row[0] === 'RM Inteligência')?.[1], 'Não');
  assert.equal(modules.rows.find(row => row[0] === 'Delivery')?.[1], 'Sim');
  assert.equal(document.blocks.at(-1)?.t, 'signatures');
  assert.equal(document.meta.legalReviewed, true);
  assert.equal(document.blocks.some(block => block.t === 'signatures' && block.parties.length === 2), true);
});

test('without loyalty the contract has no penalty at all; with an indeterminate term it says so', () => {
  const { document } = buildDocument(sampleInput({ loyalty: false, indeterminate: true }));
  const all = textOf(document.blocks);
  assert.ok(all.includes('não possui período de fidelidade'));
  assert.equal(all.includes('Multa = parcelas restantes'), false);
  assert.equal(all.includes('multa por quebra de fidelidade.'), true, 'it states there is no penalty');
  assert.ok(all.includes('prazo indeterminado'));
});

test('an addendum names the original contract, the added modules and the new total, and keeps the rest', () => {
  const context = sampleContext();
  const { document, unknownPlaceholders } = buildDocument(sampleInput({ kind: 'ADDENDUM', number: 'RM-2026-000001-A1', context, parent: { number: 'RM-2026-000001', signedAt: '2026-12-05' }, addendum: { date: '2027-02-01', addedKeys: ['whatsapp'], previousMonthly: 400 } }));
  assert.deepEqual(unknownPlaceholders, []);
  const all = textOf(document.blocks);
  assert.ok(all.includes('ADITIVO CONTRATUAL Nº RM-2026-000001-A1'));
  assert.ok(all.includes('CONTRATO Nº RM-2026-000001'));
  assert.ok(all.includes('05/12/2026'));
  assert.ok(all.includes('Mensalidade anterior') && all.includes('R$ 400,00') && all.includes('Nova mensalidade total') && all.includes('R$ 449,55'));
  assert.ok(all.includes('01/02/2027'));
  assert.ok(all.includes('permanece íntegro'), 'the original contract and earlier documents are preserved');
});

test('the same input always gives the same document (hashes are reproducible)', () => {
  const a = buildDocument(sampleInput()).document; const b = buildDocument(sampleInput()).document;
  assert.equal(sha256Hex(canonicalJson(a)), sha256Hex(canonicalJson(b)));
  assert.notEqual(sha256Hex(canonicalJson(a)), sha256Hex(canonicalJson(buildDocument(sampleInput({ loyalty: false })).document)));
});

test('template validation rejects placeholders that would print empty text in a legal document', () => {
  assert.deepEqual(placeholderProblems(DEFAULT_CLAUSES, DEFAULT_SETTINGS), []);
  const bad = { ...DEFAULT_CLAUSES, contract: [{ id: 'x', title: 'Cláusula X', paragraphs: ['Olá {{client.nope}} e [[NOT_A_BLOCK]]'] }] };
  const problems = placeholderProblems(bad, DEFAULT_SETTINGS);
  assert.equal(problems.length, 2);
  assert.ok(problems.some(item => item.includes('{{client.nope}}')) && problems.some(item => item.includes('[[NOT_A_BLOCK]]')));
  assert.ok(KNOWN_PLACEHOLDERS({ key: '', version: 1, clauses: DEFAULT_CLAUSES, settings: DEFAULT_SETTINGS, approved: false }, emptyContext()).includes('loyalty.percent'));
});

test('the PDF is a real multi-page A4 document; a draft is watermarked as a minuta', async () => {
  const { document } = buildDocument(sampleInput());
  const pdf = await renderContractPdf(document);
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const loaded = await PDFDocument.load(pdf);
  assert.ok(loaded.getPageCount() >= 4, `pages=${loaded.getPageCount()}`);
  assert.deepEqual(loaded.getPage(0).getSize(), { width: 595.28, height: 841.89 });
  assert.match(loaded.getTitle() ?? '', /CONTRATO|Contrato/i);
  const again = await renderContractPdf(document);
  assert.equal(sha256Hex(again), sha256Hex(pdf), 'rendering is deterministic for the same document');
  const draft = await renderContractPdf(buildDocument(sampleInput({ approved: false })).document);
  assert.notEqual(sha256Hex(draft), sha256Hex(pdf));
  assert.equal(winAnsi('Ação → €5 ✓ “aspas” 日本'), 'Ação -> €5 x “aspas” ');
});

test('the signed PDF is the untouched original plus the certificate pages', async () => {
  const { document } = buildDocument(sampleInput());
  const original = await renderContractPdf(document);
  const originalPages = await pdfPageCount(original);
  const data: CertificateData = {
    contractNumber: 'RM-2026-000001', kind: 'CONTRACT', version: 1, clientName: 'RESTAURANTE SABOR DA CASA LTDA', clientCnpj: '12.345.678/0001-95', originalPdfHash: sha256Hex(original), contentHash: sha256Hex('c'),
    provider: { legalName: 'RM Agência de TI', cnpj: '00.000.000/0001-91', representative: 'Representante Teste', sentBy: 'Admin', sentAt: '2026-12-02T15:10:00Z', ip: '203.0.113.7' },
    signer: { name: 'João da Silva Pereira', role: 'Representante legal do CLIENTE', cpfMasked: '***.982.247-**', email: 'joao@sabordacasa.com.br' }, signedAt: '2026-12-03T12:30:45.123Z', ip: '198.51.100.23', userAgent: 'Mozilla/5.0',
    authentication: ['Link individual', 'Código por e-mail'], timeline: [{ at: '2026-12-02T15:04:05Z', label: 'Documento gerado (v1)' }, { at: '2026-12-03T12:30:45Z', label: 'Assinado eletronicamente' }],
    signatureHash: sha256Hex('s'), seal: hmacHex('evidence', 's'), legalNotice: 'Assinatura eletrônica (MP 2.200-2/2001).',
  };
  const signed = await appendCertificate(original, data);
  assert.ok(await pdfPageCount(signed) > originalPages);
  assert.equal(originalPages, (await PDFDocument.load(original)).getPageCount(), 'the stored original keeps its own pages');
  assert.notEqual(sha256Hex(signed), sha256Hex(original));
});

test('e-mails escape names (no HTML injection), carry the PDF and the individual link', () => {
  const base = { providerName: 'RM Agência de TI', contractNumber: 'RM-2026-000001', kind: 'CONTRACT' as const, clientName: 'ACME <img src=x onerror=alert(1)> LTDA' };
  const mail = invitationMail({ ...base, to: 'joao@x.com', signerName: '<b>João</b>', link: 'https://app.example/assinar/TOKEN', expiresAt: new Date('2026-12-20T12:00:00Z'), pdf: Buffer.from('%PDF'), message: '<script>x</script>' });
  assert.equal(mail.html.includes('<img src=x'), false);
  assert.equal(mail.html.includes('<script>'), false);
  assert.ok(mail.html.includes('&lt;b&gt;João&lt;/b&gt;'));
  assert.ok(mail.html.includes('https://app.example/assinar/TOKEN') && mail.text.includes('https://app.example/assinar/TOKEN'));
  assert.equal(mail.attachments?.[0].filename, 'RM-2026-000001.pdf');
  assert.match(mail.subject, /assinatura eletrônica/);
  const code = otpMail({ ...base, to: 'joao@x.com', signerName: 'João', code: '123456', minutes: 10 });
  assert.ok(code.text.includes('123456') && code.subject.includes('123456'));
});
