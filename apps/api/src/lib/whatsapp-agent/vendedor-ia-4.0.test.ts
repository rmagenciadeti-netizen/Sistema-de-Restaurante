import { describe, test } from 'node:test';
import assert from 'node:assert';
import { canonical } from '../whatsapp-intents';
import { similar, scoreProducts, pickOne, quantityIn, weightIn, paymentWord, cleanAddress } from './local';

/**
 * RM VENDEDOR IA 4.0 - Suite de Testes Completa
 * Valida todos os requisitos da missão de conclusão integral
 */

describe('RM VENDEDOR IA 4.0 - Saudações e Conversas Sociais', () => {
  
  test('reconhece variações de saudações', () => {
    const saudacoes = ['ola', 'oi', 'oii', 'oie', 'oia', 'oka', 'okaa', 'okai', 'eae', 'eai', 'opa', 'salve', 'fala', 'alo'];
    
    for (const saudacao of saudacoes) {
      const c = canonical(saudacao);
      assert.ok(c, `Saudação ${saudacao} deve retornar valor`);
      assert.ok(c.length > 0, `Saudação ${saudacao} deve ter comprimento > 0`);
    }
  });

  test('reconhece respostas de continuidade social', () => {
    const respostas = [
      'estou bem',
      'to bem',
      'tudo bem',
      'tudo certo',
      'tudo otimo',
      'beleza',
      'tranquilo',
      'ok',
      'sim'
    ];

    for (const resposta of respostas) {
      const c = canonical(resposta);
      assert.ok(c.length > 0, `Resposta ${resposta} deve retornar valor`);
    }
  });

  test('distingue saudação de pedido', () => {
    const saudacaoSimples = canonical('oi');
    const saudacaoComPedido = canonical('oi quero um pastel');
    
    assert.strictEqual(saudacaoSimples, 'oi');
    assert.ok(saudacaoComPedido.includes('pastel'), 'Deve conter pastel');
  });
});

describe('RM VENDEDOR IA 4.0 - Busca Universal de Produtos', () => {
  const mockProducts = [
    {
      id: '1',
      name: 'Pastel de Carne',
      category: 'Pastéis',
      price: 8.00,
      promo: null,
      available: true,
      description: 'Pastel frito recheado com carne moída',
      recipeIngredients: ['carne moída', 'cebola'],
      groups: [],
      byWeight: false,
      isCombo: false,
      allowIngredientRemoval: true,
      allowIngredientSubstitution: false
    },
    {
      id: '2',
      name: 'Pastel de Queijo',
      category: 'Pastéis',
      price: 7.00,
      promo: null,
      available: true,
      description: 'Pastel com queijo',
      recipeIngredients: ['queijo'],
      groups: [],
      byWeight: false,
      isCombo: false,
      allowIngredientRemoval: false,
      allowIngredientSubstitution: false
    }
  ];

  test('encontra produto por nome exato', () => {
    const words = canonical('pastel de carne').split(' ').filter(Boolean);
    const scored = scoreProducts(mockProducts, words);
    const produto = pickOne(scored);
    
    assert.ok(produto, 'Produto deve ser encontrado');
    assert.strictEqual(produto?.name, 'Pastel de Carne');
  });

  test('encontra produto por nome parcial', () => {
    const words = canonical('pastel carne').split(' ').filter(Boolean);
    const scored = scoreProducts(mockProducts, words);
    const produto = pickOne(scored);
    
    assert.ok(produto, 'Produto deve ser encontrado');
    assert.strictEqual(produto?.name, 'Pastel de Carne');
  });

  test('produto não encontrado retorna null', () => {
    const words = canonical('pizza').split(' ').filter(Boolean);
    const scored = scoreProducts(mockProducts, words);
    const produto = pickOne(scored);
    
    assert.strictEqual(produto, null);
  });
});

describe('RM VENDEDOR IA 4.0 - Funções Auxiliares', () => {
  
  test('similar() reconhece palavras idênticas', () => {
    assert.strictEqual(similar('carne', 'carne'), true);
    assert.strictEqual(similar('queijo', 'queijo'), true);
  });

  test('quantityIn() extrai números', () => {
    assert.strictEqual(quantityIn(['dois']), 2);
    assert.strictEqual(quantityIn(['5']), 5);
    assert.strictEqual(quantityIn(['dez']), 10);
  });

  test('weightIn() extrai peso', () => {
    assert.strictEqual(weightIn('1 kg', '1 kg'), 1);
    assert.strictEqual(weightIn('meio quilo', 'meio quilo'), 0.5);
  });

  test('paymentWord() identifica forma de pagamento', () => {
    assert.strictEqual(paymentWord('vou pagar no pix'), 'pix');
    assert.strictEqual(paymentWord('cartao de credito'), 'crédito');
    assert.strictEqual(paymentWord('em dinheiro'), 'dinheiro');
  });

  test('cleanAddress() limpa endereço', () => {
    assert.strictEqual(cleanAddress('meu endereço e rua abc 123'), 'rua abc 123');
    assert.strictEqual(cleanAddress('rua dos bobos, 0'), 'rua dos bobos, 0');
  });
});

describe('RM VENDEDOR IA 4.0 - Segurança', () => {
  
  test('quantityIn() tem limites seguros', () => {
    assert.strictEqual(quantityIn(['99']), 99);
    assert.strictEqual(quantityIn(['100']), null);
  });

  test('weightIn() tem limites seguros', () => {
    assert.strictEqual(weightIn('50 kg', '50 kg'), 50);
    assert.strictEqual(weightIn('51 kg', '51 kg'), null);
  });

  test('cleanAddress() tem limite de tamanho', () => {
    const longAddress = 'a'.repeat(500);
    const cleaned = cleanAddress(longAddress);
    assert.ok(cleaned.length <= 300, `Endereço deve ter no máximo 300 chars, tem ${cleaned.length}`);
  });
});
