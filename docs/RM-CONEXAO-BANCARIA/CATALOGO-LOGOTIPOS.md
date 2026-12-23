# RM Conexão Bancária — Catálogo de logotipos oficiais recebidos (rodadas 19–22, 22/12/2026)

> **Estado (rodada 22, 22/12/2026): MOLDURA QUADRADA FIXA + PADRÃO BRANDMARK (iFood/KEETA/Rappi/99Food).** Os originais
> continuam **intactos** em `docs/RM-CONEXAO-BANCARIA/logos-recebidos/` (SHA-256 conferido por teste). Em
> `apps/web/public/brands/` estão as 14 **derivadas QUADRADAS 512×512 full-bleed** (arte = quadrado inteiro, com o fundo
> próprio de cada marca): cantos brancos de ícones arredondados preenchidos com a cor da própria marca (Sicoob, Itaú,
> Nubank, C6), banners (Caixa, PagBank) compostos no quadrado por recorte central sem cortar a marca, BTG/PicPay com a
> marca ampliada sobre a cor original e Santander/Mercado Pago/Sicredi/Inter no branco próprio do arquivo. **Nenhuma
> instituição usa moldura retangular/banner** — todas usam a mesma moldura quadrada 1:1. A renderização
> (`institution-mark.tsx`) reproduz o `BrandMark` do RM Connect: tile quadrado na cor da marca (`markBg`) +
> `object-cover` + `clipPath: inset(0 round 22%)`, sem filtros/blends/opacidade; a moldura dourada do RM permanece.
> Procedimento reproduzível por `docs/RM-CONEXAO-BANCARIA/tratamento-logotipos.mjs` (sharp).
> Histórico: rodada 20 = cópias byte a byte; rodada 21 = derivadas com faixas 12:5 (substituída pela rodada 22, que
> voltou todas as molduras ao quadrado). SVGs antigos órfãos seguem removidos (`bancodobrasil.svg`, `bradesco.svg`,
> `btg.svg`, `inter.svg`, `itau.svg`, `santander.svg`, `sicredi.svg`).

## Origem e preservação

- Origem: `C:\Users\Ecson\Desktop\imagens` (arquivos enviados pelo proprietário; o nome de cada arquivo identifica a instituição).
- Cópia fiel dos originais (preservados, sem edição): `docs/RM-CONEXAO-BANCARIA/logos-recebidos/`.
- Associação por instituição sem ambiguidade (todas conferidas visualmente); **não há arquivo de Inter Pessoa Física** —
  o único arquivo do Inter é o **Inter Empresas** (padrão PJ da missão).
- **Atualização de 22/12/2026 (rodada 23):** o proprietário enviou uma nova arte do Inter Empresas
  (`C:\Users\Ecson\Desktop\imagens\inter empresas.png`, 447×447, fundo próprio creme `rgb(255,249,239)`), preservada como
  `logos-recebidos/inter empresas.png` (SHA-256 `41044ec9…5ef2`). O `inter.jpg` anterior permanece preservado como
  histórico. Somente o Inter foi alterado; as outras 13 derivadas não mudaram.

## Mapeamento (arquivo original → instituição → destino previsto)

| # | Arquivo original | Formato | Dimensões | Instituição | Slug | Modalidade | Destino previsto (substituição em lote) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `Banco do Brasil.png` | png | 448×446 | Banco do Brasil | `bb` | PJ | `/brands/bb.png` |
| 2 | `Bradesco.jpg` | jpg | 512×512 | Bradesco | `bradesco` | PJ | `/brands/bradesco.jpg` |
| 3 | `btg pactual.png` | png | 447×447 | BTG Pactual | `btg` | PJ | `/brands/btg.png` |
| 4 | `c6 bank.jpg` | jpg | 450×450 | C6 Bank | `c6` | PJ | `/brands/c6.jpg` |
| 5 | `caixa.webp` | webp | (webp) | Caixa | `caixa` | PJ | `/brands/caixa.webp` |
| 6 | `inter empresas.png` (nova arte, rodada 23; o antigo `inter.jpg` fica preservado como histórico) | png (conteúdo JPEG) | 447×447 | Inter Empresas | `inter` | PJ (inter empresas) | `/brands/inter-empresas-2.png` |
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

## Rodada 22 — todas as 14 em moldura QUADRADA fixa, arte full-bleed no padrão BrandMark (22/12/2026)

Referência obrigatória adotada: `apps/web/components/integrations/brand-mark.tsx` (RM Connect) — iFood e KEETA (`art`):
tile quadrado preenchido 100% pela arte (`h-full w-full object-cover`) com cantos `clipPath: inset(0 round 22%)` sobre a
cor da marca; Rappi: tile branco com logo contida; 99Food: tile na cor da marca com wordmark. As instituições bancárias
reproduzem o caso `art` (arte oficial full-colour com fundo próprio preenchendo o quadrado inteiro).

| Marca | Derivada 512×512 | Tratamento da rodada 22 | `markBg` (cor do tile) |
|---|---|---|---|
| Banco do Brasil | `bb.png` | tile full-bleed (arte original) normalizado | `#EDEA37` |
| Bradesco | `bradesco.png` | tile full-bleed (arte original) normalizado | `#D20252` |
| Sicoob | `sicoob.png` | cantos brancos preenchidos com a cor teal da marca (`rgb(19,83,98)`) | `#0D4D5C` |
| Itaú | `itau.png` | borda clara recortada (429×429) + cantos brancos preenchidos com o laranja `rgb(255,98,0)` | `#FF6200` |
| Nubank | `nubank.png` | cantos brancos preenchidos com o roxo `rgb(130,10,209)` | `#820AD1` |
| C6 Bank | `c6.png` | cantos brancos preenchidos com o grafite `rgb(33,33,32)` | `#222120` |
| BTG Pactual | `btg.png` | marca recortada (385×153) ampliada p/ 481×194 sobre o azul-marinho original `rgb(1,34,106)` | `#01226A` |
| PicPay Empresas | `picpay.png` | marca recortada (270×333) ampliada p/ 391×481 sobre o verde-escuro original `rgb(1,62,39)` | `#013E27` |
| Caixa | `caixa.webp` | banner 1024×664 → quadrado central 664×664 (x 180..843; marca inteira, margens 55/58 px) → 512×512, fundo azul próprio | `#023DF5` |
| PagBank | `pagbank.webp` | banner 738×414 → quadrado central 414×414 (x 162..575; marca inteira, margens 48/59 px) → 512×512, fundo verde próprio | `#5EBC4C` |
| Inter Empresas | `inter-empresas-2.png` | **rodada 23 — nova arte `inter empresas.png`**: fundo próprio creme `rgb(255,249,239)`; margens recortadas (339×150 → **486×215**, 95% da largura) e centralizada em 512×512 | `#FFF9EF` |
| Santander | `santander.png` | fundo branco próprio: arte 486×452 centralizada | `#FFFFFF` |
| Mercado Pago | `mercado-pago.png` | fundo branco próprio: arte 486×457 centralizada | `#FFFFFF` |
| Sicredi | `sicredi.png` | fundo branco próprio: wordmark 486×122 centralizado (largura total) | `#FFFFFF` |

- Catálogo (`apps/web/lib/banking.ts`): sem `logoLayout` — **moldura única quadrada**; cada instituição tem `markBg`
  (cor oficial da arte) usada atrás do arredondamento, exatamente como o `bg` do tile do `BrandMark`.
- Renderização (`institution-mark.tsx`): espelha o `BrandMark` `art` — moldura dourada RM (`h-8..h-20`, todos 1:1) +
  tile na cor `bg` + `<img class="h-full w-full object-cover object-center">` com `clipPath: inset(0 round 22%)`;
  nenhum filtro/blend/opacidade/escala. `command-center` deixou de ter tile próprio (`BankLogoTile` removido) e usa o
  MESMO `InstitutionMark` — sem implementação duplicada.
- Provas automatizadas: `apps/web/lib/banking.test.mjs` (SHA-256 dos 14 originais intactos, 14 derivadas quadradas
  512×512 lidas do binário, `markBg`, ausência de `logoLayout`); `apps/web/app/banking/page.test.mjs` (todos os tamanhos
  1:1, zero `aspect-[`/retângulo, `object-cover` + `clipPath inset(0 round 22%)`, uso de `bg={institution.markBg}` e
  reuso do componente no `command-center`).
- Validação visual: prévia com o CSS compilado do app comparando lado a lado os tiles de referência do RM Connect
  (iFood, KEETA, Rappi, 99Food) e as 14 instituições em dimensões reais (48 px e 64 px, desktop e mobile) + ampliação.
- Os SVGs `mercadopago.svg`, `nubank.svg` e `picpay.svg` seguem mantidos apenas porque o RM Connect (meios de pagamento)
  ainda os usa; o módulo bancário não os referencia mais.
