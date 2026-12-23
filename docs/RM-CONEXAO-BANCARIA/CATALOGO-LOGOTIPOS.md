# RM Conexão Bancária — Catálogo de logotipos oficiais recebidos (rodada 19, 22/12/2026)

> **Estado (22/12/2026): APLICADOS.** Os 14 arquivos foram copiados **byte a byte** (SHA-256 idêntico ao original) para
> `apps/web/public/brands/` com os nomes de destino abaixo e `BANK_INSTITUTIONS` (`apps/web/lib/banking.ts`) aponta para
> eles. Nenhuma imagem foi editada, recortada, recolorida ou filtrada. A renderização (`institution-mark.tsx`) usa placa
> **branca** de apresentação + `object-fit: contain` centralizado, sem filtros/blends/opacidade — fundo branco continua
> branco e o tema escuro do RM não interfere na identidade do banco. Os SVGs antigos que ficaram órfãos foram removidos
> (`bancodobrasil.svg`, `bradesco.svg`, `btg.svg`, `inter.svg`, `itau.svg`, `santander.svg`, `sicredi.svg`).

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
| 6 | `inter.jpg` | jpg (conteúdo PNG) | 597×335 | Inter Empresas | `inter` | PJ (inter empresas) | `/brands/inter-empresas.png` |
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

## Aplicação concluída (22/12/2026)

- Cópia byte a byte conferida por SHA-256 (14/14 iguais aos originais de `logos-recebidos/`).
- Catálogo atualizado: `/brands/bb.png`, `/brands/bradesco.jpg`, `/brands/btg.png`, `/brands/c6.jpg`, `/brands/caixa.webp`,
  `/brands/inter-empresas.png` (Inter Empresas — nunca Inter PF; o arquivo recebido `inter.jpg` tem conteúdo PNG, por isso a cópia aplicada usa a extensão correta `.png`, bytes idênticos), `/brands/itau.png`, `/brands/mercado-pago.png`,
  `/brands/nubank.png`, `/brands/pagbank.jpg`, `/brands/picpay.png` (PicPay Empresas), `/brands/santander.png`,
  `/brands/sicoob.jpg`, `/brands/sicredi.jpg`.
- Testes que provam a fidelidade: `apps/web/lib/banking.test.mjs` (arquivo existe, assinatura PNG/JPEG/WebP confere com a
  extensão e conteúdo **idêntico byte a byte** ao original recebido) e `apps/web/app/banking/page.test.mjs` (placa branca,
  `object-contain object-center`, `filter: none`/`mix-blend: normal`, ausência de qualquer classe de efeito na tela).
- Os SVGs `mercadopago.svg`, `nubank.svg` e `picpay.svg` foram mantidos porque o RM Connect (meios de pagamento) ainda os usa;
  o módulo bancário não os referencia mais.
