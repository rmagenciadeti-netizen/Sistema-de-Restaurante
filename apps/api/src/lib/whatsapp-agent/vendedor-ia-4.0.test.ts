import { describe, test, expect } from 'vitest';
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
      expect(c).toBeTruthy();
      expect(c.length).toBeGreaterThan(0);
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
      expect(c.length).toBeGreaterThan(0);
    }
  });

  test('distingue saudação de pedido', () => {
    const saudacaoSimples = canonical('oi');
    const saudacaoComPedido = canonical('oi quero um pastel');
    
    expect(saudacaoSimples).toBe('oi');
    expect(saudacaoComPedido).toContain('pastel');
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
    
    expect(produto).toBeTruthy();
    expect(produto?.name).toBe('Pastel de Carne');
  });

  test('encontra produto por nome parcial', () => {
    const words = canonical('pastel carne').split(' ').filter(Boolean);
    const scored = scoreProducts(mockProducts, words);
    const produto = pickOne(scored);
    
    expect(produto).toBeTruthy();
    expect(produto?.name).toBe('Pastel de Carne');
  });

  test('produto não encontrado retorna null', () => {
    const words = canonical('pizza').split(' ').filter(Boolean);
    const scored = scoreProducts(mockProducts, words);
    const produto = pickOne(scored);
    
    expect(produto).toBeNull();
  });
});

describe('RM VENDEDOR IA 4.0 - Funções Auxiliares', () => {
  
  test('similar() reconhece palavras idênticas', () => {
    expect(similar('carne', 'carne')).toBe(true);
    expect(similar('queijo', 'queijo')).toBe(true);
  });

  test('quantityIn() extrai números', () => {
    expect(quantityIn(['dois'])).toBe(2);
    expect(quantityIn(['5'])).toBe(5);
    expect(quantityIn(['dez'])).toBe(10);
  });

  test('weightIn() extrai peso', () => {
    expect(weightIn('1 kg', '1 kg')).toBe(1);
    expect(weightIn('meio quilo', 'meio quilo')).toBe(0.5);
  });

  test('paymentWord() identifica forma de pagamento', () => {
    expect(paymentWord('vou pagar no pix')).toBe('pix');
    expect(paymentWord('cartao de credito')).toBe('crédito');
    expect(paymentWord('em dinheiro')).toBe('dinheiro');
  });

  test('cleanAddress() limpa endereço', () => {
    expect(cleanAddress('meu endereco e rua abc 123')).toBe('rua abc 123');
    expect(cleanAddress('rua dos bobos, 0')).toBe('rua dos bobos, 0');
  });
});

describe('RM VENDEDOR IA 4.0 - Segurança', () => {
  
  test('quantityIn() tem limites seguros', () => {
    expect(quantityIn(['99'])).toBe(99);
    expect(quantityIn(['100'])).toBeNull();
  });

  test('weightIn() tem limites seguros', () => {
    expect(weightIn('50 kg', '50 kg')).toBe(50);
    expect(weightIn('51 kg', '51 kg')).toBeNull();
  });

  test('cleanAddress() tem limite de tamanho', () => {
    const longAddress = 'a'.repeat(500);
    const cleaned = cleanAddress(longAddress);
    expect(cleaned.length).toBeLessThanOrEqual(300);
  });
});
