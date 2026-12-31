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

## Configuração necessária
Em WhatsApp, informar o número que recebe o aviso de novo pedido.

## Pendente
- Testes reais de conexão, envio, recebimento, reconexão e tempo de resposta.
- Painel de monitoramento (item 13 do pedido) não foi alterado.
- Na API oficial da Meta, iniciar conversa fora de 24 h exige template aprovado.
- Restaurantes que já salvaram as configurações mantêm o atraso e a simulação de digitação escolhidos.
