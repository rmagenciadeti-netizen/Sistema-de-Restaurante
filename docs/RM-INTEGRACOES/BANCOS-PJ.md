# RM Conexão Bancária — Padrão 100% PJ (rodada 19, 22/12/2026)

> Escopo mestre: **todas as conexões e homologações bancárias nascem em Pessoa Jurídica (PJ)**, sem exceção.
> Integração/conta PF nunca é apresentada como PJ; a identificação PF do Inter é preservada à parte e não é usada na homologação.
> Nenhuma instituição está homologada: o que falta é externo (credenciais PJ, certificado, liberação/credenciamento).

## 1. Auditoria do módulo (estado real do código antes desta rodada)

- O RM Conexão Bancária não possui adaptador de API bancária (PJ ou PF) no repositório. O que existe é real e contábil:
  cadastro de contas (`BankAccount`), extrato/importação OFX/CSV, conciliação, DDA (registro/baixa) e o fluxo de
  Open Finance (solicitação/consentimento) — este último condicionado a credenciamento externo.
- Nenhuma instituição é exibida como "conectada" (`connectionState`: só `Cadastrada (contábil)` ou `Disponível para configurar`).
- Antes: o catálogo (`apps/web/lib/banking.ts`) não tinha modalidade, status de homologação nem serviços por instituição;
  a tela não tinha painel de homologação; 4 instituições (Sicoob, Caixa, C6, PagBank) não tinham logotipo oficial instalado.

## 2. Padrão PJ implementado no catálogo único (`apps/web/lib/banking.ts`)

- `BankModality = 'PJ'` para **todas** as 14 instituições; `pj.status` usa os dez estados reais do painel
  (`NOT_CONFIGURED`, `AWAITING_PJ_CREDENTIALS`, `AWAITING_CERTIFICATE`, `NOT_TESTED`, `HOMOLOGATION_IN_PROGRESS`,
  `SANDBOX_HOMOLOGATED`, `AWAITING_BANK_RELEASE`, `OPERATIONAL_PRODUCTION`, `PARTIALLY_AVAILABLE`,
  `UNAVAILABLE_OFFICIAL_LIMITATION`).
- `pj.services` lista somente produtos empresariais oficialmente documentados pelo portal de desenvolvedores da instituição.
- `pj.documentation` guarda o portal oficial; `pj.requirement` o que o credenciamento PJ exige; `pj.limitation` o bloqueio oficial.
- `apps/web/app/banking/page.tsx` ganhou o painel **"Homologação PJ · padrão empresarial"** (`#homologacao-pj`): marca oficial,
  estado real, serviços PJ, requisito e documentação por instituição — sem nunca declarar homologado por ter tela/botão.
- O Inter do catálogo é **Inter Empresas** (PJ); a arte recebida do PicPay é a versão **Empresas** (PJ).

## 3. Auditoria por instituição (estado real em 22/12/2026)

| Instituição | Modalidade | Estado real (painel) | Serviços PJ oficiais (documentados) | Portal oficial | Requisito PJ / Bloqueio externo |
| --- | --- | --- | --- | --- | --- |
| Sicredi | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.sicredi.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Sicoob | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.sicoob.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Banco do Brasil | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.bb.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Caixa | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.caixa.gov.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Itaú | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developer.itau.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Bradesco | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.bradesco.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Santander | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developer.santander.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Inter Empresas | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.inter.co | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ (Inter PF fica à parte) |

| Nubank | PJ | **Indisponível por limitação oficial** | — (sem API bancária PJ pública documentada) | — | Nenhuma API PF é usada como substituta; conta PJ segue cadastrável manualmente (contábil/OFX/CSV) |
| C6 Bank | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Cobranças, Pagamentos, Webhooks | developers.c6bank.com.br | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| BTG Pactual | PJ | Aguardando credenciais PJ | Contas PJ, Saldo, Extrato, Pix PJ, Pagamentos | developers.btgpactual.com | Credenciais empresariais + certificado ICP-Brasil A1; conta PJ com CNPJ |
| Mercado Pago | PJ | Aguardando credenciais PJ | Pix PJ, Cobranças, Pagamentos, Webhooks | mercadopago.com.br/developers | Credenciais de produção PJ (Client ID/Access Token) + conta empresarial com CNPJ |
| PagBank | PJ | Aguardando credenciais PJ | Pix PJ, Cobranças, Webhooks | developer.pagbank.com.br | Credenciais de produção PJ + conta empresarial com CNPJ |
| PicPay Empresas | PJ | Aguardando credenciais PJ | Pix PJ, Cobranças, Webhooks | developers.picpay.com | Credenciais de produção PJ + conta empresarial com CNPJ |

Observações de honestidade:

- "Aguardando credenciais PJ" é o estado real: o portal oficial documenta a API empresarial, mas o RM não possui credenciais,
  certificado nem homologação — nenhum adaptador bancário foi implementado e **nada é chamado**.
- "Serviços PJ oficiais" é a lista documentada para empresas; a implementação de cada serviço no RM só acontece após o
  credenciamento, em sandbox/homologação oficial, com evidência registrada (ver `HOMOLOGACOES.md`).
- **Não há pagamentos reais em testes automatizados** e nenhuma operação financeira é iniciada sem credenciais PJ.

## 4. Preservação e PF

- Não existe integração PJ funcional a preservar nesta rodada (nenhuma foi removida ou simplificada); o cadastro contábil,
  OFX/CSV, conciliação, DDA e Open Finance existentes permanecem intactos.
- Inter PF: identificação preservada à parte, **fora** desta homologação; tokens/contas PF nunca são reutilizados em PJ.

## 5. Bloqueios externos reais (ação do proprietário / instituição)

1. Conta bancária PJ com CNPJ em cada instituição + adesão ao portal de desenvolvedores (empresas).
2. Credenciais empresariais (client id/secret ou Client ID/Access Token) e certificado digital ICP-Brasil A1 quando exigido.
3. Aprovação/liberação da instituição para produção e, quando aplicável, participação no Diretório Open Finance Brasil.
4. Nubank: sem API bancária PJ pública documentada (limitação oficial da instituição; não há o que implementar sem inventar).

## 6. Pendências desta frente

- Com as credenciais PJ em mãos: implementar os adaptadores oficiais por instituição (autenticação empresarial, mTLS/certificado,
  contas/saldos/extrato, Pix PJ, cobranças, pagamentos, webhooks, idempotência, renovação de token — escopo mestre §6),
  criar a homologação PJ com evidência e só então mover o status no painel (nunca por tela/botão de teste).

