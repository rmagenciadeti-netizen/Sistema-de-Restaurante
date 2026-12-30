# Release — RM Comunicação 360° + Vendedor IA (consolidação)

Checklist de publicação da versão consolidada da `main`.

## Versão consolidada
- Merge `584f4f9` une os 22 commits locais (até `4d3e24f`) com os 2 commits remotos (`22a287d` "conserto", `85d8fbc`), que já eram subconjunto do trabalho local.
- Tags de recuperação: `backup/pre-execucao-78aee2d`, `backup/etapa2-pre-sync`, `backup/pre-consolidacao-4d3e24f`.

## Funcionalidades incluídas
- **RM Comunicação 360°**: campanhas, aniversariantes, relatórios WhatsApp, agendamentos, aviso ao entregador, "Não enviadas" com motivo real do erro, retry automático, ENVIAR FILA e envio imediato ao clicar em ENVIAR (migrations `20261230110000_wa_comunicacao_360`, `20261230140000_comunicacao_envio_controle`).
- **RM Marketing Inteligente**: 8 abas, integração com Produtos › Promoções (seleção, publicação, pausa, programação, histórico; leitura de preços), menu lateral recolhível (`20261230120000_marketing_intelligent`, `20261230130000_marketing_promotions`).
- **Vendedor IA** (`apps/api/src/lib/whatsapp-agent/`): quantidades numéricas e por extenso, plural, multiplicadores ("3x"), soma/redução de itens, troca de sabor preservando quantidade, subtotais, entrega, total, pagamento/troco, carrinho persistente e registro do pedido.
- **Notificações transacionais de pedido** (`whatsapp-order-notice.ts`): pipeline separado do Comunicação 360° (campanhas), com idempotência e fila do outbox.
- **Banco**: `npm run db:test` sobe PostgreSQL 15 na porta 5433 com banco `rm_test` reproduzível; API responde 503 com mensagem clara quando há migration pendente ou banco indisponível.

## Testes executados antes da publicação
- TypeScript: `npx tsc --noEmit` em `apps/api`, `apps/web`, `apps/admin`.
- Build do monorepo: `npm run -s build`.
- Testes web: `npm test --workspace apps/web`.
- Suíte sequencial completa da API contra `rm_test` (127.0.0.1:5433) com `RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1`.
- Vendedor IA e notificações: `numbers.test.ts`, `local.test.ts`, `local-fallback.test.ts` (banco), `whatsapp-order-notice.test.ts`, `delivery-errors.test.ts`, `outbox-control.test.ts`, `wa-comunicacao.test.ts`, `whatsapp-local-seller.integration.test.ts`.

## Migrations de produção (Supabase)
Ordem de aplicação: `20261230110000_wa_comunicacao_360` → `20261230120000_marketing_intelligent` → `20261230130000_marketing_promotions` → `20261230140000_comunicacao_envio_controle`.
Aplicar apenas com `npm run db:deploy` (deploy-db.mjs) apontando para o Supabase de produção; nunca destrutivo; nunca no Neon.

## Estado da publicação
- GitHub `origin/main`: atualizado após o push desta consolidação (ver histórico no GitHub Desktop).
- Render (API) e Vercel (web/admin): deploy automático a partir da `main`.
- Workers/sessão WhatsApp: verificar pelo Central de Comando após o deploy.
