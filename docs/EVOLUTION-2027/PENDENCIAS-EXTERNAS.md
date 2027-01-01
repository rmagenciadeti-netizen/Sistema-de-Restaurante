# RM Restaurant Evolution 2027 — Pendências externas e aprovações

Itens que dependem de terceiros, credenciais, hardware ou aprovação humana. Detalhamento de integrações em `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`.

## Aprovações humanas
- `apps/site/src/app/api/__diag/route.ts`: mantido no repositório já neutralizado (responde `404`, não grava nada, verificado em servidor local); a exclusão definitiva do arquivo fica como decisão opcional do proprietário.
- Push da `main` para `origin/main`: bloqueado pelo gate de aprovação do ambiente; commits locais prontos (`git log origin/main..main`). Necessário aprovar/executar `git push origin main`.
- Deploy em produção (Vercel/Render/Supabase) não foi executado.
- Troca de domínio na Vercel (`www.rmrestaurant.com.br` e `rmrestaurant.com.br`) para o projeto `rm-restaurant-site` não foi executada; a API da Vercel (`api.vercel.com`) não é alcançável deste ambiente sem liberação de rede.
- Migração/limpeza dos bancos locais de teste (`rm_test*`) e remoção das contas de QA mantidas por enquanto; `rm_test` foi resetado nesta rodada.

## Ambiente de testes
- O banco de teste `rm_test` (127.0.0.1:5433) deve ser usado exclusivamente pela suíte. O job de desenvolvimento `api-local-4000` (pid 1384) foi encerrado nesta rodada porque mantinha conexões com `rm_test` e o registro global `WhatsappManager`, causando falhas em `whatsapp-inbound-resilience.integration.test.ts:424` e `whatsapp-order-alerts.integration.test.ts:75`.

## Domínio e produção
- `https://rm-restaurant-site.vercel.app/` responde HTTP 200 e `https://rm-restaurant-api.onrender.com/api/v1/health` responde HTTP 200 (checagem somente leitura em 01/01/2027).
- `https://www.rmrestaurant.com.br/` responde HTTP 307 com `location: https://www.rmrestaurant.com.br/login` e CSP de nonce — o domínio está apontado para a aplicação de login/sistema, não para o projeto do site comercial. `https://rmrestaurant.com.br` (sem www) não respondeu na checagem.
- Correção: apontar os dois domínios ao projeto `rm-restaurant-site` e fazer deploy de produção do site (o `apps/site/src/proxy.ts` já encaminha `/login`, `/admin`, `/app` etc. para o sistema). Operação externa com aprovação expressa.

## Externos (mesmos bloqueios de `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`)
- iFood (webhook), KEETA e RAPPI: credenciamento/credenciais do fornecedor. 99Food: sem adaptador implementado.
- Cielo e demais adquirentes: afiliação, credenciais e homologação.
- Open Finance/conciliação bancária: certificados e credenciais PJ.
- Fiscal: certificado A1 e CSC do estabelecimento.
- Equipamentos (Etapa 8 do plano): bloqueada por hardware físico — a balança hoje só tem leitura por código de barras e não há integração com o robô JIMI.
- Agentes (Etapa 4): auditoria em `docs/EVOLUTION-2027/AGENTES.md`; ampliação para os 10 papéis pedidos pendente.
- 15 ideias (Etapa 5): analisadas em `docs/EVOLUTION-2027/IDEIAS-15.md`; nenhuma implementada nesta rodada.
- Rodada de 01/01/2027 (tarde): sem novos bloqueios externos; push segue dependente de aprovação (verificação de sincronismo em `HISTORICO-RESGATE-GIT.md` — main/origin em `3582060`).
