import type { ModelKey } from './product-models';
import { api, ListResponse } from './api';

export type TemplateGroup = { name: string; minSelect: number; maxSelect: number; options: string[] };
export type TemplateImage = { src: string; alt: string };
// `model` marks the templates that have their own complete form and endpoint (pastel, açaí); the others only start a plain product with groups.
export type ProductTemplate = { key: string; label: string; icon: string; image?: TemplateImage; hint: string; groups: TemplateGroup[]; model?: ModelKey };

export const BASIC_TEMPLATE_KEY = 'basic';

// Starting points for a new product, in the order they are offered. Option prices start at R$ 0,00 and are adjusted afterwards in Adicionais e combos.
// Açaí and pastel are shown with their own illustration (served from /public/product-templates, never from a temporary URL).
export const productTemplates: ProductTemplate[] = [
  { key: BASIC_TEMPLATE_KEY, label: 'Cadastro básico (sem modelo)', icon: '📋', hint: 'Formulário padrão de produto, sem grupos de adicionais.', groups: [] },
  { key: 'pizza', label: 'Modelo de pizza', icon: '🍕', hint: 'Tamanho obrigatório, borda e adicionais opcionais.', groups: [
    { name: 'Tamanho da pizza', minSelect: 1, maxSelect: 1, options: ['Broto', 'Média', 'Grande', 'Gigante'] },
    { name: 'Borda da pizza', minSelect: 0, maxSelect: 1, options: ['Catupiry', 'Cheddar', 'Chocolate'] },
    { name: 'Adicionais da pizza', minSelect: 0, maxSelect: 5, options: ['Bacon', 'Queijo extra', 'Azeitona', 'Cebola'] },
  ] },
  { key: 'burger', label: 'Modelo de hambúrguer', icon: '🍔', hint: 'Ponto da carne, adicionais e retirada de ingredientes.', groups: [
    { name: 'Ponto da carne', minSelect: 1, maxSelect: 1, options: ['Mal passado', 'Ao ponto', 'Bem passado'] },
    { name: 'Adicionais do hambúrguer', minSelect: 0, maxSelect: 5, options: ['Bacon', 'Queijo extra', 'Ovo', 'Cebola caramelizada'] },
    { name: 'Retirar ingredientes', minSelect: 0, maxSelect: 4, options: ['Sem cebola', 'Sem tomate', 'Sem picles', 'Sem molho'] },
  ] },
  { key: 'acai', label: 'Modelo de açaí', icon: '', image: { src: '/product-templates/acai.webp', alt: 'Tigela de açaí com frutas e acompanhamentos' }, model: 'acai', hint: 'Tamanhos em ml, base, complementos, frutas, coberturas, cremes e adicionais, com ficha técnica e estoque.', groups: [] },
  { key: 'sushi', label: 'Modelo de sushi', icon: '🍣', hint: 'Molhos e acompanhamentos.', groups: [
    { name: 'Molhos do sushi', minSelect: 0, maxSelect: 3, options: ['Shoyu', 'Tarê', 'Agridoce'] },
    { name: 'Acompanhamentos do sushi', minSelect: 0, maxSelect: 3, options: ['Gengibre', 'Wasabi', 'Hashi extra'] },
  ] },
  { key: 'meal', label: 'Modelo de prato feito / marmita', icon: '🍱', hint: 'Tamanho obrigatório e acompanhamentos.', groups: [
    { name: 'Tamanho da marmita', minSelect: 1, maxSelect: 1, options: ['Pequena', 'Média', 'Grande'] },
    { name: 'Acompanhamentos da marmita', minSelect: 0, maxSelect: 3, options: ['Arroz', 'Feijão', 'Farofa', 'Salada', 'Purê'] },
  ] },
  { key: 'pastel', label: 'Modelo de pastel', icon: '', image: { src: '/product-templates/pastel.webp', alt: 'Pastel brasileiro dourado e crocante' }, model: 'pastel', hint: 'Tipo, sabores, recheios, tamanhos e adicionais com preço próprio, ficha técnica e estoque.', groups: [] },
  { key: 'combo', label: 'Modelo de combo', icon: '🍔🥤', hint: 'Cadastra o produto; defina os itens do combo em Adicionais e combos.', groups: [] },
];

export const findTemplate = (key: string) => productTemplates.find(template => template.key === key) ?? null;

// Reuses groups that already exist (same name, ignoring case) so templates never fail on duplicates, then links them all to the new product.
export async function attachTemplateGroups(productId: string, groups: TemplateGroup[]) {
  if (groups.length === 0) return;
  const existing = (await api<ListResponse<{ id: string; name: string }>>('/catalog/modifier-groups')).items;
  const ids: string[] = [];
  for (const group of groups) {
    const found = existing.find(item => item.name.toLowerCase() === group.name.toLowerCase());
    if (found) { ids.push(found.id); continue; }
    const created = await api<{ id: string }>('/catalog/modifier-groups', { method: 'POST', body: JSON.stringify({ name: group.name, minSelect: group.minSelect, maxSelect: group.maxSelect, options: group.options.map(name => ({ name, price: 0 })) }) });
    ids.push(created.id);
  }
  await api(`/catalog/products/${productId}/modifier-groups`, { method: 'PUT', body: JSON.stringify({ groupIds: ids }) });
}
