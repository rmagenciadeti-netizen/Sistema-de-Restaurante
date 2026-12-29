# RM Conexão Bancária — Credenciamento individualizado por banco (28/12/2026)

Este documento descreve o formulário de credenciais de cada instituição do RM Bancário: onde configurar, o que
cada banco exige, quais campos existem por serviço e o que ainda depende de liberação externa.

## Como usar no app

1. Abra **RM Bancário** (`/banking`). Em **Homologação PJ**, cada banco que tem API PJ mostra dois botões:
   **Configurar** (abre o formulário em Homologação) e **Gerenciar credenciais / API** (abre em Produção).
   A ação rápida **Gerenciar Credenciais / API** leva à Central de gerenciamento.
2. No painel **Credenciamento bancário por instituição**, escolha a instituição, o ambiente
   (Homologação/Produção) e o serviço. Os campos são os daquela instituição e daquele serviço, agrupados em
   Identificação e credenciamento, Aplicativo e permissões, Certificado digital, Conta e convênio, Endpoints e Webhook.
3. **Salvar credenciais** sela os valores no servidor. Segredos nunca voltam para a tela (campos de senha têm o botão
   **Mostrar/Ocultar** temporário); a API devolve apenas as chaves configuradas, o que falta, os metadados dos
   arquivos enviados e o resultado do último teste.
4. **Certificado digital A1** é enviado como arquivo: o campo abre o seletor do computador (`.pfx`/`.p12` até 512 KB),
   não há mais caixa de texto em base64. Informe a **Senha do certificado** (ela pode já estar salva) e selecione o
   arquivo; o servidor valida extensão, tamanho, estrutura PKCS#12 real, senha, chave privada x certificado, validade,
   titular, CNPJ e ICP-Brasil, e mostra "Certificado válido até dd/mm/aaaa". **Substituir** exige confirmação
   (não sobrescreve sem ação explícita) e **Remover** apaga o arquivo do ambiente.
5. **Testar conexão real** faz uma chamada autenticada de verdade: OAuth2 (`tokenUrl` com `client_id`/`client_secret`,
   certificado A1/basic quando aplicável) ou Bearer/`x-seller-token` (`apiUrl` + `probePath`). O certificado do arquivo
   só é convertido para base64 em memória na hora da chamada (mTLS). Só marca "Teste aceito pela instituição" com essa
   evidência; qualquer alteração de credencial, senha ou arquivo invalida o teste anterior.
6. **Limpar credenciais** remove o ambiente selecionado e os arquivos enviados (auditado, sem registrar valores).

Regra de segurança: os valores são selados com `secret-box` (`sealWith`/`openWith`) por empresa (`tenantId`), separados
por instituição, serviço e ambiente; URLs de produção exigem HTTPS. O arquivo original do certificado fica selado
(`sealBufferWith`/`openBufferWith`, AES-256-GCM) em `BankCredentialFile`, por empresa/instituição/serviço/ambiente/campo;
nunca em pasta pública, nunca em log, auditoria ou resposta da API, e nunca duplicado em texto nas credenciais.

Classificação dos campos usada no catálogo: arquivos (upload, `type: 'file'` — certificado A1), senhas e segredos
(`type: 'password'` com `secret: true` — Client Secret, senha do certificado, access tokens, API/Application/App keys),
identificadores e códigos (texto) e endpoints/configurações (URLs e parâmetros).

Renovação: o servidor lê a validade do certificado no envio e mostra os dias restantes; certificado vencido ou sem
e-CNPJ é recusado. Ao renovar o certificado, use **Substituir arquivo** com o novo `.pfx/.p12` e repita o teste real.

## Campos por instituição

Todas as instituições OAuth2 abaixo exigem `clientId`, `clientSecret`, `certificatePfx` (arquivo A1 `.pfx/.p12` enviado por upload),
`certificatePassword`, `tokenUrl` e `apiUrl`. Cada serviço acrescenta os campos próprios do banco.

| Instituição | Autenticação | Campos específicos exigidos | Extras opcionais principais |
| --- | --- | --- | --- |
| Sicredi | OAuth2 client_credentials + A1 (mTLS) | Cobrança/DDA: cooperativa, posto, cedente | CNPJ do beneficiário, chave Pix, conta corrente |
| Sicoob | OAuth2 client_credentials + A1 (mTLS) | Cobrança/DDA/contas: número do cliente, conta corrente | Cooperativa, modalidade de cobrança |
| Banco do Brasil | OAuth2 + A1 + `gw-dev-app-key` | `appKey` em todos os serviços; boleto: convênio, carteira, variação, modalidade | Convênio (DDA/cobranças), agência, conta, dígito, chave Pix |
| Caixa | OAuth2 + A1 (mTLS) | Boleto/cobranças SIGCB: código do beneficiário (6 dígitos), modalidade (1, 2, 4 ou 5) | Dígito do beneficiário, agência/conta/dígito, chave Pix |
| Itaú | OAuth2 + A1 (mTLS) | Conta/extrato/cobrança: agência, conta, dígito; boleto: carteira | `x-itau-apikey`, código do beneficiário, chave Pix |
| Bradesco | OAuth2 + A1 (mTLS) | Boleto: código do beneficiário (5 dígitos), carteira | Agência/conta/dígito, código do beneficiário no DDA, chave Pix |
| Santander | OAuth2 + A1 + `X-Application-Key` | `X-Application-Key` em todos os serviços; boleto/cobranças: workspace; boleto/cobranças: código do beneficiário | Agência/conta/dígito, chave Pix |
| Inter Empresas | OAuth2 + A1 (mTLS) | Conta corrente PJ (com dígito) nas APIs de conta, Pix, boleto, cobranças e pagamentos; escopos do aplicativo | CNPJ do beneficiário, chave Pix |
| C6 Bank | OAuth2 + A1 (mTLS) | Boleto/cobranças: código do beneficiário/convênio | Agência/conta/dígito, chave Pix |
| BTG Pactual | OAuth2 + A1 (mTLS) | Boleto: código do beneficiário | Agência/conta/dígito, chave Pix |
| Cresol | OAuth2 password grant | Usuário, senha, `clientId`, `clientSecret`, URL do token, URL da API, convênio, carteira | — (somente cobrança/boleto) |
| Mercado Pago | Bearer (`accessToken`) | `accessToken`, `apiUrl` (padrão `https://api.mercadopago.com`); webhook: chave secreta `x-signature` | Collector ID, Application ID, Client Secret, Public Key |
| PagBank | Bearer (`accessToken`) | Token de produção da conta PJ, `apiUrl` informado pelo portal | E-mail da conta, Application Key, segredo de webhook |
| PicPay Empresas | Token no header `x-seller-token` | `accessToken` (x-seller-token), `apiUrl` | Segredo de webhook |
| Nubank | — | Sem API bancária PJ pública documentada | Cadastro manual de conta/OFX-CSV |

## Perfis por instituição e fontes

- **Sicredi** — portal https://developers.sicredi.com.br (site https://www.sicredi.com.br). OAuth2 com autenticação
  básica + A1 (mTLS). Pix tem endpoints padrão de produção `https://api-pix.sicredi.com.br` e homologação
  `https://api-pix-h.sicredi.com.br` (com `/oauth/token` para o token).
- **Sicoob** — portal https://developers.sicoob.com.br. OAuth2 + A1; número do cliente e conta corrente identificam a
  cooperativa nos serviços de cobrança, DDA e contas.
- **Banco do Brasil** — portal https://developers.bb.com.br. Token em `https://oauth.bb.com.br/oauth/token`
  (produção) e `https://oauth.sandbox.bb.com.br/oauth/token` (sandbox); header `gw-dev-app-key` obrigatório.
- **Caixa** — portal https://developers.caixa.gov.br. Cobrança SIGCB usa beneficiário, modalidade e dígito.
- **Itaú** — portal https://developer.itau.com.br. Agência, conta, dígito e carteira; `x-itau-apikey` quando exigido.
- **Bradesco** — portal https://developers.bradesco.com.br. Beneficiário e carteira para boleto.
- **Santander** — portal https://developer.santander.com.br. OAuth2 + A1 + `X-Application-Key`; workspace e
  beneficiário na cobrança.
- **Inter Empresas** — portal https://developers.inter.co. Produção `https://cdpj.partners.bancointer.com.br`,
  sandbox `https://cdpj-sandbox.partners.bancointer.com.br` (token em `/oauth/v2/token`). Conta corrente no caminho
  das APIs; escopos marcados no aplicativo (ex.: `boleto-cobranca.write`, `pix.write`, `extrato.read`, `saldo.read`).
- **C6 Bank** — portal https://developers.c6bank.com.br. OAuth2 + A1 (mTLS).
- **BTG Pactual** — portal https://developers.btgpactual.com. OAuth2 + A1 (mTLS); serviços PJ de conta, Pix, boleto,
  DDA e pagamentos.
- **Nubank** — https://www.nubank.com.br. Sem API PJ pública; nunca usar API PF como PJ.
- **Mercado Pago** — portal https://www.mercadopago.com.br/developers. Access Token de produção (Bearer), chave
  secreta de webhook (`x-signature`), dados de aplicação OAuth opcionais.
- **PagBank** — portal https://developer.pagbank.com.br. Token Bearer da conta PJ.
- **PicPay Empresas** — portal https://developers.picpay.com. Token do vendedor no header `x-seller-token`.
- **Cresol** — portal https://developers.cresol.com.br. OAuth2 password grant do portal de cobrança; somente boletos.

Os mesmos dados (incluindo a lista de credenciais, produtos, certificados, webhooks, ambientes e fontes) estão no
catálogo `BANK_CREDENTIAL_INSTITUTIONS` e aparecem no app em "Requisitos oficiais, credenciais e fontes".

## Pendências que dependem de credenciamento externo

- Liberação do aplicativo PJ, produtos, escopos e convênio de cada banco é feita pela instituição (gerente,
  cooperativa ou portal do desenvolvedor). O RM não cria credenciais junto aos bancos.
- Endpoints de token/API e escopos que variam por produto contratado ficam como campos editáveis, preenchidos com o
  valor informado no portal de cada banco; só foram pré-preenchidos os endereços acima, confirmados na pesquisa desta
  rodada.
- Nenhuma chamada de produção foi executada nesta rodada: as chamadas reais dependem das credenciais reais de cada
  instituição; os testes automatizados usam servidores OAuth2 locais e cobrem o fluxo completo de selagem, validação,
  upload do certificado real e teste de conexão.

## Verificação

```bash
npx tsc --noEmit -p apps/api/tsconfig.json
npx tsc --noEmit -p apps/web/tsconfig.json
node --import tsx --test --test-force-exit apps/api/src/lib/bank-credentials.test.ts apps/api/src/lib/bank-credential-files.test.ts
DATABASE_URL='postgresql://postgres@127.0.0.1:5432/rm_recovery_test?schema=public' RUN_DB_TESTS=1 \
  node --import tsx --test --test-force-exit apps/api/src/routes/bank-credential-files.integration.test.ts apps/api/src/routes/bank-credentials.integration.test.ts
```
