# Publicação: GitHub → Vercel (web e admin) + Render (API e worker) + Neon (PostgreSQL)

Estado: o repositório está pronto; **as contas Vercel, Render e Neon ainda precisam ser conectadas por quem tem acesso a elas** (não há credenciais nem integração GitHub configurada). Nada abaixo foi executado em produção.

## 1. Neon (banco de produção, separado do desenvolvimento)
1. Projeto/branch de produção novo; copie duas strings: **com pooler** (`DATABASE_URL` da API) e **direta** (`DATABASE_DIRECT_URL`, só migrations). Ambas com `sslmode=require`.
2. Antes da primeira migration em banco com dados: conferir a janela de restauração (PITR) do plano e anotar o horário (ponto de retorno).
3. Banco já existente: não rode a migration inicial às cegas (ver README, "baseline"). Banco vazio: `migrate deploy` aplica todas as migrations (todas aditivas; testado em banco vazio e em upgrade com dados).

## 2. Render (`render.yaml`, Blueprint)
- *New › Blueprint* apontando para este repositório/branch `main`. Cria `rm-restaurant-api` (health check `/api/v1/health`) e `rm-restaurant-worker`, ambos com deploy automático.
- Preencha as variáveis `sync: false` (lista em `.env.example`; a API recusa subir com segredos fracos, `env-check.ts`). `CORS_ORIGIN`, `RM_RESTAURANT_URL` e `RM_ADMIN_URL` = URLs finais do Vercel.
- `preDeployCommand` roda `prisma migrate deploy` com a conexão direta antes de cada deploy; se falhar, o deploy não troca a versão em execução.
- O disco `/var/data` guarda os backups da RM Smart Migration (exige plano com disco).
- `TEF_ENABLE_SIMULATOR` e `DEV_DISABLE_MFA` **não** devem existir em produção.

### Worker (`rm-restaurant-worker`)
- Variáveis: `DATABASE_URL`, `MFA_ENCRYPTION_KEY` e `RM_RESTAURANT_URL` vêm **da própria API** (`fromService` no `render.yaml`, atualizadas a cada sync do Blueprint): mesmo banco, mesmas chaves, nada para copiar. As variáveis `AI_*` são opcionais.
- Em produção o worker **recusa subir** (e o deploy falha, mantendo a versão anterior) se faltar/estiver inválida `DATABASE_URL` ou `MFA_ENCRYPTION_KEY`, ou se o banco não responder após 6 tentativas; o motivo aparece no log (só nomes, nunca valores).
- Logs: `Worker started`, `database connection OK`, linhas de evento (`scheduled orders released=N`, `automation notifications created=N`) e um resumo `[worker] heartbeat ...` a cada 5 min (`WORKER_LOG_EVERY_MS`).
- **Prova de que está processando** (não só "Live"): `GET /api/v1/health/worker` na API → `200` com `"status":"up"`, idade do heartbeat, `commit` em execução e, por tarefa (`scheduling`, `automations`, `outbox`), `runs`/`processed`/`failures`. `503` = `degraded` (vivo, mas uma tarefa falha/parou), `down` (parou ou sem heartbeat há >45 s) ou `absent` (nunca reportou). Verificação automática: `node scripts/verify-worker.mjs https://<api>.onrender.com [--commit <sha>]`.
- A migration `worker_heartbeat` (tabela do heartbeat) roda no `preDeployCommand` da API; até ela terminar o worker apenas registra "heartbeat could not be saved" e segue trabalhando.
- **Sem serviço worker (plano gratuito da Render):** a própria API executa as mesmas tarefas ("modo embutido", `EMBEDDED_WORKER=auto`, ligado em produção; `off` desliga). O heartbeat e `GET /api/v1/health/worker` são os mesmos, com `"mode":"embedded"`. Se um worker dedicado tiver heartbeat recente, o embutido **fica em espera** (nada roda duas vezes) e reassume sozinho se ele cair ou parar. Em serviço gratuito a API se mantém acordada chamando a própria URL pública (`RENDER_EXTERNAL_URL`, a cada 8 min; `KEEP_ALIVE=off` desliga) e o workflow `.github/workflows/production-watch.yml` a acorda se a Render a reiniciar. Criar o worker dedicado (plano *Starter*) exige cartão cadastrado em dashboard.render.com/billing.

### Serviço `rm-restaurant-api` em produção (plano gratuito, criado à mão — não vem do Blueprint)
Configuração aplicada em 02/12/2026 (Render › serviço › Settings; também via API) para o robô de WhatsApp ficar estável:
- **`NODE_VERSION=22`** (a mesma do CI; sem isso a Render usava o padrão dela, que muda sozinho).
- **Build:** `npm install --include=dev && npx prisma generate --schema=packages/db/prisma/schema.prisma && npx prisma db push --schema=packages/db/prisma/schema.prisma && npm run build --workspace apps/api` — compila o TypeScript no build (um erro de tipo derruba o build e a versão anterior continua no ar) e sincroniza o banco **sem** `--accept-data-loss`: uma mudança que apagaria dados faz o build falhar em vez de apagar.
- **Start:** `cd apps/api && (node dist/seed-master.js || true) && exec node dist/index.js` — roda o JavaScript compilado (sobe em segundos e usa ~110 MB em vez de ~250 MB com `tsx`; não depende de baixar nada do npm na hora de subir; `exec` entrega o SIGTERM ao processo, que então solta o WhatsApp para o próximo). Antes: `npx tsx` a cada início (≈ 80 s fora do ar a cada deploy).
- **Health check:** `/api/v1/health` (a Render só troca a versão quando a nova responde).
- Como o plano gratuito não tem `preDeployCommand`, as mudanças de esquema vêm do `prisma db push` do build. `prisma migrate deploy` só se aplica quando o banco tiver o histórico `_prisma_migrations` (ver README, "baseline").

### Parear o número do restaurante (WhatsApp › Conexão)
1. Abra **WhatsApp › Conexão** com um usuário ADMIN/gerente: o QR Code aparece sozinho (se o número nunca foi pareado).
2. No celular do restaurante: **WhatsApp › Aparelhos conectados › Conectar um aparelho** e leia o QR Code. O status vira "Conectado" em segundos; o vínculo fica **salvo e criptografado no banco** e reconecta sozinho a cada deploy/reinício (sem novo QR Code).
3. Um número já pareado **nunca é abandonado**: se a conexão cai, o serviço tenta de novo sem limite (pausa de até 2 min). Se o WhatsApp recusar o vínculo salvo, a tela diz "Sessão encerrada/pareamento perdido" e basta clicar em **Conectar** e ler o QR Code de novo.
4. Limitação do WhatsApp (nov/2026, Baileys #2935 / whatsmeow #1360): em algumas contas **WhatsApp Business** o servidor recusa novos vínculos (erro 516 logo após ler o QR Code, depois 401). Não há correção na biblioteca; o log mostra `connection closed (code=516…)` e a tela explica o motivo. Alternativas: número pessoal/outro número para o robô, ou a API oficial (Cloud API).
5. **Sessão encerrada pelo WhatsApp (401).** O log mostra `stream errored out node="stream:error code=401 > conflict type=device_removed"` seguido de `was logged out by WhatsApp`: o aparelho foi removido em *Aparelhos conectados* no celular, ou o próprio WhatsApp o removeu (relatos upstream ligam isso a IP de datacenter sinalizado). O vínculo salvo é descartado e a tela mostra "O WhatsApp encerrou esta sessão"; só um novo QR Code (no celular do restaurante) religa. `conflict type=replaced` (código 440) é outra coisa: o número foi aberto em outro lugar ao mesmo tempo e o serviço reconecta sozinho.
6. **Resposta recusada pelo WhatsApp.** Se o WhatsApp aceita a mensagem e depois a recusa (ex.: erro 463, restrição temporária da conta para falar com aquele contato), o log mostra `WhatsApp refused a message it had accepted for sending (error 463)`, a bolha da conversa vira "Falhou" com o motivo e o heartbeat soma em `failures`. "Tentar de novo" reenvia.

### Atendente de IA do WhatsApp
- É o próprio robô do WhatsApp com inteligência conversacional: o cliente fala livremente, muda de assunto, faz várias perguntas numa mensagem, e o atendente consulta os **dados reais** do restaurante e executa **reservas e pedidos** no backend (ferramentas), sem fluxo fixo. Código em `apps/api/src/lib/whatsapp-agent/`.
- **Para funcionar** (nada novo a configurar no Render): robô ligado no painel (WhatsApp › chave "Robô de atendimento"), provedor de IA da plataforma configurado e verificado (RM Painel Admin › Serviços da plataforma; **o modelo precisa suportar chamada de ferramentas** — o "Testar conexão" agora mostra `toolCalling: ok`) e a empresa com o consentimento de IA externa ligado. Se algo faltar (ou o limite diário `ai.limits.llmCallsWhatsappDay` acabar, ou o provedor cair), o **robô clássico por palavras-chave atende** e o painel mostra o motivo; nada para de responder.
- **Conversa livre também no robô clássico** (`whatsapp-router.ts`): cada mensagem é lida pelo que pede, a qualquer momento — vários assuntos numa mensagem (respondidos na ordem), troca de assunto no meio de uma reserva (ela espera, é lembrada no máximo 2 vezes, fica guardada e retoma com "continuar reserva" ou quando o cliente dá o dado que falta), "e sábado?" pelo último assunto, "não entendi" que escala (opções → ajuda → pessoa) em vez de repetir. Mensagens digitadas em pedaços são respondidas **uma vez** (`WHATSAPP_BATCH_WAIT_MS`, padrão 1000). Reserva só é gravada após o "sim" do cliente e nunca duplica.
- **Travas do agente de IA:** valores em R$ só se vierem das ferramentas/dados do restaurante; respostas que repetem a anterior para uma pergunta nova são corrigidas (ou o robô clássico assume).
- Memória por cliente no banco (`WhatsappConversation.agentMemory`: perfil, reserva, pedido, entrega, pagamento, confirmações pendentes) e registro de ações em `WhatsappAgentAction`; ambos sobrevivem a reinícios do worker e a reconexões. Cada restaurante e cada cliente é isolado: as ferramentas nunca recebem tenant, telefone ou conversa do modelo.
- Regras que o **backend** garante (não dependem do prompt): reserva/pedido só é confirmado ao cliente depois que a ferramenta retorna ok; pedido, alteração e cancelamento exigem confirmação do cliente em mensagem posterior; operação executa uma vez (chave de deduplicação); valor máximo do pedido, prazo para alterar/cancelar, limite de pessoas, horário de funcionamento, mesas livres, estoque e zonas de entrega.
- Painel: WhatsApp › **Atendente de IA** (estado, personalidade, instruções, o que pode fazer, limites, registro de ações); "Testar robô" simula o atendente com dados reais sem gravar; em Conversas há o resumo do que o atendente sabe e fez. Verificação com um modelo real: `AGENT_LIVE_API_KEY=... DATABASE_URL=<banco local> node --import tsx apps/api/scripts/agent-live-check.ts`.
- `WHATSAPP_PARALLEL_CHATS` (padrão 4): quantas conversas o gerenciador atende ao mesmo tempo (cada cliente é atendido em ordem).
- `WHATSAPP_AGENT_TURN_BUDGET_MS` (padrão 75000) e `WHATSAPP_AGENT_CALL_TIMEOUT_MS` (padrão 40000): tempo máximo de uma resposta e de cada chamada ao modelo. Os padrões servem para modelos hospedados; só aumente para modelos lentos ou auto-hospedados (estourado o tempo, o robô clássico responde).

### WhatsApp (QR Code) e IA nos restaurantes
- **WhatsApp:** sem variáveis por cliente. A API (e o worker, se existir) inicia o serviço de sessões sozinho (`WHATSAPP_SESSIONS_MODE=auto`); só um processo opera por vez (eleição no banco) e assume se o outro cair ou for reiniciado. O pareamento fica **criptografado no banco** (chave `WHATSAPP_AUTH_ENCRYPTION_KEY`, ou `MFA_ENCRYPTION_KEY`; **não troque a chave** depois de existirem pareamentos, ou será preciso ler o QR de novo). O restaurante só precisa do módulo *WhatsApp* liberado no painel admin e ler o QR em *WhatsApp › Conexão*.
- **IA:** no RM Painel Admin › *Serviços da plataforma*, escolha provedor e modelo, informe a chave e clique em *Testar conexão*. A chave é guardada criptografada e nunca volta ao navegador. Alternativa por ambiente: `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL`, `AI_BASE_URL`. Sem chave válida o sistema exibe "IA não configurada"; só aparece "verificada" após uma chamada real bem-sucedida.
- **Recebimento e envio (como funciona e como provar):**
  - Toda mensagem de cliente é gravada assim que chega — inclusive as que o WhatsApp guardou enquanto a conexão estava fora (tipo `append`) e as de clientes com número privado (LID); a conversa mostra a hora em que o cliente escreveu. O robô só responde mensagens recentes (`WHATSAPP_ANSWER_MAX_AGE_MS`, padrão 30 min); as mais antigas ficam na conversa para a equipe.
  - A resposta do robô é gravada **antes** de ser enviada e só então a mensagem do cliente conta como tratada. Se o envio falhar, a resposta continua na fila e é reenviada com o mesmo id do WhatsApp (nunca duplica); mensagens do cliente que ninguém tratou (queda do processo, erro) são retomadas sozinhas. Cada mensagem enviada mostra seu estado na tela de Conversas: enviando, enviada, entregue, lida ou falhou (com "Tentar de novo"). Mensagem digitada no celular do restaurante entra na conversa e pausa o robô.
  - **Prova de que recebe e responde** (não só "conectado"): `GET /api/v1/health/worker` → `whatsappSessions.sessions` traz, somados e sem identificar ninguém, os sockets abertos (`live`/`connected`), mensagens vistas (`received.notify` ao vivo, `received.append` da fila offline), guardadas (`stored`), respondidas (`answered`/`replies`), não decifradas (`undecryptable`), falhas e fechamentos de conexão, mais `runtime` (Node e versão da biblioteca). `node scripts/verify-worker.mjs <api>` imprime o resumo.
  - **No log do serviço (Render):** `[whatsapp] sessions=N [<id8>:<pedido>/<status>/open|opening/…]` diz o que o gerenciador enxerga e por que um número não conecta; `[whatsapp] tenant … connection closed (code=…)` o motivo de cada queda; `[baileys:<id8>] …` os avisos e erros da biblioteca (falha ao decifrar etc.), sem números nem conteúdo.
  - Variáveis opcionais: `WHATSAPP_ANSWER_MAX_AGE_MS` (idade máxima para o robô responder), `WHATSAPP_SEND_TIMEOUT_MS` (tempo máximo de um envio, padrão 45 s), `WHATSAPP_BATCH_WAIT_MS`, `WHATSAPP_PARALLEL_CHATS`.

## 3. Vercel (dois projetos, mesmo repositório)
| Projeto | Root Directory | Install | Build |
|---|---|---|---|
| web (restaurante) | `apps/web` | `cd ../.. && npm ci` | `cd ../.. && npm run db:generate; npm run build --workspace apps/web` |
| admin (painel master) | `apps/admin` | `cd ../.. && npm ci` | `cd ../.. && npm run build --workspace apps/admin` |
- Variável nos dois: `API_INTERNAL_URL=https://<api-no-render>/api/v1` (o Next faz proxy `/api-proxy/*`).
- Branch de produção `main` (deploy automático); previews apontam para uma API de staging.

## 4. Pós-deploy (checklist)
`GET /api/v1/health` = 200; login no web e no admin; `prisma migrate status` = atualizado; um pedido de teste num restaurante de teste; isolamento entre dois restaurantes; logs do Render sem erros; PWA instalável via HTTPS.

## 5. Rollback
Render e Vercel: *Rollback* para o deploy anterior (código). Banco: as migrations são aditivas, então o código anterior continua compatível; para desfazer dados use o PITR do Neon (restaurar para o horário anotado) ou o dump de `docs/BACKUP.md`.
