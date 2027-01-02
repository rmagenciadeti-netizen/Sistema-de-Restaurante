# Matriz de Homologação — RM Restaurant Evolution 2027

Auditoria de 02/01/2027 sobre o repositório `Sistema-de-Restaurante`, branch `main`, `HEAD` `04515c66a6a7aa373a6dd1279878cabcbc9e6f99`.

> **Regra:** só entra como "executado nesta auditoria" o que foi rodado nesta rodada, com comando e resultado reais. Execuções de rodadas anteriores aparecem separadas e datadas. Nada de produção foi alterado; nenhum teste usou o banco Supabase de produção — todos os testes de banco usaram PostgreSQL local em `127.0.0.1:5433` com banco temporário isolado.

---

## 1. Execuções desta auditoria (02/01/2027)

| # | Verificação | Comando | Ambiente | Resultado real | Observação |
|---|---|---|---|---|---|
| 1 | Suíte completa da API | `TEST_PG_DB=rm_audit_20270102 bash scripts/test-db.sh reset && cd apps/api && RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1 DATABASE_URL='postgresql://postgres@127.0.0.1:5433/rm_audit_20270102?schema=public' JWT_SECRET=... MFA_ENCRYPTION_KEY=... node --import tsx --test --test-force-exit --test-concurrency=1 $(find src -name '*.test.ts')` (job `auditoria-evolution-api-20270102`) | PostgreSQL local isolado `rm_audit_20270102` | **FALHA** — bloco `financial permissions` com 5 subtestes reprovados; ver §1.1 e §1.2 | Servidor `node` da suíte ainda em execução no fechamento desta seção; contagem final registrada em §1.2 |
| 2 | Testes do app web | `npm test --workspace apps/web` | Node local | `ℹ fail 0` (nenhuma falha; a contagem total de `pass` não foi capturada porque o recorte de saída cortou o bloco final) | Executado antes das alterações desta auditoria (a auditoria não altera código) |
| 3 | Saúde pública da API de produção | leitura HTTP `GET https://rm-restaurant-api.onrender.com/api/v1/health/live` e `GET /api/v1/health` | Produção (somente leitura) | HTTP 200 `{"status":"ok"}` em ambas | Comprova apenas que o processo responde; não comprova versão do código, login nem funcionalidades |
| 4 | Disponibilidade dos frontends publicados | leitura HTTP `GET` de `https://rm-restaurant-site.vercel.app/` (200), `https://sistema-de-restaurante-smoky.vercel.app/` (307), `https://sistema-de-restaurante-admin.vercel.app/` (307) | Produção (somente leitura) | Status HTTP conforme indicado; redirecionamentos não seguidos | Não comprova telas, login nem fluxo funcional |

### 1.1 Falha detalhada da suíte completa da API

Arquivo: `apps/api/src/routes/financial-permissions.integration.test.ts`.
Bloco: `financial permissions: no profile without financial permission can read financial data by any GET endpoint, SUPER IA specialist, question or TEF monitor`.

| Subteste | Resultado | Tempo |
|---|---|---|
| `every parameterless GET endpoint: restricted profiles never receive cost, payable, purchase or TEF amounts (route-walk of the whole API)` | ✖ falhou | 300000,93 ms (timeout de 300 s) |
| `operational routers keep working for restricted profiles, only without cost fields` | ✖ falhou | 3,79 ms |
| `SUPER IA: every specialist, panel and question ... returns no financial data` | ✖ falhou | 1,99 ms |
| `TEF: restricted profiles get counts only on the monitor ...` | ✖ falhou | 2,40 ms |
| `administration of AI and financial routers is closed to restricted profiles and to the platform master` | ✖ falhou | 4,19 ms |

**Causa provável (hipótese de alta confiança, apoiada em leitura de código):** o subteste de percurso enumera todas as rotas `GET` sem parâmetro registradas no Express e chama cada uma com `fetch`, aguardando `r.text()`. O filtro do teste exclui apenas `/public`, `/print-agent`, `/inbound`, `/auth`, `/commercial`, `/tenants`, `/plans`, `/migrations`. A rota SSE `GET /api/v1/delivery/stream` (`apps/api/src/routes/delivery.ts:27`), criada na entrega em tempo real, responde `text/event-stream` e mantém a conexão aberta por tempo indeterminado; o `r.text()` não termina até o timeout de 300 s do subteste. Os quatro subtestes seguintes falham em 2–4 ms porque o `test` pai foi encerrado por timeout.

**Não confirmado diretamente:** a mensagem de erro completa do job (stack/stderr) não foi capturada na íntegra neste turno; a confirmação é pelo tempo exato de 300 s, pelo padrão de falha em cascata e pela ausência de exclusão de `stream` no filtro do teste. Um teste isolado da rota ou a correção do percurso (excluir `*/stream` ou abortar corpos `event-stream`) confirmaria em definitivo.

**Classificação:** falha real da execução atual no estado do código entregue (não é tratada como intermitente). Provável regressão de teste introduzida junto com o SSE; não corrigida nesta auditoria porque o escopo proíbe alterar código/testes.

### 1.2 Encerramento do job `auditoria-evolution-api-20270102`

- Job iniciado em 02/01/2027 (epoch 1798863855) com banco isolado `rm_audit_20270102`.
- Última saída observada às 04:41 UTC: bloco `financial permissions` com as 5 falhas acima; demais blocos anteriores (ex.: `RM Entregador: link seguro, GPS obrigatório, rastreamento e acompanhamento` → 6,6 s aprovado; `bank reconciliation and commission closing` → 2,8 s aprovado) passando.
- Resultado final consolidado: ver bloco "Resultado final do job" no final deste arquivo (atualizado ao término).

---

## 2. Execuções registradas em rodadas anteriores (contexto, não repetidas nesta auditoria)

| Data | Escopo | Comando/Job | Ambiente | Resultado registrado |
|---|---|---|---|---|
| 02/01/2027 01:26 | Suíte completa da API (antes das mudanças de entrega em tempo real) | job `api-evolution-final3`; `RUN_DB_TESTS=1 RUN_NETWORK_TESTS=1` | PostgreSQL local `rm_evolution_20270102c` | `SUITE_EXIT:0`, 1237 testes, 1237 pass, 0 fail |
| 02/01/2027 01:xx | Suíte completa da API (rodada anterior) | job `api-evolution-final2` | PostgreSQL local `rm_evolution_20270102b` | `SUITE_EXIT:0`, 1237 testes, 1237 pass, 0 fail |
| 02/01/2027 | Testes focados da API (courier portal unit+integration, storefront, access, access enforcement, guide) | `node --import tsx --test --test-force-exit ...` | PostgreSQL local isolado `rm_live_check` | 61 testes, 61 pass, 0 fail |
| 02/01/2027 | Testes web após entrega em tempo real | `npm test --workspace apps/web` | Node local | 202 testes, 202 pass, 0 fail |
| 02/01/2027 | Typecheck apps | `npx tsc --noEmit -p apps/api/tsconfig.json` e equivalentes web/admin/site | local | Saída 0 nos quatro |
| 02/01/2027 | Builds de produção | `npm run build --workspace apps/api` e `--workspace apps/web` | local | Concluídos sem erro |
| 02/01/2027 | Browser do relatório de entrega | `reports/entrega-tempo-real.html` em 1000 px | navegador local | Sem erros de página; largura 390 px não testada |
| 31/12/2026 | Suíte completa da API (rodada antiga) | job `api-audit-20261231` | PostgreSQL local | `SUITE_EXIT:0`, 1196 testes, 1196 pass, 0 fail |

> Esses números são registros de rodadas anteriores no mesmo chat; não foram reexecutados agora, exceto o web (`npm test --workspace apps/web`, item 2 de §1) e a suíte API (item 1). O código mudou depois de `api-evolution-final3` (entrega em tempo real e ajustes locais), por isso o resultado anterior não pode ser apresentado como o estado atual.

---

## 3. Não verificado nesta auditoria

- **Suíte completa da API em estado limpo:** falhou no bloco de permissões financeiras; sem contagem final de aprovados divulgada aqui até o encerramento do job (§1.2).
- **Typecheck e builds:** não foram rerodados nesta auditoria (registros anteriores de 02/01/2027 com saída 0; alterações posteriores de SSE/qualidade podem ter ocorrido depois — não afirmado como verificado agora).
- **Testes do `apps/print-agent`:** existe 1 arquivo de teste no pacote, não foi executado nesta auditoria.
- **Testes do `apps/admin` e `apps/site`:** não existem testes próprios no repositório.
- **Verificação visual/UI:** nenhuma tela foi aberta em navegador nesta auditoria; não foram verificadas larguras 390 px e 1280 px, nem acessibilidade, contraste ou overflow das telas novas.
- **Entrega em tempo real com GPS/EventSource reais:** não testada em dispositivo celular nem com o navegador real; apenas cobertura de testes automatizados anterior registrada.
- **Integrações externas:** nenhuma credencial real acionada; nada testado em iFood, Keeta, Rappi, RM Connect, bancos, Focus NFe/SEFAZ, Asaas, Cielo, WhatsApp (QR/Cloud), SMTP, Cielo/PDV, TEF, impressoras ou provedores de IA.
- **Produção:** somente leitura de health e de URLs públicas (itens 3–4 de §1); não foi possível confirmar qual versão do repositório está publicada, nem executar login ou fluxo autenticado.
- **Banco de produção/Supabase:** não acessado; consistência entre `schema.prisma` e o banco real não verificada.
- **Migration `20270102000000_evolution_quality`:** não aplicada em nenhum banco por esta auditoria.
- **Cobertura de testes de segurança:** não houve pentest, varredura de dependências ou teste de carga.

---

## 4. O que os testes cobrem (mapa rápido)

- API: 187 arquivos de teste (87 de integração contra PostgreSQL real + 100 unitários), incluindo acesso/permissões, isolamento por restaurante/unidade, fluxos financeiros, fiscal, entrega/portal do entregador/SSE, WhatsApp/agente, IA/AI Core, site comercial, migração/backup, impressão.
- Web: 37 arquivos (lógica, helpers, telas e políticas como a de geolocalização em `apps/web/app/delivery/page.test.mjs`).
- Evidência detalhada de cada execução fica no histórico do chat e nos logs dos jobs; este documento registra comando, ambiente, resultado e data.

---

## 5. Pendências de homologação

1. Corrigir (com autorização, fora desta auditoria) o percurso de rotas de `financial-permissions.integration.test.ts` para não pendurar em SSE e rerodar a suíte completa até `fail 0`, registrando a contagem final.
2. Rerodar `tsc --noEmit` e builds dos 4 apps no estado final, após eventuais correções.
3. Homologar visualmente (390 px e 1280 px) todas as telas novas/alteradas.
4. Testar GPS + SSE em dispositivo real (celular) no fluxo entregador → restaurante → cliente.
5. Executar testes de integração reais por parceiro com credenciais de homologação (marketplaces, bancos, fiscal, WhatsApp, SMTP, pagamentos, IA).
6. Validar a versão publicada em produção contra o commit de referência.
