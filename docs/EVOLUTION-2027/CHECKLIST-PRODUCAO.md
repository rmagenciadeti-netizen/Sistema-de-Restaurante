# RM Restaurant Evolution 2027 — Checklist de produção

Itens que exigem aprovação expressa do proprietário estão marcados com **[aprovação]**.

## Código e verificações
- [x] Teste de campanha com promoção vencida corrigido (`apps/api/src/lib/wa-comunicacao.test.ts` agora usa datas relativas ao dia do teste).
- [x] Sonda `apps/site/src/app/api/__diag/route.ts` neutralizada (responde 404, não grava nada) e reverificada em servidor local.
- [ ] **[aprovação]** Excluir o arquivo `apps/site/src/app/api/__diag/route.ts` (`git rm` + commit), se o proprietário decidir.
- [x] Tipagem dos quatro apps (`tsc --noEmit` em `apps/api`, `apps/web`, `apps/admin`, `apps/site`).
- [x] Builds de api, web, admin e site (saída 0 nos quatro), incluindo o build do site após os cabeçalhos de segurança em `apps/site/next.config.mjs`.
- [x] Suite completa da API em `rm_test` exclusivo (job `api-local-4000`/pid 1384 encerrado, banco resetado): 1225 testes, 1225 passaram, 0 falharam (`HOMOLOGACAO.md`).
- [x] Testes WhatsApp (`wa-comunicacao.test.ts`, `whatsapp-inbound-resilience.integration.test.ts`, `whatsapp-order-alerts.integration.test.ts`): 54/54; arquivos afetados 32/32.
- [x] Suite web (`npm test --workspace apps/web`): 201/201.
- [x] Cabeçalhos de segurança e resposta 404 da sonda conferidos no site compilado local (`HOMOLOGACAO.md`).

## Git
- [x] Commit das correções/documentação criado na `main` (`2572b7f` e ajuste do relatório).
- [ ] **[aprovação]** Executar `git push origin main` (bloqueado pelo gate de aprovação automática do ambiente).

## Domínio e Vercel
- [ ] **[aprovação]** Trocar o domínio `www.rmrestaurant.com.br` (e `rmrestaurant.com.br`) do projeto antigo para o projeto `rm-restaurant-site` na Vercel.
- [ ] **[aprovação]** Deploy de produção do site, web e admin na Vercel.
- [ ] Confirmar que `https://www.rmrestaurant.com.br/` responde 200 com o site comercial e que `/login`, `/admin` e `/app` encaminham para o sistema.
- [ ] Conferir certificado SSL e redirecionamento do apex para `www`.

## API e banco (Render + Supabase)
- [ ] **[aprovação]** Rodar `prisma migrate deploy` no banco de produção (ou confirmar que o `preDeployCommand` da Render aplicou todas as migrações).
- [ ] Conferir `DATABASE_URL`, `DATABASE_DIRECT_URL`, `JWT_SECRET`, `MFA_ENCRYPTION_KEY` e `CORS_ORIGIN` no painel da Render.
- [ ] Conferir `/api/v1/health` e `/healthz` após o deploy.
- [ ] Conferir logs do worker (outbox WhatsApp, marketplaces, automações, webhooks).

## Integrações externas
- [ ] Credenciais iFood, Keeta e Rappi (ver `docs/RM-INTEGRACOES/BLOQUEIOS-EXTERNOS.md`).
- [ ] Credenciais bancárias PJ e certificado A1.
- [ ] Certificado fiscal e CSC do estabelecimento de homologação.
- [ ] Equipamentos (balança e robô JIMI): modelo, protocolo e teste em bancada.

## Limpeza
- [x] Job de desenvolvimento da porta 4000 (`api-local-4000`, pid 1384) encerrado para não compartilhar `rm_test`; banco de teste resetado.
- [ ] **[aprovação]** Remover contas de QA locais e logs temporários dos bancos de teste.
- [ ] Manter os bancos locais `rm_test*` enquanto durar a homologação.
