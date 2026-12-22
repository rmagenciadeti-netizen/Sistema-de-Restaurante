# RM Central de Integrações — Bloqueios externos (ação do proprietário/fornecedor)

> Ação autônoma do agente ENCERRA aqui para cada item. Nada abaixo pode ser resolvido com código.

## 0. Banco de produção e de homologação (atualizado em 21/12/2026)
- **O banco oficial do RM Restaurant é o Supabase (PostgreSQL)** — a API e o worker na Render usam o pooler do Supabase (`DATABASE_URL`) e as migrations usam a conexão direta (`DATABASE_DIRECT_URL`, `preDeployCommand`); o backup noturno usa a conexão direta (`.github/workflows/db-backup.yml`). A API e o worker recusam `DATABASE_URL` apontando para `neon.tech` (`env-check.ts` — fail-fast, sem fallback). O registro antigo de que a infraestrutura era Neon permanece apenas como apuração histórica (ver PROGRESSO.md § BANCOS DE DADOS).
- **O que falta do proprietário:** gerir as strings de conexão no painel da Render/Supabase (nunca no repositório) e, para homologação, informar uma **string de conexão de staging separada** (`DATABASE_URL` de um banco distinto, NUNCA o de produção) para que os testes de integração (`RUN_DB_TESTS=1`) e a aplicação de migrações rodem no ambiente de homologação.
- Nas sessões, a validação com banco foi feita em **PostgreSQL efêmero local** (cluster descartável, criado e destruído na hora) — nenhuma linha foi escrita em produção ou homologação.

## 0c. Banco de dados local para validação de migrações (atualizado — rodada 10, 21/12/2026)
- A migração `20261222010000_keeta_rename` (correção QITA → KEETA) é **data-only** e opera sobre colunas que já existem (`provider` em `MarketplaceProviderConfig` e `PartnerSetup`). Na rodada 10, a cadeia completa — **72/72 migrations, incluindo `20261222010000_keeta_rename` e `20261222020000_partner_sync_runs`** — foi aplicada com sucesso em **PostgreSQL efêmero local** (cluster descartável UTF-8).
- **O que falta do proprietário:** aplicar `npm run db:deploy` (ou `prisma migrate deploy`) no Supabase de produção — em produção isso acontece sozinho pelo `preDeployCommand` da Render (conexão DIRETA). Verificação pós-aplicação: `node --import tsx scripts/keeta-migration-status.mjs` (com a `DATABASE_URL` do Supabase) — backup automático antes de alterações e conferência qita/keeta. O SQL é idempotente no primeiro uso e preserva todos os cadastros existentes (renomeia `qita` → `keeta`; em conflito real com uma linha `keeta` já deliberada, a duplicata antiga é descartada sem merge cego dos segredos lacrados por provedor).

## 0b. Documentação oficial inacessível no portal (fornecedores — temporário)
- **iFood — Webhooks**: as páginas oficiais de webhook retornaram **403 (bloqueio de CDN do portal)** em todas as tentativas desta sessão. Sem o mecanismo oficial de validação (assinatura/segredo) em mãos, o webhook NÃO foi implementado (nada é aceito sem validação comprovada). O **polling agendado** (implementado, rodada 4) é o mecanismo oficial ativo; o webhook entra quando a documentação estiver acessível.
- **Cielo — Tokenização de cartões**: a página oficial de tokenização retornou **404/inacessível** nesta sessão. O cartão permanece recusado pelo adaptador até a spec oficial ser consultada.

## 1. iFood (pedidos + catálogo) — aguardando credenciamento
- **O que falta do proprietário:** criar conta em https://developer.ifood.com.br (Portal do Desenvolvedor), obter as credenciais do app de teste ("Meus apps" → clientId/clientSecret) e, quando o restaurante for o lojista, aprovar o acesso do app no Portal do Parceiro. Para catálogo e polling: informar também o **merchantId** da loja (campo já suportado no cadastro de credenciais).
- **O que o sistema já entrega:** adaptador real (status, cancelamento, catálogo e **polling agendado pelo worker** com lease, backoff e histórico) + cadastro de credenciais cifradas.
- **Depois das credenciais:** o worker passa a pollar sozinho; validação em sandbox com pedidos de teste → homologação iFood → app de produção.

## 1b. KEETA — fluxo de credenciamento (adaptador implementado, homologação depende do fornecedor)
- **Verificação oficial (21/12/2026):** a KEETA (grupo Meituan) é **marketplace**, não hub — o catálogo antigo carregava o nome errado ("QITA") e foi corrigido pela migração `20261222010000_keeta_rename`. A API oficial é a **Keeta Open Delivery API** (`https://api-docs.mykeeta.com/apis/opendelivery`, spec OpenAPI v1.0.7 arquivada em `docs/RM-INTEGRACOES/vendor/keeta-opendelivery-1.0.7.json`, servidor `https://open.mykeeta.com/api/open/opendelivery`), com autenticação de merchant, polling, webhook e Order API.
- **O que o sistema já entrega (rodada 9):** adaptador completo da spec — OAuth com assinatura, polling com acknowledgment, webhooks oficiais implementados por nós (`/inbound/keeta/newEvent`, `/inbound/keeta/authorization`), confirmação/pronto/cancelamento, descriptografia `batchDecrypt` dos dados pessoais e merchant fulfill quando a entrega é própria.
- **O que falta do proprietário/fornecedor:** concluir o fluxo oficial de credenciamento — Developer Signup em https://developers.mykeeta.com/ (retorno em até 5 dias úteis) → NDA → conta de desenvolvedor + loja de teste → desenvolvimento → SIT → registro de marca → UAT. Sem as credenciais nada é chamado (o adaptador recusa-se a contactar a Keeta sem clientId/clientSecret/merchantId).
- **Verificação pós-aplicação da migração:** `node --import tsx scripts/keeta-migration-status.mjs` (com a DATABASE_URL) — backup automático antes de alterações e conferência qita/keeta.

## 1c. RAPPI — programa de partners (adaptador implementado, credenciamento externo)
- **Documentação oficial verificada (21/12/2026):** portal dev-portal.rappi.com/pt (referência arquivada em `docs/RM-INTEGRACOES/vendor/rappi-orders-reference.md`). API de restaurantes com OAuth próprio (`x-authorization`), polling de pedidos, aceite por `take`, pronto para retirada e webhooks assinados.
- **O que o sistema já entrega (rodada 9):** adaptador completo do contrato publicado — polling + aceite + pronto + webhooks NEW_ORDER/ORDER_EVENT_CANCEL com validação HMAC oficial + mapeamento por `sku`.
- **O que falta do proprietário/fornecedor:** credenciamento no programa de partners (contato inicial exigido pelo portal; o credenciamento concede client_id/client_secret e sandbox), registro dos webhooks por integração (`POST /clients/{clientId}/webhooks`) e confirmação do nome exato do header de assinatura (a documentação pública descreve o formato `t=…,sign=…` sem nomear o header; a homologação do portal valida as duas direções).
- **Limite documentado declarado:** não existe endpoint público para cancelamento pós-aceite (o `reject` cobre só a entrada); cancelamentos de pedidos aceitos seguem pelo TAM no portal de integradores — o adaptador registra isso nos logs e NÃO finge o cancelamento.

## 2. Cielo E-commerce — aguardando afiliação e credenciais
- **O que falta do proprietário:** 1) credenciais de teste do sandbox Cielo (autoatendimento, gratuito) — válidas para cartão/QR Code legado; 2) contratação da API E-commerce (https://www.cielo.com.br/contrate-agora/?modality=API_ECOMMERCE — exige CNPJ; habilitação em até 5 dias úteis, sujeita a análise); 3) credenciais de produção (MerchantId/MerchantKey do EC da API E-commerce).
- **Atenção oficial:** o **provedor "Cielo2" (Pix, integração obrigatória para novos credenciados desde 01/09/2025) ainda NÃO possui ambiente sandbox** — a primeira validação real do Pix Cielo2 precisará de credenciais de produção com valores mínimos, sob autorização expressa do proprietário, ou aguardar a liberação do sandbox pela Cielo.
- **O que o sistema já entrega:** adaptador PIX/Cielo2 completo (criação do QR Code, consulta autenticada no host oficial de consultas, confirmação idempotente, excesso sinalizado) + rota de sync + testes.

## 3. Open Finance / bancos — padrão 100% PJ (rodada 19, 22/12/2026)
- **Padrão definido:** todas as 14 instituições do catálogo único estão em modalidade **PJ** ("Aguardando credenciais PJ"), exceto o **Nubank** — indisponível por limitação oficial (sem API bancária PJ pública documentada). Nenhuma API PF é usada como PJ; o Inter do catálogo é o **Inter Empresas** (a identificação Inter PF fica preservada à parte). Detalhe por instituição (portal oficial, serviços PJ documentados, requisito e bloqueio): `docs/RM-INTEGRACOES/BANCOS-PJ.md` e `docs/RM-CONEXAO-BANCARIA/CATALOGO-LOGOTIPOS.md`.
- **O que falta do proprietário/instituição:** 1) conta bancária PJ com CNPJ e adesão ao portal de desenvolvedores (empresas) de cada instituição prioritária; 2) credenciais empresariais (client id/secret ou Client ID/Access Token) e **certificado digital ICP-Brasil A1** quando exigido; 3) aprovação/liberação da instituição para produção e, quando aplicável, participação no Diretório Open Finance Brasil; 4) definição das instituições prioritárias e assinatura dos acordos.
- **O que o sistema já entrega:** catálogo único em PJ com estado real e serviços oficiais por instituição, painel de homologação PJ na tela, cadastro contábil de contas, importação OFX/CSV, conciliação, DDA e fluxo de Open Finance. **Nenhum adaptador bancário é chamado sem credenciais PJ** e nenhuma instituição é exibida como homologada.
- **Nubank:** limitação oficial da instituição — não há API bancária PJ pública a implementar; a conta PJ continua cadastrável manualmente (contábil/OFX/CSV) sem ser apresentada como conexão automática.

## 4. Adquirentes TEF (Stone, Rede, GetNet, PagSeguro...) — aguardando contratos
- **O que falta:** afiliação por estabelecimento + definição do meio de integração presencial (PinPad/POS/SDK Android da LIO etc.) + materiais de certificação. O core TEF do RM já orquestra aprovação validada, NSU único, estorno e conciliação.

## 5. Logística (Primavera Entregas, Help Entregas)
- **O que falta:** documentação oficial localizada e credenciamento. (Na verificação desta sessão, as docs públicas desses operadores não foram localizadas nos portais padrão — necessário contato comercial/desenvolvedor.)

---

**Regra:** cada item acima sai desta lista somente com a evidência anexada (print do portal, e-mail de aprovação ou documento de credenciamento) e registrada em HOMOLOGACOES.md.
