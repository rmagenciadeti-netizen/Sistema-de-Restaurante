# RM Restaurant Evolution 2027 — Auditoria JIMI e Visão Computacional

Auditoria feita em 02/01/2027 sobre a árvore local do repositório (`apps/`, `packages/`, `docs/`), sem inventar integração nem painel com dados fictícios.

## Robô JIMI (Etapa 4 do escopo)

**Resultado: EXTERNO — não integrado, bloqueado por informação e hardware do fabricante.**

Evidência da busca no código:
- Nenhuma referência a `jimi` em `apps/` e `packages/` (código, schema Prisma, variáveis de ambiente ou testes). As únicas menções estão em documentos de planejamento (`docs/EVOLUTION-2027/`).
- Não há SDK, cliente HTTP, protocolo, fila de comandos, modelo de dispositivo/robô nem endpoint de status/comando.
- Não foram criados endpoints ou telas "JIMI": sem protocolo oficial e sem equipamento não é possível validar comandos, autenticação, formato de resposta ou efeitos reais.

O que o fabricante precisa fornecer para liberar a implementação (checklist do escopo):
1. Modelo exato, versão de firmware e tipo de instalação (salão, cozinha ou recepção).
2. Documentação oficial da API/SDK ou protocolo de rede (REST, WebSocket, MQTT, serial/TCP), autenticação e limites.
3. Lista de comandos/eventos suportados (status, chamada/entrega, cancelamento, atualização de mapa ou destino) e códigos de erro.
4. Endereço de homologação e política de atualização; contato técnico do fabricante.
5. Se houver SDK proprietário, licença, arquivo e credenciais de teste.

Quando esses itens existirem, a integração deve seguir o padrão das conexões externas do RM AI Core: credenciais cifradas, endpoint validado contra alvos internos/metadados, timeout, monitoramento, auditoria sem segredos e comando crítico com confirmação explícita e teste em bancada.

## Visão Computacional (item 4.2 da Etapa 4)

**Resultado: EXTERNO/LACUNA — não implementado; requer câmera/equipamento e modelo com suporte a imagens.**

Evidência da busca:
- Não há rota de upload/captura de imagem para análise, registro de câmera no Prisma nem streaming RTSP/WebRTC no backend ou nas telas.
- O provedor de modelo configurado no RM AI Core é texto via endpoint compatível com OpenAI (`apps/api/src/lib/ai-provider.ts`); não há chamada multimodal com `image_url` nem modelo de visão homologado no ambiente.
- Não existem política de consentimento/retensão de imagens, armazenamento com expurgo nem fluxo de revisão humana — pré-requisitos de privacidade para uso em cozinha/salão.

Para implementar com segurança serão necessários: câmeras/IP e credenciais do estabelecimento; modelo de visão compatível (local com GPU ou provedor autorizado); política de LGPD/consentimento e retenção; endpoints de captura processada (nunca expondo câmera diretamente), confiança mínima e revisão humana antes de qualquer ação (ex.: acionar alerta de EPI ou desperdício). Sem isso, o sistema não apresenta resultado de visão computacional como se existisse.

## Comando por Voz (item 4.3) — complemento

Implementado no navegador em `apps/web/components/ai/ai-common.tsx`: ditado por `SpeechRecognition`/`webkitSpeechRecognition` (pt-BR) nos campos de pergunta do assistente central, suporte e Modo Professor, e leitura da resposta por `speechSynthesis`. O envio continua passando pelas mesmas rotas autenticadas e permissões existentes; nenhuma ação crítica é executada por voz sem confirmação explícita. Navegadores sem suporte à API de fala não exibem o botão.
