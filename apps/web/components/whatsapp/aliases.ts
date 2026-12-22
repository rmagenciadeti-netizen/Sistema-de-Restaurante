// Apelidos do cardápio definidos pelo dono (Configurações › WhatsApp › Atendente): "como o cliente fala = produto ou categoria".
// Texto puro (uma linha por apelido) ↔ lista usada pelo atendente (whatsapp.agent.catalogAliases). As mesmas regras de tamanho do
// schema do servidor (term 2..60, target 2..80, até 300 apelidos) para nada ser cortado silenciosamente nem enviado inválido.
export type CatalogAlias = { term: string; target: string };
export const MAX_ALIASES = 300;
export const MAX_TERM = 60;
export const MAX_TARGET = 80;

// "xis = X-Salada" → { term: 'xis', target: 'X-Salada' }. Linhas sem "=" ou com lado vazio/curto demais são ignoradas; um "=" extra faz parte do alvo.
export function parseAliases(text: string): CatalogAlias[] {
  return text.split(/\r?\n/).map(line => line.split('=')).filter(parts => parts.length >= 2)
    .map(([term, ...rest]) => ({ term: term.trim().slice(0, MAX_TERM), target: rest.join('=').trim().slice(0, MAX_TARGET) }))
    .filter(alias => alias.term.length >= 2 && alias.target.length >= 2).slice(0, MAX_ALIASES);
}

// Lista salva → texto da caixa de edição (ida e volta sem perder nada que o parser aceite).
export function aliasText(aliases: CatalogAlias[] | undefined): string {
  return (aliases ?? []).map(alias => `${alias.term} = ${alias.target}`).join('\n');
}
