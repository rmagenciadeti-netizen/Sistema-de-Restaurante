# RM Inteligente 8.1: homologação

Situação: **implementado e testado em banco isolado; venda completa pelo WhatsApp real PENDENTE.**
Complementa `RM_INTELIGENTE_8_0_HOMOLOGACAO.md`.

## Confirmação do cliente cria o pedido

O pedido já era criado sem ação do funcionário. Foram corrigidas estas falhas:

| Antes | Agora |
|---|---|
| A chave contra duplicidade mudava a cada mensagem: uma queda entre gravar o pedido e salvar a conversa podia gerar um segundo pedido | A chave é do resumo apresentado: um resumo gera no máximo um pedido |
| "Pode fechar" e "Pode mandar" em resposta ao resumo não criavam o pedido | As sete formas do escopo criam |
| "Pode tirar a cebola" e "ok, mas troca a bebida" eram lidos como confirmação | Só confirma se a mensagem inteira for uma confirmação |
| O "sim" para "quer que eu adicione a Coca?" podia fechar o pedido anterior | O "sim" responde à última pergunta |
| "Confirmo" repetido depois do pedido não era reconhecido | Responde com o número do pedido já criado |

Carrinho ou preço alterado depois do resumo exige novo resumo. Confirmar o pedido não registra pagamento.
Se a loja desligou o aceite automático, o pedido é criado e aguarda o aceite; o cliente é avisado disso.

## Mensagens que não puderam ser lidas

Em 22/12/2026 havia 5 falhas do tipo "sem sessão de criptografia", todas até as 22:59 (horário local). Às 23:20 o total continuava
em 5, e uma mensagem nova tinha sido recebida e respondida.

Com o contador novo (commit `2267d7e`, 23:40), as 8 falhas daquela reconexão foram classificadas: **todas escritas pelo próprio aparelho
da loja e vindas da fila de reconexão; nenhuma de cliente.** As 5 anteriores têm o mesmo padrão, mas o contador da época não
registrava a origem.

O motivo de faltar a sessão de criptografia com o aparelho da loja não foi comprovado. Foram corrigidos dois riscos encontrados no
código, sem prova de que foram eles:

- gravações da mesma chave podiam terminar fora de ordem, deixando a mais antiga salva;
- o encerramento do serviço não esperava as chaves terminarem de ser gravadas.

Além disso, uma mensagem ilegível que não for reentregue em 45 segundos fica registrada na conversa, e o cliente recebe o pedido
para enviar de novo. Se passou de 30 minutos, só fica registrada. Se o conteúdo chegar depois, ele é atendido.
A saúde do worker separa as falhas em ao vivo, da fila e do próprio aparelho.

## Mensagens recebidas e não respondidas

Às 23:38 o worker contava 2 mensagens de cliente aceitas e nenhuma respondida. O motivo não foi comprovado. Um caso previsto no
sistema: quando alguém digita pelo celular da loja, o robô se cala naquela conversa pelo tempo de atendimento humano (120 minutos
por padrão). A saúde do worker passa a contar cada silêncio pelo motivo (`no_reply_handoff_active`, `no_reply_bot_disabled`...).

## Suíte da API na máquina local (Windows)

Última rodada: 996 testes, 988 aprovados, 5 reprovados e 3 pulados. As falhas vêm de três arquivos, fora do que foi alterado:

- `env.test.ts`: o Windows nega a criação de link simbólico;
- `registries` e `stock-intelligence`: intermitentes. O registro recém-criado fica até 3 ms à frente do relógio do Node nesta máquina
  (299 de 300 amostras), e o relatório "até agora" não o inclui. Na rodada anterior, os dois passaram.

`migration-backup` e `schema-migrations` não rodam nesta máquina. O resultado de todos deve ser conferido no GitHub Actions, em Linux.

## Evidências

| Critério | Resultado | Evidência |
|---|---|---|
| Confirmação, repetição, queda e mudança após o resumo | APROVADO em teste de integração | `whatsapp-order-confirmation` |
| Mensagem ilegível registrada e recuperada | APROVADO em teste automatizado | `whatsapp-order-confirmation`, `whatsapp-transport` |
| Venda completa pelo WhatsApp real | PENDENTE | Exige um celular de cliente |
| Pedido real visível no painel | PENDENTE | Depende do item anterior |
| NFC-e na SEFAZ | NÃO TESTADO | Exige certificado e credenciais |
| NF-e automática | NÃO IMPLEMENTADO | Falta o endereço completo do cliente no cadastro |
| Pizza meio a meio; alerta de chamar garçom | NÃO TESTADO | |
