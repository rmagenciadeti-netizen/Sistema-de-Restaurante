import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { PDFDocument } from 'pdf-lib';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';
import type { EmailMessage } from '../lib/providers';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). SMTP is replaced by an in-memory provider that records every message.
const enabled = process.env.RUN_DB_TESTS === '1';
const sha256 = (data: Buffer | Uint8Array | string) => createHash('sha256').update(data).digest('hex');

function cnpjWithCheckDigits(base12: string): string {
  const dv = (digits: string, weights: number[]) => { const rest = weights.reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0) % 11; return rest < 2 ? 0 : 11 - rest; };
  const first = dv(base12, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]); const second = dv(`${base12}${first}`, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return `${base12}${first}${second}`;
}
const randomCnpj = () => cnpjWithCheckDigits(`${String(Math.floor(Math.random() * 90_000_000) + 10_000_000)}0001`);
const CPF = '529.982.247-25';
const FORWARDED = '198.51.100.23';

test('contracts: generation, legal-review gate, sending, electronic signature, evidence, addenda and security', { skip: !enabled }, async t => {
  process.env.JWT_SECRET = 'k'.repeat(32);
  process.env.MFA_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.DEV_DISABLE_MFA = 'true';
  process.env.RM_RESTAURANT_URL = 'https://restaurant.example';
  process.env.RM_ADMIN_URL = 'https://admin.example';
  const { app } = await import('../index');
  const { emailProviders } = await import('../lib/providers');
  const { ensureModuleCatalog } = await import('../lib/module-catalog');
  const sent: EmailMessage[] = [];
  emailProviders.register({ name: 'smtp', async send(message: EmailMessage) { sent.push(message); } });
  await ensureModuleCatalog();
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, headers: response.headers, body: type.includes('json') ? (await response.json()) as any : null, bytes: type.includes('pdf') ? Buffer.from(await response.arrayBuffer()) : null };
  };
  const signer = { 'x-vercel-forwarded-for': FORWARDED, 'user-agent': 'Mozilla/5.0 (Contract Test)' };
  const pub = (method: string, token: string, suffix = '', body?: unknown) => call(method, `/public/contracts/${token}${suffix}`, undefined, body, signer);

  const id = randomBytes(4).toString('hex');
  const master = await prisma.user.create({ data: { name: 'Master Teste', email: `master-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const M = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const tenants: string[] = []; const planIds: string[] = [];
  const previousTemplate = await prisma.contractTemplate.findUnique({ where: { key: 'rm-restaurant-saas' } });
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.contract.deleteMany({ where: { tenantId: { in: tenants }, kind: 'ADDENDUM' } });
    await prisma.contract.deleteMany({ where: { tenantId: { in: tenants } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ actorUserId: master.id }, { tenantId: { in: tenants } }] } });
    await prisma.tenant.deleteMany({ where: { id: { in: tenants } } });
    await prisma.saaSPlan.deleteMany({ where: { id: { in: planIds } } });
    await prisma.user.deleteMany({ where: { id: master.id } });
    if (previousTemplate) await prisma.contractTemplate.update({ where: { key: 'rm-restaurant-saas' }, data: { name: previousTemplate.name, version: previousTemplate.version, clauses: previousTemplate.clauses as object, settings: previousTemplate.settings as object, status: previousTemplate.status, reviewedAt: previousTemplate.reviewedAt, reviewedById: previousTemplate.reviewedById, reviewNotes: previousTemplate.reviewNotes } });
    else await prisma.contractTemplate.deleteMany({ where: { key: 'rm-restaurant-saas' } });
    await prisma.$disconnect();
  });
  // Start from a pristine template so the "unreviewed minuta" path is real, whatever the database held before.
  await prisma.contractTemplate.deleteMany({ where: { key: 'rm-restaurant-saas' } });

  const plan = await prisma.saaSPlan.create({ data: { key: `plano-${id}`, name: 'Profissional Teste', prices: { create: [{ period: 'MONTHLY', amount: 299.9 }] }, modules: { create: [{ moduleKey: 'pos' }, { moduleKey: 'tables' }] } } });
  planIds.push(plan.id);

  type Co = Awaited<ReturnType<typeof company>>;
  // A complete company: registry through the API, license/plan/modules in the database, commercial conditions through the API.
  async function company(label: string, options: { terms?: boolean } = {}) {
    const cnpj = randomCnpj();
    const tenant = await prisma.tenant.create({ data: { name: `${label} ${id}`, slug: `${label.toLowerCase().replace(/\W+/g, '-')}-${id}`, status: 'ACTIVE' } });
    tenants.push(tenant.id);
    const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: `Admin ${label}`, email: `admin-${label.toLowerCase().replace(/\W+/g, '')}-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
    const R = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
    const email = `legal-${label.toLowerCase().replace(/\W+/g, '')}-${id}@test.local`; const financeEmail = `fin-${label.toLowerCase().replace(/\W+/g, '')}-${id}@test.local`;
    const registry = await call('PUT', `/company-registry/${tenant.id}`, M, {
      company: { cnpj, legalName: `${label.toUpperCase()} COMERCIO DE ALIMENTOS LTDA`, tradeName: label, legalNature: '206-2 - Sociedade Empresária Limitada', companySize: 'MICRO EMPRESA', email: 'contato@test.local', phone: '1133334444' },
      address: { zip: '01310100', street: 'AVENIDA PAULISTA', number: '1000', complement: 'SALA 1', district: 'BELA VISTA', city: 'SAO PAULO', state: 'SP' },
      legalRep: { name: 'João da Silva Pereira', cpf: CPF, rg: '12.345.678-9', role: 'Sócio-administrador', email, phone: '11988887777' },
      finance: { name: 'Maria Souza', email: financeEmail, phone: '1133334444' },
    });
    assert.equal(registry.status, 200, JSON.stringify(registry.body));
    await prisma.tenantLicense.create({ data: { tenantId: tenant.id, status: 'ACTIVE', planId: plan.id, billingPeriod: 'MONTHLY', contractedPrice: 299.9, setupFee: 1500, discountPercent: 10 } });
    await prisma.tenantModule.createMany({ data: [{ tenantId: tenant.id, moduleKey: 'pos', source: 'PLAN' }, { tenantId: tenant.id, moduleKey: 'tables', source: 'PLAN' }, { tenantId: tenant.id, moduleKey: 'delivery', source: 'ADDON', unitPrice: 59.9 }, { tenantId: tenant.id, moduleKey: 'whatsapp', source: 'ADDON', unitPrice: 79.9 }] });
    if (options.terms !== false) {
      const terms = await call('PUT', `/company-registry/${tenant.id}/commercial-terms`, M, { setupDiscount: 300, setupPaymentDate: '2026-12-10', firstMonthlyDueDate: '2027-01-10', dueDay: 10, billingStartsAt: '2027-01-01', paymentMethod: 'PIX', contractStartsAt: '2026-12-10', indeterminateTerm: false, termMonths: 12, autoRenew: true, hasLoyalty: true, loyaltyMonths: 12, loyaltyStartsAt: '2026-12-10', loyaltyPenaltyPercent: 30 });
      assert.equal(terms.status, 200, JSON.stringify(terms.body));
    }
    return { tenant, cnpj, R, email, financeEmail };
  }
  const tokenOf = (link: string) => link.split('/assinar/')[1];
  const lastMail = (predicate: (mail: EmailMessage) => boolean) => [...sent].reverse().find(predicate);
  const codeFromMail = () => /: (\d{6})\b/.exec(lastMail(mail => mail.subject.startsWith('Seu código'))!.text)![1];
  async function resetCooldown(signatureId: string) { await prisma.contractSignature.update({ where: { id: signatureId }, data: { otpSentAt: new Date(Date.now() - 120_000) } }); }
  async function signAs(co: Co, token: string, signatureId: string, overrides: Partial<{ fullName: string; cpf: string }> = {}) {
    await resetCooldown(signatureId);
    assert.equal((await pub('POST', token, '/code')).status, 200);
    return pub('POST', token, '/sign', { fullName: overrides.fullName ?? 'JOÃO  da silva pereira', cpf: overrides.cpf ?? CPF, code: codeFromMail(), acceptTerms: true });
  }
  const setTemplate = async (patch: (settings: any) => void) => {
    const current = (await call('GET', '/contracts/template', M)).body.template;
    const settings = structuredClone(current.settings); patch(settings);
    const updated = await call('PUT', '/contracts/template', M, { settings });
    assert.equal(updated.status, 200, JSON.stringify(updated.body));
    return updated.body.template;
  };
  const approve = async () => { const result = await call('POST', '/contracts/template/approve', M, { notes: 'Revisado por advogado(a) responsável — teste automatizado', confirm: true }); assert.equal(result.status, 200); return result.body.template; };

  const A = await company('Casa Sabor');
  let contractId = ''; let number = ''; let link = ''; let signatureId = ''; let originalPdfHash = '';

  await t.test('access: only the master reaches contracts; restaurants and anonymous callers never do; public links are unguessable', async () => {
    assert.equal((await call('GET', '/contracts')).status, 401);
    for (const [method, path] of [['GET', '/contracts'], ['GET', '/contracts/signatures'], ['GET', '/contracts/template'], ['POST', '/contracts'], ['GET', `/contracts/tenants/${A.tenant.id}/documents`], ['GET', `/contracts/${randomBytes(16).toString('hex')}`]] as const) {
      assert.equal((await call(method, path, A.R, method === 'POST' ? { tenantId: A.tenant.id } : undefined)).status, 403, `${method} ${path}`);
    }
    assert.equal((await pub('GET', randomBytes(32).toString('base64url'))).status, 404);
    assert.equal((await pub('GET', 'curto')).status, 404);
    assert.equal((await pub('POST', randomBytes(32).toString('base64url'), '/sign', { fullName: 'x y z', cpf: CPF, code: '123456', acceptTerms: true })).status, 404);
  });

  await t.test('nothing is generated while mandatory information is missing (company, commercial terms and RM data are all checked)', async () => {
    const incomplete = await company('Faltando', { terms: false });
    const blocked = await call('POST', '/contracts', M, { tenantId: incomplete.tenant.id });
    assert.equal(blocked.status, 422);
    const fields: string[] = blocked.body.details.problems.map((item: any) => item.field);
    for (const expected of ['dueDay', 'billingStartsAt', 'paymentMethod', 'contractStartsAt', 'provider.cnpj', 'provider.address', 'provider.representativeName', 'provider.email', 'forumCity']) assert.ok(fields.includes(expected), `${expected} in ${fields}`);
    const ready = await call('GET', `/company-registry/${incomplete.tenant.id}/readiness`, M);
    assert.equal(ready.body.ready, false); assert.equal(ready.body.templateApproved, false);
    assert.equal((await prisma.contract.count({ where: { tenantId: incomplete.tenant.id } })), 0, 'no contract was created');
  });

  await t.test('the RM Agência de TI data is configured in the template; invalid placeholders are rejected', async () => {
    const template = (await call('GET', '/contracts/template', M)).body.template;
    assert.equal(template.approved, false); assert.equal(template.clauses.contract.length, 12);
    assert.deepEqual(template.clauses.contract.map((item: any) => item.id), ['objeto', 'licencas', 'valores', 'implantacao', 'obrigacoes-rm', 'obrigacoes-cliente', 'vigencia', 'cancelamento', 'fidelidade', 'lgpd', 'propriedade', 'gerais']);
    assert.equal(template.settings.noticeDays, 30);
    const clauses = structuredClone(template.clauses); clauses.contract[0].paragraphs[0] += ' {{client.inexistente}}';
    const bad = await call('PUT', '/contracts/template', M, { clauses });
    assert.equal(bad.status, 400); assert.match(bad.body.message, /client\.inexistente/);
    assert.equal((await call('PUT', '/contracts/template', M, { settings: { ...template.settings, provider: { ...template.settings.provider, cnpj: '11.111.111/1111-11' } } })).status, 400);
    const updated = await setTemplate(settings => { Object.assign(settings.provider, { legalName: 'RM Agência de TI Ltda', cnpj: '00.000.000/0001-91', address: 'Rua Exemplo, 100, Centro, Brasília/DF', city: 'Brasília', state: 'DF', representativeName: 'Representante Teste', email: 'contratos@rmagencia.test' }); settings.forumCity = 'Brasília/DF'; settings.notifyEmail = 'rm-notify@test.local'; });
    assert.equal(updated.version, template.version + 1); assert.equal(updated.approved, false);
    const same = await call('PUT', '/contracts/template', M, { settings: updated.settings });
    assert.equal(same.body.changed, false, 'saving without changes keeps the version');
    assert.equal((await call('POST', '/contracts/template/approve', M, { notes: 'ok', confirm: true })).status, 400, 'the review must be recorded');
    assert.equal((await call('POST', '/contracts/template/approve', M, { notes: 'Revisão jurídica concluída', confirm: false })).status, 400);
  });

  await t.test('generation: numbered, versioned, stored as PDF and structured document; a minuta cannot be sent', async () => {
    const created = await call('POST', '/contracts', M, { tenantId: A.tenant.id });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    contractId = created.body.id; number = created.body.number;
    assert.match(number, /^RM-\d{4}-\d{6}$/);
    assert.equal(created.body.version, 1);
    assert.equal((await call('POST', '/contracts', M, { tenantId: A.tenant.id })).status, 409, 'one open contract per company: no duplicate');
    const detail = (await call('GET', `/contracts/${contractId}`, M)).body;
    assert.equal(detail.status, 'DRAFT'); assert.equal(detail.currentVersion, 1); assert.equal(detail.kind, 'CONTRACT'); assert.equal(detail.clientCnpj, A.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5'));
    assert.equal(detail.legalReviewed, false); assert.equal(detail.actions.canSend, false);
    assert.equal(detail.terms.snapshot.recurring.monthly, 395.73, '(299,90 + 59,90 + 79,90) − 10%');
    assert.equal(detail.terms.snapshot.setup.final, 1200);
    assert.deepEqual(detail.terms.snapshot.modules.filter((item: any) => item.contracted).map((item: any) => item.key).sort(), ['delivery', 'pos', 'tables', 'whatsapp']);
    const doc = await call('GET', `/contracts/${contractId}/document`, M);
    assert.equal(doc.body.document.meta.legalReviewed, false);
    const text = JSON.stringify(doc.body.document.blocks);
    for (const expected of [A.cnpj.slice(0, 2), 'João da Silva Pereira', CPF, 'R$ 1.200,00', 'R$ 395,73', 'Multa = parcelas restantes × mensalidade contratada × 30%', 'Delivery', 'WhatsApp']) assert.ok(text.includes(expected), expected);
    const pdf = await call('GET', `/contracts/${contractId}/pdf`, M);
    assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf'); assert.match(pdf.headers.get('content-disposition')!, /^inline/);
    assert.equal(pdf.bytes!.subarray(0, 5).toString(), '%PDF-'); assert.ok((await PDFDocument.load(pdf.bytes!)).getPageCount() >= 4);
    const again = await call('GET', `/contracts/${contractId}/pdf`, M);
    assert.equal(sha256(again.bytes!), sha256(pdf.bytes!), 'the same version is always the same document');
    const download = await call('GET', `/contracts/${contractId}/pdf?disposition=attachment`, M);
    assert.match(download.headers.get('content-disposition')!, /^attachment; filename="RM-\d{4}-\d{6}-v1\.pdf"$/);
    const stored = await prisma.contractVersion.findFirstOrThrow({ where: { contractId } });
    assert.equal(stored.pdfHash, sha256(pdf.bytes!)); assert.equal(Buffer.from(stored.pdf).includes(Buffer.from('%PDF-')), false, 'the PDF is sealed at rest');
    const blocked = await call('POST', `/contracts/${contractId}/send`, M, {});
    assert.equal(blocked.status, 409); assert.match(blocked.body.message, /revisão jurídica|minuta/i);
    assert.equal(sent.length, 0, 'nothing was e-mailed');
  });

  await t.test('after the legal review is approved a new version is generated and the contract is sent by SMTP with an individual link', async () => {
    await approve();
    const regenerated = await call('POST', `/contracts/${contractId}/regenerate`, M);
    assert.equal(regenerated.status, 200); assert.equal(regenerated.body.changed, true); assert.equal(regenerated.body.version, 2);
    const again = await call('POST', `/contracts/${contractId}/regenerate`, M);
    assert.equal(again.body.changed, false, 'nothing changed: no new version'); assert.equal(again.body.version, 2);
    const detail = (await call('GET', `/contracts/${contractId}`, M)).body;
    assert.equal(detail.versions.length, 2); assert.equal(detail.legalReviewed, true); assert.equal(detail.actions.canSend, true); assert.equal(detail.divergence, null);
    originalPdfHash = detail.versions.find((item: any) => item.version === 1).pdfHash;
    const result = await call('POST', `/contracts/${contractId}/send`, M, { message: 'Segue o contrato para assinatura.' });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    assert.equal(result.body.status, 'AWAITING_SIGNATURE'); assert.equal(result.body.emailSent, true);
    link = result.body.link; signatureId = result.body.signatureId;
    assert.match(link, /^https:\/\/restaurant\.example\/assinar\/[A-Za-z0-9_-]{43}$/);
    const mail = sent.at(-1)!;
    assert.equal(mail.to, A.email); assert.ok(mail.text.includes(link) && mail.html.includes(link)); assert.match(mail.subject, new RegExp(number));
    assert.equal(mail.attachments?.[0].content.subarray(0, 5).toString(), '%PDF-');
    assert.equal((await call('POST', `/contracts/${contractId}/send`, M, {})).status, 409, 'already awaiting signature');
    assert.equal((await call('POST', `/contracts/${contractId}/regenerate`, M)).status, 409, 'cancel the request before changing the document');
    const row = await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } });
    assert.equal(row.tokenSealed.includes(tokenOf(link)), false, 'the link token is never stored in clear'); assert.notEqual(row.tokenHash, tokenOf(link));
    assert.ok(row.expiresAt.getTime() > Date.now() + 14 * 86_400_000, 'configurable expiry (15 days by default)');
    assert.equal(row.signerCpfMasked, '***.982.247-**');
  });

  await t.test('resend: same invitation and link, no duplicate contract; copy link; history updated', async () => {
    const before = sent.length;
    const resent = await call('POST', `/contracts/${contractId}/resend`, M, {});
    assert.equal(resent.status, 200); assert.equal(resent.body.mode, 'INVITATION'); assert.equal(resent.body.emailSent, true); assert.equal(resent.body.link, link); assert.equal(resent.body.signatureId, signatureId);
    assert.equal(sent.length, before + 1); assert.match(sent.at(-1)!.subject, /^Lembrete/);
    assert.equal(await prisma.contract.count({ where: { tenantId: A.tenant.id } }), 1); assert.equal(await prisma.contractSignature.count({ where: { contractId } }), 1);
    const copied = await call('POST', `/contracts/${contractId}/copy-link`, M);
    assert.equal(copied.body.link, link);
    const detail = (await call('GET', `/contracts/${contractId}`, M)).body;
    const types = detail.events.map((item: any) => item.type);
    for (const expected of ['CREATED', 'VERSION_CREATED', 'SENT_FOR_SIGNATURE', 'INVITATION_SENT', 'INVITATION_RESENT', 'LINK_COPIED']) assert.ok(types.includes(expected), expected);
    assert.equal(detail.signatures[0].sendCount, 2);
    const resentTo = detail.events.find((item: any) => item.type === 'INVITATION_RESENT');
    assert.equal(resentTo.metadata.to, A.email); assert.ok(resentTo.createdAt && resentTo.actorName);
    const redirected = await call('POST', `/contracts/${contractId}/resend`, M, { signerEmail: 'outro@test.local' });
    assert.equal(sent.at(-1)!.to, 'outro@test.local'); assert.equal(redirected.body.link, link);
    assert.equal((await call('POST', `/contracts/${contractId}/resend`, M, { signerEmail: 'invalido' })).status, 400);
    // Back to the registered address: the redirection above is recorded in the history, and the code below goes to the address on file.
    assert.equal((await call('POST', `/contracts/${contractId}/resend`, M, { signerEmail: A.email })).body.emailSent, true);
    assert.equal(sent.at(-1)!.to, A.email);
    assert.ok((await call('GET', `/contracts/${contractId}`, M)).body.events.some((item: any) => item.type === 'INVITATION_RESENT' && item.metadata?.to === 'outro@test.local'));
  });

  await t.test('the signer reads the whole contract; the CPF is masked on screen and every view is recorded', async () => {
    const token = tokenOf(link);
    const view = await pub('GET', token);
    assert.equal(view.status, 200); assert.equal(view.body.state, 'PENDING'); assert.equal(view.body.contract.number, number); assert.equal(view.body.signer.firstName, 'João'); assert.match(view.body.signer.emailMasked, /^l\*{2,6}@test\.local$/);
    assert.equal(view.headers.get('cache-control'), 'no-store'); assert.match(view.headers.get('x-robots-tag')!, /noindex/);
    const text = JSON.stringify(view.body); assert.equal(text.includes(CPF), false); assert.equal(text.includes('52998224725'), false); assert.ok(text.includes('***.982.247-**'));
    assert.ok(view.body.document.blocks.filter((block: any) => block.t === 'heading').length >= 13);
    const pdf = await pub('GET', token, '/pdf');
    assert.equal(pdf.status, 200); assert.equal(pdf.bytes!.subarray(0, 5).toString(), '%PDF-');
    const row = await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } });
    assert.ok(row.viewedAt); assert.ok(row.viewCount >= 1);
    assert.ok(await prisma.contractEvent.findFirst({ where: { contractId, type: 'VIEWED', ip: FORWARDED } }));
  });

  await t.test('signing needs the e-mailed code and the signer identity; failures are limited and never reveal which factor failed', async () => {
    const token = tokenOf(link);
    const body = (over: object = {}) => ({ fullName: 'João da Silva Pereira', cpf: CPF, code: '000000', acceptTerms: true, ...over });
    const noCode = await pub('POST', token, '/sign', body());
    assert.equal(noCode.status, 401); assert.equal(noCode.body.needsCode, true);
    assert.equal((await pub('POST', token, '/sign', body({ acceptTerms: false }))).status, 400);
    assert.equal((await pub('POST', token, '/sign', body({ code: '12' }))).status, 400, 'malformed code');
    const code = await pub('POST', token, '/code');
    assert.equal(code.status, 200); assert.match(code.body.sentTo, /^l\*{2,6}@test\.local$/); assert.equal(code.body.validityMinutes, 10);
    const otp = codeFromMail(); assert.match(otp, /^\d{6}$/);
    assert.equal(lastMail(mail => mail.subject.startsWith('Seu código'))!.to, A.email, 'the code goes only to the registered e-mail');
    const row = await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } });
    assert.notEqual(row.otpHash, otp); assert.equal(row.otpHash?.includes(otp), false, 'the code is stored hashed');
    assert.equal((await pub('POST', token, '/code')).status, 429, 'cooldown between codes');
    const wrongCpf = await pub('POST', token, '/sign', body({ code: otp, cpf: '111.444.777-35' }));
    const wrongName = await pub('POST', token, '/sign', body({ code: otp, fullName: 'Maria Souza' }));
    const wrongCode = await pub('POST', token, '/sign', body({ code: otp === '123456' ? '654321' : '123456' }));
    for (const failure of [wrongCpf, wrongName, wrongCode]) { assert.equal(failure.status, 401); assert.equal(failure.body.message, wrongCpf.body.message, 'same message for every factor'); }
    assert.deepEqual([wrongCpf, wrongName, wrongCode].map(item => item.body.attemptsLeft), [4, 3, 2]);
    await pub('POST', token, '/sign', body({ code: '111111' })); await pub('POST', token, '/sign', body({ code: '222222' }));
    const locked = await pub('POST', token, '/sign', body({ code: otp }));
    assert.equal(locked.status, 429, 'five failures lock the code even if the next try is right');
    assert.equal((await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } })).status, 'PENDING');
    assert.equal((await prisma.contractEvent.count({ where: { contractId, type: 'SIGN_ATTEMPT_FAILED' } })), 5);
    await resetCooldown(signatureId);
    assert.equal((await pub('POST', token, '/code')).status, 200, 'a new code unlocks it');
  });

  await t.test('a valid signature: evidence, hashes, signed PDF with certificate, copies by e-mail and an automatic status in the panel', async () => {
    const token = tokenOf(link);
    const originalPages = (await PDFDocument.load((await call('GET', `/contracts/${contractId}/pdf?version=2`, M)).bytes!)).getPageCount();
    const signedAt = Date.now();
    const result = await pub('POST', token, '/sign', { fullName: 'JOÃO  da silva pereira', cpf: '52998224725', code: codeFromMail(), acceptTerms: true });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.signed, true); assert.match(result.body.signatureHash, /^[0-9a-f]{64}$/); assert.match(result.body.documentHash, /^[0-9a-f]{64}$/); assert.equal(result.body.copySent, true);
    // Status reached the panel without any manual step.
    const detail = (await call('GET', `/contracts/${contractId}`, M)).body;
    assert.equal(detail.status, 'SIGNED'); assert.ok(new Date(detail.signedAt).getTime() >= signedAt - 5000);
    assert.equal(detail.actions.canCancel, false); assert.equal(detail.actions.canSend, false); assert.equal(detail.divergence, null);
    const sig = detail.signatures[0];
    assert.equal(sig.status, 'SIGNED'); assert.equal(sig.signerIp, FORWARDED); assert.match(sig.signerUserAgent, /Contract Test/); assert.equal(sig.signatureHash, result.body.signatureHash);
    const row = await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } });
    const evidence = row.evidence as any;
    assert.equal(evidence.signer.name, 'João da Silva Pereira'); assert.equal(evidence.signer.cpfMasked, '***.982.247-**'); assert.equal(evidence.network.ip, FORWARDED);
    assert.deepEqual(evidence.authentication.methods.sort(), ['CPF_CONFIRMATION', 'EMAIL_OTP', 'LINK_TOKEN_256', 'NAME_CONFIRMATION']);
    assert.equal(evidence.document.number, number); assert.equal(evidence.document.version, 2); assert.equal(evidence.consent.accepted, true);
    assert.equal(JSON.stringify(evidence).includes('52998224725'), false, 'evidence never holds the full CPF');
    assert.equal(sha256(JSON.stringify(Object.fromEntries(Object.entries(evidence).sort(([a], [b]) => (a < b ? -1 : 1))))).length, 64);
    assert.equal(row.otpHash, null, 'the code is consumed');
    // Signed PDF: the original pages plus the certificate; hash matches what was recorded; same bytes for the admin and the signer.
    const signed = await call('GET', `/contracts/${contractId}/pdf?variant=signed&disposition=attachment`, M);
    assert.equal(signed.status, 200); assert.match(signed.headers.get('content-disposition')!, /assinado\.pdf"$/);
    assert.equal(sha256(signed.bytes!), row.signedPdfHash); assert.equal(sha256(signed.bytes!), result.body.documentHash);
    assert.ok((await PDFDocument.load(signed.bytes!)).getPageCount() > originalPages);
    assert.equal(sha256((await pub('GET', token, '/pdf')).bytes!), row.signedPdfHash);
    const original = await call('GET', `/contracts/${contractId}/pdf?version=1`, M);
    assert.equal(sha256(original.bytes!), originalPdfHash, 'the original PDF of an earlier version is preserved');
    // E-mails: signed copy to the signer with finance in copy, and a notice to the RM team.
    const copy = lastMail(mail => /assinado/.test(mail.subject) && mail.to === A.email)!;
    assert.deepEqual(copy.cc, [A.financeEmail]); assert.equal(copy.attachments?.[0].content.subarray(0, 5).toString(), '%PDF-');
    assert.ok(lastMail(mail => mail.to === 'rm-notify@test.local' && /assinado/.test(mail.subject)));
    // Timeline contains the whole chain.
    const types = new Set<string>(detail.events.map((item: any) => item.type));
    for (const expected of ['CREATED', 'SENT_FOR_SIGNATURE', 'VIEWED', 'CODE_SENT', 'SIGN_ATTEMPT_FAILED', 'SIGNED', 'SIGNED_COPY_SENT']) assert.ok(types.has(expected), expected);
    // Signed documents are final: they cannot be altered, cancelled, re-signed or re-sent for signature.
    assert.equal((await pub('POST', token, '/sign', { fullName: 'João da Silva Pereira', cpf: CPF, code: '123456', acceptTerms: true })).status, 409);
    assert.equal((await pub('POST', token, '/code')).status, 409);
    assert.equal((await pub('POST', token, '/refuse', { reason: 'Mudei de ideia' })).status, 409);
    assert.equal((await call('POST', `/contracts/${contractId}/cancel`, M, { reason: 'tentativa' })).status, 409);
    assert.equal((await call('POST', `/contracts/${contractId}/regenerate`, M)).status, 409);
    assert.equal((await call('POST', `/contracts/${contractId}/send`, M, {})).status, 409);
    assert.equal((await call('POST', `/contracts/${contractId}/signatures/${signatureId}/cancel`, M, { reason: 'tentativa' })).status, 409);
    assert.equal((await pub('GET', token)).body.state, 'SIGNED');
    // A signed document can be sent again to the registered address.
    const beforeResend = sent.length;
    const resent = await call('POST', `/contracts/${contractId}/resend`, M, {});
    assert.equal(resent.body.mode, 'SIGNED_COPY'); assert.equal(sent.length, beforeResend + 1); assert.equal(sent.at(-1)!.to, A.email); assert.match(sent.at(-1)!.subject, /assinado/);
    assert.equal((await call('GET', `/contracts/${contractId}`, M)).body.events.some((item: any) => item.type === 'DOCUMENT_RESENT'), true);
  });

  await t.test('integrity: every stored artefact is verified; tampering with evidence or the PDF is detected and the file is withheld', async () => {
    const ok = await call('GET', `/contracts/${contractId}/verify`, M);
    assert.equal(ok.body.ok, true); assert.ok(ok.body.checks.length >= 8); assert.ok(ok.body.checks.every((item: any) => item.ok));
    const row = await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } });
    await prisma.contractSignature.update({ where: { id: signatureId }, data: { evidence: { ...(row.evidence as object), signer: { name: 'Outra Pessoa', cpfMasked: '***.000.000-**', email: 'x@y.z', role: 'x' } } } });
    const tamperedEvidence = await call('GET', `/contracts/${contractId}/verify`, M);
    assert.equal(tamperedEvidence.body.ok, false); assert.ok(tamperedEvidence.body.checks.some((item: any) => !item.ok && /evidências/.test(item.label)));
    await prisma.contractSignature.update({ where: { id: signatureId }, data: { evidence: row.evidence as object } });
    assert.equal((await call('GET', `/contracts/${contractId}/verify`, M)).body.ok, true);
    const version = await prisma.contractVersion.findFirstOrThrow({ where: { contractId, version: 2 } });
    const flipped = Buffer.from(version.pdf); flipped[flipped.length - 3] ^= 0xff;
    await prisma.contractVersion.update({ where: { id: version.id }, data: { pdf: flipped } });
    const tamperedPdf = await call('GET', `/contracts/${contractId}/pdf?version=2`, M);
    assert.equal(tamperedPdf.status, 500); assert.match(tamperedPdf.body.message, /integridade/);
    assert.equal((await call('GET', `/contracts/${contractId}/verify`, M)).body.ok, false);
    await prisma.contractVersion.update({ where: { id: version.id }, data: { pdf: version.pdf } });
    assert.equal((await call('GET', `/contracts/${contractId}/verify`, M)).body.ok, true);
  });

  await t.test('management panels: statuses, filters by client, CNPJ and period, signature indicators and history', async () => {
    const list = await call('GET', '/contracts?status=SIGNED', M);
    assert.ok(list.body.items.some((item: any) => item.id === contractId)); assert.ok(list.body.counts.SIGNED >= 1); assert.ok(list.body.counts.ALL >= list.body.counts.SIGNED);
    for (const q of [number, A.cnpj, A.cnpj.slice(0, 8), 'casa sabor']) assert.ok((await call('GET', `/contracts?q=${encodeURIComponent(q)}`, M)).body.items.some((item: any) => item.id === contractId), q);
    assert.equal((await call('GET', `/contracts?q=${encodeURIComponent(number)}&status=DRAFT`, M)).body.items.length, 0);
    const today = new Date().toISOString().slice(0, 10);
    assert.ok((await call('GET', `/contracts?from=${today}&to=${today}&tenantId=${A.tenant.id}`, M)).body.items.some((item: any) => item.id === contractId));
    assert.equal((await call('GET', `/contracts?from=2000-01-01&to=2000-01-02&tenantId=${A.tenant.id}`, M)).body.items.length, 0);
    assert.equal((await call('GET', '/contracts?status=NOPE', M)).status, 400);
    const panel = await call('GET', `/contracts/signatures?q=${encodeURIComponent(A.cnpj)}`, M);
    assert.equal(panel.status, 200); assert.ok(panel.body.summary.signed >= 1); assert.ok(panel.body.summary.sent >= 1);
    for (const key of ['sent', 'pending', 'signed', 'refused', 'expired', 'needsResend']) assert.equal(typeof panel.body.summary[key], 'number', key);
    assert.ok(panel.body.items.every((item: any) => item.contract.clientCnpj.includes(A.cnpj.slice(0, 2))));
    assert.equal((await call('GET', '/contracts/signatures?signatureStatus=REFUSED&q=' + number, M)).body.items.length, 0);
    const history = await call('GET', `/contracts/events?contractId=${contractId}`, M);
    assert.ok(history.body.total >= 10); assert.ok(history.body.items.every((item: any) => item.contract.number === number));
    const documents = (await call('GET', `/contracts/tenants/${A.tenant.id}/documents`, M)).body;
    assert.equal(documents.original.number, number); assert.equal(documents.current.number, number); assert.equal(documents.signed.length, 1); assert.equal(documents.drift.diverged, false);
    assert.equal(documents.valueHistory[0].monthly, 395.73); assert.ok(documents.sendHistory.length >= 3);
  });

  await t.test('release a module to a company with a signed contract: an addendum is generated, never altering the original; value change and signature are tracked', async () => {
    const signedBefore = (await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } })).signedPdfHash;
    const added = await call('PUT', `/commercial/tenants/${A.tenant.id}/addons`, M, { moduleKey: 'intelligence', action: 'ADD', unitPrice: 99, reason: 'Cliente pediu o RM Inteligência' });
    assert.equal(added.status, 200); assert.equal(added.body.addendum.status, 'CREATED'); assert.equal(added.body.addendum.number, `${number}-A1`); assert.deepEqual(added.body.addendum.addedKeys, ['intelligence']);
    const addendumId = added.body.addendum.contractId;
    let detail = (await call('GET', `/contracts/${addendumId}`, M)).body;
    assert.equal(detail.kind, 'ADDENDUM'); assert.equal(detail.status, 'DRAFT'); assert.equal(detail.parent.number, number); assert.equal(detail.terms.addendum.previousMonthly, 395.73); assert.equal(detail.terms.snapshot.recurring.monthly, 484.83);
    let text = JSON.stringify((await call('GET', `/contracts/${addendumId}/document`, M)).body.document.blocks);
    for (const expected of ['ADITIVO CONTRATUAL', `CONTRATO Nº ${number}`, 'RM Inteligência', 'R$ 395,73', 'R$ 89,10', 'R$ 484,83', 'permanece íntegro']) assert.ok(text.includes(expected), expected);
    // The original stays exactly as signed.
    const original = (await call('GET', `/contracts/${contractId}`, M)).body;
    assert.equal(original.status, 'SIGNED'); assert.equal(original.versions.length, 2); assert.equal((await prisma.contractSignature.findUniqueOrThrow({ where: { id: signatureId } })).signedPdfHash, signedBefore);
    // A second module while the addendum is still a draft refreshes the SAME addendum (new version), it does not pile up documents.
    const second = await call('PUT', `/commercial/tenants/${A.tenant.id}/addons`, M, { moduleKey: 'fiscal', action: 'ADD', unitPrice: 50, reason: 'Emissão fiscal' });
    assert.equal(second.body.addendum.status, 'UPDATED'); assert.equal(second.body.addendum.contractId, addendumId); assert.deepEqual([...second.body.addendum.addedKeys].sort(), ['fiscal', 'intelligence']);
    assert.equal(await prisma.contract.count({ where: { tenantId: A.tenant.id, kind: 'ADDENDUM' } }), 1);
    detail = (await call('GET', `/contracts/${addendumId}`, M)).body; assert.equal(detail.versions.length, 2); assert.equal(detail.terms.snapshot.recurring.monthly, 529.83);
    assert.equal((await call('POST', `/contracts/tenants/${A.tenant.id}/sync-addendum`, M)).body.status, 'NO_CHANGE');
    assert.ok((await call('GET', `/contracts/tenants/${A.tenant.id}/documents`, M)).body.drift.added.length === 2, 'the drift view shows the modules beyond the last signed document');
    // Send it and have it signed like any contract.
    const sentOut = await call('POST', `/contracts/${addendumId}/send`, M, {});
    assert.equal(sentOut.status, 201); assert.equal(sentOut.body.emailSent, true);
    assert.match(sent.at(-1)!.subject, /^Aditivo/);
    const addendumToken = tokenOf(sentOut.body.link);
    const result = await signAs(A, addendumToken, sentOut.body.signatureId);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal((await call('GET', `/contracts/${addendumId}`, M)).body.status, 'SIGNED');
    const documents = (await call('GET', `/contracts/tenants/${A.tenant.id}/documents`, M)).body;
    assert.equal(documents.signed.length, 2); assert.equal(documents.addenda.length, 1); assert.equal(documents.current.number, number, 'the vigente contract is the original, amended by its addendum');
    assert.equal(documents.drift.diverged, false); assert.deepEqual(documents.valueHistory.map((item: any) => item.monthly), [395.73, 529.83]);
    assert.ok(documents.moduleHistory.some((item: any) => item.action === 'ADDON_ADD') && documents.moduleHistory.some((item: any) => item.action === 'ADDENDUM_GENERATED'));
    assert.equal((await call('GET', `/contracts/${addendumId}/verify`, M)).body.ok, true);
    assert.equal((await call('GET', `/contracts/${contractId}/verify`, M)).body.ok, true, 'earlier documents stay verifiable');
  });

  await t.test('activation rule "after signature": the module stays blocked (authorization recorded) until the addendum is signed, enforced by the real license gate', async () => {
    await setTemplate(settings => { settings.addendum.activationRule = 'AFTER_SIGNATURE'; });
    await approve();
    const admin = await prisma.user.findFirstOrThrow({ where: { tenantId: A.tenant.id } });
    const added = await call('PUT', `/commercial/tenants/${A.tenant.id}/addons`, M, { moduleKey: 'marketing', action: 'ADD', unitPrice: 30, reason: 'Cupons e promoções' });
    assert.equal(added.body.addendum.status, 'CREATED'); assert.equal(added.body.addendum.number, `${number}-A2`); assert.deepEqual(added.body.addendum.held, ['marketing']);
    const row = await prisma.tenantModule.findFirstOrThrow({ where: { tenantId: A.tenant.id, moduleKey: 'marketing' } });
    assert.equal(row.blocked, true); assert.match(row.notes ?? '', /^Aguardando assinatura do aditivo/);
    const gate = await call('GET', '/coupons', A.R);
    assert.equal(gate.status, 403); assert.match(gate.body.message, /marketing/);
    assert.ok(admin, 'restaurant admin exists');
    const addendumId = added.body.addendum.contractId;
    const detail = (await call('GET', `/contracts/${addendumId}`, M)).body;
    assert.equal(detail.divergence, null, 'a module held for the signature is still part of what the document says');
    assert.equal(detail.terms.snapshot.recurring.monthly, 529.83 + 27, '(…+ R$ 30) − 10% of the whole');
    const sentOut = await call('POST', `/contracts/${addendumId}/send`, M, {});
    assert.equal(sentOut.status, 201, JSON.stringify(sentOut.body));
    assert.equal((await call('GET', '/coupons', A.R)).status, 403, 'still blocked while the signature is pending');
    assert.equal((await signAs(A, tokenOf(sentOut.body.link), sentOut.body.signatureId)).status, 200);
    const released = await prisma.tenantModule.findFirstOrThrow({ where: { tenantId: A.tenant.id, moduleKey: 'marketing' } });
    assert.equal(released.blocked, false);
    assert.equal((await call('GET', '/coupons', A.R)).status, 200, 'activated by the signature');
    assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.tenant.id, action: 'ADDENDUM_MODULES_ACTIVATED' } }));
    assert.ok(await prisma.auditLog.findFirst({ where: { tenantId: A.tenant.id, action: 'ADDENDUM_GENERATED', entityId: addendumId } }));
  });

  await t.test('the contract always reflects the licensed reality: a change after generation blocks sending and signing until a new version exists', async () => {
    const C = await company('Divergente');
    const created = await call('POST', '/contracts', M, { tenantId: C.tenant.id });
    const id = created.body.id;
    assert.equal((await call('GET', `/contracts/${id}`, M)).body.divergence, null);
    const changed = await call('PUT', `/tenants/${C.tenant.id}/license`, M, { status: 'ACTIVE', planId: plan.id, billingPeriod: 'MONTHLY', contractedPrice: 350, setupFee: 1500, discountPercent: 10, modules: ['pos', 'tables', 'delivery', 'whatsapp'] });
    assert.equal(changed.status, 200, JSON.stringify(changed.body)); assert.equal(changed.body.addendum.status, 'NO_ACTIVE_CONTRACT');
    const detail = (await call('GET', `/contracts/${id}`, M)).body;
    assert.match(detail.divergence, /mudaram depois da geração/); assert.equal(detail.actions.canSend, false);
    const refused = await call('POST', `/contracts/${id}/send`, M, {});
    assert.equal(refused.status, 409); assert.equal(refused.body.details.divergence, true); assert.equal(sent.filter(mail => mail.to === C.email).length, 0);
    const regenerated = await call('POST', `/contracts/${id}/regenerate`, M);
    assert.equal(regenerated.body.changed, true); assert.equal(regenerated.body.version, 2);
    assert.equal((await call('GET', `/contracts/${id}`, M)).body.terms.snapshot.recurring.planPerPeriod, 350);
    const sentOut = await call('POST', `/contracts/${id}/send`, M, {});
    assert.equal(sentOut.status, 201);
    // The license changes again while the invitation is out: the signature must not bind the client to a stale document.
    await prisma.tenantLicense.update({ where: { tenantId: C.tenant.id }, data: { contractedPrice: 410 } });
    const stale = await signAs(C, tokenOf(sentOut.body.link), sentOut.body.signatureId);
    assert.equal(stale.status, 409); assert.match(stale.body.message, /mudaram desde o envio/);
    assert.equal((await prisma.contractSignature.findUniqueOrThrow({ where: { id: sentOut.body.signatureId } })).status, 'PENDING');
    assert.equal((await call('POST', `/contracts/${id}/signatures/${sentOut.body.signatureId}/cancel`, M, { reason: 'Valores mudaram' })).status, 200);
    assert.equal((await call('POST', `/contracts/${id}/regenerate`, M)).body.version, 3);
    // A restaurant can never see another tenant's documents or any contract route.
    assert.equal((await call('GET', `/contracts/${contractId}`, C.R)).status, 403); assert.equal((await call('GET', `/contracts/${contractId}/pdf`, C.R)).status, 403);
    assert.equal((await call('GET', `/company-registry/${A.tenant.id}`, C.R)).status, 403);
    assert.equal((await pub('GET', tokenOf(sentOut.body.link))).body.state, 'CANCELLED');
  });

  await t.test('expiry, refusal and cancellation: dead links stay dead, new invitations are explicit, history is complete', async () => {
    const D = await company('Prazos');
    const created = await call('POST', '/contracts', M, { tenantId: D.tenant.id });
    const id = created.body.id;
    const first = await call('POST', `/contracts/${id}/send`, M, { validityDays: 1 });
    assert.equal(first.status, 201);
    const firstToken = tokenOf(first.body.link);
    await prisma.contractSignature.update({ where: { id: first.body.signatureId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const expired = await pub('GET', firstToken);
    assert.equal(expired.body.state, 'EXPIRED'); assert.equal(expired.body.document, null, 'an expired link shows no document');
    assert.equal((await pub('POST', firstToken, '/code')).status, 410);
    assert.equal((await pub('GET', firstToken, '/pdf')).status, 410);
    assert.equal((await call('GET', `/contracts/${id}`, M)).body.status, 'EXPIRED');
    assert.ok((await call('GET', '/contracts?status=EXPIRED&tenantId=' + D.tenant.id, M)).body.items.length === 1);
    const renewed = await call('POST', `/contracts/${id}/resend`, M, {});
    assert.equal(renewed.body.mode, 'NEW_INVITATION'); assert.notEqual(renewed.body.link, first.body.link); assert.equal(renewed.body.emailSent, true);
    assert.equal((await pub('GET', firstToken)).body.state, 'EXPIRED', 'the old link stays expired'); assert.equal((await pub('GET', tokenOf(renewed.body.link))).body.state, 'PENDING');
    // Refusal.
    assert.equal((await pub('POST', tokenOf(renewed.body.link), '/refuse', { reason: 'xx' })).status, 400);
    assert.equal((await pub('POST', tokenOf(renewed.body.link), '/refuse', { reason: 'Os valores não são os combinados' })).status, 200);
    assert.equal((await call('GET', `/contracts/${id}`, M)).body.status, 'REFUSED');
    assert.ok(lastMail(mail => mail.to === 'rm-notify@test.local' && /recusado/.test(mail.subject)));
    assert.equal((await pub('POST', tokenOf(renewed.body.link), '/code')).status, 410);
    const again = await call('POST', `/contracts/${id}/resend`, M, {});
    assert.equal(again.body.mode, 'NEW_INVITATION'); assert.equal((await call('GET', `/contracts/${id}`, M)).body.status, 'AWAITING_SIGNATURE');
    // Cancelling the request returns the document to draft; the link is dead; cancelling the contract is final.
    assert.equal((await call('POST', `/contracts/${id}/signatures/${again.body.signatureId}/cancel`, M, { reason: 'x' })).status, 400, 'a reason is required');
    assert.equal((await call('POST', `/contracts/${id}/signatures/${again.body.signatureId}/cancel`, M, { reason: 'Reenvio para outro e-mail' })).status, 200);
    assert.equal((await call('GET', `/contracts/${id}`, M)).body.status, 'DRAFT'); assert.equal((await pub('GET', tokenOf(again.body.link))).body.state, 'CANCELLED');
    const third = await call('POST', `/contracts/${id}/send`, M, { signerEmail: 'novo@test.local' });
    assert.equal(third.status, 201); assert.equal(sent.at(-1)!.to, 'novo@test.local');
    assert.equal((await call('POST', `/contracts/${id}/cancel`, M, { reason: 'Cliente desistiu' })).status, 200);
    assert.equal((await pub('POST', tokenOf(third.body.link), '/code')).status, 410);
    assert.equal((await call('POST', `/contracts/${id}/send`, M, {})).status, 409); assert.equal((await call('POST', `/contracts/${id}/regenerate`, M)).status, 409);
    const detail = (await call('GET', `/contracts/${id}`, M)).body;
    assert.equal(detail.status, 'CANCELLED'); assert.equal(detail.cancelReason, 'Cliente desistiu');
    const types = new Set<string>(detail.events.map((item: any) => item.type));
    for (const expected of ['EXPIRED', 'REFUSED', 'REQUEST_CANCELLED', 'CANCELLED', 'SENT_FOR_SIGNATURE']) assert.ok(types.has(expected), expected);
    assert.equal(detail.signatures.length, 4);
    // The company can get a fresh contract after the previous one was cancelled.
    const fresh = await call('POST', '/contracts', M, { tenantId: D.tenant.id });
    assert.equal(fresh.status, 201); assert.notEqual(fresh.body.number, detail.number);
  });

  await t.test('failed SMTP never loses the invitation: the link stays available and the failure is recorded', async () => {
    const E = await company('Sem SMTP');
    const created = await call('POST', '/contracts', M, { tenantId: E.tenant.id });
    const { emailProviders } = await import('../lib/providers');
    const working = emailProviders.get('smtp')!;
    emailProviders.register({ name: 'smtp', async send() { throw new Error('connection refused'); } });
    const result = await call('POST', `/contracts/${created.body.id}/send`, M, {});
    emailProviders.register(working);
    assert.equal(result.status, 201); assert.equal(result.body.emailSent, false); assert.match(result.body.emailError, /e-mail|SMTP|servidor/i); assert.ok(result.body.link);
    assert.equal(result.body.emailError.includes('connection refused'), false, 'internal errors are not shown');
    const detail = (await call('GET', `/contracts/${created.body.id}`, M)).body;
    assert.equal(detail.status, 'AWAITING_SIGNATURE'); assert.ok(detail.signatures[0].lastSendError); assert.ok(detail.events.some((item: any) => item.type === 'SEND_FAILED'));
    const panel = await call('GET', `/contracts/signatures?needsResend=true&tenantId=${E.tenant.id}`, M);
    assert.equal(panel.body.items.length, 1, 'it shows up as pending resend');
    const retry = await call('POST', `/contracts/${created.body.id}/resend`, M, {});
    assert.equal(retry.body.emailSent, true); assert.equal(retry.body.link, result.body.link);
    assert.equal((await call('GET', `/contracts/signatures?needsResend=true&tenantId=${E.tenant.id}`, M)).body.items.length, 0);
  });

  await t.test('a mail server that stops answering cannot hold the request: the send gives up in time and the link stays available', async () => {
    const H = await company('SMTP travado');
    const created = await call('POST', '/contracts', M, { tenantId: H.tenant.id });
    const { emailProviders } = await import('../lib/providers');
    const working = emailProviders.get('smtp')!;
    process.env.CONTRACT_MAIL_TIMEOUT_MS = '150';
    emailProviders.register({ name: 'smtp', send: () => new Promise<void>(() => {}) });
    const started = Date.now();
    const result = await call('POST', `/contracts/${created.body.id}/send`, M, {});
    emailProviders.register(working); delete process.env.CONTRACT_MAIL_TIMEOUT_MS;
    assert.ok(Date.now() - started < 5000, 'answered without waiting for the mail server');
    assert.equal(result.status, 201); assert.equal(result.body.emailSent, false); assert.ok(result.body.link);
    assert.ok((await call('GET', `/contracts/${created.body.id}`, M)).body.events.some((item: any) => item.type === 'SEND_FAILED'));
  });

  await t.test('privacy: personal data of the representative is sealed, masked, and absent from audit logs and restaurant-facing settings', async () => {
    const profile = await prisma.tenantProfile.findUniqueOrThrow({ where: { tenantId: A.tenant.id } });
    for (const value of [profile.legalRepCpfSealed, profile.legalRepRgSealed]) { assert.ok(value?.startsWith('v1:')); assert.equal(value?.includes('52998224725'), false); }
    const audits = await prisma.auditLog.findMany({ where: { tenantId: A.tenant.id } });
    assert.equal(JSON.stringify(audits.map(item => item.metadata)).includes('52998224725'), false);
    assert.equal(JSON.stringify(audits.map(item => item.metadata)).includes(CPF), false);
    const events = await prisma.contractEvent.findMany({ where: { contract: { tenantId: A.tenant.id } } });
    assert.equal(JSON.stringify(events.map(item => item.metadata)).includes('52998224725'), false);
    const settings = await call('GET', '/settings', A.R);
    assert.equal(JSON.stringify(settings.body).includes('52998224725'), false); assert.equal(JSON.stringify(settings.body).includes('legalRep'), false);
  });
});
