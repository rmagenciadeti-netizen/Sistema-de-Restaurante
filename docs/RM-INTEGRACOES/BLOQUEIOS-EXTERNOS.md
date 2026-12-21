# RM Central de Integrações — Bloqueios externos (ação do proprietário/fornecedor)

> Ação autônoma do agente ENCERRA aqui para cada item. Nada abaixo pode ser resolvido com código.

## 1. iFood (pedidos) — aguardando credenciamento
- **O que falta do proprietário:** criar conta em https://developer.ifood.com.br (Portal do Desenvolvedor), obter as credenciais do app de teste ("Meus apps" → clientId/clientSecret) e, quando o restaurante for o lojista, aprovar o acesso do app no Portal do Parceiro.
- **O que o sistema já entrega:** adaptador real (status/cancelamento) + cadastro de credenciais cifradas em `PUT /integrations/marketplace/ifood/credentials`.
- **Depois das credenciais:** testes em sandbox com pedidos de teste → submissão à homologação iFood → app de produção.

## 2. Cielo E-commerce — aguardando afiliação e sandbox
- **O que falta do proprietário:** 1) cadastro no sandbox Cielo (autoatendimento, gratuito) para obter MerchantId/MerchantKey de teste; 2) contratação da API E-commerce (https://www.cielo.com.br/contrate-agora/?modality=API_ECOMMERCE — requer CNPJ e dados empresariais; aprovação cadastral da Cielo; sem mensalidade); 3) EC Cielo da API E-commerce para credenciais de produção.
- **Notas oficiais:** habilitação em até 5 dias úteis (sujeita a análise); funcionalidades extras (Boleto, E-wallets, SOP, Velocity, Antifraude) exigem Atendimento Cielo; até 12 parcelas por padrão (24 mediante análise); novo provedor Pix `Cielo2` para integrações desde 01/09/2025 — a implementação do adaptador Pix deve seguir a doc atualizada.

## 3. Open Finance / bancos — aguardando participação no Diretório
- **O que falta:** decisão de participação no Open Finance (exige CNPJ, certificados ICP-Brasil e adesão ao Diretório/Open Finance Brasil), definição das instituições prioritárias e assinatura dos acordos. Sem isso, nenhum adaptador bancário real pode ser desenvolvido além de estudos.

## 4. Adquirentes TEF (Stone, Rede, GetNet, PagSeguro...) — aguardando contratos
- **O que falta:** afiliação por estabelecimento + definição do meio de integração presencial (PinPad/POS/SDK Android da LIO etc.) + materiais de certificação. O core TEF do RM já orquestra aprovação validada, NSU único, estorno e conciliação.

## 5. Logística (Primavera Entregas, Help Entregas)
- **O que falta:** documentação oficial localizada e credenciamento. (Na verificação desta sessão, as docs públicas desses operadores não foram localizadas nos portais padrão — necessário contato comercial/desenvolvedor.)

## 6. Ambiente de testes com banco (interno, não é fornecedor)
- Testes de integração (`RUN_DB_TESTS=1`) exigem PostgreSQL/Neon acessível (CI já provê). Pendência operacional local: definir `DATABASE_URL` de testes na máquina do desenvolvedor.

---

**Regra:** cada item acima sai desta lista somente com a evidência anexada (print do portal, e-mail de aprovação ou documento de credenciamento) e registrada em HOMOLOGACOES.md.
