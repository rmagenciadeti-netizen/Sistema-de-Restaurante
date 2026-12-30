// OpenAPI 3.0 contract of the Partner Open API (v1). Served as JSON at GET /api/v1/open/openapi.json and rendered by the developer portal.
export const OPEN_API_VERSION = 'v1';

const pagination = [
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
  { name: 'cursor', in: 'query', schema: { type: 'string' }, description: 'Id do último item da página anterior (meta.nextCursor).' },
  { name: 'updatedSince', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'Somente registros atualizados a partir desta data/hora.' },
];

const unitQuery = { name: 'unitId', in: 'query', schema: { type: 'string', format: 'uuid' }, description: 'Filtra pela unidade (chaves vinculadas a uma unidade ignoram outras unidades).' };

type Json = Record<string, unknown>;
const listOf = (schema: Json): Json => ({ type: 'object', properties: { data: { type: 'array', items: schema }, meta: { $ref: '#/components/schemas/Meta' } }, required: ['data', 'meta'] });
const object = (properties: Json): Json => ({ type: 'object', properties });
const envelope = (data: Json): Json => object({ data });
const response = (schema: Json): Json => ({
  200: { description: 'OK', headers: { 'X-Request-Id': { schema: { type: 'string' } }, 'X-RateLimit-Limit': { schema: { type: 'integer' } }, 'X-RateLimit-Remaining': { schema: { type: 'integer' } } }, content: { 'application/json': { schema } } },
  401: { $ref: '#/components/responses/Unauthorized' },
  403: { $ref: '#/components/responses/Forbidden' },
  429: { $ref: '#/components/responses/RateLimited' },
});
const pathParam: Json = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } };
const statusFilter: Json = { name: 'status', in: 'query', schema: { type: 'string' } };

const schemas: Record<string, Json> = {
  Meta: object({ limit: { type: 'integer' }, nextCursor: { type: 'string', nullable: true }, hasMore: { type: 'boolean' } }),
  Error: object({ error: object({ code: { type: 'string' }, message: { type: 'string' }, details: { nullable: true } }), requestId: { type: 'string', nullable: true } }),
  Credential: object({ id: { type: 'string' }, name: { type: 'string' }, mode: { type: 'string', enum: ['LIVE', 'TEST'] }, scopes: { type: 'array', items: { type: 'string' } }, unitId: { type: 'string', nullable: true }, rateLimitPerMin: { type: 'integer' } }),
  Product: object({ id: { type: 'string' }, name: { type: 'string' }, code: { type: 'string', nullable: true }, barcode: { type: 'string', nullable: true }, categoryId: { type: 'string', nullable: true }, price: { type: 'number' }, active: { type: 'boolean' }, unitId: { type: 'string', nullable: true }, stockControlled: { type: 'boolean' }, stockQuantity: { type: 'number' }, stockMin: { type: 'number', nullable: true }, updatedAt: { type: 'string', format: 'date-time' } }),
  ProductDetail: { allOf: [{ $ref: '#/components/schemas/Product' }, object({ description: { type: 'string', nullable: true }, category: { type: 'object', nullable: true }, unitPrices: { type: 'array', items: { type: 'object' } } })] },
  Category: object({ id: { type: 'string' }, name: { type: 'string' }, parentId: { type: 'string', nullable: true }, createdAt: { type: 'string', format: 'date-time' } }),
  ProductStock: object({ productId: { type: 'string' }, name: { type: 'string' }, unitId: { type: 'string', nullable: true }, quantity: { type: 'number' }, minimum: { type: 'number', nullable: true }, belowMinimum: { type: 'boolean' }, updatedAt: { type: 'string', format: 'date-time' } }),
  IngredientStock: object({ id: { type: 'string' }, name: { type: 'string' }, unitOfMeasure: { type: 'string' }, unitId: { type: 'string', nullable: true }, currentStock: { type: 'number' }, minimumStock: { type: 'number', nullable: true }, belowMinimum: { type: 'boolean' }, expiresAt: { type: 'string', format: 'date-time', nullable: true }, updatedAt: { type: 'string', format: 'date-time' } }),
  Order: object({ id: { type: 'string' }, code: { type: 'string' }, status: { type: 'string' }, channel: { type: 'string' }, unitId: { type: 'string', nullable: true }, customerName: { type: 'string', nullable: true }, tableLabel: { type: 'string', nullable: true }, subtotal: { type: 'number' }, serviceFee: { type: 'number' }, deliveryFee: { type: 'number' }, discount: { type: 'number' }, total: { type: 'number' }, priority: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } }),
  OrderDetail: { allOf: [{ $ref: '#/components/schemas/Order' }, object({ items: { type: 'array', items: { type: 'object' } }, payments: { type: 'array', items: { $ref: '#/components/schemas/Payment' } }, deliveryJob: { type: 'object', nullable: true } })] },
  Customer: object({ id: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string', nullable: true }, city: { type: 'string', nullable: true }, state: { type: 'string', nullable: true }, loyaltyPoints: { type: 'integer' }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } }),
  Payment: object({ id: { type: 'string' }, orderId: { type: 'string', nullable: true }, method: { type: 'string' }, methodLabel: { type: 'string', nullable: true }, amount: { type: 'number' }, status: { type: 'string' }, paidAt: { type: 'string', format: 'date-time' }, unitId: { type: 'string', nullable: true } }),
  Delivery: object({ id: { type: 'string' }, orderId: { type: 'string' }, status: { type: 'string' }, courierName: { type: 'string', nullable: true }, provider: { type: 'string', nullable: true }, unitId: { type: 'string', nullable: true }, dispatchedAt: { type: 'string', format: 'date-time', nullable: true }, deliveredAt: { type: 'string', format: 'date-time', nullable: true }, createdAt: { type: 'string', format: 'date-time' }, updatedAt: { type: 'string', format: 'date-time' } }),
  Unit: object({ id: { type: 'string' }, name: { type: 'string' }, code: { type: 'string', nullable: true }, kind: { type: 'string', enum: ['HEADQUARTERS', 'BRANCH', 'FRANCHISE'] }, status: { type: 'string' } }),
  SalesReport: object({ from: { type: 'string', format: 'date-time' }, to: { type: 'string', format: 'date-time' }, orders: { type: 'integer' }, revenue: { type: 'number' }, averageTicket: { type: 'number', nullable: true }, cancelledOrders: { type: 'integer' }, byDay: { type: 'array', items: object({ date: { type: 'string' }, orders: { type: 'integer' }, revenue: { type: 'number' } }) } }),
};

const paths: Record<string, Json> = {
  '/status': { get: { tags: ['Status'], summary: 'Status da API (sem autenticação)', security: [], responses: { 200: { description: 'OK', content: { 'application/json': { schema: envelope(object({ status: { type: 'string' }, apiVersion: { type: 'string' }, time: { type: 'string', format: 'date-time' } })) } } } } } },
  '/me': { get: { tags: ['Status'], summary: 'Dados da credencial autenticada', responses: response(envelope({ $ref: '#/components/schemas/Credential' })) } },
  '/products': { get: { tags: ['Catálogo'], summary: 'Lista produtos', parameters: [...pagination, unitQuery], responses: response(listOf({ $ref: '#/components/schemas/Product' })) } },
  '/products/{id}': { get: { tags: ['Catálogo'], summary: 'Detalhe do produto', parameters: [pathParam], responses: response(envelope({ $ref: '#/components/schemas/ProductDetail' })) } },
  '/categories': { get: { tags: ['Catálogo'], summary: 'Lista categorias', parameters: pagination, responses: response(listOf({ $ref: '#/components/schemas/Category' })) } },
  '/stock/products': { get: { tags: ['Estoque'], summary: 'Saldo de produtos com estoque controlado', parameters: [...pagination, unitQuery], responses: response(listOf({ $ref: '#/components/schemas/ProductStock' })) } },
  '/stock/ingredients': { get: { tags: ['Estoque'], summary: 'Saldo de ingredientes', parameters: [...pagination, unitQuery], responses: response(listOf({ $ref: '#/components/schemas/IngredientStock' })) } },
  '/orders': { get: { tags: ['Pedidos'], summary: 'Lista pedidos', parameters: [...pagination, unitQuery, statusFilter], responses: response(listOf({ $ref: '#/components/schemas/Order' })) } },
  '/orders/{id}': { get: { tags: ['Pedidos'], summary: 'Detalhe do pedido com itens e pagamentos', parameters: [pathParam], responses: response(envelope({ $ref: '#/components/schemas/OrderDetail' })) } },
  '/customers': { get: { tags: ['Clientes'], summary: 'Lista clientes', parameters: pagination, responses: response(listOf({ $ref: '#/components/schemas/Customer' })) } },
  '/payments': { get: { tags: ['Pagamentos'], summary: 'Lista pagamentos', parameters: [...pagination, unitQuery], responses: response(listOf({ $ref: '#/components/schemas/Payment' })) } },
  '/deliveries': { get: { tags: ['Entregas'], summary: 'Lista entregas', parameters: [...pagination, unitQuery, statusFilter], responses: response(listOf({ $ref: '#/components/schemas/Delivery' })) } },
  '/units': { get: { tags: ['Unidades'], summary: 'Lista unidades do estabelecimento', responses: response(object({ data: { type: 'array', items: { $ref: '#/components/schemas/Unit' } } })) } },
  '/reports/sales': { get: { tags: ['Relatórios'], summary: 'Resumo de vendas por período', parameters: [{ name: 'from', in: 'query', required: true, schema: { type: 'string', format: 'date-time' } }, { name: 'to', in: 'query', required: true, schema: { type: 'string', format: 'date-time' } }, unitQuery], responses: response(envelope({ $ref: '#/components/schemas/SalesReport' })) } },
};

export function buildOpenApiDocument() {
  return {
    openapi: '3.0.3',
    info: { title: 'RM Restaurant — Partner Open API', version: OPEN_API_VERSION, description: 'API pública versionada para parceiros autorizados. Autentique com o cabeçalho X-API-Key (ou Authorization: Bearer). Chaves de homologação (rm_test_) são somente leitura. Todas as chamadas são registradas no portal do desenvolvedor.' },
    servers: [{ url: '/api/v1/open/v1' }],
    security: [{ ApiKeyHeader: [] }, { BearerAuth: [] }],
    tags: [{ name: 'Status' }, { name: 'Catálogo' }, { name: 'Estoque' }, { name: 'Pedidos' }, { name: 'Clientes' }, { name: 'Pagamentos' }, { name: 'Entregas' }, { name: 'Unidades' }, { name: 'Relatórios' }],
    paths,
    components: {
      securitySchemes: {
        ApiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
        BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'rm_live_…' },
      },
      responses: {
        Unauthorized: { description: 'Chave ausente, inválida, revogada ou expirada', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        Forbidden: { description: 'Escopo insuficiente ou chave de homologação em operação não permitida', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        RateLimited: { description: 'Limite de chamadas por minuto atingido (cabeçalho Retry-After)', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
      schemas,
    },
  };
}
