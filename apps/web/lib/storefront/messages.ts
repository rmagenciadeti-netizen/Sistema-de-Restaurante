import { ApiError } from '../api';
import type { QuoteProblem } from '../types-store';

// Every reason the store or the table can refuse something, in the customer's words.
export const ERRORS: Record<string, string> = {
  STORE_CLOSED: 'A loja está fechada no momento. Se o agendamento estiver disponível, escolha uma data e horário.',
  PRODUCTS_UNAVAILABLE: 'Algum item do pedido não está mais disponível. Atualize a página e confira o cardápio.',
  COUPON_UNAVAILABLE: 'Cupom inválido, expirado ou indisponível para este pedido.',
  INVALID_PHONE: 'Informe um telefone válido com DDD.',
  BELOW_DELIVERY_MINIMUM: 'O pedido não atinge o valor mínimo para entrega.',
  DELIVERY_ZONE_REQUIRED: 'Escolha a região de entrega.',
  DELIVERY_ZONE_UNAVAILABLE: 'A região de entrega escolhida não está disponível.',
  ADDRESS_REQUIRED: 'Informe o endereço de entrega.',
  WEIGHT_REQUIRED: 'Informe o peso (kg) dos produtos vendidos por quilo.',
  WEIGHT_NOT_ALLOWED: 'Um dos itens não é vendido por peso. Atualize a página.',
  FRACTIONAL_QUANTITY_NOT_ALLOWED: 'Este produto não permite quantidade fracionada. Atualize a página.',
  MODIFIER_UNAVAILABLE: 'Uma opção escolhida não está mais disponível.',
  MODIFIER_SELECTION_INVALID: 'Confira as opções obrigatórias dos itens.',
  FULFILLMENT_NOT_ALLOWED: 'Este tipo de atendimento não está disponível.',
  PAYMENT_METHOD_UNAVAILABLE: 'A forma de pagamento escolhida não está disponível.',
  SCHEDULING_DISABLED: 'Esta loja não aceita pedidos agendados.',
  SCHEDULE_TOO_SOON: 'Escolha um horário com mais antecedência.',
  SCHEDULE_TOO_FAR: 'O horário escolhido está distante demais.',
  SCHEDULE_BLOCKED: 'Não aceitamos agendamentos nesta data.',
  SCHEDULE_OUTSIDE_SLOTS: 'O horário escolhido está fora das faixas de agendamento.',
  AGE_CONFIRMATION_REQUIRED: 'Confirme que você tem idade legal para fazer este pedido.',
  INSUFFICIENT_STOCK: 'Um dos itens acabou no estoque. Atualize o cardápio e ajuste o pedido.',
  INVALID_DOCUMENT: 'O CPF/CNPJ informado não é válido.',
  DOCUMENT_REQUIRED: 'Esta forma de pagamento exige o CPF (ou CNPJ) do cliente.',
  CHANGE_BELOW_TOTAL: 'O valor do troco precisa ser maior ou igual ao total do pedido.',
  INVALID_QUANTITY: 'Confira as quantidades dos itens.',
  TABLE_UNAVAILABLE: 'Esta mesa não está disponível. Chame um atendente.',
  DINE_IN_DISABLED: 'O pedido pela mesa não está disponível no momento. Chame um atendente.',
  CODE_CHANNEL_UNAVAILABLE: 'Não conseguimos enviar o código agora. Tente de novo em alguns minutos ou fale com o restaurante.',
  TOO_MANY_CODES: 'Você já pediu o código vezes demais. Aguarde alguns minutos.',
  TOO_MANY_ATTEMPTS: 'Muitas tentativas com código errado. Aguarde alguns minutos e peça um novo código.',
  INVALID_CODE: 'Código incorreto ou vencido. Confira a mensagem recebida ou peça um novo código.',
  BELOW_MINIMUM: 'Você ainda não tem pontos suficientes para resgatar.',
  INSUFFICIENT: 'Seu saldo de pontos mudou. Atualize e tente de novo.',
  DISABLED: 'O programa de fidelidade está desativado.',
  NO_VALUE: 'Os pontos ainda não têm valor de resgate neste restaurante.',
};

export function problemMessage(problem: QuoteProblem, money: (value: number) => string): string {
  if (problem.code === 'COUPON_MIN_ORDER') return `Este cupom vale para pedidos a partir de ${money(problem.minOrder ?? 0)}.`;
  if (problem.code === 'BELOW_DELIVERY_MINIMUM' && problem.minOrder) return `Pedido mínimo para entrega: ${money(problem.minOrder)}.`;
  return ERRORS[problem.code] ?? 'Confira os dados do pedido.';
}

export function friendly(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'Loja não encontrada ou indisponível.';
    if (error.status === 429) return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
    if (error.message === 'Validation failed') return 'Confira os dados informados e tente novamente.';
    return ERRORS[error.message] ?? error.message;
  }
  return 'Não foi possível comunicar com o restaurante. Verifique sua conexão.';
}
