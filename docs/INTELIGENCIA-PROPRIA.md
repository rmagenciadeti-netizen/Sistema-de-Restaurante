# Inteligência própria do RM Vendedor IA

O RM Vendedor IA é o mesmo módulo (`apps/api/src/lib/whatsapp-agent/`). O que mudou é **onde o modelo roda**: somente em infraestrutura controlada pelo RM.

## Arquitetura

| Camada | Onde está | Função |
|---|---|---|
| Conversa e raciocínio | `whatsapp-agent/agent.ts`, `prompt.ts` | Planeja, chama ferramentas, confere o resultado |
| Memória | `whatsapp-agent/memory.ts` | Perfil, carrinho, entrega, pagamento, pendências |
| Ferramentas | `whatsapp-agent/tools/` | Dados reais e operações autorizadas |
| Segurança | `whatsapp-agent/safety.ts` | Bloqueia operações e valores não confirmados |
| Controle | `ai/gateway.ts` | Liga/desliga, limites, disjuntor, consumo |
| Inferência | `ai-provider.ts`, `ai/inference-host.ts` | Fala apenas com servidor do RM |
| Reserva | `whatsapp-agent/local.ts` | Atendente local quando o modelo não responde |

`inference-host.ts` aceita localhost, rede privada, nome de serviço interno ou host listado em `RM_AI_ALLOWED_HOSTS` (https). Endereços de OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek etc. são recusados no painel, no ambiente e no próprio adaptador. Redirecionamentos são rejeitados.

Uma configuração antiga de provedor externo deixa de ser usada automaticamente.

## Modelo

Referência para teste: **Qwen3-4B-Instruct, GGUF Q4_K_M** (licença Apache 2.0, cerca de 2,5 GB), servido pelo `llama-server` do llama.cpp (licença MIT). Trocar de modelo é só mudar `AI_MODEL` e o arquivo carregado.

```
llama-server -m Qwen3-4B-Q4_K_M.gguf --jinja --reasoning off -c 16384 -np 1 --alias qwen3-4b --host 0.0.0.0 --port 8080 --api-key <chave>
```

A porta nunca deve ficar aberta para a internet. Configure em RM Painel Admin › Serviços da plataforma e use **Testar conexão**.

## Infraestrutura

O Render não oferece GPU na tabela de planos consultada (30/12/2026) e o plano `starter` atual tem 0,5 CPU e 512 MB: **não executa o modelo**. É necessário um servidor próprio de inferência.

Medições em CPU antiga (Intel i7-2600, 4 núcleos, sem GPU), que **não serve para produção**:

- leitura do prompt: cerca de 11 tokens/s;
- geração: cerca de 4,5 tokens/s;
- o atendente envia vários milhares de tokens de regras e ferramentas, então a primeira resposta leva minutos.

Para atendimento em tempo de WhatsApp, a expectativa é precisar de GPU (modelos de 4B a 8B com 8 a 16 GB de VRAM). Isso é uma estimativa: meça no servidor escolhido antes de ligar para clientes.

## Homologação

```
AGENT_LIVE_BASE_URL=http://127.0.0.1:8080/v1 AGENT_LIVE_MODEL=qwen3-4b DATABASE_URL=<banco local> \
node --import tsx apps/api/scripts/agent-live-check.ts
```

O script cria um restaurante descartável em banco local, roda conversas reais com o modelo e confere o banco. Nada é enviado ao WhatsApp. Nunca aponte para produção.

## Referências estudadas

- llama.cpp, chamada de ferramentas: https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md
- Qwen: https://qwenlm.github.io/ e https://huggingface.co/Qwen
- Planos de computação do Render: https://render.com/docs/compute-plans

## O que ainda não foi feito

- Servidor de inferência de produção.
- Homologação completa aprovada com o modelo real.
- Ferramentas novas para Financeiro, Bancário, Fiscal, Cozinha e Marketing.
- Recuperação semântica (embeddings) na base de conhecimento.
- Conjunto de avaliação de qualidade, fine-tuning e painel de qualidade.
