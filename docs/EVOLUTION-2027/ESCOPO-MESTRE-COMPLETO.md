# RM Restaurant Evolution 2027 — Escopo mestre completo

## Fontes e preservação

Consolidação do comando definitivo desta execução, do documento fornecido `ESCOPO MESTRE EVOLUCAO.docx`, do texto `Pasted notes.md`, das decisões preservadas em `IDEIAS-15.md`, `AGENTES.md`, `INTEGRACOES.md`, `HOMOLOGACAO.md`, `CHECKLIST-PRODUCAO.md` e do histórico Git. Os documentos anteriores continuam no repositório; os requisitos abaixo são cumulativos, não substituem nem autorizam eliminar funcionalidades anteriores. Resultados e commits citados nas fontes antigas são históricos, não comprovam homologação da árvore atual.

## 1. Recuperação e integridade do Git

Identificar repositório, branch atual, HEAD, origin/main e estado completo do Git. Examinar status, log, reflog, stashes, branches locais/remotas, worktrees, commits anteriores, órfãos/inacessíveis, referências de recuperação e arquivos modificados, removidos ou não rastreados. Investigar alterações anteriores ao reset; examinar commits de resgate/evolução; comparar conteúdo recuperável com a árvore atual; identificar funcionalidades, documentos e alterações desaparecidos; integrar somente diferenças válidas sem substituir correções posteriores.

Não executar reset destrutivo, clean destrutivo, force push; não sobrescrever alterações existentes, descartar arquivos não rastreados, substituir código funcional por versões antigas ou apagar branches, stashes ou commits de recuperação. Definir estratégia segura antes de operação potencialmente destrutiva. Preservar contas QA preexistentes, dados de clientes e permissões dos arquivos; não apagar registros de QA sem autorização. Investigar endpoints de diagnóstico sem expor informações internas.

## 2. Recuperação do escopo e auditoria

Pesquisar todas as conversas/decisões disponíveis, comandos mestres anteriores, redesign, referências visuais/screenshots, Word/PDF fornecidos, docs/EVOLUTION-2027, inventário, plano técnico, pendências externas, documentações de módulos, commits, histórico, código e requisitos complementares. Consolidar versões sem perder requisitos. A presença de tela ou botão não comprova implementação.

Auditar frontend Restaurant, Admin, API, backend, Supabase, Prisma, workers, integrações, serviços internos, autenticação/permissões, IA, PDV, delivery, financeiro, fiscal, CRM, marketing, relatórios e aplicações externas. Classificar funcionalidades: implementada e funcional; parcial; interface sem funcionamento real; backend sem interface; integração incompleta; não implementada; duplicada; erro/regressão. Manter matriz escopo versus implementação com evidência e lacunas.

## 3. RM AI Core

Integrar Ollama e modelos locais, incluindo Qwen conforme compatibilidade. Arquitetura de agentes especializados, provisão automática, memória isolada por estabelecimento, orquestração inteligente, cooperação entre módulos, inteligência empresarial, automação de processos, assistente centralizado, diagnóstico/recomendações e execução de tarefas autorizadas. Desenvolvedor autônomo com permissões controladas. Não expor configurações técnicas de Ollama ao usuário final; evitar dependência desnecessária de APIs pagas. Não duplicar RM Assistente, RM Inteligente ou RM Vendedor IA: unificar responsabilidades na arquitetura existente, preservando as funções operacionais.

Preservar os papéis previstos em AGENTES.md e as 15 propostas de IDEIAS-15.md: simulador de negócios, visão computacional, voz, previsão de movimento, compras autônomas, escala inteligente, desenvolvedor autônomo, gêmeo digital, marketplace de fornecedores, qualidade inteligente e conselho empresarial, além das propostas já cobertas parcialmente. Cada proposta continua requisito; título de agente ou recomendação textual não equivale a execução do recurso. Gestão de modelos/servidores pertence ao administrador autorizado.

## 4. RM Admin 2.0, catálogo e planos

Reorganizar integralmente o painel: gestão centralizada de módulos, funcionalidades por plano, quatro planos existentes, módulos/preços/recursos, publicação/despublicação, provisionamento, permissões, estabelecimentos, usuários, integrações, monitoramento, logs, auditoria, configurações globais, agentes e disponibilidade de serviços. Organizar ramificações, configurações e integrações de todos os módulos.

Catálogo: cadastro, edição, módulo principal, submódulos, dependsOn, estados de implementação/homologação/comercialização, arquivados, em desenvolvimento, disponíveis, clientes por módulo, suspensão/reativação, histórico e auditoria. Estados consistentes com arquitetura existente. Não comercializar módulo não implementado/arquivado como funcional. Validar GET /commercial/modules/:id/clients e autorização. Impedir dependências inexistentes/circulares, submódulo sem principal, publicação sem homologação obrigatória e remoção acidental de permissões.

Planos: editar nome, descrição, preços, periodicidade, módulos, submódulos, limites, recursos; organizar funcionalidades por categoria, visualizar alterações antes da publicação, salvar rascunho, publicar/despublicar e consultar histórico. Submódulos respeitam módulo principal. Publicação valida existência, implementação, homologação, dependências, campos obrigatórios, preços e integridade. Histórico inclui antes/depois, responsável, data, horário e operação. Preservar SAAS_PLAN_PUBLISHED e SAAS_PLAN_UNPUBLISHED. Seed não apaga módulos nem substitui alterações comerciais do administrador. Publicação precisa refletir no site real.

## 5. RM PDV 3.0

Novo PDV Black Gold Premium + Food Market; preservar interfaces anteriores selecionáveis e acrescentar interface RM. Preservar Interface básica, RM Robô IA e PDV Moderno Black Gold, com seleção em Administração > Empresa > PDV. Operação rápida, preto/dourado, robô RM no cabeçalho, logo personalizado e nome fantasia do estabelecimento.

Produtos, categorias, adicionais, personalizações, combos, pizzas meio a meio, pré-venda, balanças, impressão, tickets, retirada, entrega, pagamentos, controle financeiro/fiscal, status, estoque, WhatsApp, cardápio digital, loja virtual e maquininha. Validar seleção, personalização, persistência, isolamento, logotipo, produtos, categorias, adicionais, combos, pré-venda, balança, impressoras, caixa, pagamentos, descontos, cancelamentos, estornos, sangria, suprimento, fechamento e relatórios. Compartilhar catálogo, estoque, preços e disponibilidade com outros canais. Integrar vendas com estoque, financeiro, produção, pedidos, fiscal e relatórios; impedir divergência indevida de preços entre canais.

## 6. RM Vendedor IA 2.0 e WhatsApp

Evoluir o vendedor existente, sem paralelo, utilizando conexão QR atual. Atendimento automático, saudação, intenção, catálogo completo, busca, produtos/preços/adicionais/combos/pizzas/quantidades, retirada/entrega, endereços/regiões/zonas/taxas/disponibilidade, confirmação e criação real de pedidos, permissões, histórico, recuperação de contexto, notificações de status, confirmação de pagamento, estoque, PDV e fiscal autorizado.

Respeitar configuração do que o vendedor pode fazer. Idempotência e prevenção de pedidos duplicados. Validar catálogo vazio, produtos indisponíveis, erros de integração, pedidos incompletos. Mensagens: recebido, aceito, preparação, pronto para retirada, saiu para entrega, entregue, cancelado quando aplicável. Preservar infraestrutura QR, outbox, retentativas e reconexão; não adicionar API de IA desnecessária. Manter localização atual do vendedor e corrigir conexões sem deslocamento artificial.

## 7. RM Entregador e RM Delivery

Portal exclusivo por link individual enviado pelo WhatsApp, identificação/autorização do entregador, aceite com permissão obrigatória de localização, GPS ativo e coordenadas válidas, transmissão ao servidor, rastreamento, link seguro ao cliente, alertas de movimento/status, perda de GPS, auditoria/histórico e integração com pedidos/delivery. Bloquear aceite sem validações obrigatórias. Validar expiração dos links, autorização, proteção contra acesso indevido, localização inválida, reconexão e encerramento. Cliente acompanha situação/localização sem exposição desnecessária de dados pessoais.

Delivery centraliza entregas, zonas/regiões, taxas, entregadores, rotas, rastreamento, pedidos, retirada, distribuição, marketplaces e gestão operacional. Não confundir atribuição de entregador com rastreamento validado.

## 8. RM Cozinha / KDS

Produção, filas, etapas de preparo, tempo, priorização, impressão, comunicação PDV/delivery, alertas, desempenho, monitoramento e impressão de produção. Dados operacionais reais, sem filas fictícias.

## 9. RM Bancário e RM Financeiro

Separar módulos mantendo integração. Bancário: integrações PJ, APIs, Open Finance, extratos, PIX, boletos, DDA, credenciais/certificados, Inter Empresas, Inter PF, Sicredi, PicPay, Credsol e demais instituições previstas. Confirmar operações suportadas por instituição; não anunciar API PF inexistente. Tela de credenciais com experiência consistente com marketplaces; upload A1 PFX/P12, armazenamento cifrado e senha protegida.

Financeiro: contas a pagar/receber, conciliação, fluxo de caixa, relatórios, recebimentos, indicadores, caixa, PIX/cartão/dinheiro/boletos, bancos, estornos e auditoria. Valores consistentes entre pedidos, caixa, financeiro e banco. Impedir contabilização duplicada de pagamento. Homologação bancária não pode ser substituída por simulação.

## 10. RM Fiscal

NF-e, NFC-e, SEFAZ, certificado A1, upload PFX/P12 e senha, CSC/ID CSC, QR Code 2.0/3.0, configuração por estabelecimento, emissão somente após pagamento confirmado e autorização, histórico, cancelamento, inutilização, auditoria, ambientes homologação/produção, retornos e rejeições. Armazenamento seguro e proteção de dados fiscais. Validar regras autorizadas e impedir emissão indevida.

## 11. RM Marketing Inteligente / CRM 360

Cadastro/histórico de clientes, segmentação, campanhas WhatsApp, aniversariantes, mensagens individuais com substituição automática do nome, fidelização, cupons, promoções, recuperação de clientes, comportamento, indicadores, automação e pedidos/vendas. Agendamentos, métricas, relatórios, controle de envio, prevenção de duplicidade, autorização e resultados. Preservar serviços e outbox existentes.

## 12. RM Central / Ecossistema e catálogo multicanal

Link virtual, loja virtual, cardápio digital, integrações, agentes, automações, inteligência empresarial, multiloja e visão centralizada. Validar endereço próprio/móvel, identidade visual, logo/nome fantasia, categorias, produtos/preços/adicionais, carrinho, checkout, endereço, entrega/retirada, pagamentos, confirmação e histórico.

Fonte confiável única de catálogo: nome, descrição, imagens, categorias, preços, adicionais, combos, disponibilidade, estoque, publicação por canal, variações, pesáveis e pré-venda. Canais PDV/cardápio/loja/WhatsApp/marketplaces/maquininhas. Desativação/indisponibilidade propagada conforme regras. Movimentos auditáveis, sem baixa duplicada, negativo indevido ou divergência entre canais.

## 13. Integrações e equipamentos

iFood, Keeta, Rappi, 99Food, WhatsApp Business, maquininhas, balanças, impressoras, Jimi e demais parceiros existentes. Verificar autenticação/credenciais/webhooks, pedidos/status/produtos/preços/disponibilidade/cancelamentos, falhas/retentativas/logs/reconexão/sincronização. Distinguir implementado de credenciado/homologado.

Balanças: identificar modelos, protocolos, SDK/API, conectividade local/rede, autenticação, firmware/documentação; peso/estabilidade/tara, unidades, preço por peso, produtos/PDV, desconexão e precisão. Código de barras não equivale a protocolo serial/TCP/USB homologado.

Jimi: identificar fabricante/modelo exato, SDK/API/documentação compatíveis, comandos, comunicação, estados/retorno, segurança e integração com pedidos/produção. Desenvolver somente com documentação compatível; não declarar integrado sem comunicação real. Falta de documentação/equipamento exige bloqueio técnico explícito.

## 14. Arquitetura, navegação e design

Grupos principais RM Delivery, RM Cozinha/KDS, RM Bancário, RM Financeiro, RM Integrações e RM Central. Recursos RM primeiro em cada grupo; corrigir rotas, permissões, dependências/navegação; sem duplicações. Preservar módulos úteis, unificar repetidos e retirar somente substituição comprovada.

Black Gold Premium, preto/dourado, profissional, componentes consistentes, responsivo, identidade própria, sem telas genéricas/dados fictícios/nome fixo de estabelecimento. Nome fantasia e logo personalizado em PDV, recibo, fiscal conforme regras, cupom, cardápio, link e loja. Preservar interfaces específicas e elementos úteis; usar referências visuais fornecidas como critérios, sem inventar que foram recuperadas quando indisponíveis.

## 15. Integração, banco e segurança

Integrações obrigatórias: PDV↔estoque/financeiro/fiscal/cozinha/delivery; WhatsApp↔pedidos; vendedor↔catálogo/estoque; delivery↔entregadores↔rastreamento; CRM↔clientes; marketing↔WhatsApp; bancário↔financeiro; Admin↔módulos; agentes↔módulos autorizados. Isolamento por estabelecimento e autorização em todos os dados.

Preservar Supabase produção, não migrar para Neon. Auditar Prisma/migrations, evitar duplicadas, idempotência apropriada, dados existentes/relacionamentos. Não operar destrutivamente na produção. Cookies HttpOnly/Secure/SameSite, CSP/clickjacking/CORS restritivo, autenticação/rate limiting, validação de entradas, autorização backend, SQL injection/uploads/segredos/logs/webhooks/sessões/auditoria. Diagnóstico/health sem versões/hashes/banco/detalhes sensíveis desnecessários. Testar isolamento financeiro/produtos/pedidos/permissões.

Infraestrutura preservada: Vercel web/admin/site, Render API, Supabase banco; validar variáveis, conexão, migrations/ordem/schema, health, domínio/SSL, webhooks/workers/jobs/agendamentos/logs/reconexão/backup/recuperação. Não ativar automaticamente integração dependente de aprovação externa, nem executar deploy sem autorização específica.

## 16. Homologação e conclusão

Validar rotas/APIs/banco/auth/permissões/integrações/pedidos/pagamentos/estoque/fiscal/delivery/rastreamento/WhatsApp/agentes/responsividade/build/typecheck/testes. Suíte completa API em banco isolado, integração, multi-tenant, Web/Admin/Site, builds/tipagem de todas as apps, regressões, segurança e fluxos completos. Não simular sucesso externo.

Cenários A–I: WhatsApp→pedido→preparo→entrega; cardápio→pagamento→painel/produção; PDV→pagamento→estoque/financeiro; entregador→GPS→aceite→rastreamento→conclusão; Admin→plano/submódulo→publicação/site; suspensão de módulo sem perda de dados; estoque→disponibilidade multicanal; pedido pago→fiscal autorizado→documento; integração indisponível→falha/retentativa sem duplicidade.

Documentos mínimos desta ordem: ESCOPO-MESTRE-COMPLETO.md, INVENTARIO.md, PLANO-TECNICO.md, MATRIZ-IMPLEMENTACAO.md, MODULOS-E-INTEGRACOES.md, PENDENCIAS-EXTERNAS.md, HISTORICO-RESGATE-GIT.md e HOMOLOGACAO-FINAL.md. Preservar documentos anteriores de segurança/produção/homologação/integrações como referências cumulativas.

Executar recuperação, incorporação de requisitos, correções, implementação, integração, testes/regressões, documentação, revisão Git e commits organizados. Não parar no relatório, não perguntar sobre cada módulo; continuar trabalho seguro apesar de bloqueios externos. Revisar diffs/não rastreados/segredos; commits por área; preservar histórico; não sobrescrever remoto nem publicar alterações sem validação.

Conclusão somente com escopo recuperado, requisitos mapeados, funções possíveis implementadas, existentes preservadas, módulos integrados, testes aplicáveis aprovados, documentos atualizados, bloqueios externos identificados, Git consistente e nenhuma alteração válida perdida. Relatório final: recuperação, faltantes, implementação/correções novas, preservação, pendências, testes/builds, arquivos, commits, push/sincronização/deploy, riscos e aprovações necessárias. Nunca afirmar pronto para produção com bloqueador crítico.
