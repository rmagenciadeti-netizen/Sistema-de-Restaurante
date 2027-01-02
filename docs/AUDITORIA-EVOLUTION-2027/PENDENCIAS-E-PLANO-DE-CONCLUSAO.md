# Pendências e Plano de Conclusão — RM Restaurant Evolution 2027

Auditoria de 02/01/2027 sobre o repositório `Sistema-de-Restaurante`, branch `main`, `HEAD` `04515c66a6a7aa373a6dd1279878cabcbc9e6f99`.

Escopo: **somente diagnóstico e planejamento**. Nenhuma correção foi aplicada nesta auditoria. As prioridades seguem o pedido: P0 crítico, P1 alto, P2 médio, P3 baixo.

---

## P0 — Crítico (segurança, perda de dados, operações financeiras, bloqueio de entrega)

### P0-1. Suíte completa da API com falha em `financial-permissions.integration.test.ts`
- **Descrição:** na execução desta auditoria (banco isolado `rm_audit_20270102`), o teste `financial permissions…` falhou: o subteste "every parameterless GET endpoint…" estourou o timeout de 300 s e os quatro subtests seguintes falharam em cascata (3–4 ms cada). Causa mais provável confirmada por leitura de código: o percurso automático de rotas do teste (`apps/api/src/routes/financial-permissions.integration.test.ts:61-72`) chama `GET` em todas as rotas sem parâmetro, filtrando apenas `/public|/print-agent|/inbound|/auth|/commercial|/tenants|/plans|/migrations`. A nova rota SSE `GET /api/v1/delivery/stream` (`apps/api/src/routes/delivery.ts:27`), que responde `text/event-stream` e mantém a conexão aberta, não é excluída do percurso; o `await r.text()` fica pendurado até o timeout.
- **Módulo:** entrega em tempo real / suíte de testes de permissões financeiras.
- **Arquivos envolvidos:** `apps/api/src/routes/delivery.ts:27`, `apps/api/src/routes/financial-permissions.integration.test.ts:61-72`, `apps/api/src/lib/live-events.ts`.
- **Dependências:** definição de como testar rotas SSE no percurso (excluir `*/stream` ou detectar `content-type: text/event-stream` e cancelar o corpo).
- **Impacto:** a suíte completa não fecha verde no estado atual; a regressão de vazamento de custos em GETs não fica validada.
- **Motivo:** alteração de entrega em tempo real adicionou SSE sem atualizar o percurso de rotas do teste.
- **Como validar:** rodar `financial-permissions.integration.test.ts` e depois a suíte completa; ambos devem terminar com `fail 0`.
- **Observação:** corrigir somente com autorização explícita; a auditoria não alterou testes nem código.

### P0-2. Divergência Git e trabalho não versionado
- **Descrição:** `main` local está 4 commits à frente e 1 atrás de `origin/main` (`HEAD` `04515c6`, `origin/main` `31f8d67`); o working tree tem 55 arquivos modificados e 14 não rastreados (21 ao final, incluindo os 7 relatórios gerados pela auditoria; 55 modificados + 15 entradas não rastreadas no `git status --porcelain` simples), incluindo a entrega em tempo real (`live-events.ts`, `courier-live.ts`, `apps/api/src/routes/courier-portal.ts` etc.) e o módulo qualidade (`apps/api/src/lib/evolution.ts`, `apps/api/src/routes/quality.ts`, `apps/web/app/quality/page.tsx`, migration `20270102000000_evolution_quality`).
- **Módulo:** todo o projeto.
- **Arquivos envolvidos:** ver `INVENTARIO-TECNICO.md` §2–§5 e relatório geral §Git.
- **Impacto:** risco de perda de trabalho local, build de produção diferente do repositório, migration não rastreada, conflitos futuros.
- **Motivo:** trabalhos de evolução feitos no working tree sem commit/push.
- **Como validar:** revisar diffs, criar commits temáticos, fazer merge com `origin/main` e push; confirmar `git status` limpo e `git rev-list --left-right --count HEAD...origin/main` = `0 0`. **Não executado nesta auditoria (proibido pelo escopo).**

### P0-3. Migration `20270102000000_evolution_quality` não aplicada em produção
- **Descrição:** a migration do módulo qualidade não está rastreada no Git nem foi aplicada em produção por esta auditoria; o schema local está à frente do banco de produção.
- **Módulo:** qualidade / banco de dados.
- **Arquivos envolvidos:** `packages/db/prisma/migrations/20270102000000_evolution_quality/migration.sql`, `packages/db/prisma/schema.prisma`.
- **Dependências:** aprovação humana para mudança de produção e backup prévio (`docs/BACKUP.md`).
- **Impacto:** endpoints `/api/v1/quality` e telas `/quality` falham em produção sem as tabelas `QualityChecklist`, `QualityRun`, `QualityOccurrence`.
- **Como validar:** executar backup verificado; aplicar `prisma migrate deploy` em ambiente de homologação; conferir `prisma migrate status`; testar criar/executar checklist e registrar ocorrência.

### P0-4. Alterações de comissão/permissões financeiras não homologadas contra o teste de vazamento
- **Descrição:** enquanto P0-1 não estiver resolvido, não há evidência de que os novos endpoints de IA/qualidade/TEF e o `redactCosts` não vazem custos para perfis restritos.
- **Como validar:** após corrigir o percurso SSE no teste, executar `financial-permissions.integration.test.ts` com `RUN_DB_TESTS=1` em banco isolado e confirmar `fail 0`.

---

## P1 — Alto (funcionalidades principais e integrações essenciais)

### P1-1. Eventos SSE ausentes em criação de entrega pela loja online e em cancelamentos
- **Descrição:** `apps/api/src/lib/store-order.ts` (pedido da loja online) e `apps/api/src/lib/order-effects.ts` (cancelamentos) não publicam eventos no hub `apps/api/src/lib/live-events.ts` (confirmado por busca textual). Entregas criadas por esses caminhos só aparecem na próxima atualização manual/HTTP.
- **Impacto:** inconsistência visual na central de delivery e nos painéis do entregador/cliente.
- **Como validar:** criar pedido online que gere entrega e cancelar pedido; observar evento SSE nos painéis sem recarregar; adicionar/rodar testes de integração.

### P1-2. Hub SSE em memória não escala entre processos
- **Descrição:** `apps/api/src/lib/live-events.ts` mantém canais em memória do processo; com mais de uma instância da API no Render, eventos gerados em uma instância não chegam a conexões abertas em outra.
- **Impacto:** rastreamento em tempo real pode ficar defasado em produção com múltiplas instâncias.
- **Como validar:** teste com duas instâncias e publicação cruzada; se necessário adotar pub/sub (ex.: Postgres LISTEN/NOTIFY ou Redis) — decisão de arquitetura futura.

### P1-3. TEF sem provedor real
- **Descrição:** existe apenas simulador de desenvolvimento (`apps/api/src/lib/tef/mock-adapter.ts`, habilitado por `TEF_ENABLE_SIMULATOR=true` fora de produção). Nenhum adaptador real de adquirente está no repositório.
- **Impacto:** pagamento TEF em produção não funciona; telas e monitor TEF operam só com dados simulados/importados.
- **Dependências:** contrato, SDK/API, credenciais e homologação do adquirente.
- **Como validar:** registrar adaptador em `apps/api/src/lib/tef/adapter.ts`, configurar `TefProviderConfig` e executar transação de homologação aprovada pelo adquirente.

### P1-4. Credenciais e homologação de integrações externas
- **Descrição:** iFood, Keeta, Rappi, 99Food/Delivery Much/etc. (bridge), bancos (certificado A1/PJ, mTLS), Focus NFe/SEFAZ, WhatsApp Cloud API, SMTP, Cielo e provedores de IA dependem de credenciais e homologação que não existem no repositório e não foram verificadas em produção.
- **Arquivos:** `apps/api/src/providers.config.ts`, `apps/api/src/lib/marketplace-provider-config.ts`, `apps/api/src/lib/site-defaults.ts`, `docs/RM-CONEXAO-BANCARIA/CREDENCIAMENTO-POR-BANCO.md`, `docs/RM-INTEGRACOES/`.
- **Como validar:** por integração, rodar "Testar conexão real" no RM Bancário; emitir NF-e/NFC-e em homologação SEFAZ; receber pedido de teste em sandbox iFood/Keeta/Rappi; enviar mensagem WhatsApp; enviar e-mail de convite; registrar webhook do Asaas; consultar IA com chave configurada.

### P1-5. WhatsApp Web QR em produção
- **Descrição:** houve erro histórico de resolução `web.whatsapp.com` em produção (log de 31/12/2026); sessões dependem de pareamento QR e do processo worker líder.
- **Como validar:** checar `/api/v1/health/worker`, parear sessão em produção/homologação e enviar/receber mensagem real; monitorar reconexão.

### P1-6. Worker em produção e observabilidade
- **Descrição:** o worker (separado ou embutido) precisa de heartbeat ativo, variáveis de intervalos e retentativas configuradas; `/api/v1/health/worker` protegido por token/`requireAuth`.
- **Como validar:** confirmar processo ativo no Render, heartbeat recente em `WorkerHeartbeat`, e política de restart.

---

## P2 — Médio (recursos incompletos, qualidade e documentação)

### P2-1. Documentação contraditória
- `docs/EVOLUTION-2027/MODULOS-E-INTEGRACOES.md` cita caminhos inexistentes: `apps/web/app/link`, `apps/api/src/routes/sales.ts`, `apps/api/src/routes/banking.ts`.
- Número de migrations divergente (91 citado vs 92 na árvore, 91 rastreadas + 1 não rastreada).
- Contagens antigas de testes (1227/1225+2/1222) divergem das execuções registradas (1237/1237 em 02/01/2027 01:26, antes das mudanças SSE).
- **Como validar:** revisar e alinhar os documentos após a estabilização do código.

### P2-2. Cobertura de testes dos apps `admin` e `site`
- Ambos não têm testes próprios (0 arquivos). O `admin` reexporta telas do `web`; o `site` tem rota de proxy `apps/site/src/app/api/site/[...path]/route.ts` sem teste automatizado localizado.
- **Como validar:** adicionar testes de rota/proxy e smoke tests.

### P2-3. Verificação visual e em dispositivos reais
- Telas impactadas pela evolução (`/delivery`, `/couriers`, `/entregador/[token]`, `/acompanhar/[token]`, `/quality`, `/scale-file`, `/ai`) não foram verificadas em navegador nesta auditoria, nem em larguras 390 px/1280 px, nem com GPS/EventSource reais.
- **Como validar:** abrir o preview, percorrer as telas em 390/1280 px, testar aceite/status com geolocalização real em celular e confirmar fluxo SSE.

### P2-4. Conflito de nomes de migration no mesmo minuto
- Existem `20261229120000_bank_credential_files` e `20261229120000_fiscal_document_qr_receipt`. Ordenação lexicográfica funciona, mas convém evitar duplicidade futura; não renomear migration já aplicada.

### P2-5. Arquivos temporários/logs e caches no working tree
- Há arquivos de log/relatórios temporários na raiz (`api-all.log`, `api-dev.log`, `build-api*.log`, etc.) e `tsconfig.tsbuildinfo` modificados. Decidir o que versionar ou ignorar antes do commit (não apagar sem autorização).

### P2-6. Open Finance e balanças
- Não foi localizado adaptador próprio de Open Finance nem de balança física. Classificar como roadmap, se desejado.

---

## P3 — Baixo (visual, documentação e refinamentos)

### P3-1. JIMI / visão / hardware
- Pendências registradas em `docs/EVOLUTION-2027/AUDITORIA-JIMI-VISAO.md`: dependem de hardware, protocolo ou modelo específico.

### P3-2. Empacotamento e homologação do `print-agent`
- Testar `apps/print-agent/src/agent.js` com impressoras reais (térmica/cozinha) em Windows/Linux; melhorar instalador e documentação.

### P3-3. Relatório HTML de entrega em tempo real
- `reports/entrega-tempo-real.html` foi verificado apenas em 1000 px; validar em 390 px e impressão.

### P3-4. Evolução contínua da documentação
- Manter `docs/EVOLUTION-2027/` e `docs/AUDITORIA-EVOLUTION-2027/` sincronizados após cada entrega; registrar comandos e resultados reais em `MATRIZ-DE-HOMOLOGACAO.md`.

---

## Ordem recomendada de conclusão

1. Decidir e executar a correção do percurso SSE no teste de permissões financeiras (P0-1) com autorização — é a única falha de suíte identificada no estado atual.
2. Revisar e versionar o working tree; reconciliar `main` com `origin/main` (P0-2); backup + homologação antes de aplicar a migration de qualidade (P0-3).
3. Publicar SSE em `store-order.ts` e `order-effects.ts` e planejar pub/sub para múltiplas instâncias (P1-1/P1-2).
4. Concluir homologações externas por integração (P1-3/P1-4/P1-5/P1-6) com credenciais e testes reais.
5. Fechar P2 (documentação, testes de admin/site, browser 390/1280, GPS real) e P3.

## Critério de aceite final da auditoria/homologação

- `git status` limpo e `main` = `origin/main`.
- Suíte completa da API com `fail 0` em banco isolado; `npm test --workspace apps/web` com `fail 0`; `tsc --noEmit` e `build` dos 4 apps com saída 0.
- Evidência real por integração (teste de conexão, emissão em homologação, sandbox de marketplace, envio de mensagem).
- Relatórios desta auditoria atualizados com os resultados reais datados.
