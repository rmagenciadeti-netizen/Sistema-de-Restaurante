import type { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { bindingHash, buildContext } from './context';
import { canonicalJson, hashOtp, hashToken, hmacHex, isValidCpf, maskCpf, maskEmail, newOtp, normalizeName, onlyDigits, openBytes, openText, safeEqual, sealBytes, sha256Hex } from './crypto';
import { deliver, emailConfigured, otpMail, signedMail } from './mailer';
import { appendCertificate, type CertificateData } from './pdf';
import { loadRepSecrets } from './registry';
import { getTemplate } from './template';
import { addEvent, ContractError, expireDue, notifyStaff, readPdf, signingLink, systemWho, termsOf, type AddendumRecord } from './service';
import { activateAddendumModules } from './addendum';
import type { ContractDocument, DocBlock } from './types';

type Ctx = { ip: string | null; userAgent: string | null };
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const MAX_ATTEMPTS = 5; const MAX_CODES_PER_HOUR = 5; const CODE_COOLDOWN_MS = 45_000;
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const signerWho = (name: string, ctx: Ctx) => ({ type: 'SIGNER' as const, label: name, ip: ctx.ip, userAgent: ctx.userAgent?.slice(0, 300) ?? null });
const LEGAL_NOTICE = 'Documento assinado eletronicamente por meio da plataforma RM Restaurant, com autenticação do signatário (link individual, código de verificação enviado ao e-mail cadastrado, confirmação de nome e CPF) e registro de data, hora, endereço IP e hash criptográfico do documento, conforme acordado entre as partes nos termos do art. 10, § 2º, da Medida Provisória nº 2.200-2/2001 e da Lei nº 14.063/2020. Não se trata de assinatura digital com certificado ICP-Brasil. Qualquer alteração no documento ou nas evidências invalida o hash e o selo de integridade acima.';

async function loadByToken(token: string) {
  if (!TOKEN_RE.test(token)) throw new ContractError('Link inválido ou expirado.', 404);
  const found = await prisma.contractSignature.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true } });
  if (!found) throw new ContractError('Link inválido ou expirado.', 404);
  await expireDue();
  return prisma.contractSignature.findUniqueOrThrow({ where: { id: found.id }, include: { contract: true, version: true } });
}
type Loaded = Awaited<ReturnType<typeof loadByToken>>;

export type PublicState = 'PENDING' | 'SIGNED' | 'REFUSED' | 'EXPIRED' | 'CANCELLED' | 'SUPERSEDED';
export function stateOf(sig: Loaded): PublicState {
  if (sig.status !== 'PENDING') return sig.status;
  return sig.contract.status !== 'AWAITING_SIGNATURE' || sig.contract.currentVersion !== sig.version.version ? 'SUPERSEDED' : 'PENDING';
}

const CPF_RE = /\b(\d{3})\.(\d{3})\.(\d{3})-(\d{2})\b/g;
// The page shows the text the signer is about to accept, not the document number of the signer: the CPF is masked on screen (the PDF keeps it).
function maskedBlocks(blocks: DocBlock[]): DocBlock[] {
  const mask = (text: string) => text.replace(CPF_RE, (_m, a, b, c, d) => maskCpf(`${a}${b}${c}${d}`));
  return blocks.map(block => {
    if (block.t === 'para' || block.t === 'title' || block.t === 'subtitle' || block.t === 'heading') return { ...block, text: mask(block.text) };
    if (block.t === 'list') return { ...block, items: block.items.map(mask) };
    if (block.t === 'kv') return { ...block, rows: block.rows.map(([k, v]) => [k, mask(v)] as [string, string]) };
    if (block.t === 'table') return { ...block, rows: block.rows.map(row => row.map(mask)) };
    return block;
  });
}

export async function publicView(token: string, ctx: Ctx) {
  const sig = await loadByToken(token); const state = stateOf(sig); const template = await getTemplate(prisma);
  const now = new Date();
  if ((state === 'PENDING' || state === 'SIGNED') && (!sig.viewedAt || now.getTime() - sig.viewedAt.getTime() > 600_000)) {
    await prisma.contractSignature.update({ where: { id: sig.id }, data: { viewedAt: sig.viewedAt ?? now, viewCount: { increment: 1 } } });
    await addEvent(prisma, sig.contractId, 'VIEWED', signerWho(sig.signerName, ctx), { version: sig.version.version }, sig.id);
  }
  const doc = sig.version.content as unknown as ContractDocument;
  return {
    state,
    contract: { number: sig.contract.number, kind: sig.contract.kind, title: doc.meta.title, version: sig.version.version, clientName: sig.contract.clientName, clientCnpj: sig.contract.clientCnpj },
    provider: { name: template.settings.provider.name },
    signer: { firstName: sig.signerName.split(/\s+/)[0], emailMasked: maskEmail(sig.signerEmail), cpfMasked: sig.signerCpfMasked },
    expiresAt: sig.expiresAt, signedAt: sig.signedAt, refusedAt: sig.refusedAt,
    codeSentAt: sig.otpSentAt && sig.otpExpiresAt && sig.otpExpiresAt > now ? sig.otpSentAt : null, codeValidityMinutes: template.settings.otpValidityMinutes,
    document: state === 'PENDING' || state === 'SIGNED' ? { meta: { number: doc.meta.number, version: doc.meta.version, kind: doc.meta.kind, title: doc.meta.title, issuedAt: doc.meta.issuedAt }, blocks: maskedBlocks(doc.blocks) } : null,
    integrity: state === 'SIGNED' ? { signatureHash: sig.signatureHash, documentHash: sig.signedPdfHash } : null,
  };
}

function assertPending(sig: Loaded) {
  const state = stateOf(sig);
  if (state === 'PENDING') return;
  const messages: Record<Exclude<PublicState, 'PENDING'>, [string, number]> = {
    SIGNED: ['Este documento já foi assinado.', 409], REFUSED: ['Este documento foi recusado.', 410], EXPIRED: ['O prazo para assinar este documento terminou. Peça um novo convite à RM Agência de TI.', 410],
    CANCELLED: ['Esta solicitação de assinatura foi cancelada.', 410], SUPERSEDED: ['Este convite foi substituído por uma versão mais recente do documento. Peça um novo convite.', 410],
  };
  const [message, status] = messages[state]; throw new ContractError(message, status);
}

// ---- Code by e-mail (second authentication factor) ----
export async function requestCode(token: string, ctx: Ctx) {
  const sig = await loadByToken(token); assertPending(sig);
  const template = await getTemplate(prisma); const now = new Date();
  if (sig.otpSentAt && now.getTime() - sig.otpSentAt.getTime() < CODE_COOLDOWN_MS) throw new ContractError(`Aguarde ${Math.ceil((CODE_COOLDOWN_MS - (now.getTime() - sig.otpSentAt.getTime())) / 1000)} segundos para pedir outro código.`, 429);
  const sameWindow = sig.otpWindowStartedAt && now.getTime() - sig.otpWindowStartedAt.getTime() < 3_600_000;
  if (sameWindow && sig.otpSendCount >= MAX_CODES_PER_HOUR) throw new ContractError('Limite de códigos por hora atingido. Tente novamente mais tarde.', 429);
  if (!emailConfigured()) throw new ContractError('O envio do código por e-mail não está disponível no momento. Fale com a RM Agência de TI.', 503);
  const code = newOtp();
  await prisma.contractSignature.update({ where: { id: sig.id }, data: { otpHash: hashOtp(token, code), otpExpiresAt: new Date(now.getTime() + template.settings.otpValidityMinutes * 60_000), otpSentAt: now, otpAttempts: 0, otpSendCount: sameWindow ? sig.otpSendCount + 1 : 1, otpWindowStartedAt: sameWindow ? sig.otpWindowStartedAt : now } });
  try {
    await deliver(otpMail({ providerName: template.settings.provider.name, contractNumber: sig.contract.number, kind: sig.contract.kind, clientName: sig.contract.clientName, to: sig.signerEmail, signerName: sig.signerName, code, minutes: template.settings.otpValidityMinutes }));
  } catch { throw new ContractError('Não foi possível enviar o código por e-mail agora. Tente novamente em instantes.', 503); }
  await addEvent(prisma, sig.contractId, 'CODE_SENT', signerWho(sig.signerName, ctx), { to: maskEmail(sig.signerEmail) }, sig.id);
  return { sentTo: maskEmail(sig.signerEmail), validityMinutes: template.settings.otpValidityMinutes };
}

const LABELS: Record<string, (m: Record<string, unknown>) => string> = {
  CREATED: m => `Documento gerado (v${m.version})`, VERSION_CREATED: m => `Nova versão gerada (v${m.version})`, SENT_FOR_SIGNATURE: m => `Enviado para assinatura a ${m.signerEmail}`,
  INVITATION_SENT: () => 'Convite enviado por e-mail', INVITATION_RESENT: () => 'Convite reenviado por e-mail', VIEWED: () => 'Documento visualizado pelo signatário', CODE_SENT: m => `Código de verificação enviado para ${m.to}`,
};

// ---- Signing ----
export async function sign(token: string, input: { fullName: string; cpf: string; code: string; acceptTerms: boolean }, ctx: Ctx) {
  const sig = await loadByToken(token); assertPending(sig);
  if (!input.acceptTerms) throw new ContractError('É preciso aceitar os termos do documento para assinar.', 400);
  const now = new Date();
  const secrets = await loadRepSecrets(prisma, sig.contract.tenantId);
  const nameOk = normalizeName(input.fullName) === normalizeName(sig.signerName);
  const cpfOk = isValidCpf(input.cpf) && Boolean(secrets.cpf) && safeEqual(onlyDigits(input.cpf), onlyDigits(secrets.cpf));
  if (!sig.otpHash || !sig.otpExpiresAt || sig.otpExpiresAt < now) throw new ContractError('Peça um código de verificação e informe-o para assinar.', 401, { needsCode: true });
  if (sig.otpAttempts >= MAX_ATTEMPTS) throw new ContractError('Número máximo de tentativas atingido. Peça um novo código.', 429, { needsCode: true });
  const codeOk = /^\d{6}$/.test(input.code.trim()) && safeEqual(hashOtp(token, input.code), sig.otpHash);
  if (!nameOk || !cpfOk || !codeOk) {
    await prisma.contractSignature.update({ where: { id: sig.id }, data: { otpAttempts: { increment: 1 } } });
    await addEvent(prisma, sig.contractId, 'SIGN_ATTEMPT_FAILED', signerWho(sig.signerName, ctx), { attempt: sig.otpAttempts + 1 }, sig.id);
    throw new ContractError('Não foi possível confirmar a sua identidade. Confira o nome completo, o CPF e o código.', 401, { attemptsLeft: Math.max(0, MAX_ATTEMPTS - sig.otpAttempts - 1) });
  }
  // The signature binds the parties to exactly what was licensed when the document was generated.
  const built = await buildContext(prisma, sig.contract.tenantId);
  if (!built || bindingHash(built.context) !== termsOf(sig.contract).contextHash) throw new ContractError('As condições deste documento mudaram desde o envio. Peça à RM Agência de TI um novo convite.', 409);
  const original = readPdf(sig.version.pdf, sig.version.pdfHash);
  const template = await getTemplate(prisma);
  const sender = await prisma.contractEvent.findFirst({ where: { signatureId: sig.id, type: 'SENT_FOR_SIGNATURE' }, orderBy: { createdAt: 'asc' } });
  const events = await prisma.contractEvent.findMany({ where: { contractId: sig.contractId, OR: [{ signatureId: sig.id }, { signatureId: null }], type: { in: Object.keys(LABELS) } }, orderBy: { createdAt: 'asc' } });
  const sentBy = sender?.actorLabel ?? 'Administrador RM';
  const doc = sig.version.content as unknown as ContractDocument;

  const evidence = {
    schema: 1, signedAt: now.toISOString(),
    signer: { name: sig.signerName, cpfMasked: sig.signerCpfMasked, email: sig.signerEmail, role: 'Representante legal do CLIENTE' },
    client: { name: sig.contract.clientName, cnpj: sig.contract.clientCnpj },
    document: { number: sig.contract.number, kind: sig.contract.kind, version: sig.version.version, originalPdfSha256: sig.version.pdfHash, contentSha256: sig.version.contentHash },
    authentication: { methods: ['LINK_TOKEN_256', 'EMAIL_OTP', 'CPF_CONFIRMATION', 'NAME_CONFIRMATION'], linkSentAt: sig.createdAt.toISOString(), otpSentAt: sig.otpSentAt?.toISOString() ?? null, otpVerifiedAt: now.toISOString(), otpSentTo: maskEmail(sig.signerEmail), attemptsBeforeSuccess: sig.otpAttempts },
    network: { ip: ctx.ip, userAgent: ctx.userAgent?.slice(0, 300) ?? null },
    consent: { accepted: true, text: 'Li todas as cláusulas, concordo com os termos do documento e reconheço a validade da assinatura eletrônica (MP 2.200-2/2001, art. 10, § 2º; Lei 14.063/2020).' },
    provider: { legalName: doc.meta.provider.legalName, cnpj: doc.meta.provider.cnpj, representative: template.settings.provider.representativeName, sentBy, sentAt: sig.createdAt.toISOString(), ip: sender?.ip ?? null },
  };
  const signatureHash = sha256Hex(canonicalJson(evidence));
  const evidenceSeal = hmacHex('evidence', signatureHash);
  const authentication = [
    'Acesso ao documento por link individual e seguro (token de 256 bits, validado no servidor);',
    `Código de verificação de 6 dígitos enviado ao e-mail ${maskEmail(sig.signerEmail)} e confirmado em ${now.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })};`,
    'Confirmação do nome completo e do CPF do signatário, conferidos com o cadastro do responsável legal;',
    'Aceite expresso das cláusulas e dos termos do documento; registro do endereço IP e do dispositivo.',
  ];
  const cert: CertificateData = {
    contractNumber: sig.contract.number, kind: sig.contract.kind, version: sig.version.version, clientName: sig.contract.clientName, clientCnpj: sig.contract.clientCnpj, originalPdfHash: sig.version.pdfHash, contentHash: sig.version.contentHash,
    provider: { legalName: doc.meta.provider.legalName, cnpj: doc.meta.provider.cnpj, representative: template.settings.provider.representativeName, sentBy, sentAt: sig.createdAt.toISOString(), ip: sender?.ip ?? null },
    signer: { ...evidence.signer, cpfMasked: evidence.signer.cpfMasked ?? '' }, signedAt: now.toISOString(), ip: ctx.ip ?? '', userAgent: ctx.userAgent?.slice(0, 200) ?? '', authentication,
    timeline: [...events.map(item => ({ at: item.createdAt.toISOString(), label: LABELS[item.type](((item.metadata ?? {}) as Record<string, unknown>)) })), { at: now.toISOString(), label: 'Assinado eletronicamente pelo signatário' }],
    signatureHash, seal: evidenceSeal, legalNotice: LEGAL_NOTICE,
  };
  const signedPdf = await appendCertificate(original, cert);
  const signedHash = sha256Hex(signedPdf);
  const record = termsOf(sig.contract);

  await prisma.$transaction(async tx => {
    const claimed = await tx.contractSignature.updateMany({ where: { id: sig.id, status: 'PENDING' }, data: { status: 'SIGNED', signedAt: now, signerIp: ctx.ip, signerUserAgent: ctx.userAgent?.slice(0, 300) ?? null, evidence: asJson(evidence), signatureHash, evidenceSeal, signedPdf: sealBytes('contract-pdf', signedPdf), signedPdfHash: signedHash, otpHash: null, otpExpiresAt: null } });
    if (claimed.count !== 1) throw new ContractError('Este documento já foi assinado ou a solicitação foi encerrada.', 409);
    const isAddendum = sig.contract.kind === 'ADDENDUM';
    await tx.contract.update({ where: { id: sig.contractId }, data: { status: 'SIGNED', signedAt: now, ...(isAddendum && record.addendum ? { startsAt: new Date(`${record.addendum.effectiveDate}T00:00:00.000Z`) } : {}) } });
    await addEvent(tx, sig.contractId, 'SIGNED', signerWho(sig.signerName, ctx), { version: sig.version.version, signatureHash, documentHash: signedHash }, sig.id);
    if (isAddendum && record.addendum) await activateAddendumModules(tx, sig.contract, record.addendum as AddendumRecord);
  }, { timeout: 30_000 });

  // After the commit: copies for the signer and finance, and a notice to the RM team (none of this can undo the signature).
  const emails = await prisma.tenantProfile.findUnique({ where: { tenantId: sig.contract.tenantId }, select: { financeEmail: true } });
  let delivered = false;
  try {
    if (emailConfigured()) {
      await deliver(signedMail({ providerName: template.settings.provider.name, contractNumber: sig.contract.number, kind: sig.contract.kind, clientName: sig.contract.clientName, to: sig.signerEmail, cc: emails?.financeEmail && emails.financeEmail.toLowerCase() !== sig.signerEmail ? [emails.financeEmail.toLowerCase()] : [], signerName: sig.signerName, signedAt: now, pdf: signedPdf, hash: signedHash }));
      delivered = true;
    }
  } catch { /* recorded below */ }
  await addEvent(prisma, sig.contractId, delivered ? 'SIGNED_COPY_SENT' : 'SIGNED_COPY_NOT_SENT', systemWho, { to: sig.signerEmail }, sig.id);
  await notifyStaff(template, `Contrato ${sig.contract.number} assinado`, [`${sig.contract.clientName} (CNPJ ${sig.contract.clientCnpj}) assinou o ${sig.contract.kind === 'ADDENDUM' ? 'aditivo' : 'contrato'} ${sig.contract.number} em ${now.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`]);
  return { signedAt: now, signatureHash, documentHash: signedHash, copySent: delivered };
}

export async function refuse(token: string, reason: string, ctx: Ctx) {
  const sig = await loadByToken(token); assertPending(sig);
  const clean = reason.trim();
  if (clean.length < 5 || clean.length > 500) throw new ContractError('Informe o motivo da recusa (de 5 a 500 caracteres).', 400);
  await prisma.$transaction(async tx => {
    const claimed = await tx.contractSignature.updateMany({ where: { id: sig.id, status: 'PENDING' }, data: { status: 'REFUSED', refusedAt: new Date(), refusalReason: clean, signerIp: ctx.ip, signerUserAgent: ctx.userAgent?.slice(0, 300) ?? null } });
    if (claimed.count !== 1) throw new ContractError('A solicitação já foi concluída.', 409);
    await tx.contract.update({ where: { id: sig.contractId }, data: { status: 'REFUSED' } });
    await addEvent(tx, sig.contractId, 'REFUSED', signerWho(sig.signerName, ctx), { reason: clean }, sig.id);
  });
  const template = await getTemplate(prisma);
  await notifyStaff(template, `Contrato ${sig.contract.number} recusado`, [`${sig.contract.clientName} recusou o ${sig.contract.kind === 'ADDENDUM' ? 'aditivo' : 'contrato'} ${sig.contract.number}.`, `Motivo informado: ${clean}`]);
  return { refused: true };
}

export async function publicPdf(token: string) {
  const sig = await loadByToken(token); const state = stateOf(sig);
  if (state !== 'PENDING' && state !== 'SIGNED') throw new ContractError('Documento indisponível.', 410);
  if (state === 'SIGNED' && sig.signedPdf && sig.signedPdfHash) return { bytes: readPdf(sig.signedPdf, sig.signedPdfHash), filename: `${sig.contract.number}-assinado.pdf` };
  return { bytes: readPdf(sig.version.pdf, sig.version.pdfHash), filename: `${sig.contract.number}.pdf` };
}

// ---- Integrity: every stored artefact is recomputed and compared with what was recorded when it was created. ----
export async function verifyIntegrity(contractId: string) {
  const contract = await prisma.contract.findUnique({ where: { id: contractId }, include: { versions: true, signatures: true } });
  if (!contract) throw new ContractError('Contrato não encontrado.', 404);
  const checks: { label: string; ok: boolean; detail?: string }[] = [];
  const check = (label: string, ok: boolean, detail?: string) => checks.push({ label, ok, ...(detail ? { detail } : {}) });
  for (const version of contract.versions) {
    try { check(`v${version.version}: PDF original`, sha256Hex(readPdfRaw(version.pdf)) === version.pdfHash); } catch { check(`v${version.version}: PDF original`, false, 'não foi possível abrir o arquivo'); }
    check(`v${version.version}: conteúdo`, sha256Hex(canonicalJson(version.content)) === version.contentHash);
  }
  for (const sig of contract.signatures.filter(item => item.status === 'SIGNED')) {
    const version = contract.versions.find(item => item.id === sig.versionId);
    try { check(`Assinatura ${sig.id.slice(0, 8)}: PDF assinado`, Boolean(sig.signedPdf && sig.signedPdfHash) && sha256Hex(readPdfRaw(sig.signedPdf!)) === sig.signedPdfHash); } catch { check(`Assinatura ${sig.id.slice(0, 8)}: PDF assinado`, false, 'não foi possível abrir o arquivo'); }
    check(`Assinatura ${sig.id.slice(0, 8)}: hash das evidências`, Boolean(sig.evidence) && sha256Hex(canonicalJson(sig.evidence)) === sig.signatureHash);
    check(`Assinatura ${sig.id.slice(0, 8)}: selo de integridade`, Boolean(sig.signatureHash && sig.evidenceSeal) && safeEqual(hmacHex('evidence', sig.signatureHash!), sig.evidenceSeal!));
    const evidencedHash = ((sig.evidence ?? {}) as { document?: { originalPdfSha256?: string } }).document?.originalPdfSha256;
    check(`Assinatura ${sig.id.slice(0, 8)}: vinculada ao PDF original`, Boolean(version) && evidencedHash === version!.pdfHash);
  }
  return { ok: checks.every(item => item.ok), checkedAt: new Date(), checks };
}
const readPdfRaw = (sealed: Uint8Array) => openBytes('contract-pdf', sealed);
export { signingLink, openText };
