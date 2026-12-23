# RM Inteligente 8.0: homologação

Situação: **implementado e testado em banco isolado; conversa pelo WhatsApp real com esta versão PENDENTE.**

Os testes de integração usam PostgreSQL local e o mesmo caminho das mensagens reais (`processInbound`), sem provedor de IA:
quem responde é o atendente local. Nenhum deles passa pelo WhatsApp.

## O que mudou

- Aba **O que o vendedor pode fazer**, em WhatsApp: liga e desliga cada operação, com "Selecionar todas" e "Desmarcar todas".
  As permissões são verificadas no servidor, no momento da ação.
- Catálogos grandes: listas numeradas, com "mais" para continuar e filtro por texto.
- Produto sem preço é mostrado, mas não entra no carrinho.
- Bairro parecido é confirmado com o cliente antes de cobrar a taxa.
- Bairro não cadastrado: não é aceito, a menos que o dono ligue a entrega grátis para esses casos.
- Formas de pagamento numeradas, somente as ativas, com conferência do troco.
- Cliente já cadastrado é reconhecido mesmo sem o código do país no telefone, e o endereço salvo é oferecido.
- NFC-e automática opcional para pedidos do vendedor, somente depois do pagamento confirmado. Vem desligada.
- A saúde do worker passa a informar o motivo das mensagens que não puderam ser descriptografadas.

## Evidências

| Critério | Resultado | Evidência |
|---|---|---|
| Permissões bloqueiam a operação no servidor | APROVADO em teste de integração | `whatsapp-capabilities`, 1 e 2 |
| Catálogo com mais de 1.200 itens e fora do ramo de alimentação | APROVADO em teste de integração | `whatsapp-capabilities`, 3 |
| Bairro, taxa e endereço salvo | APROVADO em teste de integração | `whatsapp-capabilities`, 4 |
| Pagamentos e troco | APROVADO em teste de integração | `whatsapp-capabilities`, 5 |
| NFC-e independente do pedido | APROVADO com provedor fiscal simulado | `whatsapp-capabilities`, 6 |
| Emissão de NFC-e na SEFAZ | NÃO TESTADO | Exige certificado e credenciais do estabelecimento |
| NF-e automática | NÃO IMPLEMENTADO | O cadastro do cliente não guarda o endereço completo exigido |
| Conversa e pedido pelo WhatsApp real | PENDENTE | Exige mensagens de outro celular |
| Pedido real visível no painel | PENDENTE | Depende do item anterior |

## Suíte da API na máquina local (Windows)

986 testes: 982 aprovados, 1 reprovado e 3 pulados.

- Reprovado: `env.test.ts`. O Windows negou a criação de um link simbólico (`EPERM`).
- Fora da rodada: `migration-backup` e `schema-migrations`. O primeiro ficou parado nesta máquina, e o segundo o executa por dentro.

O resultado desses três arquivos deve ser conferido no GitHub Actions, que roda em Linux.

## Ponto em aberto no WhatsApp real

Em 22/12/2026, às 22:36 (horário local), a sessão estava conectada, mas o worker contava 4 mensagens que não puderam ser
descriptografadas desde o último início, contra 2 aceitas. Uma mensagem assim não recebe resposta, a menos que o WhatsApp a reenvie.
A causa não foi identificada; o contador novo separa os motivos.

## Roteiro no WhatsApp real

Usar outro número. O pedido vai para a cozinha: cancelar depois do teste.

1. "Olá", depois "quero pastel" (ou outro produto da loja)
2. Escolher pelo número da lista
3. "Entrega", com rua, número e bairro
4. Escolher o pagamento pelo número
5. "Pode fechar", conferir o resumo e responder "sim"
6. Conferir no painel o número, os itens, a taxa e o total
