# RM Restaurant Evolution 2027 — 15 ideias de evolução

Análise estratégica pedida na etapa 5 do escopo. Cada ideia indica em qual módulo real do sistema ela se apoia. A coluna "Situação" foi reconferida no código em 01/01/2027 e atualizada pela seção "Atualização verificada — 02/01/2027" no fim deste arquivo: as ideias 2, 3, 5 e 14 já tinham consulta somente leitura no assistente; nesta rodada foram agregadas previsão de movimento (ferramenta `forecast`), simulador de negócios, cliente 360 preditivo, pontuação de fornecedores, rotas sugeridas e qualidade inteligente. Nenhuma ideia executa escrita automática.

## 1. Inteligência preditiva de vendas
- **Objetivo**: projetar faturamento e movimento por unidade, dia e turno.
- **Problema**: o gestor decide compras e escala olhando o passado.
- **Funcionamento**: usa a série histórica de pedidos pagos para projetar o mês e a semana.
- **Módulo responsável**: Inteligência / BI (`apps/api/src/lib/intelligence.ts` — `forecastRevenue`, `weeklyTrend`; `insights.ts`).
- **Dependências**: pedidos fechados, calendário e fuso da unidade.
- **Dados**: `Order`, itens, valores, datas, unidade.
- **Benefício comercial**: escala de equipe e meta de compras mais precisas.
- **Complexidade**: média. **Custo operacional**: baixo (cálculo no servidor). **Viabilidade**: alta.
- **Situação**: projeção de faturamento já existe; falta expor previsão por turno.

## 2. Previsão automática de estoque
- **Objetivo**: avisar quando um insumo vai acabar antes do próximo pedido de compra.
- **Problema**: ruptura e compra de emergência.
- **Funcionamento**: consome médio por dia × prazo do fornecedor comparado ao saldo atual.
- **Módulo**: Estoque (`apps/api/src/routes/inventory.ts`, `purchasing.ts`).
- **Dependências**: fichas técnicas (baixa por venda) e movimentações.
- **Dados**: `InventoryItem`, movimentações, pedidos, ficha técnica.
- **Benefício**: menos ruptura e menos capital parado. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: parcial — `purchasingNeeds` (`apps/api/src/lib/ai/tools.ts`) calcula cobertura, consumo médio, lead time e necessidade de compra na consulta ao assistente; não há alerta automático agendado.

## 3. Identificação de desperdícios
- **Objetivo**: apontar perdas por quebra, vencimento e sobra de produção.
- **Problema**: perda registrada sem causa não gera ação.
- **Funcionamento**: agrupa movimentações de perda, cruza com consumo e sinaliza itens acima do padrão.
- **Módulo**: Estoque + Relatórios (`reports.ts`, `reports-extra.ts`).
- **Dependências**: tipos de movimentação de perda e registros de produção.
- **Dados**: movimentos de estoque, produção, compras.
- **Benefício**: margem recuperada. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: parcial — `wasteSummary` (`apps/api/src/lib/ai/tools.ts`, domínio `waste`) agrupa perdas registradas e diferenças de inventário com custo estimado; não há alerta automático acima do padrão.

## 4. Precificação inteligente
- **Objetivo**: sugerir preço por margem alvo e elasticidade.
- **Problema**: preço definido no achismo.
- **Funcionamento**: custo da ficha técnica + margem desejada + preço praticado na categoria.
- **Módulo**: Precificação / Produtos (`pricing.ts`, `profit.ts`).
- **Dependências**: ficha técnica atualizada e custo de compra.
- **Dados**: fichas, custos, preços, vendas por item.
- **Benefício**: margem protegida. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: módulo de precificação e lucro por produto existem; sugestão automática não.

## 5. Sugestão de compras
- **Objetivo**: gerar lista de compra por fornecedor a partir do estoque mínimo.
- **Problema**: compra manual e esquecida.
- **Funcionamento**: saldo + previsão de consumo − pedidos em aberto = sugestão.
- **Módulo**: Compras (`purchasing.ts`).
- **Dependências**: ideia 2 e cadastro de fornecedores/produtos.
- **Dados**: estoque, pedidos de compra, notas recebidas.
- **Benefício**: rotina de compras sem planilha. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: parcial — `purchasingNeeds` (`apps/api/src/lib/ai/tools.ts`, domínio `purchasing`) sugere a lista de compra com histórico de preços e fornecedores, sem emitir pedido.

## 6. Gestão inteligente de fornecedores
- **Objetivo**: comparar prazo, preço e falta de entrega por fornecedor.
- **Problema**: comprar sempre do mesmo sem medir desempenho.
- **Funcionamento**: histórico de notas recebidas e pedidos por fornecedor gera pontuação.
- **Módulo**: Compras + Notas recebidas (`received-invoices`).
- **Dependências**: notas de entrada com fornecedor e itens.
- **Dados**: notas, pedidos, preços por item.
- **Benefício**: negociação com dado. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: notas recebidas existem; pontuação de fornecedor não.

## 7. Fidelização automática de clientes
- **Objetivo**: trazer o cliente de volta por intervalo de compra.
- **Problema**: cliente some sem ninguém perceber.
- **Funcionamento**: campanha segmentada por dias desde a última compra, via WhatsApp.
- **Módulo**: Marketing + RM Marketing Inteligente (`marketing` agent, campanhas já existentes).
- **Dependências**: opt-in de WhatsApp e histórico de pedidos.
- **Dados**: clientes, pedidos, consentimento.
- **Benefício**: recorrência. **Complexidade**: baixa. **Custo**: mensagens WhatsApp. **Viabilidade**: alta.
- **Situação**: campanhas com segmento `audienceDaysSince` já existem; falta rotina pronta.

## 8. CRM inteligente
- **Objetivo**: resumo por cliente (frequência, ticket, preferências) para o atendente.
- **Problema**: atendimento sem histórico.
- **Funcionamento**: consolida pedidos por cliente e mostra no atendimento.
- **Módulo**: CRM (`crm`), Assistant.
- **Dependências**: pedidos vinculados a cliente.
- **Dados**: `Customer`, pedidos, itens.
- **Benefício**: atendimento mais rápido e venda maior. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: CRM existe; resumo inteligente não.

## 9. Análise de comportamento de consumidores
- **Objetivo**: saber o que combina com o quê no pedido.
- **Problema**: combo e sugestão sem base.
- **Funcionamento**: coocorrência de itens por pedido.
- **Módulo**: Inteligência + RM Vendedor IA (sugestão de adicionais).
- **Dependências**: itens de pedido normalizados.
- **Dados**: pedidos e itens.
- **Benefício**: ticket médio. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: não implementado.

## 10. Previsão de demanda por horário
- **Objetivo**: dimensionar cozinha e entrega por faixa de horário.
- **Problema**: fila em pico e ociosidade fora dele.
- **Funcionamento**: histórico por hora/dia da semana para projetar pedidos.
- **Módulo**: Inteligência + KDS (`kds`, `production`).
- **Dependências**: horário de criação e conclusão dos pedidos.
- **Dados**: pedidos com timestamps e unidade.
- **Benefício**: tempo de preparo menor. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: não implementado.

## 11. Otimização de entregas
- **Objetivo**: ordenar entregas por região e tempo prometido.
- **Problema**: entregadores cruzando rotas e pedido esfriando.
- **Funcionamento**: agrupa pedidos por zona e distância usando coordenadas já coletadas pelo RM Entregador.
- **Módulo**: RM Delivery (`delivery`, `couriers`, portal do entregador com GPS).
- **Dependências**: coordenadas do cliente e do entregador (já existem).
- **Dados**: endereços, GPS, tempos de entrega.
- **Benefício**: menos atraso e custo por entrega. **Complexidade**: alta. **Custo**: baixo. **Viabilidade**: média (exige despacho em tempo real).
- **Situação**: rastreamento e acompanhamento público existem; otimização de rota não.

## 12. Indicadores gerenciais inteligentes
- **Objetivo**: um resumo diário no WhatsApp com o que mudou e por quê.
- **Problema**: gestor não abre relatório todo dia.
- **Funcionamento**: `insights.ts` + automações do worker enviam resumo com alertas.
- **Módulo**: RM Gestor IA / Automações (`automations.ts`, relatórios agendados `wa-reports`).
- **Dependências**: insights e relatórios já existentes.
- **Dados**: vendas, caixa, estoque, contas.
- **Benefício**: decisão diária com dado. **Complexidade**: baixa. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: relatórios agendados e insights existem; resumo inteligente consolidado não.

## 13. Automação de rotinas administrativas
- **Objetivo**: executar rotinas aprovadas (fechamento de caixa, lembrete de contas, cobrança de assinatura).
- **Problema**: tarefa repetida todos os dias.
- **Funcionamento**: RM Autopilot com regras e confirmação para ações financeiras.
- **Módulo**: Automações do worker + RM Autopilot (`automations.ts`, `ai-core/engine.ts`).
- **Dependências**: permissões do estabelecimento e registro de auditoria.
- **Dados**: agenda, contas, caixa.
- **Benefício**: tempo da equipe. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: motor de automações por tenant existe; catálogo de rotinas é limitado.

## 14. Análise de rentabilidade por produto
- **Objetivo**: mostrar margem real por item e por categoria.
- **Problema**: produto mais vendido não é o mais lucrativo.
- **Funcionamento**: receita do item − custo da ficha técnica − taxas.
- **Módulo**: Lucro/Relatórios (`profit.ts`, `commercial-reports.ts`).
- **Dependências**: ficha técnica com custo atualizado.
- **Dados**: vendas por item, fichas, custos, taxas de pagamento.
- **Benefício**: menu mais rentável. **Complexidade**: média. **Custo**: baixo. **Viabilidade**: alta.
- **Situação**: parcial — relatório de lucro e `profitMargins` (`apps/api/src/lib/ai/tools.ts`, domínio `profit`) calculam CMV, margem por produto e alertas de margem; custo por ficha pode ficar desatualizado.

## 15. Assistente executivo do proprietário
- **Objetivo**: perguntas em linguagem natural ("como está a semana?") com resposta sobre dados reais.
- **Problema**: proprietário não navega relatórios no celular.
- **Funcionamento**: RM Assistente com as ferramentas de leitura já ligadas ao banco por tenant.
- **Módulo**: RM Assistente (`apps/api/src/lib/assistant/*`, `ai/orchestrator.ts`).
- **Dependências**: ferramentas de consulta e permissões do usuário.
- **Dados**: relatórios e indicadores (somente leitura).
- **Benefício**: gestão pelo celular. **Complexidade**: média. **Custo**: chamadas ao provedor de IA. **Viabilidade**: alta.
- **Situação**: assistente e orquestrador existem; falta um pacote executivo de perguntas e alertas.

## Prioridade sugerida
1. Ideias 2, 5, 12 e 14 (baixo custo, dados e motores já existem).
2. Ideias 7, 9, 15 (reaproveitam WhatsApp, Vendedor IA e Assistente).
3. Ideias 1-por-turno, 3, 4, 6, 8, 10, 13 (média complexidade, mesma base).
4. Ideia 11 (exige despacho e otimização em tempo real).

## Atualização verificada — 02/01/2027
- **1. Previsão de vendas**: parcial — projeção existente; `buildMovementForecast` (`apps/api/src/lib/evolution.ts`) calcula previsão por dia da semana e faixa de horário, exposta como ferramenta `forecast` do assistente (`/ai`); sem tela gerencial própria.
- **6. Gestão de fornecedores**: OK (leitura) — `GET /purchasing/supplier-scores` (`routes/purchasing.ts`), painel em `/purchasing` e ferramenta `scores`; pontua preço, pontualidade e volume com histórico real.
- **7. Fidelização de clientes**: parcial — campanhas existentes + `GET /customers/predictions` indica risco de perda e próxima compra por cliente; ainda sem rotina automática de campanha.
- **8. CRM inteligente**: OK (leitura) — `GET /customers/predictions`, aba "Cliente 360 preditivo" em `/crm` e ferramenta `prediction`.
- **10. Previsão de demanda por horário**: parcial — médias por dia/hora em `buildMovementForecast`, disponíveis via ferramenta `forecast`; falta painel de dimensionamento de cozinha/KDS.
- **11. Otimização de entregas**: parcial — `GET /delivery/routes` + painel em `/delivery` + ferramenta `routes` sugerem ordenação por zona, prioridade e tempo estimado; não há despacho/roteirização em tempo real por GPS.
- **Simulador de negócios e qualidade inteligente** (fora da numeração original): implementados — `GET /profit/business-simulator` + aba Simulador em `/pricing`; módulo `/api/v1/quality` + tela `/quality` (checklists, execuções ponderadas e ocorrências) com migration `20270102000000_evolution_quality`.
- **Comando por voz**: implementado no navegador (`VoiceButton`/`ListenButton` em `ai-common.tsx`) para ditado e leitura das respostas, mantendo as mesmas permissões.
- **Ainda pendentes**: 3 (alerta automático de desperdício), 4 (precificação automática), 9 (coocorrência de itens), 12 (resumo diário consolidado), 13 (rotinas ampliadas), 15 (pacote executivo), além de Compras Autônomas, Desenvolvedor Autônomo, Gêmeo Digital, Marketplace, Escala Inteligente como tela/agente e Visão Computacional (ver `AUDITORIA-JIMI-VISAO.md`).
