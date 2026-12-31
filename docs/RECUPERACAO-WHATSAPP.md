# Recuperação do WhatsApp / RM Vendedor IA

Comprovação apenas local (testes automatizados com PostgreSQL). Nenhum envio real por WhatsApp foi feito.

## Defeitos, causas e correções

| Defeito | Causa | Correção |
|---|---|---|
| Mesmo cliente com números diferentes (556692036329 x 5566992036329) | O nono dígito não era acrescentado | Forma única com o nono dígito; envio tenta também a forma antiga (`whatsapp-auto.ts`, `whatsapp-sessions.ts`) |
| `bad-request` exibido como causa desconhecida | Código com hífen não era classificado | Categoria própria; conversa já existente é usada antes de consultar o número (`delivery-errors.ts`) |
| `UNKNOWN_TEMPLATE` / texto livre recusado na Cloud API | Todo envio oficial ia como template | Mensagem com texto vai como `text`; QR conectado nunca é desviado para a Cloud API |
| Demora no envio e na resposta | Ciclo de 2 s, espera de 1 s, atraso padrão de 2 s e digitação de até 4 s | Fila acordada na hora; espera de 500 ms; atraso contado desde a chegada |
| Envio duplicado possível | Laço e botão "Enviar" liam a mesma fila ao mesmo tempo | Uma passagem por vez |
| Aviso de pedido repetido | Sem chave única | `order:{id}:{etapa}` |
| Faltavam avisos | Não existiam | Confirmado, entregue, novo pedido ao estabelecimento, troca e cancelamento ao entregador |
| Quantidades | Trecho sem produto e quantidade dita junto do sabor eram ignorados | `whatsapp-agent/local.ts` |
| Relatório mostrava sucesso sem envio | A tela informava apenas "na fila" | Resultado real e motivo da falha; agendamento respeita os destinatários escolhidos |

## Segunda rodada

- Aniversários e campanhas usavam telefone e cidade do **cliente** como se fossem da empresa. Agora `{{telefone}}`, `{{cidade}}` e `{{endereco}}` vêm do cadastro do estabelecimento; o que não está cadastrado fica vazio.
- Painel de monitoramento em WhatsApp → Conexão: worker, últimas mensagens, fila, falhas e motivos, tempo de geração da resposta, conexões e quedas. O histórico de quedas começa a partir desta versão.

## Validação local da segunda rodada

- API: 1147 de 1154 aprovados, 4 pulados, 3 falhas na suíte completa (backup de migração sem conexão momentânea com o PostgreSQL local, o teste de migrações que o reexecuta e o agregador). O backup passou 12/12 rodado sozinho.
- Web: 201 de 201. TypeScript, builds de API, web e admin, print-agent e checagem de migrações: aprovados.
- `npm audit`: sem vulnerabilidades após atualizar `ws` e `node-forge`.
- Lint da web: 44 erros em 3 arquivos que não foram alterados neste trabalho. O CI vai parar nesse passo até serem tratados.

## Roteiro de homologação real (sessão já conectada, sem novo QR Code)

1. De um celular autorizado, enviar "oi" e medir o tempo até a resposta.
2. Pedir "três pastéis de carne" (ou produtos do cardápio real) e confirmar.
3. Conferir o pedido no painel e na cozinha e o aviso no número do restaurante.
4. Mudar o status até a entrega, com um entregador de teste, conferindo cada aviso.
5. Enviar o teste de aniversário e um relatório para um número autorizado.
6. Conferir o bloco Monitoramento: sem alertas e sem falhas.

## Conversa real de 30/12/2026 (atendente local)

Regressão em `whatsapp-real-conversation.integration.test.ts`.

- Sabores e tamanhos diferentes viram itens separados; vários comandos na mesma frase são todos executados; consulta do carrinho por linguagem natural; pedido de ajuda chama uma pessoa.
- Cancelamento: entregue não cancela; saiu para entrega só com a gerência e motivo; a maquininha não cancela pedido que já saiu.
- A origem do cancelamento do pedido #4 em produção está no histórico (AuditLog, ações `ORDER_STATUS_CHANGED` e `ORDER_CANCELLED_BY_MARKETPLACE`); não havia rotina automática de cancelamento no código.
- Caminho com IA: apenas instruções novas no prompt, sem homologação com modelo real.
- Não reproduzido: bloqueio por pedido mínimo (R$ 25 com mínimo de R$ 20 é aceito no teste).

## Evidências de produção (consulta somente leitura, 30/12/2026)

- Pedido #4: cancelado às 22:39:04 (horário de MT) pela rota de status do painel, por um usuário com perfil ADMIN, com a entrega em `PICKED_UP`. Os registros não dizem se foi clique intencional. Desde o `c71d3529` o painel pede o motivo.
- Pedido mínimo: o bairro Gnoato exige R$ 20,00 em produtos; o carrinho tinha R$ 15,00 (R$ 25,00 com a taxa). A regra estava certa; a mensagem agora explica.
- Atendimento com IA: **nunca esteve ativo**. Não há provedor configurado, não há consentimento de IA externa no restaurante e não há uso registrado nos últimos 7 dias. Quem atende é o atendente local.
- A arquitetura de IA já existe (`whatsapp-agent/agent.ts`, ferramentas, memória, verificação de valores, atendente humano); falta ligar e homologar.

## Para ligar a IA

1. Administrador da plataforma: configurar provedor, modelo e chave de IA.
2. Restaurante: aceitar o uso de IA externa nas configurações de IA.
3. Homologar com o simulador do WhatsApp e depois com um número autorizado.

## Configuração necessária
Em WhatsApp, informar o número que recebe o aviso de novo pedido.

## Pendente
- Testes reais de conexão, envio, recebimento, reconexão e tempo de resposta.
- Painel de monitoramento (item 13 do pedido) não foi alterado.
- Na API oficial da Meta, iniciar conversa fora de 24 h exige template aprovado.
- Restaurantes que já salvaram as configurações mantêm o atraso e a simulação de digitação escolhidos.
