import { ALL, FIN, MGMT, PROD } from '../types';
import { feat, menu, mod } from './dsl';

// PRODUTOS E ESTOQUE — cardápio, ingredientes, ficha técnica, movimentações, inventário, fornecedores e compras.
export const stock = mod('stock', 'Produtos e estoque', '📦', [
  menu('stock.catalog', 'Produtos e cardápio', [
    feat('products', 'Cadastro de produtos', { screens: ['/products'], requires: ['products.categories:query', 'catalog.modifiers:query', 'inventory.recipes:query'] }, {
      view: [ALL],
      query: [ALL, 'GET /products', 'GET /products/:id/image', 'GET /products/:id/stock-movements', 'GET /products/:id/unit-prices', 'GET /products/:id/model'],
      register: [MGMT, 'POST /products', 'POST /products/models/:key'],
      edit: [MGMT, 'PATCH /products/:id', 'PUT /products/:id/image', 'PUT /products/:id/unit-prices/:unitId', 'PUT /products/:id/model'],
      delete: { legacy: MGMT, routes: ['DELETE /products/:id/image'], label: 'Excluir imagem do produto' },
    }),
    feat('products.stock', 'Estoque do produto (movimentos)', { requires: ['products:query'] }, { create: { legacy: MGMT, routes: ['POST /products/:id/stock-movements'], label: 'Lançar movimento de estoque do produto' } }),
    feat('products.categories', 'Categorias de produtos', { screens: ['/categories'] }, {
      view: [ALL], query: [ALL, 'GET /products/categories'], register: [MGMT, 'POST /products/categories'], edit: [MGMT, 'PATCH /products/categories/:id'],
    }),
    feat('catalog.modifiers', 'Adicionais, combos e composições', { screens: ['/catalog'], requires: ['products:query'] }, {
      view: [ALL],
      query: [ALL, 'GET /catalog/modifier-groups', 'GET /catalog/products/:id/composition'],
      register: [MGMT, 'POST /catalog/modifier-groups', 'POST /catalog/modifier-groups/:id/options'],
      edit: [MGMT, 'PATCH /catalog/modifier-groups/:id', 'PATCH /catalog/modifier-options/:id', 'PUT /catalog/products/:id/combo', 'PUT /catalog/products/:id/modifier-groups'],
    }),
    feat('promotions', 'Promoções', { screens: ['/promotions'], requires: ['products:query'] }, {
      view: [ALL], query: [ALL, 'GET /promotions'], register: [MGMT, 'POST /promotions'], edit: [MGMT, 'PATCH /promotions/:id'], delete: [MGMT, 'DELETE /promotions/:id'],
    }),
    feat('category-schedules', 'Exibição das categorias por horário', { screens: ['/category-hours'], requires: ['products.categories:query'] }, {
      view: [ALL], query: [ALL, 'GET /category-schedules'], configure: [MGMT, 'PUT /category-schedules/:categoryId'],
    }),
    feat('bulk-adjust', 'Ajuste de preços em massa', { screens: ['/bulk-adjust'], requires: ['products:query'] }, {
      view: [MGMT],
      query: { legacy: MGMT, routes: ['POST /product-tools/bulk-adjust/preview'], label: 'Simular o reajuste' },
      edit: { legacy: MGMT, routes: ['POST /product-tools/bulk-adjust/apply', 'PATCH /products/prices/bulk'], label: 'Aplicar reajuste de preços' },
    }),
    feat('scale', 'Balança (arquivo e consulta)', { screens: ['/scale-file'] }, {
      view: [MGMT], query: [ALL, 'GET /scale/lookup', 'GET /scale/products', 'POST /scale/simulate'], export: [MGMT, 'GET /scale/export'],
    }),
  ]),
  menu('stock.inventory', 'Estoque e ingredientes', [
    feat('inventory', 'Estoque e ingredientes (mercadorias)', { screens: ['/inventory'], requires: ['inventory.recipes:query', 'inventory.movements:query', 'products:query'] }, {
      view: [PROD],
      query: [PROD, 'GET /inventory/ingredients', 'GET /inventory/ingredients/:id/cost-history', 'GET /inventory/expiring', 'GET /inventory/suggestions'],
      register: [MGMT, 'POST /inventory/ingredients'],
      edit: [MGMT, 'PATCH /inventory/ingredients/:id'],
    }),
    feat('inventory.recipes', 'Ficha técnica', { requires: ['inventory:query', 'products:query'] }, {
      query: [PROD, 'GET /inventory/recipes/:productId'], edit: [MGMT, 'PUT /inventory/recipes/:productId'],
    }),
    feat('inventory.movements', 'Histórico de movimentações', { requires: ['inventory:query'] }, { query: [PROD, 'GET /inventory/movements'] }),
    feat('inventory.entries', 'Entrada de mercadorias', { requires: ['inventory:query'] }, {
      create: [MGMT, 'POST /inventory/ingredients/:id/movements [body.type=PURCHASE]'],
    }),
    feat('inventory.exits', 'Saída e ajuste de estoque', { description: 'Saídas e ajustes manuais de ingredientes.', requires: ['inventory:query'] }, {
      create: [MGMT, 'POST /inventory/ingredients/:id/movements [body.type=ADJUSTMENT]', 'POST /inventory/ingredients/:id/movements'],
    }),
    feat('inventory.waste', 'Perdas e desperdícios', { requires: ['inventory:query'] }, {
      create: [MGMT, 'POST /inventory/ingredients/:id/movements [body.type=WASTE]'],
    }),
    feat('inventory.transfers', 'Transferência de estoque entre unidades', { requires: ['inventory:query'] }, {
      create: [MGMT, 'POST /inventory/transfers', 'POST /inventory/ingredients/:id/movements [body.type=TRANSFER_IN|TRANSFER_OUT]'],
    }),
    feat('inventory.counts', 'Inventário (contagem de estoque)', { requires: ['inventory:query'] }, {
      query: [PROD, 'GET /inventory/count-sessions', 'GET /inventory/count-sessions/:id'],
      create: [MGMT, 'POST /inventory/count-sessions', 'POST /inventory/counts'],
      edit: [MGMT, 'PUT /inventory/count-sessions/:id/lines'],
      finalize: [MGMT, 'POST /inventory/count-sessions/:id/close'],
      cancel: [MGMT, 'POST /inventory/count-sessions/:id/cancel'],
    }),
  ]),
  menu('stock.purchasing', 'Compras e fornecedores', [
    feat('purchasing.suppliers', 'Fornecedores', { screens: ['/purchasing'], requires: ['purchasing.orders:query'] }, {
      view: [FIN], query: [FIN, 'GET /purchasing/suppliers'], register: [MGMT, 'POST /purchasing/suppliers'], edit: [MGMT, 'PATCH /purchasing/suppliers/:id'],
    }),
    feat('purchasing.orders', 'Pedidos de compra', { requires: ['purchasing.suppliers:query', 'inventory:query'] }, {
      query: [FIN, 'GET /purchasing/orders', 'GET /purchasing/orders/:id/conference', 'GET /purchasing/supplier-scores'],
      create: [MGMT, 'POST /purchasing/orders'],
      cancel: [MGMT, 'POST /purchasing/orders/:id/cancel'],
      finalize: { legacy: MGMT, routes: ['POST /purchasing/orders/:id/receive'], label: 'Receber mercadoria da compra' },
    }),
    feat('purchasing.prices', 'Comparação de preços de fornecedores', {}, { query: [FIN, 'GET /purchasing/price-comparison'] }),
    feat('carriers', 'Transportadoras', { screens: ['/carriers'] }, {
      view: [ALL], query: [ALL, 'GET /carriers'], register: [MGMT, 'POST /carriers'], edit: [MGMT, 'PATCH /carriers/:id'], delete: [MGMT, 'DELETE /carriers/:id'],
    }),
  ]),
]);
