# RM Central de Integrações — Homologações

> Regra do projeto: um provedor só é "homologado" com evidência escrita + teste de comunicação bem-sucedido (no TEF isso já é exigido pelo código). NENHUM fornecedor está homologado. Este documento lista o caminho oficial de homologação de cada um, apurado na documentação oficial.

## Status geral: NENHUMA homologação iniciada (0 de N)

| Fornecedor | Canal | Requisitos oficiais de homologação (apurados) | Estado |
| --- | --- | --- | --- |
| iFood | Pedidos (Order API) | 1) Conta no Portal do Desenvolvedor; 2) app de teste gerado automaticamente no cadastro (credenciais em "Meus apps"); 3) desenvolvimento contra sandbox com pedidos de teste; 4) política de homologação por categoria (PDV etc. — cada categoria desbloqueia módulos); 5) após homologar o app de teste, criar app de produção (Centralizado SaaS ou Distribuído On-premises); 6) para SaaS: solicitar acesso por loja (aba Permissões, por ID/CNPJ) e a loja aprova no Portal do Parceiro; SLA de confirmação de pedido de 8 minutos | Adaptador implementado; homologação não iniciada |
| Cielo | E-commerce (online) | 1) Sandbox gratuito com credenciais de teste (autoatendimento); 2) desenvolvimento/testes no sandbox (cartão crédito/débito, Pix, QR Code, tokenização habilitados por padrão; boleto/e-wallets/SOP/Velocity/antifraude exigem Atendimento Cielo); 3) contratação da API E-commerce (sem mensalidade; habilitação em até 5 dias úteis sujeita a aprovação cadastral); 4) credenciais de produção (MerchantId/MerchantKey) por EC; 5) habilitações adicionais em produção via Atendimento E-commerce | Documentação verificada; credenciais sandbox não solicitadas (depende do proprietário — ver BLOQUEIOS-EXTERNOS) |
| Stone / Rede / GetNet / PagBank / Mercado Pago | TEF/online | Cada adquirente exige afiliação (EC), SDK/API própria e certificação de homologação (PinPad/POS para presencial) | Não iniciado |
| Sicredi, Sicoob, Itaú, Bradesco, BB, Caixa, Santander, Inter, Nubank | Open Finance / cobrança | Participação no Diretório Open Finance (Brasil), certificados ICP-Brasil (produção e sandbox), aprovação de app, contratos por instituição; APIs de "pagamento iniciado" e conciliação variam por instituição | Não iniciado |
| Primavera Entregas / Help Entregas | Logística | Documentação/contrato direto com operador | Não iniciado (docs ainda não localizadas/verificadas) |

## Evidência exigida para marcar "HOMOLOGADO" (padrão do projeto)

1. Teste de comunicação real bem-sucedido contra o ambiente do fornecedor (registro com data/hora e resposta).
2. E-mail/portal do fornecedor aprovando a homologação (anexo referenciado aqui).
3. No TEF: `TefProviderConfig.integrationStatus = HOMOLOGATED` só é possível após teste ok + evidência escrita, por administrador (já reforçado em código).
