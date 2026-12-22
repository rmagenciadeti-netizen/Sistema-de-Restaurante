// RM VENDEDOR IA 3.0: Testes de fallback e respostas melhoradas
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { UserRole } from '@prisma/client';
import { prisma } from '../prisma';
import { saveSettingsSection, loadSettings } from '../settings';
import { runLocalSeller, type LocalSellerArgs } from './local';
import { emptyMemory } from './memory';
import { loadBotEnv } from '../whatsapp-bot';

const enabled = process.env.RUN_DB_TESTS === '1';
const sfx = () => randomBytes(4).toString('hex');

test('RM Vendedor IA 3.0 - Local Seller fallbacks melhorados', { skip: !enabled }, async t => {
  const id = sfx();
  const tenant = await prisma.tenant.create({ data: { name: `Test Fallback ${id}`, slug: `test-fb-${id}`, status: 'ACTIVE' } });
  const unit = await prisma.unit.create({ data: { tenantId: tenant.id, name: 'Matriz' } });
  
  t.after(async () => {
    await prisma.product.deleteMany({ where: { tenantId: tenant.id } });
    await prisma.tenant.deleteMany({ where: { id: tenant.id } });
    await prisma.$disconnect();
  });

  const env = await loadBotEnv(prisma, tenant.id, new Date());
  
  const run = async (text: string, withProducts = true) => {
    if (withProducts) {
      // Garantir que tem pelo menos um produto (Product não tem unico por tenantId+name)
      const existing = await prisma.product.findFirst({ where: { tenantId: tenant.id, name: 'Pastel de Carne' } });
      if (existing) await prisma.product.update({ where: { id: existing.id }, data: { active: true } });
      else await prisma.product.create({ data: { tenantId: tenant.id, name: 'Pastel de Carne', price: 8.00 } });
    } else {
      // Desativar todos os produtos
      await prisma.product.updateMany({
        where: { tenantId: tenant.id },
        data: { active: false }
      });
    }
    
    return runLocalSeller({
      db: prisma,
      env,
      now: new Date(),
      conversationId: `conv-${sfx()}`,
      messageId: `msg-${sfx()}`,
      text,
      memory: emptyMemory(),
      customer: { phone: '5511999990000', name: 'Test User' }
    });
  };

  await t.test('1. Catálogo vazio - avisa claramente e oferece atendente', async () => {
    const result = await run('Quero um pastel', false);
    
    assert.equal(result.handled, true);
    assert.equal(result.intent, 'no_products');
    assert.match(result.replies[0], /não temos produtos cadastrados/i);
    assert.match(result.replies[0], /atendente/i);
  });

  await t.test('2. Saudação simples - responde naturalmente', async () => {
    const cases = [
      { input: 'Oi', expect: /oi|olá/i },
      { input: 'Tudo bem?', expect: /tudo ótimo|tudo bem/i },
      { input: 'Obrigado', expect: /por nada|de nada/i }
    ];

    for (const { input, expect } of cases) {
      const result = await run(input);
      assert.equal(result.handled, true);
      assert.match(result.replies[0], expect, `Falhou em: "${input}"`);
    }
  });

  await t.test('3. Pergunta não reconhecida - oferece menu de opções', async () => {
    const result = await run('Como faço para fazer algo?');
    
    assert.equal(result.handled, true);
    assert.equal(result.intent, 'local_help');
    assert.match(result.replies[0], /posso ajudar com/i);
    assert.match(result.replies[0], /cardápio/i);
    assert.match(result.replies[0], /fazer pedido/i);
    assert.match(result.replies[0], /atendente/i);
  });

  await t.test('4. Texto incompreensível - resposta clara e acionável', async () => {
    const result = await run('asdlfkjasdflkj');
    
    assert.equal(result.handled, true);
    assert.equal(result.intent, 'local_unclear');
    assert.match(result.replies[0], /não entendi|desculpe/i);
    assert.match(result.replies[0], /fazer um pedido|cardápio|atendente/i);
  });

  await t.test('5. Pedido simples de produto existente - encontra e processa', async () => {
    const result = await run('Quero um pastel');
    
    assert.equal(result.handled, true);
    assert.ok(['local_order', 'local_product_info'].includes(result.intent));
    assert.match(result.replies[0], /pastel/i);
  });

  await t.test('6. Variações de digitação - ainda encontra produto', async () => {
    const cases = [
      'quero pastel',
      'pastell',
      'tem pastel?',
      'pastel de carne'
    ];

    for (const input of cases) {
      const result = await run(input);
      assert.equal(result.handled, true, `Falhou em: "${input}"`);
      assert.ok(
        result.replies[0].toLowerCase().includes('pastel') ||
        result.intent === 'local_order',
        `Não mencionou pastel em: "${input}" (resposta: ${result.replies[0]})`
      );
    }
  });

  await t.test('7. Produto inexistente - não encontra mas responde com sugestões', async () => {
    // Criar produto diferente
    await prisma.product.create({
      data: { tenantId: tenant.id, name: 'Hambúrguer', price: 15.00 }
    });
    
    const result = await run('Quero uma pizza');
    
    assert.equal(result.handled, true);
    // Deve oferecer o que tem ou pedir clarificação
    assert.ok(
      result.replies[0].includes('cardápio') ||
      result.replies[0].includes('Hambúrguer') ||
      result.replies[0].match(/não|desculpe/i)
    );
  });
});
