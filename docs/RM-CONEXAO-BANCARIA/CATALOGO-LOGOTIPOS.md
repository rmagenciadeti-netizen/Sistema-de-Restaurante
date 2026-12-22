# RM Conexão Bancária — Catálogo de logotipos oficiais recebidos (rodada 19, 22/12/2026)

> **Estado:** arquivos RECEBIDOS, catalogados e preservados. A substituição definitiva nos cartões/seletores
> **aguarda a confirmação expressa do proprietário** ("FINALIZEI O ENVIO DOS LOGOTIPOS"), conforme o escopo mestre.
> Nada foi trocado em `apps/web/public/brands/` nem em `BANK_INSTITUTIONS` nesta etapa.

## Origem e preservação

- Origem: `C:\Users\Ecson\Desktop\imagens` (arquivos enviados pelo proprietário; o nome de cada arquivo identifica a instituição).
- Cópia fiel dos originais (preservados, sem edição): `docs/RM-CONEXAO-BANCARIA/logos-recebidos/`.
- Associação por instituição sem ambiguidade (todas conferidas visualmente); **não há arquivo de Inter Pessoa Física** —
  o único arquivo do Inter é o **Inter Empresas** (padrão PJ da missão).

## Mapeamento (arquivo original → instituição → destino previsto)

| # | Arquivo original | Formato | Dimensões | Instituição | Slug | Modalidade | Destino previsto (substituição em lote) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `Banco do Brasil.png` | png | 448×446 | Banco do Brasil | `bb` | PJ | `/brands/bb.png` |
| 2 | `Bradesco.jpg` | jpg | 512×512 | Bradesco | `bradesco` | PJ | `/brands/bradesco.jpg` |
| 3 | `btg pactual.png` | png | 447×447 | BTG Pactual | `btg` | PJ | `/brands/btg.png` |
| 4 | `c6 bank.jpg` | jpg | 450×450 | C6 Bank | `c6` | PJ | `/brands/c6.jpg` |
| 5 | `caixa.webp` | webp | (webp) | Caixa | `caixa` | PJ | `/brands/caixa.webp` |
| 6 | `inter.jpg` | jpg | 597×335 | Inter Empresas | `inter` | PJ (inter empresas) | `/brands/inter-empresas.jpg` |
| 7 | `Itau.png` | png | 447×447 | Itaú | `itau` | PJ | `/brands/itau.png` |
| 8 | `mercado pago.png` | png | 320×320 | Mercado Pago | `mercadopago` | PJ | `/brands/mercado-pago.png` |
| 9 | `nubank.png` | png | 447×447 | Nubank | `nubank` | PJ | `/brands/nubank.png` |
| 10 | `pagbank.jpg` | jpg | 738×414 | PagBank | `pagbank` | PJ | `/brands/pagbank.jpg` |
| 11 | `PicPay.png` | png | 447×447 | PicPay Empresas | `picpay` | PJ (empresas) | `/brands/picpay.png` |
| 12 | `Santander.png` | png | 224×224 | Santander | `santander` | PJ | `/brands/santander.png` |
| 13 | `Sicoob.jpg` | jpg | 300×300 | Sicoob | `sicoob` | PJ | `/brands/sicoob.jpg` |
| 14 | `sicredi.jpg` | jpg | 469×426 | Sicredi | `sicredi` | PJ | `/brands/sicredi.jpg` |

## Componentes de destino (todos leem `BANK_INSTITUTIONS` em `apps/web/lib/banking.ts`)

- RM Conexão Bancária (`apps/web/app/banking/page.tsx`): faixa de cartões bancários, catálogo de instituições,
  seletor de instituição do cadastro de conta, painel de homologação PJ e (quando houver conta) agrupamento por instituição.
- RM Central de Comando (`apps/web/app/command-center/page.tsx`): contas por instituição.
- DDA / Open Finance (`apps/web/components/banking/dda-panel.tsx`): seletor de instituição (mesmo catálogo único).
- Renderização centralizada no componente compartilhado `apps/web/components/banking/institution-mark.tsx`
  (ver "Renderização premium" abaixo) — não há logo replicado em nenhuma outra tela.

## Regras de identidade visual (escopo mestre §12)

- Cores, símbolos, tipografia e proporções originais preservados (nada é redesenhado, recolorido ou estilizado).
- `object-fit: contain` dentro de área visual padronizada, centralização horizontal e vertical exatas,
  margens internas equilibradas e tamanho aparente harmonizado entre marcas.
- Boa leitura nos temas claro e escuro (placa clara do logotipo sobre superfície escura do RM com detalhe dourado discreto).

## Renderização premium (complemento obrigatório)

- Componente `InstitutionMark`: superfície escura elegante com contorno dourado discreto, profundidade/realce sutis,
  placa central clara para o logotipo oficial, `object-contain`, `flex items-center justify-center` (centralização exata),
  transições e microinterações suaves (realce no hover/seleção), sem alterar a marca.
- Ajuste de margens excessivas: feito nos arquivos finais (etapa de substituição) via recorte de borda neutra,
  **sem cortar conteúdo**; os originais acima permanecem intactos.

## Pendência

- Aguardando **"FINALIZEI O ENVIO DOS LOGOTIPOS"** para: copiar os arquivos para `apps/web/public/brands/` com os nomes
  de destino, apontar `BANK_INSTITUTIONS[i].logo` para eles, ajustar o teste de catálogo (extensões png/jpg/webp) e validar
  as telas.
