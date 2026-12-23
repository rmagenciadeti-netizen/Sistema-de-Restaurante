# RM Conexão Bancária — Catálogo de logotipos oficiais recebidos (rodadas 19–21, 22/12/2026)

> **Estado (rodada 21, 22/12/2026): DERIVADAS TRATADAS APLICADAS.** Os originais continuam **intactos** em
> `docs/RM-CONEXAO-BANCARIA/logos-recebidos/` (SHA-256 conferido por teste). Em `apps/web/public/brands/` estão as
> **derivadas tratadas** (margens externas recortadas, arte ampliada preservando a proporção, centralizada, fundo
> uniforme): **11 quadradas 512×512** na moldura quadrada RM e **3 faixas horizontais 12:5 (768×320)** para Caixa,
> Inter Empresas e PagBank (`logoLayout: 'wide'`), que nunca são espremidas em quadrado. O procedimento é reproduzível
> por `docs/RM-CONEXAO-BANCARIA/tratamento-logotipos.mjs` (sharp). A renderização (`institution-mark.tsx`) mantém a moldura
> RM, placa **branca** e `object-fit: contain` centralizado, sem filtros/blends/opacidade/sombra sobre os pixels.
> Histórico: a rodada 20 aplicou cópias byte a byte; a rodada 21 as substituiu pelas derivadas tratadas (originais
> preservados). Os SVGs antigos órfãos seguem removidos (`bancodobrasil.svg`, `bradesco.svg`, `btg.svg`, `inter.svg`,
> `itau.svg`, `santander.svg`, `sicredi.svg`).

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

## Rodada 21 — derivadas tratadas aplicadas (22/12/2026)

Procedimento (reproduzível por `tratamento-logotipos.mjs`) e resultado por grupo:

| Grupo | Marcas | Saída | Tratamento aplicado |
|---|---|---|---|
| Quadrado (moldura RM 11) | BB, Sicoob, Itaú, Bradesco, Nubank, C6, BTG, Mercado Pago, PicPay, Santander, Sicredi | PNG 512×512 | Recoloração não aplicada; **fundo preservado/estendido**. `tile` (BB, Sicoob, Itaú, Bradesco, Nubank, C6): arte full-bleed normalizada a 512 (Itaú recortado 2% de borda clara). `white` (Sicredi, Santander, Mercado Pago): bbox da arte recortado e ampliado até 95% do quadro, centralizado em branco uniforme. `flat-mark` (BTG no azul-marinho `rgb(1,34,106)`, PicPay no verde-escuro `rgb(1,62,39)`): marca recortada e ampliada até 94% do quadro, fundo sólido uniforme. |
| Faixa horizontal 12:5 (3) | Caixa, Inter Empresas, PagBank | WebP 768×320 (Caixa/PagBank) e PNG 768×320 (Inter) | Caixa e PagBank (`banner` full-bleed): reduzidos para caber em 768×320 e fundo continuado pelas colunas de borda (sem faixas brancas nem emenda visível). Inter (fundo branco): bbox da marca recortado e ampliado (662×294) centralizado em branco uniforme. |

- Catálogo (`apps/web/lib/banking.ts`) atualizado: `bb.png`, `bradesco.png`, `btg.png`, `c6.png`, `caixa.webp`,
  `inter-empresas.png`, `itau.png`, `mercado-pago.png`, `nubank.png`, `pagbank.webp`, `picpay.png`, `santander.png`,
  `sicoob.png`, `sicredi.png`; `logoLayout: 'wide'` para `caixa`, `inter` e `pagbank` e `'square'` para as 11 demais.
- Renderização (`institution-mark.tsx`): moldura RM preservada; `layout="square"` = quadrado (`h-8..h-20`) com placa branca
  e `p-[8%]`; `layout="wide"` = faixa `aspect-[12/5]` (`w-16..w-40`) preenchida pela arte (sem barras brancas). Sem filtros,
  blends, opacidade ou zoom. O tile de `command-center` também respeita o layout.
- Provas automatizadas: `apps/web/lib/banking.test.mjs` confere SHA-256 dos 14 **originais** em `logos-recebidos/`
  (intactos), existência das derivadas, dimensões reais lidas do binário (11×512×512 e 3×768×320) e o `logoLayout`;
  `apps/web/app/banking/page.test.mjs` confere a faixa 12:5, o uso de `layout` na tela e a ausência de efeitos sobre a imagem.
- Validação visual: prévias geradas com o CSS compilado do app no markup real (catálogo 1440px + ampliação); todas as 14
  marcas preenchem a moldura/faixa, centralizadas, sem bordas excedentes e com fundo uniforme.
- Os SVGs `mercadopago.svg`, `nubank.svg` e `picpay.svg` seguem mantidos apenas porque o RM Connect (meios de pagamento)
  ainda os usa; o módulo bancário não os referencia mais.
