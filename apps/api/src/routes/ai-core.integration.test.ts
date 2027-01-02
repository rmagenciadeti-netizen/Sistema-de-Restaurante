import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { signAccessToken } from '../middleware/auth';

// Needs a migrated PostgreSQL database (RUN_DB_TESTS=1). Only fictitious data; own file/process.
const enabled = process.env.RUN_DB_TESTS === '1';
const suffix = () => randomBytes(4).toString('hex');

test('RM AI Core: master console, connections, provisioning, teacher mode, versions and knowledge', { skip: !enabled, timeout: 180_000 }, async t => {
  process.env.JWT_SECRET = 'k'.repeat(32);
  process.env.DEV_DISABLE_MFA = 'true';
  process.env.MFA_ENCRYPTION_KEY = process.env.MFA_ENCRYPTION_KEY || randomBytes(32).toString('hex');
  const { app } = await import('../index');
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const response = await fetch(base + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    return { status: response.status, body: (response.status === 204 ? null : await response.json().catch(() => null)) as any };
  };

  const id = suffix();
  const tenant = await prisma.tenant.create({ data: { name: `AI Core ${id}`, slug: `ai-core-${id}`, status: 'ACTIVE', modules: { create: [{ moduleKey: 'financial' }, { moduleKey: 'intelligence' }] } } });
  const admin = await prisma.user.create({ data: { tenantId: tenant.id, name: 'Admin AI Core', email: `admin-aicore-${id}@test.local`, passwordHash: 'x', role: UserRole.ADMIN } });
  const master = await prisma.user.create({ data: { name: 'Master AI Core', email: `master-aicore-${id}@test.local`, passwordHash: 'x', role: UserRole.MASTER_ADMIN } });
  const adminToken = signAccessToken({ userId: admin.id, tenantId: tenant.id, unitId: null, role: UserRole.ADMIN });
  const masterToken = signAccessToken({ userId: master.id, tenantId: null, unitId: null, role: UserRole.MASTER_ADMIN });
  const globalKnowledgeBefore = await prisma.aiCoreKnowledge.count({ where: { tenantId: null } });
  const createdConnectionIds: string[] = [];
  const createdServerIds: string[] = [];
  const createdKnowledgeIds: string[] = [];

  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await prisma.aiCoreConnection.deleteMany({ where: { id: { in: createdConnectionIds } } });
    await prisma.aiCoreServer.deleteMany({ where: { id: { in: createdServerIds } } });
    await prisma.aiCoreKnowledge.deleteMany({ where: { id: { in: createdKnowledgeIds } } });
    if (globalKnowledgeBefore === 0) await prisma.aiCoreKnowledge.deleteMany({ where: { tenantId: null } });
    await prisma.auditLog.deleteMany({ where: { actorUserId: { in: [admin.id, master.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, master.id] } } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  await t.test('master-only console endpoints reject restaurant admins and answer for the master', async () => {
    const denied = await call('GET', '/platform/ai-core/overview', adminToken);
    assert.equal(denied.status, 403);
    const deniedProvision = await call('POST', '/platform/ai-core/provision', adminToken, { tenantId: tenant.id });
    assert.equal(deniedProvision.status, 403);
    const overview = await call('GET', '/platform/ai-core/overview', masterToken);
    assert.equal(overview.status, 200);
    const health = await call('GET', '/platform/ai-core/health', masterToken);
    assert.equal(health.status, 200);
    const catalog = await call('GET', '/platform/ai-core/catalog', masterToken);
    assert.equal(catalog.status, 200);
    assert.ok(catalog.body.templates.some((item: { key: string }) => item.key === 'professor'));
    assert.ok(catalog.body.tools.length > 0);
  });

  await t.test('external connections seal the key, reject metadata targets and reset on endpoint change', async () => {
    const blocked = await call('POST', '/platform/ai-core/connections', masterToken, { name: 'Metadados', endpoint: 'http://169.254.169.254/latest/meta-data', apiKey: 'sk-test-1234' });
    assert.equal(blocked.status, 400);
    assert.equal(blocked.body.code, 'AI_ENDPOINT_BLOCKED');

    const create = await call('POST', '/platform/ai-core/connections', masterToken, { name: `Conexão ${id}`, endpoint: 'https://ia.example.com/v1', apiKey: 'sk-test-1234', model: 'modelo-a' });
    assert.equal(create.status, 201);
    const connection = create.body.connection;
    createdConnectionIds.push(connection.id);
    assert.equal(connection.hasKey, true);
    assert.equal(connection.apiKeyHint, '••••1234');
    assert.equal(connection.status, 'DISCONNECTED');
    assert.equal(JSON.stringify(create.body).includes('sk-test-1234'), false);
    const row = await prisma.aiCoreConnection.findUniqueOrThrow({ where: { id: connection.id } });
    assert.ok(row.apiKeyEnc && row.apiKeyEnc.startsWith('v1:'));
    assert.equal(row.apiKeyEnc.includes('sk-test-1234'), false);

    const events = await call('GET', `/platform/ai-core/connections/${connection.id}/events`, masterToken);
    assert.equal(events.status, 200);
    assert.ok(events.body.items.some((item: { action: string }) => item.action === 'CREATED'));

    const patched = await call('PATCH', `/platform/ai-core/connections/${connection.id}`, masterToken, { endpoint: 'https://ia2.example.com/v1' });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.connection.endpoint, 'https://ia2.example.com/v1');
    assert.equal(patched.body.connection.status, 'DISCONNECTED');
    assert.equal(patched.body.connection.authStatus, 'NOT_TESTED');
    assert.equal(patched.body.connection.homologatedAt, null);

    const susp = await call('POST', `/platform/ai-core/connections/${connection.id}/state`, masterToken, { action: 'suspend' });
    assert.equal(susp.status, 200);
    assert.equal(susp.body.result.connection.status, 'SUSPENDED');

    const reactivated = await call('POST', `/platform/ai-core/connections/${connection.id}/state`, masterToken, { action: 'reactivate' });
    assert.equal(reactivated.status, 200);
    assert.equal(reactivated.body.result.connection.status, 'DISCONNECTED', 'a connection that never passed the probe is not connected after reactivation');
    assert.equal(reactivated.body.result.connection.authStatus, 'NOT_TESTED');

    const removed = await call('DELETE', `/platform/ai-core/connections/${connection.id}`, masterToken);
    assert.equal(removed.status, 200);
    assert.equal(await prisma.aiCoreConnection.findUnique({ where: { id: connection.id } }), null);
  });

  await t.test('servers reject metadata endpoints and support create/patch/delete', async () => {
    const blocked = await call('POST', '/platform/ai-core/servers', masterToken, { name: 'Metadados', host: '169.254.169.254', endpoint: 'http://169.254.169.254/latest' });
    assert.equal(blocked.status, 400);
    const created = await call('POST', '/platform/ai-core/servers', masterToken, { name: `Nó ${id}`, role: 'INFERENCE', host: '10.0.0.5', notes: 'teste' });
    assert.equal(created.status, 201);
    createdServerIds.push(created.body.server.id);
    const patched = await call('PATCH', `/platform/ai-core/servers/${created.body.server.id}`, masterToken, { notes: 'atualizado' });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.server.notes, 'atualizado');
    const removed = await call('DELETE', `/platform/ai-core/servers/${created.body.server.id}`, masterToken);
    assert.equal(removed.status, 200);
  });

  await t.test('provisioning is idempotent, registers versions and seeds the core knowledge', async () => {
    const first = await call('POST', '/platform/ai-core/provision', masterToken, { tenantId: tenant.id });
    assert.equal(first.status, 200);
    assert.equal(first.body.result.status, 'COMPLETED');
    assert.ok(first.body.result.created.includes('professor'));
    assert.ok(first.body.result.created.includes('infraestrutura'));
    const agents = await prisma.aiCoreAgent.findMany({ where: { tenantId: tenant.id }, include: { versions: true } });
    for (const key of ['professor', 'infraestrutura']) {
      const agent = agents.find(item => item.key === key);
      assert.ok(agent, `missing agent ${key}`);
      assert.equal(agent.version, 1);
      assert.equal(agent.versions.length, 1);
      assert.equal(agent.versions[0].status, 'PUBLISHED');
    }
    const globalCount = await prisma.aiCoreKnowledge.count({ where: { tenantId: null } });
    assert.ok(globalCount > 0);
    const second = await call('POST', '/platform/ai-core/provision', masterToken, { tenantId: tenant.id });
    assert.equal(second.status, 200);
    assert.equal(second.body.result.created.length, 0);
    assert.ok(second.body.result.existing.includes('professor'));
  });

  let professorId = '';
  await t.test('teacher mode answers from knowledge, records the run and denies when paused', async () => {
    const agent = await prisma.aiCoreAgent.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: 'professor' } } });
    professorId = agent.id;

    const answer = await call('POST', '/ai/teacher/ask', adminToken, { question: 'Como funciona o RM Vendedor IA no WhatsApp?', useModel: false });
    assert.equal(answer.status, 200);
    assert.match(answer.body.answer, /Vendedor/i);
    assert.ok(Array.isArray(answer.body.references) && answer.body.references.length > 0);
    assert.equal(answer.body.source, 'knowledge');
    const run = await prisma.aiCoreAgentRun.findUniqueOrThrow({ where: { id: answer.body.runId } });
    assert.equal(run.status, 'SUCCESS');
    assert.equal(run.agentKey, 'professor');
    assert.equal(run.operation, 'teacher_ask');

    const unknown = await call('POST', '/ai/teacher/ask', adminToken, { question: 'zzzqqq xxyyzz', useModel: false });
    assert.equal(unknown.status, 200);
    assert.match(unknown.body.answer, /Não encontrei este assunto/);

    const paused = await call('PATCH', `/platform/ai-core/agents/${professorId}`, masterToken, { status: 'PAUSED' });
    assert.equal(paused.status, 200);
    const denied = await call('POST', '/ai/teacher/ask', adminToken, { question: 'O que é o PDV?', useModel: false });
    assert.equal(denied.status, 409);
    assert.equal(denied.body.code, 'AGENT_UNAVAILABLE');
    const logs = await call('GET', `/platform/ai-core/agents/${professorId}/logs`, masterToken);
    assert.equal(logs.status, 200);
    assert.ok(logs.body.items.some((item: { status: string }) => item.status === 'DENIED'));
    const reactivated = await call('PATCH', `/platform/ai-core/agents/${professorId}`, masterToken, { status: 'PROVISIONED' });
    assert.equal(reactivated.status, 200);
  });

  await t.test('support and coordination agent answers, records the run and respects pause', async () => {
    const support = await call('POST', '/ai/support/ask', adminToken, { question: 'Como funciona o RM Vendedor IA no WhatsApp?', useModel: false });
    assert.equal(support.status, 200);
    assert.match(support.body.answer, /Vendedor/i);
    assert.equal(support.body.source, 'knowledge');
    const run = await prisma.aiCoreAgentRun.findUniqueOrThrow({ where: { id: support.body.runId } });
    assert.equal(run.agentKey, 'suporte');
    assert.equal(run.operation, 'support_ask');
    const agent = await prisma.aiCoreAgent.findUniqueOrThrow({ where: { tenantId_key: { tenantId: tenant.id, key: 'suporte' } } });
    assert.equal((await call('PATCH', `/platform/ai-core/agents/${agent.id}`, masterToken, { status: 'PAUSED' })).status, 200);
    const blocked = await call('POST', '/ai/support/ask', adminToken, { question: 'Como funciona o PDV?', useModel: false });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'AGENT_UNAVAILABLE');
    assert.equal((await call('PATCH', `/platform/ai-core/agents/${agent.id}`, masterToken, { status: 'PROVISIONED' })).status, 200);
  });

  await t.test('agent versions: candidate, homologate, publish, rollback and tool whitelist', async () => {
    const invalidTool = await call('POST', `/platform/ai-core/agents/${professorId}/versions`, masterToken, { summary: 'Ferramenta inválida', tools: ['tool.invalid'] });
    assert.equal(invalidTool.status, 400);

    const candidate = await call('POST', `/platform/ai-core/agents/${professorId}/versions`, masterToken, { summary: 'Novo prompt de teste', changeType: 'PROMPT', systemPrompt: 'Prompt novo do professor.' });
    assert.equal(candidate.status, 201);
    const versionId = candidate.body.version.id;
    const early = await call('POST', `/platform/ai-core/versions/${versionId}/publish`, masterToken);
    assert.equal(early.status, 409);

    const homologated = await call('POST', `/platform/ai-core/versions/${versionId}/homologate`, masterToken);
    assert.equal(homologated.status, 200);
    assert.equal(homologated.body.version.status, 'HOMOLOGATED');

    const published = await call('POST', `/platform/ai-core/versions/${versionId}/publish`, masterToken);
    assert.equal(published.status, 200);
    assert.equal(published.body.agent.version, 2);
    assert.equal(published.body.agent.systemPrompt, 'Prompt novo do professor.');

    const rolled = await call('POST', `/platform/ai-core/versions/${versionId}/rollback`, masterToken);
    assert.equal(rolled.status, 200);
    assert.equal(rolled.body.agent.version, 1);
    assert.notEqual(rolled.body.agent.systemPrompt, 'Prompt novo do professor.');
  });

  await t.test('existing module agent cannot run after its contracted module is suspended', async () => {
    const { ensureAgent } = await import('../lib/ai-core/provisioning');
    const { askAgent } = await import('../lib/ai-core/engine');
    const agent = await ensureAgent(tenant.id, 'financeiro');
    assert.ok(agent);
    const original = await prisma.tenantModule.findUniqueOrThrow({ where: { tenantId_moduleKey: { tenantId: tenant.id, moduleKey: 'financial' } } });
    await prisma.tenantLicense.create({ data: { tenantId: tenant.id, status: 'ACTIVE' } });
    await prisma.tenantModule.update({ where: { id: original.id }, data: { blocked: true } });
    try {
      const result = await askAgent({ tenantId: tenant.id, agentKey: 'financeiro', operation: 'test', question: 'Contas a pagar', useModel: false });
      assert.equal(result.ok, false);
      assert.equal(await prisma.aiCoreAgentRun.count({ where: { tenantId: tenant.id, agentId: agent.id, status: 'COMPLETED' } }), 0);
      assert.equal(await prisma.aiCoreAgentMemory.count({ where: { tenantId: tenant.id, agentId: agent.id, scope: 'RUN' } }), 0);
    } finally {
      await prisma.tenantModule.update({ where: { id: original.id }, data: { blocked: original.blocked } });
      await prisma.tenantLicense.deleteMany({ where: { tenantId: tenant.id } });
    }
  });

  await t.test('tenant knowledge without a query match is not presented as an answer', async () => {
    const { searchKnowledge } = await import('../lib/ai-core/memory');
    const row = await prisma.aiCoreKnowledge.create({ data: { tenantId: tenant.id, title: 'Rotina de limpeza', content: 'Limpar equipamentos ao encerrar o expediente.', tags: [] } });
    try {
      assert.deepEqual(await searchKnowledge(prisma, tenant.id, 'fusão nuclear quântica'), []);
    } finally {
      await prisma.aiCoreKnowledge.delete({ where: { id: row.id } });
    }
  });

  await t.test('knowledge CRUD updates version and supports tenant scope', async () => {
    const created = await call('POST', '/platform/ai-core/knowledge', masterToken, { tenantId: tenant.id, title: 'Tema de teste', category: 'GERAL', content: 'Conteúdo de teste para a base do tenant.', tags: ['teste'] });
    assert.equal(created.status, 201);
    createdKnowledgeIds.push(created.body.item.id);
    assert.equal(created.body.item.version, 1);
    const patched = await call('PATCH', `/platform/ai-core/knowledge/${created.body.item.id}`, masterToken, { active: false });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.item.active, false);
    assert.equal(patched.body.item.version, 2);
    const removed = await call('DELETE', `/platform/ai-core/knowledge/${created.body.item.id}`, masterToken);
    assert.equal(removed.status, 200);
    assert.equal(await prisma.aiCoreKnowledge.findUnique({ where: { id: created.body.item.id } }), null);
  });
});
