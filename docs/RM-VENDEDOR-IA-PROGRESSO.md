# RM Vendedor IA + RM Garçom Inteligente + Central Global de Atendimento e Alertas — Progresso (verdadeiro)

> Documento do ESCOPO MESTRE (Vendedor IA / Garçom Inteligente / Central Global). Última atualização: 21/12/2026. Nada aqui é declarado sem evidência no repositório; "homologado" não ocorre nesta lista porque não há evidência junto a fornecedor. Banco de produção é Neon (ver PROGRESSO das integrações); nada foi executado contra produção nesta rodada.

## Estado geral — o que já está IMPLEMENTADO (código no repositório, mapeado seção a seção do escopo)

| Seção do escopo | Estado | Evidência (arquivos) |
| --- | --- | --- |
| §0 Regra "uma IA só" | Cumprida | O atendente de IA existente (`apps/api/src/lib/whatsapp-agent/`) foi EVOLUÍDO; nenhum provedor novo; nenhum robô paralelo |
| §2 Configuração do Vendedor IA | Implementada | `lib/settings.ts` (`whatsappAgentSection`), tela Integrações › WhatsApp (`apps/web/app/whatsapp/page.tsx`); capacidades desligadas REMOVEM as ferramentas do modelo (`tools/index.ts`) |
| §3 Conversa natural e contextual | Implementada | `prompt.ts` (saudação por horário, mudança de assunto, várias intenções, linguagem livre), `agent.ts` (correções, anti-repetição, anti-invenção), `prompt-messages.test.ts` |
| §4 Catálogo real | Implementada | `tools/menu.ts` `search_menu`/`loadAgentMenu`: mesmas regras de visibilidade da loja (ativo, não localOnly/isComponent, horário de categoria, preço por unidade, promoções, estoque, grupos de adicionais) |
| §7 Personalização por produto | **Concluída na rodada 2** | Flags por produto (`allowIngredientRemoval`/`allowIngredientSubstitution` + migration aditiva), motor de validação `lib/personalization.ts`, ferramentas do agente com `removeIngredients`/`substituteIngredients`, UI no cadastro de produto; nota canônica chega à cozinha via `OrderItem.notes` |
| §6 Autonomia para vender e alterar | Implementada | `update_order_draft`, `place_order`, `modify_order`, `cancel_order` (`tools/orders.ts`, `lib/order-edit.ts`), sempre validados pelo motor |
| §7 Carrinho persistente | Implementada | `memory.ts`: rascunho por conversa em `WhatsappConversation.agentMemory`, sobrevive a reinício do worker, TTL 6 h, dedupe/idempotência em `agent.ts` |
| §8 Clientes/VIP/fidelidade | Completada nesta rodada | `tools/loyalty.ts` + `lib/crm.ts`: VIP calculado pela MESMA regra determinística do CRM (nunca pela afirmação do cliente) |
| §9 Cashback | Implementada | `get_loyalty_summary` (saldo real, mínimo, validade, aniversário) e `redeem_loyalty_points` (cupom real de uso único pelo motor da loja) |
| §10 Cupons | Completada nesta rodada | `evaluateCoupon` (`tools/menu.ts`) reutiliza `couponProblem`/`computeDiscount` do motor; desconto REAL no resumo ANTES da confirmação; recusa explicada por motivo |
| §11 Entrega/retirada/zona/taxa | Implementada | `quoteDraft`: zona por bairro, taxa, grátis acima do mínimo, pedido mínimo; bairros não reconhecidos pedem confirmação |
| §12 Pagamentos | Implementada | Métodos reais (`paymentMethodConfig`), troco; escolha NÃO é pagamento confirmado |
| §13 Resumo e confirmação explícita | Implementada | Protocolo de dois passos (`tools/confirm.ts`): snapshot + resumo oficial; executa só em mensagem POSTERIOR citando as palavras do cliente |
| §14 Pedido no fluxo oficial | Implementada | `placeStoreOrder` (o mesmo da loja): motor `createOrder`, aceite, cozinha, comandas, entrega; idempotência por `clientRequestId`; auditoria |
| §15/§16 Garçom Inteligente | Implementado (parte QR) | Cardápio QR + pedidos por mesa (`/m/<token>`, `routes/public.ts`, `routes/tables.ts`), chamada de garçom/conta (`routes/table-requests.ts`), aceite/refusa de pedidos retidos |
| §17 Chamar atendente (WhatsApp) | Implementada | `request_human_handoff` + `WhatsappConversation.handoff` + notificação; IA fica muda enquanto o humano responde (`handoffUntil`) |
| §18 Central Global em TODAS as telas | Implementada | `components/alert-center.tsx` no shell autenticado (`components/app-shell.tsx`); `GET /alerts/feed` (`routes/alerts.ts`): garçom, pedidos aguardando aceite, atendente humano, falha de impressão; seções respeitam permissão |
| §19 Arquitetura dos alertas | Implementada (polling otimizado; SSE/Realtime é evolução opcional) | Feed único indexado, cursor `serverTime`, pendências SEMPRE voltam (recuperação), pausa com aba oculta e catch-up, dedupe por id, autorização server-side |
| §20 Quatro sons | Implementada | `apps/web/lib/alert-sounds.ts`: padrões WebAudio distintos, volume/ligar-desligar por evento, "Testar", repetição de urgências, desbloqueio de áudio honesto |
| §21 Impressão | Integrada (existente) | Fila `PrintJob` por setor, agente físico, retentativa; som de impressão só com status PRINTED |
| §22 Atualizações automáticas | Implementada (existente) | `order-effects` → outbox `order_*` com templates editáveis |
| §23 Memória/sessão | Implementada | `memory.ts`: perfil, fatos, reserva, pedido, entrega, pagamento, pendências, resumo; poda por idade; nada sensível |
| §24 Transferência IA↔humano | Implementada | `handoff`/`handoffUntil`, painel de conversas, retorno com `returnMessage` e continuação sem reiniciar |
| §25 RM Central de Comando | Integrado | `routes/command-center.ts` + alertas de parceiro; a Central não é requisito para os avisos globais |
| §26 Permissões/multiempresa | Validada | Seções do feed e ferramentas checam acesso; isolamento por `tenantId`/`unitId` coberto em testes |

## RODADA 2 (esta sessão) — §7 PERSONALIZAÇÃO AVANÇADA POR PRODUTO CONCLUÍDA

| Item | Arquivos | Observações |
| --- | --- | --- |
| Controles por produto (migration aditiva) | `packages/db/prisma/schema.prisma`, `packages/db/prisma/migrations/20261222030000_product_personalization_flags/migration.sql` | Duas colunas novas em `Product`: `allowIngredientRemoval` e `allowIngredientSubstitution` (BOOLEAN NOT NULL DEFAULT false — produtos antigos intocados; reversível com DROP COLUMN). **Aplicada e confirmada no banco EFÊMERO (73/73 migrations); NÃO aplicada no Supabase de produção — ver bloqueios** |
| Motor de validação das mudanças de ingrediente | `apps/api/src/lib/personalization.ts` (+ `personalization.test.ts`, 5 testes) | `planIngredientChanges`: remove/substitui SÓ quando o produto permite, valida contra a RECEITA registrada (nome acento/caixa-insensível), substituto validado no catálogo de ingredientes do tenant, conflito retirar+substituir do mesmo ingrediente recusado, idempotente em repetições; produz notas canônicas ("Sem Cebola", "Trocar Cheddar por Brie") — `mergeNotes` preserva a observação livre do cliente |
| Ferramentas do Vendedor IA (§7/§14) | `apps/api/src/lib/whatsapp-agent/tools/menu.ts`, `tools/orders.ts` | `search_menu` expõe `removableIngredients`/`substitutableIngredients` (só quando o produto permite); `update_order_draft`/`modify_order` aceitam `removeIngredients` e `substituteIngredients` por item; cada mudança vira nota canônica no item — que já chega à cozinha/impressão via `OrderItem.notes` (ticket.ts). Resumo oficial de `place_order` agora mostra a observação de cada linha (§13) |
| UI administrativa (§7/§18) | `apps/web/app/products/page.tsx`, `apps/web/lib/types-ops.ts`, API `lib/product-models-fields.ts` | Dois checkboxes no formulário do produto ("Permitir retirar/substituir ingredientes da receita — Vendedor IA"), salvos pelo mesmo PATCH oficial (zod estendido); honrado por todas as rotas que usam `productSchema` |
| Testes de integração (§19) | `whatsapp-agent.integration.test.ts` (subteste 16) | Fluxo completo: PATCH oficial liga as flags → cliente pede "sem cebola" → `search_menu` mostra o que pode retirar → nota canônica no rascunho → no resumo oficial → no `OrderItem.notes` persistido; sem a flag a ferramenta recusa honestamente; substituto inexistente é recusado; troca válida aplicada |
| **Resultados reais desta rodada** | `apps/api/run-ephemeral-tests.cmd` | `tsc --noEmit`: **0 erros**; etapa 1 (personalization 5 + prompt 7 + cupom 2 + alertas feed 3 subtestes): **EXIT=0**; etapa 2 (suíte completa do agente, 16 cenários): **17/17, EXIT=0** — todas as execuções reais, desanexadas, banco efêmero |

## RODADA 1 (sessão anterior) — CUPOM REAL NO CARRINHO + VIP REAL + TESTES

| Item | Arquivos | Observações |
| --- | --- | --- |
| Cupom validado e exibido ANTES da confirmação (§10/§13) | `apps/api/src/lib/whatsapp-agent/tools/menu.ts`, `tools/orders.ts` | `quoteDraft` valida o cupom com as MESMAS funções do motor (`couponProblem`/`computeDiscount`): o rascunho traz `discount`, `coupon`, `couponProblem` e `total` COM desconto; mínimos de zona/entrega e entrega grátis comparam contra subtotal − desconto, exatamente como `placeStoreOrder` cobra; o resumo oficial de `place_order` inclui "Cupom X: −R$ …" e avisa quando o cupom NÃO foi aplicado |
| Cupom recusado não fica no carrinho (§10/§29) | `tools/menu.ts` (`update_order_draft`) | Cupom inválido é explicado com o motivo real e REMOVIDO do rascunho (o motor recusaria criar o pedido com ele); recusas: inexistente/inativo, ainda não começou, vencido, esgotado, mínimo; `couponCode: ""` remove o cupom ("esquece o cupom" funciona) |
| VIP real (§8) | `tools/loyalty.ts` | `get_loyalty_summary` calcula o segmento com a mesma regra determinística do CRM (`classifyCustomer` + média dos compradores via consulta agrupada) e devolve `segment`/`segmentLabel`/`vip`; cliente que só DIZ ser VIP continua não sendo |
| Teste unitário novo (§30) | `apps/api/src/lib/whatsapp-agent/tools/coupon.test.ts` | Mensagens de recusa de cupom honestas e específicas; todos os segmentos do CRM com rótulo amigável; o rótulo VIP não promete benefício não configurado |
| Teste de integração novo: cupom no agente (§30-B/C/D) | `apps/api/src/routes/whatsapp-agent.integration.test.ts` (subtestes 14 e 15) | Cupom válido: desconto no rascunho, no resumo oficial e no pedido CRIADO (discount 4,24 / total 38,16 / vínculo do cupom); cupom vencido: explicado e não gravado; pedido não existe antes do "sim"; remoção de cupom; VIP: Rui VIP pelos dados (5 pedidos contra a média do tenant), Lara (sem compras) nunca VIP |
| Teste de integração novo: feed global (§30-F/H) | `apps/api/src/routes/alerts.integration.test.ts` | Chamada de garçom, pedido aguardando aceite, atendente humano e falha de impressão no MESMO feed; resolução sai do feed e os demais permanecem; cursor `since` não reproduz impressão antiga e entrega a nova; isolamento entre empresas e escopo por unidade |
| **Resultados reais desta rodada** | `apps/api/run-ephemeral-tests.cmd` (banco efêmero PostgreSQL 19 na :5433, database `rm`, 72/72 migrations; nenhum dado real tocado) | `tsc --noEmit` da API completa: **0 erros**; unitários prompt-mensagens + cupom: **9/9**; feed de alertas: **3/3** subtestes; suíte completa do agente (`whatsapp-agent.integration.test.ts`, 16 testes): **16/16** — `EXIT=0` em todos os comandos. Execuções desanexadas via `Invoke-CimMethod Win32_Process Create` (o terminal desta sessão ceifa processos longos); nenhum teste cancelado contado como aprovado |

## PENDENTE (próximos passos técnicos reais)

- **Supabase de produção (§17) — BLOQUEADO por credencial (tentativa realizada nesta sessão, interrompida no passo correto)**: a execução foi autorizada pelo titular, mas a configuração oficial não existe nesta máquina — verificado por varredura somente-leitura: **nenhum `.env`** na raiz/`apps`/`packages` (apenas `.env.example`), **nenhum CLI configurado** (Render/Supabase/Vercel), **nenhuma credencial** nos arquivos de notas do titular (apenas chaves de e-mail/SMTP de outros projetos). O `DATABASE_DIRECT_URL` vive nos painéis Render/Supabase, acessíveis só ao titular. **Nada foi simulado.** Procedimento pronto para execução autorizada: `run-db-deploy-production.cmd` (na raiz) — cria `packages/db/.env.production` com a linha `DATABASE_DIRECT_URL=...` (fora do Git) e o script roda `prisma migrate deploy` + `apps/api/verify-production-personalization.mjs`, que imprime apenas fatos seguros (migration aplicada/finalizada em `_prisma_migrations`, as duas colunas com default `false`, contagem de produtos — sem nunca exibir a URL). A migration é aditiva; conferir PITR antes (DEPLOY.md §1.2).
- **§7 na loja virtual**: expor as flags/ingredientes removíveis no catálogo da loja (`store-catalog.ts`) e chips no `product-sheet` — o motor de validação (`lib/personalization.ts`) já está pronto para reuso.
- **§12 Conversa por mesa/comanda no agente**: o atendente hoje conduz entrega/retirada; pedidos de mesa são atendidos pelo fluxo QR existente. Integrar mesa/comanda na conversa (identificação segura) é evolução pendente.
- **§13 Push em tempo real (SSE/WebSocket)**: o feed usa polling otimizado a cada 10 s com cursor e catch-up (fallback é requisito do próprio escopo); o push reduz latência. Sem serviço pago.
- **§20 Sons por setor/dispositivo**: hoje a preferência é por dispositivo (localStorage); "setores autorizados" exigiria config por estabelecimento + sessão.
- **§20 Homologação por QR (Fase 14)**: conectar WhatsApp real de teste e validar o ciclo completo — requer um aparelho/número real e ambiente controlado (ação externa mínima do titular, exatamente a leitura do QR).

## Regras que seguem valendo

- Nada é criado na produção sem autorização explícita; migrations incrementais apenas quando necessárias (nenhuma nesta rodada — as mudanças usam colunas/consultas existentes).
- Nenhum serviço de IA pago adicional; nenhum provedor novo; nada substituído.
- "Homologado" só com evidência do fornecedor; impressão "concluída" só com confirmação real do serviço.

