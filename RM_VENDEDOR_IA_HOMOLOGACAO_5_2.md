# RM Vendedor IA 5.2: homologação

Situação: **corrigido e testado em banco isolado; homologação pelo WhatsApp real PENDENTE.**
Substitui as conclusões dos documentos 4.0, 5.0 e 5.1, que se apoiavam em leitura de código.

## Causa da resposta "não entendi direito" para "Quero pastel"

Reproduzida em PostgreSQL local com as 73 migrações, pelo mesmo caminho das mensagens reais (`processInbound`).

- Com pastéis no catálogo, o sistema já listava os produtos.
- **Sem produto correspondente, ou com o catálogo vazio**, o atendente local não tratava o pedido e o entregava ao robô clássico,
  que respondia "Puxa, não entendi direito". Na terceira vez seguida, o robô clássico chama um atendente.
- O texto é idêntico ao da conversa relatada. Qual dos dois casos ocorreu no estabelecimento real **não foi verificado**: depende de
  consultar o catálogo dele.

Nos testes locais não há provedor de IA, então quem responde é o atendente local. O estado do provedor em produção não foi verificado.

## Correções

| Antes | Agora |
|---|---|
| Produto inexistente: "não entendi" | "Não temos X", com as categorias reais |
| Catálogo vazio: "não entendi" | Informa que não há produtos cadastrados |
| "Refrigerante" não achava "Coca-Cola Lata" | Termo genérico encontra as marcas cadastradas |
| Pedir outra coisa com uma lista aberta repetia a lista | O novo pedido é atendido |
| Vários itens na mesma mensagem não eram separados | Cada item é atendido, com sua quantidade |
| Tipo de produto inexistente com sabor igual ("pizza de frango") | Oferecido como alternativa, sem ir ao carrinho |

## Evidências

| Critério | Resultado | Evidência |
|---|---|---|
| Intenção, busca, sinônimos e erros de digitação | APROVADO em teste de integração | `whatsapp-product-request`, `whatsapp-universal-catalog` |
| Contexto, carrinho e quantidades | APROVADO em teste de integração | `whatsapp-product-request`, `whatsapp-local-seller` |
| Remoção de ingrediente permitida | APROVADO em teste de integração | `whatsapp-local-seller` |
| Entrega, taxa, cupom, troco e pagamento escolhido | APROVADO em teste de integração | `whatsapp-local-seller` |
| Cashback e estoque zerado | APROVADO em teste de integração | `whatsapp-universal-catalog` |
| Pedido gravado após confirmação | APROVADO em teste de integração | Pedido #1, R$ 22,00, no banco isolado |
| Isolamento entre estabelecimentos e mensagem duplicada | APROVADO em teste de integração | `whatsapp-local-seller`, `whatsapp-universal-catalog` |
| Suíte do WhatsApp | APROVADO | 180 de 180, sem testes pulados |
| Conversa pelo WhatsApp real com esta versão | PENDENTE | Exige mensagens de um celular |
| Pedido real visível no painel | PENDENTE | Depende do item anterior |
| Pizza meio a meio | NÃO TESTADO | |
| Alerta de chamar garçom no painel | NÃO TESTADO | |

CI e deploy: consultar a execução do GitHub Actions do commit e o campo `commit` de `/api/v1/health/worker`.

## Roteiro no WhatsApp real

Usar outro número e um estabelecimento com produtos ativos. O pedido vai para a cozinha: cancelar depois do teste.

1. "Olá"
2. "Quero pastel": deve listar os produtos reais ou dizer que não tem
3. Escolher um item da lista
4. "Quero um refrigerante"
5. "Quanto ficou?"
6. "Retirada", depois "pix", depois "pode fechar"
7. Conferir o resumo e responder "sim"
8. Conferir no painel o número, os itens e o total
