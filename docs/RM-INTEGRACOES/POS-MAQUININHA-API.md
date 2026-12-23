# POS Maquininha — Arquitetura e Contrato de Integração Multicanal

> **Status real da entrega:** a estrutura de backend, banco de dados, permissões, catálogo unificado e baixa automática no estoque central está **implementada, testada e publicada**. O **aplicativo nativo para a maquininha (POS)** ainda não existe e será construído em etapa futura consumindo exatamente os endpoints abaixo — **sem criar segundo cadastro de produtos nem segundo estoque**.

## Regra fundamental
**Um produto (`Product`), um estoque central (`Product.stockQuantity`), quatro canais integrados.**

Todo produto cadastrado no RM Restaurant possui o controle individual `availablePosTerminal` ("Disponível no POS Maquininha (PDV)"). Desativar esse canal impede listagem e venda na maquininha sem afetar Cardápio Digital, Loja Virtual ou RM Vendedor IA.

## Autenticação, escopo e permissões
- Autenticação Bearer padrão do RM Restaurant (`/api/v1/auth/login`), isolada por `tenantId` e opcionalmente por `unitId`.
- Maquininhas cadastradas na estrutura existente `PosDevice` (`/api/v1/integrations/pos`).
- Permissões granulares no catálogo de acessos (`operation.sales` → `pos.terminal`):
  - `pos.terminal:query` — consulta catálogo autorizado e saldo em tempo real.
  - `pos.terminal:create` — registra vendas pela maquininha.
  - `pos.terminal:cancel` — cancela ou registra devolução confirmada de venda POS.

## Endpoints oficiais (`/api/v1/pos-terminal`)

### 1. Consultar catálogo autorizado (`GET /api/v1/pos-terminal/catalog`)
- Retorna somente produtos ativos do estabelecimento com `availablePosTerminal = true`.
- Aplica override de preço por unidade (`ProductUnitPrice`) e promoções vigentes (`Promotion`).
- Inclui grupos de adicionais/personalizações (`modifierGroups`), composição de combos (`comboComponents`), `allowIngredientRemoval`, `allowIngredientSubstitution` e **saldo central em tempo real** (`stockControlled`, `stockQuantity`, `stockMin`, `available`, `soldOut`, `lowStock`), além dos equipamentos `PosDevice` ativos.

### 2. Consultar saldo central de um produto (`GET /api/v1/pos-terminal/products/:id/stock`)
- Consulta instantânea sem cache (`Cache-Control: no-store`) do saldo central, autorização POS (`authorizedForPos`) e disponibilidade real (`available`).

### 3. Registrar venda (`POST /api/v1/pos-terminal/orders`)
- Corpo: `{ deviceId?, unitId?, customerName?, customerPhone?, clientRequestId?, items: [{ productId, quantity, weightKg?, unitPrice?, withPackaging?, notes?, modifiers? }] }`.
- Valida `availablePosTerminal = true` (bloqueia produtos desautorizados com `400 PRODUCTS_UNAVAILABLE`).
- Valida saldo em transação `serializable` com trava de linha (`FOR UPDATE`): bloqueia vendas sem saldo (`409 INSUFFICIENT_STOCK`), impede estoque negativo e registra alerta automático `stockAttemptFailed`.
- Baixa automaticamente o estoque central com origem `POS_TERMINAL`, `balanceBefore`, `balanceAfter`, `orderId`, `orderCode` e `idempotencyKey`.
- Retentativas com o mesmo `clientRequestId` retornam o pedido original (`200`, `duplicate: true`) sem baixar estoque duas vezes.

### 4. Cancelar venda (`POST /api/v1/pos-terminal/orders/:id/cancel`)
- Estorna automaticamente o estoque central com origem `CANCELLATION` (nunca devolve duas vezes) e atualiza os demais canais imediatamente.

### 5. Devolução confirmada (`POST /api/v1/pos-terminal/orders/:id/return`)
- Corpo: `{ confirmStockReturn: true, reason?, returnId?, items: [{ productId, quantity }] }`.
- Restaura o estoque central com origem `RETURN` somente após confirmação explícita, limitado à quantidade líquida efetivamente vendida/baixada pelo pedido e idempotente por `returnId`.
