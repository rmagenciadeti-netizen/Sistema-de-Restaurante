import type { WhatsappAgentSettings } from '../../lib/settings';

// The permissions of the "RM Inteligente" panel. `cap.` keys live in agent.capabilities; the others are switches of the agent that already existed.
// Defaults mirror apps/api/src/lib/whatsapp-agent/capabilities.ts.
export type PermissionItem = { key: string; label: string; hint: string; off?: true };
export const PERMISSION_GROUPS: { title: string; items: PermissionItem[] }[] = [
  { title: 'Produtos', items: [
    { key: 'cap.searchProducts', label: 'Consultar produtos', hint: 'Pesquisa o cardápio real. Desligado, o vendedor não lê nem comenta nenhum produto.' },
    { key: 'cap.showDescriptions', label: 'Consultar descrições', hint: 'Usa a descrição do produto na pesquisa e na resposta.' },
    { key: 'cap.showIngredients', label: 'Consultar ingredientes', hint: 'Usa a composição cadastrada na ficha técnica.' },
    { key: 'showPrices', label: 'Mostrar preços', hint: 'Desligado, os valores aparecem só no resumo do pedido.' },
    { key: 'showAddonPrices', label: 'Mostrar preço dos adicionais', hint: 'Desligado, o valor dos extras entra só no resumo.' },
    { key: 'cap.showUnpriced', label: 'Mostrar produtos sem preço', hint: 'Aparecem como “preço a consultar” e nunca são vendidos.' },
    { key: 'cap.showPromotions', label: 'Consultar promoções', hint: 'Informa as promoções vigentes.' },
    { key: 'suggestCombos', label: 'Sugerir combos e promoções', hint: 'Oferece combos e complementos reais.' },
  ] },
  { title: 'Carrinho e pedidos', items: [
    { key: 'cap.buildCart', label: 'Montar carrinho', hint: 'Adiciona, remove e altera itens e calcula os valores.' },
    { key: 'cap.personalize', label: 'Personalizar produtos', hint: 'Retira ou troca ingredientes, só quando o produto permite.' },
    { key: 'offerAddons', label: 'Oferecer adicionais', hint: 'Pergunta sobre os adicionais do produto.' },
    { key: 'allowOrders', label: 'RM Vendedor IA autorizado a realizar vendas? (Criar pedido)', hint: 'Autorização comercial geral independente. Desligada, o vendedor IA não finaliza nenhuma venda mesmo que o produto esteja liberado no cadastro.' },
    { key: 'cap.consultOrders', label: 'Consultar pedidos do cliente', hint: 'Informa o status e repete pedidos anteriores.' },
    { key: 'allowOrderChanges', label: 'Alterar pedido feito', hint: 'Só antes de a cozinha começar e dentro do prazo.' },
    { key: 'cap.cancelOrders', label: 'Cancelar pedido', hint: 'Depende também de “Alterar pedido feito”.' },
  ] },
  { title: 'Entrega e retirada', items: [
    { key: 'cap.quoteDelivery', label: 'Informar taxas e bairros', hint: 'Consulta as zonas de entrega cadastradas.' },
    { key: 'cap.takeDelivery', label: 'Registrar entrega', hint: 'Anota endereço, bairro e taxa no pedido.' },
    { key: 'cap.takePickup', label: 'Registrar retirada', hint: 'Sem endereço e sem taxa.' },
    { key: 'cap.freeUnmappedDelivery', label: 'Entrega grátis em bairro não cadastrado', hint: 'Atenção: vale para qualquer bairro que não esteja nas suas zonas, mesmo distante.', off: true },
  ] },
  { title: 'Pagamento e benefícios', items: [
    { key: 'cap.listPayments', label: 'Mostrar formas de pagamento', hint: 'Lista numerada com as formas ativas.' },
    { key: 'cap.choosePayment', label: 'Registrar forma de pagamento', hint: 'Anota a escolha e o troco. Não confirma recebimento.' },
    { key: 'acceptCoupons', label: 'Aplicar cupons', hint: 'Somente cupons válidos informados pelo cliente.' },
    { key: 'useLoyalty', label: 'Cashback e pontos', hint: 'Consulta o saldo e resgata com confirmação.' },
  ] },
  { title: 'Clientes e atendimento', items: [
    { key: 'cap.useCustomerRecord', label: 'Usar o cadastro do cliente', hint: 'Reconhece pelo WhatsApp e reaproveita nome e endereço.' },
    { key: 'cap.useKnowledge', label: 'Usar a base de conhecimento', hint: 'Responde com os textos que você cadastrou.' },
    { key: 'cap.humanHandoff', label: 'Chamar atendente humano', hint: 'Passa a conversa para a equipe.' },
    { key: 'allowReservations', label: 'Fazer reservas', hint: 'Consulta, cria, altera e cancela reservas do cliente.' },
    { key: 'autoConfirmReservations', label: 'Confirmar reservas sozinho', hint: 'Desligado, a equipe confirma.', off: true },
  ] },
  { title: 'Fiscal', items: [
    { key: 'cap.autoNfce', label: 'Emitir NFC-e automaticamente', hint: 'Só nos pedidos do vendedor e depois do pagamento confirmado. O pedido nunca depende da nota.', off: true },
    { key: 'cap.autoNfe', label: 'Emitir NF-e automaticamente', hint: 'Só quando o cliente tem CPF/CNPJ e endereço fiscal completo (com IBGE e CEP) no cadastro, após pagamento confirmado. O pedido nunca depende da nota.', off: true },
  ] },
];
export const PERMISSIONS = PERMISSION_GROUPS.flatMap(group => group.items);

export const readPermission = (agent: WhatsappAgentSettings, item: PermissionItem): boolean =>
  (item.key.startsWith('cap.') ? agent.capabilities?.[item.key.slice(4)] : (agent as unknown as Record<string, boolean | undefined>)[item.key]) ?? !item.off;

export function writePermissions(agent: WhatsappAgentSettings, values: Record<string, boolean>): WhatsappAgentSettings {
  const next = { ...agent, capabilities: { ...agent.capabilities } };
  for (const [key, value] of Object.entries(values)) { if (key.startsWith('cap.')) next.capabilities[key.slice(4)] = value; else (next as unknown as Record<string, boolean>)[key] = value; }
  return next;
}

// Same rule the server applies before creating an order.
export function orderBlockers(on: Record<string, boolean>): string[] {
  return [!on.allowOrders && 'Criar pedido', !on['cap.searchProducts'] && 'Consultar produtos', !on['cap.buildCart'] && 'Montar carrinho', !on['cap.takeDelivery'] && !on['cap.takePickup'] && 'Registrar entrega ou retirada', !on['cap.listPayments'] && 'Mostrar formas de pagamento', !on['cap.choosePayment'] && 'Registrar forma de pagamento'].filter((item): item is string => Boolean(item));
}
