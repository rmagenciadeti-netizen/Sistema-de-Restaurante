# RM Restaurant Evolution 2027 — Inventário visual

Data: 02/01/2027. Base: leitura de `apps/web/app`, `apps/admin/app`, `apps/site/src/app`, `apps/web/lib/menu-catalog.ts`, `apps/web/lib/access-screens.generated.json`, `apps/api/src/lib/guide/screens.generated.json` e componentes referenciados.

## Resumo estrutural

| Superfície | Páginas/telas | Observação |
|---|---:|---|
| App do restaurante (`apps/web/app`) | 99 | 83 possuem grupo de menu; 16 acessadas fora do menu |
| App de administração (`apps/admin/app`) | 23 | Todos os 23 caminhos também existem no web; várias páginas reexportam a tela web |
| Site comercial (`apps/site/src/app`) | 7 | Home, planos, `[slug]`, checkout, pagamento, proposta |
| Menu do restaurante | 19 grupos / 161 itens | 13 grupos operacionais + 6 grupos de plataforma; itens com query string apontam para abas da mesma tela |
| Catálogo de acesso | 132 telas | `apps/web/lib/access-screens.generated.json`; nem toda tela tem permissão mapeada (páginas públicas ou master) |
| Guia de telas | 89 telas | `apps/api/src/lib/guide/screens.generated.json` com título, abas, campos e botões |

**Origem dos dados:** as páginas usam `apps/web/lib/api.ts` (`api`/`apiFetch`, cookie e CSRF) e o proxy da aplicação (`apps/web/next.config.ts`, `apps/web/proxy.ts`) para alcançar `/api/v1`. O nome do recurso de cada tela corresponde ao módulo descrito no inventário técnico; chamadas específicas estão no código de cada página/componente. **Estados**: padrão recorrente `loading`/erro/sucesso com `errorMessage`; **tratamento de erro**: avisos na tela e respostas da API; **responsividade**: layout por classes CSS globais e `AppShell`; não foi feita inspeção visual página a página em 390 px e 1280 px nesta auditoria. **Situação individual**: a tabela informa existência, menu e permissão estática; não afirma funcionamento em produção.

## Mapa completo de menus

Os caminhos abaixo foram extraídos de `apps/web/lib/menu-catalog.ts`. Itens com `?tab=`/`?type=`/`?r=` são abas ou filtros da mesma página.

### Início (2)
- Visão geral — `/dashboard`
- RM Mobile Gerencial — `/mobile`

### Central e Canais Digitais (6)
- RM Central — `/command-center`
- Alertas e pendências — `/command-center?tab=alertas`
- RM Autopilot — `/command-center?tab=autopilot`
- RM Zero Falhas — `/zero-falhas`
- Link da loja virtual — `/store`
- Integração Pixel — `/settings?tab=store`

### Operação (12)
- Pedidos em tempo real — `/monitor`
- PDV — `/pdv`
- Comandas — `/comandas`
- Mesas e QR Code — `/tables`
- Reservas — `/reservations`
- RM Cozinha (Produção) — `/kds`
- Qualidade inteligente — `/quality`
- Lançamento manual de pedido — `/orders`
- Vendas agendadas — `/scheduled`
- Liberações por senha — `/releases`
- Histórico de vendas/pedidos — `/history`
- Histórico de comandas — `/history?channel=TABLE`

### Produtos e Suprimentos (12)
- Produtos — `/products`
- Categorias — `/categories`
- Adicionais e combos — `/catalog`
- Estoque e fichas — `/inventory`
- RM Compras e fornecedores — `/purchasing`
- Setores de produção — `/production`
- Ajuste em massa — `/bulk-adjust`
- Exibição das categorias — `/category-hours`
- Promoções — `/promotions`
- Arquivo para balança — `/scale-file`
- Produtos em promoção — `/reports?r=promoted-products`
- Controle de disponibilidade — `/reports?r=availability`

### RM Delivery (5)
- RM Delivery — `/delivery`
- Zonas de entrega — `/reports?r=delivery-zones`
- Configurações e taxas de entrega · zonas não mapeadas — `/settings?tab=fulfillment`
- Transportadoras — `/carriers`
- Entregadores — `/couriers`

### Gestão Financeira (14)
- RM Financeiro — `/financial`
- Contas a pagar — `/financial?type=EXPENSE`
- Contas a receber — `/financial?type=INCOME`
- Categorias (Contas a pagar) — `/financial-categories?type=EXPENSE`
- Categorias (Contas a receber) — `/financial-categories?type=INCOME`
- Caixa e pagamentos — `/cash`
- RM Bancário — `/banking`
- Conciliação bancária — `/bank-reconciliation`
- Formas de pagamento — `/payment-methods`
- NFC-es de recebimento — `/received-invoices`
- Relatório de contas a pagar — `/reports?r=payables`
- Relatório de contas a receber — `/reports?r=receivables`
- Conferência de fechamentos — `/reports?r=cash-closings`
- DRE simplificado — `/reports?r=dre`

### Fiscal e Tributos (11)
- Documentos fiscais — `/fiscal`
- Configurações fiscais — `/settings?tab=fiscal`
- Correlação de tributos — `/tax-rules`
- Alíquotas e redução de ICMS — `/tax-rules?tab=icms`
- Percentual PIS/COFINS — `/tax-rules?tab=pis`
- XMLs — `/fiscal-xmls`
- Contingências — `/contingency`
- Conciliação tributária — `/reconciliation`
- Entrada de NF-e — `/received-invoices?tab=entry`
- Naturezas de operação — `/natures`
- Correlação CST ICMS x Entrada — `/cst-map`

### Relacionamento e Clientes (6)
- Cadastro de clientes — `/customers`
- RM Experiência — `/crm`
- Cupons de desconto — `/coupons`
- RM Vendedor IA (WhatsApp) — `/whatsapp`
- Clientes fiéis — `/reports?r=loyal-customers`
- Atendimentos via robô — `/reports?r=bot-conversations`

### RM Comunicação (4)
- Monitor de envios 360° — `/command-center?tab=comunicacao`
- RM Marketing — `/marketing`
- Aniversariantes — `/birthdays`
- Relatórios WhatsApp — `/wa-reports`

### RM INTELLIGENCE (18)
- RM Inteligência — `/intelligence`
- RM Assistente — `/intelligence?tab=assistant`
- Central de Inteligência Empresarial — `/ai`
- Análise Inteligente de Gestão Financeira — `/ai/finance`
- Análise Inteligente de Estoque — `/ai/stock`
- Controle de Lucro e Rentabilidade — `/ai/profit`
- Inteligência de Vendas — `/ai/sales`
- Inteligência de Compras e Reposição — `/ai/purchasing`
- Inteligência de Clientes — `/ai/customers`
- Inteligência de Delivery — `/ai/delivery`
- Inteligência de Produção — `/ai/production`
- Inteligência de Desperdícios — `/ai/waste`
- Inteligência Gerencial — `/ai/management`
- Painel clássico · Vendas — `/intelligence?tab=sales`
- Painel clássico · Estoque — `/intelligence?tab=stock`
- Diagnóstico de negócios (IA) — `/intelligence?tab=business`
- RM Controle de Lucro — `/profit`
- Formação de preço e rentabilidade — `/pricing`

### Gestão e Resultados (17)
- RM Pessoas — `/employees`
- Escalas — `/shifts`
- Comissões — `/commissions`
- RM BI — `/bi`
- RM Multiunidades — `/units`
- Rede de unidades — `/network`
- Eventos de couvert artístico — `/cover-events`
- Central de relatórios — `/reports`
- Vendas — `/reports?r=sales`
- Taxa de serviço — `/reports?r=service-fee`
- Couvert artístico — `/reports?r=couvert`
- Análise de cancelamentos — `/reports?r=cancellations`
- Classificação de produtos — `/reports?r=product-classification`
- Vendas agendadas — `/reports?r=scheduled-sales`
- Produtos vendidos — `/reports?r=products-sold`
- Margem de lucro dos produtos — `/reports?r=profit-margin`
- Vendas por forma de pagamento — `/reports?r=sales-by-payment`

### Conectividade (3)
- RM Integrações — `/integrations`
- Integração PIX — `/integrations?tab=payments`
- Integração POS — `/integrations?tab=pos`

### Administração (8)
- Empresa — `/settings`
- Aparência e personalização — `/settings?tab=appearance`
- Usuários e permissões — `/users`
- Auditoria — `/audit`
- Agendamento de pedidos — `/schedule-settings`
- Status dos pedidos — `/order-statuses`
- Downloads — `/downloads`
- Suporte e chamados — `/support`

### Integração e Migração (2)
- Migração de dados (RM Smart Migration) — `/migrations`
- Inteligência do RM e WhatsApp — `/platform-services`

### RM AI Core (1)
- Central de Inteligência Artificial (RM AI Core) — `/ai-core`

### Gestão de contratos (11)
- Todos os contratos — `/contracts`
- Em elaboração — `/contracts?tab=DRAFT`
- Aguardando assinatura — `/contracts?tab=AWAITING_SIGNATURE`
- Assinados — `/contracts?tab=SIGNED`
- Recusados — `/contracts?tab=REFUSED`
- Expirados — `/contracts?tab=EXPIRED`
- Cancelados — `/contracts?tab=CANCELLED`
- Aditivos contratuais — `/contracts?tab=ADDENDA`
- Histórico de alterações — `/contracts?tab=history`
- Modelo do contrato — `/contracts?tab=template`
- Painel de assinaturas — `/signatures`

### Gestão comercial (11)
- Visão geral comercial — `/commercial`
- Planos e montador — `/plans`
- Módulos — `/commercial?tab=modules`
- Promoções — `/commercial?tab=campaigns`
- Cupons — `/commercial?tab=coupons`
- Clientes e assinaturas — `/licenses`
- Módulos por empresa — `/modules`
- Homologação de módulos — `/homologations`
- Cobranças e financeiro — `/commercial?tab=billing`
- Relatórios comerciais — `/commercial?tab=reports`
- Auditoria comercial — `/commercial?tab=history`

### Gestão Comercial e do Site (16)
- Visão geral comercial — `/commercial-site?tab=overview`
- Gestão do site — `/commercial-site?tab=site`
- Planos e publicação — `/commercial-site?tab=plans`
- Catálogo de módulos — `/commercial-site?tab=modules`
- Clientes e contratos — `/commercial-site?tab=customers`
- Propostas — `/commercial-site?tab=proposals`
- Contratos — `/commercial-site?tab=contracts`
- Pagamentos — `/commercial-site?tab=payments`
- Gateways e cobrança — `/commercial-site?tab=gateways`
- Marketing — `/commercial-site?tab=marketing`
- Leads e CRM — `/commercial-site?tab=leads`
- Cupons — `/commercial-site?tab=coupons`
- Biblioteca de mídia — `/commercial-site?tab=media`
- Conteúdo do site — `/commercial-site?tab=content`
- Configurações do site — `/commercial-site?tab=settings`
- Relatórios comerciais — `/commercial-site?tab=reports`

### Administração da plataforma (2)
- Empresas — `/companies`
- Provisionamento — `/provisioning`

## Tabela das 99 telas do app do restaurante

Legenda: **Fora do menu** = acessível por URL/fluxo, não listada no menu principal. **Permissão `-`** = sem entrada no mapa de telas gerado (tela pública, de autenticação ou de plataforma/master); a proteção real depende do backend e do papel. A coluna título vem do guia/catálogo.

| Rota | Título | Grupo | Permissão de tela |
|---|---|---|---|
| `/` | - | Fora do menu | - |
| `/acesso-negado` | Acesso negado | Fora do menu | - |
| `/acompanhar/[token]` | - | Fora do menu | - |
| `/ai` | RM INTELLIGENCE — Central de Inteligência Empresarial | RM INTELLIGENCE | intelligence.central:view |
| `/ai-core` | Central de Inteligência Artificial — RM AI Core | RM AI Core | - |
| `/ai/[domain]` | - | Fora do menu | - |
| `/assinar/[token]` | - | Fora do menu | - |
| `/audit` | Auditoria | Administração | audit:view |
| `/bank-reconciliation` | Conciliação bancária | Gestão Financeira | bank-reconciliation:view |
| `/banking` | RM Conexão Bancária | Gestão Financeira | banking.connections:view |
| `/bi` | RM BI | Gestão e Resultados | reports.central:view |
| `/birthdays` | Aniversariantes | RM Comunicação | wa.marketing:view |
| `/bulk-adjust` | Ajuste de preços em massa | Produtos e Suprimentos | bulk-adjust:view |
| `/carriers` | Transportadoras | RM Delivery | carriers:view |
| `/cash` | Caixa e pagamentos | Gestão Financeira | cash:view |
| `/catalog` | Adicionais e combos | Produtos e Suprimentos | catalog.modifiers:view |
| `/categories` | Categorias do cardápio | Produtos e Suprimentos | products.categories:view |
| `/category-hours` | Gestão de exibição das categorias | Produtos e Suprimentos | category-schedules:view |
| `/change-password` | - | Fora do menu | - |
| `/comandas` | Controle de comandas | Operação | comandas:view |
| `/command-center` | RM Central de Comando | RM Comunicação | command-center:view |
| `/command-center/playground` | - | Fora do menu | - |
| `/commercial` | Gestão comercial — planos, módulos e assinaturas | Gestão comercial | - |
| `/commercial-site` | Gestão Comercial e do Site | Gestão Comercial e do Site | - |
| `/commissions` | Comissões e produtividade | Gestão e Resultados | commissions:view |
| `/companies` | Empresas e unidades | Administração da plataforma | - |
| `/contingency` | Contingências | Fiscal e Tributos | fiscal.contingency:view |
| `/contracts` | Gestão de contratos | Gestão de contratos | - |
| `/contracts/[id]` | - | Fora do menu | - |
| `/coupons` | Cupons e promoções | Relacionamento e Clientes | coupons:view |
| `/couriers` | Entregadores | RM Delivery | couriers:view |
| `/cover-events` | Couvert artístico | Gestão e Resultados | cover-events:view |
| `/crm` | RM Experiência | Relacionamento e Clientes | crm:view |
| `/cst-map` | Correlação CST ICMS x Entrada | Fiscal e Tributos | fiscal.cst-map:view |
| `/customers` | Clientes (CRM) | Relacionamento e Clientes | customers:view |
| `/dashboard` | Visão geral | Início | - |
| `/delivery` | RM Delivery — Central de Delivery | RM Delivery | delivery:view |
| `/demo` | - | Fora do menu | - |
| `/downloads` | Downloads e ajuda | Administração | - |
| `/employees` | RM Pessoas | Gestão e Resultados | employees:view |
| `/entregador/[token]` | - | Fora do menu | - |
| `/financial` | Contas a receber | Gestão Financeira | financial:view |
| `/financial-categories` | Categorias de contas | Gestão Financeira | financial.categories:view |
| `/fiscal` | Documentos fiscais | Fiscal e Tributos | fiscal.documents:view |
| `/fiscal-xmls` | XMLs | Fiscal e Tributos | fiscal.xmls:view |
| `/fiscal/danfe` | - | Fora do menu | fiscal.documents:view |
| `/forgot-password` | - | Fora do menu | - |
| `/history` | Histórico de comandas | Operação | orders.history:view |
| `/homologations` | Homologação de módulos e produtos | Gestão comercial | - |
| `/integrations` | Integrações | Conectividade | integrations.api:view |
| `/intelligence` | RM Inteligência | RM INTELLIGENCE | intelligence.classic:view |
| `/inventory` | Estoque e fichas técnicas | Produtos e Suprimentos | inventory:view |
| `/kds` | RM KDS — Painel de Produção | Operação | kds:view |
| `/licenses` | Clientes e assinaturas | Gestão comercial | - |
| `/login` | - | Fora do menu | - |
| `/loja/[slug]` | - | Fora do menu | - |
| `/m/[token]` | - | Fora do menu | - |
| `/marketing` | RM Marketing Inteligente | RM Comunicação | wa.marketing:view |
| `/migrations` | RM SMART MIGRATION | Integração e Migração | - |
| `/mobile` | RM Mobile Gerencial | Início | mobile.manager:view |
| `/modules` | Módulos por empresa | Gestão comercial | - |
| `/monitor` | Pedidos | Operação | orders.monitor:view |
| `/natures` | Naturezas de operação | Fiscal e Tributos | fiscal.natures:view |
| `/network` | Rede de unidades | Gestão e Resultados | network:view |
| `/order-statuses` | Status de pedido personalizado | Administração | settings.pdv:view |
| `/orders` | Pedidos e PDV | Operação | orders.manual:view |
| `/payment-methods` | Formas de pagamento | Gestão Financeira | payment-methods:view |
| `/pdv` | PDV | Operação | pdv:view |
| `/plans` | Planos comerciais | Gestão comercial | - |
| `/platform-services` | Serviços da plataforma | Integração e Migração | - |
| `/pricing` | Formação de preço e rentabilidade | RM INTELLIGENCE | pricing:view |
| `/production` | Produção e impressão | Produtos e Suprimentos | production.sectors:view |
| `/products` | Produtos e produção | Produtos e Suprimentos | products:view |
| `/profit` | RM Controle de Lucro | RM INTELLIGENCE | profit:view |
| `/promotions` | Promoções | Produtos e Suprimentos | promotions:view |
| `/provisioning` | Monitor de provisionamento | Administração da plataforma | - |
| `/purchasing` | Compras e fornecedores | Produtos e Suprimentos | purchasing.suppliers:view |
| `/quality` | Qualidade inteligente | Operação | quality:view |
| `/received-invoices` | Entrada de NF-e | Fiscal e Tributos | fiscal.invoices:view |
| `/reconciliation` | Conciliação tributária | Fiscal e Tributos | fiscal.reconciliation:view |
| `/releases` | Liberações por senha | Operação | releases:view |
| `/reports` | Central de relatórios | Gestão e Resultados | reports.central:view |
| `/reservations` | Reservas | Operação | reservations:view |
| `/reset-password` | - | Fora do menu | - |
| `/scale-file` | Arquivo para balança | Produtos e Suprimentos | scale:view |
| `/schedule-settings` | Agendamento de pedidos | Administração | settings.company:view |
| `/scheduled` | Vendas agendadas | Operação | orders.scheduled:view |
| `/settings` | Configurações da empresa | Administração | settings.company:view |
| `/shifts` | Escalas | Gestão e Resultados | shifts:view |
| `/signatures` | Gestão de assinaturas | Gestão de contratos | - |
| `/store` | Link da loja virtual | Central e Canais Digitais | settings.store:view |
| `/support` | Suporte e chamados | Administração | support:view |
| `/tables` | Mesas e QR Code | Operação | tables:view |
| `/tax-rules` | Fiscal / Tributos | Fiscal e Tributos | fiscal.tax-rules:view |
| `/units` | RM Multiunidades | Gestão e Resultados | units:view |
| `/users` | Usuários e permissões | Administração | users:view |
| `/wa-reports` | Relatórios por WhatsApp | RM Comunicação | wa.reports:view |
| `/whatsapp` | WhatsApp e robô de atendimento | Relacionamento e Clientes | whatsapp:view |
| `/zero-falhas` | RM Zero Falhas | Central e Canais Digitais | command-center:view |

### Diagnóstico das telas fora do menu

| Tela | Papel provável/verificado | Observação |
|---|---|---|
| `/` | redirecionamento/entrada | não está no menu nem no guia |
| `/login`, `/forgot-password`, `/reset-password`, `/change-password` | autenticação/recuperação | públicas ou fluxo de sessão |
| `/acesso-negado` | bloqueio | mensagem de acesso |
| `/acompanhar/[token]` | acompanhamento do cliente | link público com token |
| `/entregador/[token]` | portal do entregador | link público com token; GPS obrigatório no fluxo |
| `/loja/[slug]`, `/m/[token]` | loja/cardápio público | acesso por slug/token |
| `/assinar/[token]` | assinatura de contrato | link externo com token |
| `/contracts/[id]` | detalhe de contrato | aberto a partir de `/contracts` |
| `/fiscal/danfe` | impressão de DANFE | fora do menu; exige permissão fiscal |
| `/command-center/playground` | laboratório/console da central | fora do menu |
| `/ai/[domain]` | parâmetro de rota do menu `/ai/<domínio>` | gerado a partir de `/ai` |
| `/demo` | demonstração | página isolada; não confundir com dado real |

**Telas que existem mas não aparecem no menu** não são automaticamente funcionalidades ocultas quebradas: grande parte são páginas públicas por token, autenticação ou detalhes parametrizados. Não foi feita navegação autenticada para comprovar cada acesso. **Menu com abas**: itens com `?tab=`/`?type=`/`?r=` apontam para a mesma página; não são páginas separadas em `app/`. **Funcionalidades sem tela dedicada**: previsões/score/simulação aparecem como componentes embutidos ou ferramentas de IA, conforme o inventário técnico.

## App de administração (23 páginas)

Caminhos em `apps/admin/app`: `/`, `/ai-core`, `/assinar/[token]`, `/audit`, `/change-password`, `/commercial`, `/commercial-site`, `/companies`, `/contracts`, `/contracts/[id]`, `/dashboard`, `/forgot-password`, `/homologations`, `/licenses`, `/login`, `/migrations`, `/modules`, `/plans`, `/platform-services`, `/provisioning`, `/reset-password`, `/signatures`, `/support`.

Todos os 23 caminhos também existem em `apps/web/app`. Exemplo verificado: `apps/admin/app/companies/page.tsx` reexporta `../../../web/app/companies/page`. Portanto, castelo/duplicação aparente no menu pode ser reutilização de código da mesma implementação, com `AppShell`/permissões diferentes; outras páginas do admin são específicas ou também reexportam. A organização não foi alterada.

## Site comercial público (7 páginas)

- `/` — `apps/site/src/app/page.tsx`
- `/planos` — `apps/site/src/app/planos/page.tsx`
- `/planos/[slug]` — `apps/site/src/app/planos/[slug]/page.tsx`
- `/[slug]` — `apps/site/src/app/[slug]/page.tsx`
- `/checkout/[slug]` — `apps/site/src/app/checkout/[slug]/page.tsx`
- `/checkout/pagamento/[protocol]` — `apps/site/src/app/checkout/pagamento/[protocol]/page.tsx`
- `/proposta/[token]` — `apps/site/src/app/proposta/[token]/page.tsx`

Acesso a dados pelo proxy do site (`apps/site/src/app/api/site/[...path]/route.ts`, `apps/site/src/lib/site-api.ts`, `apps/site/src/proxy.ts`). Existe uma rota de diagnóstico `apps/site/src/app/api/__diag/route.ts`; deve ser avaliada para produção. Não há testes automatizados próprios localizados em `apps/site`.

## Componentes e blocos visuais

- Estrutura global: `apps/web/components/app-shell.tsx` (menu, unidade, sessão, avisos), `ui.tsx` (`PageHeader`, `GoldCard`, `HeroBanner`, `Tabs`, `SideTabs`, `Toggle`, `EmptyState`, `DataTable`, `Badge`, `StatCard`), `nav-link.tsx`, `settings-sections.tsx`.
- Catálogo de menus/acesso: `apps/web/lib/menu-catalog.ts`, `apps/web/lib/access.ts`, `apps/web/lib/route-kinds.ts`, `apps/web/lib/access-screens.generated.json`.
- Acesso: `apps/web/components/access/*` (grupos, painel de permissões, histórico, usuários).
- IA e Central: `apps/web/components/ai/*`, `ai-common.tsx`, `apps/web/components/command-center/*`, `pdv-robot-panel.tsx`.
- Bancário e comercial: `apps/web/components/banking/*`, `apps/web/components/commercial/*` (`console.tsx`, `plan-edit-modal.tsx`, `common.tsx`, `modules.tsx`).
- Delivery: `apps/web/components/delivery/route-plan.tsx`.
- CRM/Estoque/Lucro: `apps/web/components/crm/prediction-panel.tsx`, `stock/supplier-scores.tsx`, `profit/business-simulator.tsx`.
- Framework de dados do cliente: `apps/web/lib/api.ts` (base `/api/v1`, CSRF, cache de busca em `fetch-cache.ts`), `apps/web/lib/types-access.ts`.

## Ações, estados e riscos visuais identificados

- Botões/abas/campos declarados pelo guia estão em `apps/api/src/lib/guide/screens.generated.json`; os componentes usam ações assíncronas com estados de carregamento, erro e sucesso. Não foi feita validação visual individual de cada botão.
- **Modais e formulários**: cadastro/edição, credenciais bancárias, contratos, empresas, usuários e integrações possuem formulários; a persistência ocorre nas APIs correspondentes (inventário técnico). Não foi comprovado que todo campo/botão tem efeito real.
- **Mock/simulação**: o adaptador TEF simulado é explicitamente restrito a desenvolvimento (`apps/api/src/lib/tef/mock-adapter.ts`, `providers.config.ts`); `/demo` é uma página demonstrativa. Não foi feita varredura exaustiva de Placeholder/`TODO` nem teste de toda tela; por isso não se conclui que não existam outros pontos visuais incompletos.
- **Duplicação/sobreposição**: 23 rotas espelhadas admin↔web e itens com abas compartilhando página; também há aproximação entre `/intelligence` e `/ai` (painel clássico versus central nova) e entre `/production` e `/kds` (impressão/setores versus painel de cozinha). Manter a organização foi uma regra da auditoria.
- **Responsividade e acessibilidade visual**: não verificadas em dispositivos/navegador durante esta auditoria; existe configuração de `geolocation=(self)` em `apps/web/next.config.ts` para o fluxo do entregador, mas não à prova de tela em todas as páginas.
- **Telas sem rota de API própria evidente**: `/dashboard`, `/demo`, `/acesso-negado` e páginas de autenticação/token têm comportamento próprio; as demais conversam com `/api/v1` pelos módulos do inventário técnico.

## Conclusão visual

O sistema possui navegação extensa e agrupada, com telas operacionais tradicionais e telas de evolução misturadas em grupos distintos. O que o usuário consegue ver está mapeado por rota, menu, título e permissão; a comprovação de funcionamento depende das execuções da matriz de homologação e da homologação nas integrações externas.
