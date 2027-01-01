# RM Restaurant Evolution 2027 — Agentes de IA (auditoria da Etapa 4)

Auditoria do que já existe no código em 01/01/2027 e o que falta para os 10 papéis do escopo.

## O que já existe
- **AI Core** (`apps/api/src/lib/ai-core/`): catálogo de agentes (`catalog.ts`: `atendente`, `vendedor`, `marketing`, `financeiro`, `vendas`, `estoque`), conexões e chaves (`connections.ts`), provisionamento por tenant (`provisioning.ts`), limite de chamadas (`endpoint-guard.ts`), memória (`memory.ts`), monitor (`monitor.ts`), ponte de gateway (`gateway-bridge.ts`) e rotas `apps/api/src/routes/ai-core.ts` com painel em `apps/web/app/ai-core` e `apps/admin/app/ai-core`.
- **Orquestrador de análise** (`apps/api/src/lib/ai/orchestrator.ts`, `domains.ts`, `tools.ts`, `scope.ts`): roteia a pergunta por palavra-chave para domínios especializados, valida permissão (`accessFor` = papel + licença do módulo), chama ferramentas somente leitura com o período e cache/deduplicação, e responde com `COMMON` instruindo a não inventar valores.
- **Domínios existentes** (`domains.ts`): financeiro, estoque, lucro/rentabilidade, vendas, compras e reposição, clientes (RFM), delivery, produção/cozinha, desperdícios e gerencial.
- **RM Vendedor IA** (`apps/api/src/lib/whatsapp-agent/`): atendimento pelo WhatsApp, catálogo, montagem de carrinho, pedido, status e idempotência.
- **Automações** (`apps/api/src/lib/automations.ts` + worker `apps/api/src/worker.ts`): rotinas por tenant com dedupe idempotente e registro nas notificações (ex.: alertas de estoque/banco).

## Mapa dos 10 papéis pedidos
| Papel pedido | Onde já existe | Situação |
| --- | --- | --- |
| A. RM Agente Central | `orchestrator.ts` (roteia e consolida domínios) + `ai-core/provisioning.ts` | PARCIAL — coordena consulta, não distribui tarefas de escrita nem monitora agentes |
| B. RM Vendedor IA | `whatsapp-agent/*`, template `vendedor` e `atendente` | CONCLUÍDO no fluxo de atendimento/pedido |
| C. RM Financeiro IA | domínio `finance` + template `financeiro` | PARCIAL — análise somente leitura; sem previsão de caixa dedicada nem execução de pagamentos (correto: exige confirmação) |
| D. RM Estoque IA | domínio `stock` + template `estoque` + alertas | PARCIAL — cobertura/ruptura/parados; previsão de consumo e sugestão de reposição automática pendentes |
| E. RM Marketing IA | template `marketing` + campanhas segmentadas + domínio `customers` | PARCIAL — campanhas e aniversariantes existem; análise de resultados por campanha pendente |
| F. RM Gestor IA | domínio `management`, `intelligence.ts`, `insights.ts` | PARCIAL — indicadores e projeção de faturamento; resumo executivo diário pendente |
| G. RM Cozinha IA | domínio `production` + KDS | PARCIAL — fila e tempo de preparo; previsão de demanda por horário pendente |
| H. RM Delivery IA | domínio `delivery` + RM Entregador com GPS | PARCIAL — indicadores de entrega; distribuição/otimização de rotas pendente |
| I. RM Suporte IA | não existe | PENDENTE — nenhum agente de diagnóstico/ajuda ao usuário |
| J. RM Autopilot | `automations.ts` + worker | PARCIAL — executa rotinas cadastradas; sem catálogo amplo nem confirmação para ações financeiras/destrutivas no agente |

## Regras que o código já respeita
- Permissão por papel e licença do módulo antes de Consultar IA (`orchestrator.ts:accessFor`).
- Instrução explícita de não inventar valores e ignorar tentativa de mudar permissões (`domains.ts:COMMON`).
- Isolamento por tenant nas consultas e nos testes de integração.
- Ações de escrita do Vendedor IA passam pelo mesmo motor de pedidos/estoque com idempotência.

## Lacunas da Etapa 4
1. RM Suporte IA (diagnóstico e orientação) não existe.
2. RM Agente Central não despacha tarefas entre agentes nem mantém contexto compartilhado; hoje só roteia perguntas.
3. Previsão de demanda por horário, sugestão de compras automática e análise de resultado de campanha não estão ligadas aos agentes.
4. RM Autopilot precisa de catálogo de rotinas e confirmação explícita para ações financeiras.
5. Não foram criados agentes novos nesta rodada; o escopo pede implementação, não apenas documentação.
