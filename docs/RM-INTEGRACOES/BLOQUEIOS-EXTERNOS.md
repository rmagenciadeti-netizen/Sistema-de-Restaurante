# RM Central de Integrações — Bloqueios externos (ação do proprietário/fornecedor)

> Ação autônoma do agente ENCERRA aqui para cada item. Nada abaixo pode ser resolvido com código.

## 0. Banco de homologação (interno — esclarecimento importante)
- **A infraestrutura real do projeto é Neon (PostgreSQL), não Supabase.** A única menção a Supabase no repositório estava no código órfão removido (`src/IntegrationsService.js`), que era código morto de sessão anterior.
- **O que falta do proprietário:** informar uma **string de conexão de homologação/staging** (`DATABASE_URL` de um banco separado, NUNCA o de produção) para que os testes de integração (`RUN_DB_TESTS=1`) e a aplicação da migração rodem contra o ambiente de homologação real.
- Nesta sessão, a validação com banco foi feita em **PostgreSQL efêmero local** (cluster descartável, criado e destruído na hora) — nenhuma linha foi escrita em produção ou homologação.

## 1. iFood (pedidos + catálogo) — aguardando credenciamento
- **O que falta do proprietário:** criar conta em https://developer.ifood.com.br (Portal do Desenvolvedor), obter as credenciais do app de teste ("Meus apps" → clientId/clientSecret) e, quando o restaurante for o lojista, aprovar o acesso do app no Portal do Parceiro. Para catálogo: informar também o **merchantId** da loja (campo já suportado no cadastro de credenciais).
- **O que o sistema já entrega:** adaptador real (status, cancelamento e catálogo) + cadastro de credenciais cifradas em `PUT /integrations/marketplace/ifood/credentials`.
- **Depois das credenciais:** testes em sandbox com pedidos de teste → submissão à homologação iFood → app de produção.
- **Validação em Sandbox (item 7 da ordem):** impossível nesta sessão — não há credenciais. O adaptador está pronto e testado contra a especificação oficial com stubs; a validação real acontece assim que as credenciais forem cadastradas.

## 2. Cielo E-commerce — aguardando afiliação e credenciais
- **O que falta do proprietário:** 1) credenciais de teste do sandbox Cielo (autoatendimento, gratuito) — válidas para cartão/QR Code legado; 2) contratação da API E-commerce (https://www.cielo.com.br/contrate-agora/?modality=API_ECOMMERCE — exige CNPJ; habilitação em até 5 dias úteis, sujeita a análise); 3) credenciais de produção (MerchantId/MerchantKey do EC da API E-commerce).
- **Atenção oficial:** o **provedor "Cielo2" (Pix, integração obrigatória para novos credenciados desde 01/09/2025) ainda NÃO possui ambiente sandbox** — a primeira validação real do Pix Cielo2 precisará de credenciais de produção com valores mínimos (ex.: R$ 0,01–1,00), sob autorização expressa do proprietário, ou aguardar a liberação do sandbox pela Cielo.
- **O que o sistema já entrega:** adaptador PIX/Cielo2 completo (criação do QR Code, consulta autenticada no host oficial de consultas, confirmação idempotente, excesso sinalizado), registro condicional às variáveis `CIELO_MERCHANT_ID/CIELO_MERCHANT_KEY/CIELO_ENVIRONMENT`, testes unitários e de integração com provedor simulado em teste.

## 3. Open Finance / bancos — aguardando participação no Diretório
- **O que falta:** decisão de participação no Open Finance (exige CNPJ, certificados ICP-Brasil e adesão ao Diretório/Open Finance Brasil), definição das instituições prioritárias e assinatura dos acordos. Sem isso, nenhum adaptador bancário real pode ser desenvolvido além de estudos.

## 4. Adquirentes TEF (Stone, Rede, GetNet, PagSeguro...) — aguardando contratos
- **O que falta:** afiliação por estabelecimento + definição do meio de integração presencial (PinPad/POS/SDK Android da LIO etc.) + materiais de certificação. O core TEF do RM já orquestra aprovação validada, NSU único, estorno e conciliação.

## 5. Logística (Primavera Entregas, Help Entregas)
- **O que falta:** documentação oficial localizada e credenciamento. (Na verificação desta sessão, as docs públicas desses operadores não foram localizadas nos portais padrão — necessário contato comercial/desenvolvedor.)

---

**Regra:** cada item acima sai desta lista somente com a evidência anexada (print do portal, e-mail de aprovação ou documento de credenciamento) e registrada em HOMOLOGACOES.md.
