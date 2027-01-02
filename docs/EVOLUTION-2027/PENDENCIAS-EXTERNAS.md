# RM Restaurant Evolution 2027 — Pendências externas e aprovações

Itens que dependem de terceiros, credenciais, hardware ou aprovação humana. Detalhamento de integrações em `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`.

## Aprovações humanas
- `apps/site/src/app/api/__diag/route.ts`: mantido no repositório já neutralizado (responde `404`, não grava nada, verificado em servidor local); a exclusão definitiva do arquivo fica como decisão opcional do proprietário.
- Push da `main` para `origin/main`: não executado por falta de autorização expressa (o gate do ambiente bloqueou o comando em tentativas anteriores). Em 02/01/2027, `origin/main` está em `31f8d67` e o HEAD local em `04515c6` está 4 commits à frente / 1 atrás, além das alterações não commitadas desta rodada — é preciso `git fetch origin` + merge de `origin/main`, commit e `git push origin main` com autorização.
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
- Equipamentos (Etapa 8 do plano): parser de etiqueta e simulador (`apps/api/src/lib/scale.ts`, `POST /scale/simulate`, painel em `/scale-file`) estão implementados; integração serial/TCP com balança e robô JIMI continuam bloqueadas por modelo/protocolo/hardware físico.
- Visão computacional (Etapa 4, item 4.2): bloqueada por câmeras/rede, modelo multimodal homologado (GPU/provedor), política de LGPD/retenção e fluxo de revisão humana; auditoria em `AUDITORIA-JIMI-VISAO.md`.
- Agentes (Etapa 4): auditoria em `docs/EVOLUTION-2027/AGENTES.md`; 19 templates (incluindo `suporte` e `POST /ai/support/ask`) e comando por voz no navegador implementados. Os 10 papéis seguem parciais nos pontos de escrita/despacho e automação; JIMI/visão externos.
- 15 ideias (Etapa 5): analisadas em `docs/EVOLUTION-2027/IDEIAS-15.md`; nesta rodada foram implementados simulador de negócios, previsão de movimento, cliente 360 preditivo, pontuação de fornecedores, rotas sugeridas e qualidade inteligente (lib `evolution.ts`, endpoints, painéis e ferramentas de leitura); compras autônomas, desenvolvedor autônomo, gêmeo digital, marketplace e escala inteligente como tela/agente próprio continuam pendentes.
- Rodada de 02/01/2027: único item de aprovação em aberto é o push/merge de `origin/main` (`31f8d67`) com as alterações locais. Evidências em `HOMOLOGACAO-FINAL.md`.
