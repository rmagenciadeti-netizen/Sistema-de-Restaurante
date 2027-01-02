# Identidade visual RM — site RM RESTAURANT e RM Gestão (02/01/2027)

Escopo executado a partir da logo oficial enviada (emblema RM dourado + "AGÊNCIA DE TI").

## O que mudou

- `apps/site/` (site comercial): logo em `apps/site/public/brand/rm-logo.png`; marca "RM RESTAURANT" sob a logo no cabeçalho, rodapé e páginas; paleta preto/dourado/branco em `globals.css` (componentes em `@layer components` para utilidades do Tailwind vencerem); `layout.tsx` com favicon/OG da logo e filtros por segmento; hero com anéis e marca-d'água; sem o nome "RM Agência de TI" neste app.
- `rm-gestao/` (sistema de gestão): logo em `rm-gestao/public/brand/` (emblema e versão completa com "RM AGÊNCIA DE TI · TECNOLOGIA • INOVAÇÃO • RESULTADOS"); temas claro/escuro/aleatório recombinados em preto/dourado com contraste ≥ 4,5 (suíte cobre); login aceita usuário ou o e-mail `rmagenciadeti@gmail.com` (coluna nova `users.email`, migração automática segura); troca de senha obrigatória no primeiro acesso (`users.must_change_password`), com regras: mín. 8, diferente da atual, confirmação no cliente; senha inicial segue gravada só em `data/admin-inicial.txt` (fora do Git).

## Verificado

- Suíte completa da API em banco isolado: 1240/1240 (job `api-logo-final-20270102`).
- Web 208/208; RM Gestão 5/5; print-agent 9/9; typechecks dos 4 apps; build raiz e do site exit 0.
- Fluxo RM Gestão por HTTP em instância isolada: login por e-mail, bloqueio de senha curta/igual, troca obrigatória, login antigo recusado e novo aceito.
- Visual: navegador em 390px e 1280px — site (home/planos/menu móvel/rodapé) e login do RM Gestão; preview do app do restaurante 390/768/1440.
- Git: `main` enviada ao GitHub em `3b22c35` (merge com `origin/main` `30093ce`, idêntico ao checkpoint no RM Gestão).

## Pendências (fora deste escopo)

- Domínios `rmrestaurant.com.br`/`www` hoje no projeto `sistema-de-restaurante`; mover para `rm-restaurant-site` é decisão de produção (exige aprovação).
- Migration `20270102000000_evolution_quality` e deploy de produção dependem de aprovação/backup.
- Homologação física (celular de entregador, impressora Windows) não executável neste ambiente; lógica coberta por testes.
- Ideias de porte do Evolution (compras/desenvolvedor autônomos, gêmeo digital, marketplace, visão computacional, precificação) seguem em `IDEIAS-15.md`.
