# PLANO DE AÇÃO - RM VENDEDOR IA 3.0 (PARTE 1)
**Complemento do DIAGNOSTICO_RM_VENDEDOR_IA_3.0.md**

---

## FASE 1: DIAGNÓSTICO IMEDIATO (15 min)

### Passo 1: Verificar Produtos no Banco
```sql
-- Produtos ativos do estabelecimento testado
SELECT COUNT(*) as total FROM "Product" 
WHERE "tenantId" = '[ID]'
  AND "active" = true;

-- Detalhes dos produtos
SELECT "name", "active", "localOnly", "isComponent"
FROM "Product"
WHERE "tenantId" = '[ID]'
LIMIT 20;
```

### Passo 2: Verificar Configuração do Agent
```sql
SELECT * FROM "Setting"
WHERE "tenantId" = '[ID]'
  AND "section" IN ('whatsapp', 'ai');
```

### Passo 3: Verificar Variáveis de Ambiente
```bash
echo $AI_API_KEY
echo $AI_MODEL
ps aux | grep worker
```

---

## FASE 2: CORREÇÕES PRIORITÁRIAS

### 2.1 Melhorar Respostas de Fallback

**Arquivo:** `apps/api/src/lib/whatsapp-agent/local.ts`
**Adicionar após linha 175:**

```typescript
function helpfulFallback(text: string): LocalSellerResult {
  const hasQuestion = /\?/.test(text);
  
  if (hasQuestion) {
    return finish('local_help', 
      'Posso ajudar com:\n' +
      '• *Cardápio* - digite "ver cardápio"\n' +
      '• *Fazer pedido* - me diga o que quer\n' +
      '• *Horário* - digite "horário"\n' +
      'Ou fale com um *atendente* 🙋'
    );
  }
  
  return finish('local_unclear',
    'Desculpe, não entendi. Quer fazer um pedido? 🛍️'
  );
}
```

### 2.2 Adicionar Telemetria

**Arquivo:** `apps/api/src/lib/whatsapp-inbound.ts`
**Adicionar após linha 102:**

```typescript
track('whatsapp.routing_decision', {
  tenantId: input.tenantId,
  gate_available: gate.available,
  route: gate.available ? 'agent_ia' : 'local_seller'
});
```

### 2.3 Validar Catálogo Vazio

**Arquivo:** `apps/api/src/lib/whatsapp-agent/local.ts`
**Adicionar após linha 177:**

```typescript
const products = await menu();
if (products.length === 0) {
  track('catalog.empty_warning', { 
    tenantId: ctx.tenantId 
  });
  
  return finish('no_products',
    'Desculpe, ainda não temos produtos cadastrados. ' +
    'Enquanto isso, posso chamar um atendente? 🙋'
  );
}
```

---

## FASE 3: TESTES DE REGRESSÃO

### Teste 1: Catálogo Vazio
```typescript
test('Local Seller com catálogo vazio oferece ajuda', async () => {
  const result = await runLocalSeller({
    text: 'Quero um pastel',
    // ... tenant sem produtos
  });
  
  assert.match(result.replies[0], /não temos produtos|atendente/);
});
```

### Teste 2: Saudações
```typescript
test('Responde saudações naturalmente', async () => {
  const cases = [
    { input: 'Oi', expect: /oi|olá/i },
    { input: 'Tudo bem?', expect: /tudo ótimo/i }
  ];
  
  for (const { input, expect } of cases) {
    const result = await runLocalSeller({ text: input, ... });
    assert.match(result.replies[0], expect);
  }
});
```

### Teste 3: Pedidos Simples
```typescript
test('Encontra produtos por nome parcial', async () => {
  await createProduct({ name: 'Pastel de Carne' });
  
  const result = await runLocalSeller({ 
    text: 'Quero um pastel' 
  });
  
  assert.ok(result.handled);
  assert.match(result.replies[0], /pastel/i);
});
```
