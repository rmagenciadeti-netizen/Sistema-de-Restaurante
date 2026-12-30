export type DeliveryErrorCode =
  | 'DISCONNECTED' | 'TIMEOUT' | 'INVALID_NUMBER' | 'RATE_LIMIT' | 'AUTH' | 'REJECTED'
  | 'EXPIRED' | 'OPT_OUT' | 'DISABLED' | 'EMPTY_MESSAGE' | 'UNKNOWN_TEMPLATE' | 'UNKNOWN';

export type DeliveryErrorInfo = { code: DeliveryErrorCode; message: string; guidance: string; recoverable: boolean };

const DEFINITIONS: Record<DeliveryErrorCode, { message: string; guidance: string; recoverable: boolean }> = {
  DISCONNECTED: { message: 'O WhatsApp está desconectado. Reconecte a sessão para continuar os envios.', guidance: 'Abra WhatsApp → Conexão, reconecte o número e clique em ENVIAR FILA.', recoverable: true },
  TIMEOUT: { message: 'O WhatsApp demorou para responder. O envio não foi confirmado.', guidance: 'O sistema tentará novamente. Se persistir, use ENVIAR FILA.', recoverable: true },
  INVALID_NUMBER: { message: 'Não foi possível enviar porque o número do destinatário é inválido.', guidance: 'Confira o número do cliente no cadastro e tente novamente.', recoverable: false },
  RATE_LIMIT: { message: 'O WhatsApp aplicou um limite temporário de envios. Uma nova tentativa será realizada.', guidance: 'Aguarde alguns minutos; o sistema continua os envios automaticamente.', recoverable: true },
  AUTH: { message: 'A sessão perdeu a autenticação. É necessário reconectar o WhatsApp.', guidance: 'Abra WhatsApp → Conexão, reconecte o número e depois clique em ENVIAR FILA.', recoverable: true },
  REJECTED: { message: 'O WhatsApp recusou o envio desta mensagem.', guidance: 'Revise o conteúdo e o número do destinatário antes de tentar novamente.', recoverable: true },
  EXPIRED: { message: 'A mensagem expirou o prazo de envio e não foi enviada.', guidance: 'Clique em ENVIAR FILA para tentar enviar novamente.', recoverable: true },
  OPT_OUT: { message: 'O cliente pediu para não receber mensagens.', guidance: 'Respeite a preferência do cliente; não é possível reenviar.', recoverable: false },
  DISABLED: { message: 'O envio automático desta mensagem está desativado nas configurações.', guidance: 'Ative a mensagem em Configurações → WhatsApp e tente novamente.', recoverable: false },
  EMPTY_MESSAGE: { message: 'A mensagem está vazia e não pôde ser enviada.', guidance: 'Corrija o texto da campanha ou da mensagem e tente novamente.', recoverable: false },
  UNKNOWN_TEMPLATE: { message: 'O tipo da mensagem não foi reconhecido pelo sistema.', guidance: 'Crie a mensagem novamente ou atualize o sistema.', recoverable: false },
  UNKNOWN: { message: 'A causa do erro não foi identificada.', guidance: 'Tente novamente pela área NÃO ENVIADAS. Se o erro continuar, confira a conexão do WhatsApp.', recoverable: true },
};

const CODES = Object.keys(DEFINITIONS) as DeliveryErrorCode[];

export function isDeliveryErrorCode(value: string | null | undefined): value is DeliveryErrorCode {
  return Boolean(value) && (CODES as string[]).includes(String(value).toUpperCase());
}

// Turns the raw reason kept in the outbox (Baileys/Cloud/network/internal code) into one known category. An empty or
// unrecognised reason stays UNKNOWN instead of inventing a cause.
export function classifyDeliveryError(raw: string | null | undefined): DeliveryErrorCode {
  const text = String(raw ?? '').trim();
  if (!text) return 'UNKNOWN';
  const upper = text.toUpperCase();
  if (isDeliveryErrorCode(upper)) return upper;
  if (upper === 'NOT_ON_WHATSAPP' || upper === 'NUMBER_NOT_ON_WHATSAPP') return 'INVALID_NUMBER';
  if (/INVALID.{0,16}(NUMBER|PHONE|JID|RECIPIENT)|NUMBER.{0,16}INVALID|NOT ON WHATSAPP|NOT REGISTERED|NO ACCOUNT|EXISTS.{0,3}FALSE|BAD NUMBER|WRONG NUMBER|PHONE.?NUMBER/i.test(text)) return 'INVALID_NUMBER';
  if (/UNAUTHORI[SZ]ED|AUTHENTICATION|AUTH FAILED|LOGGED.?OUT|LOGOUT|SESSION EXPIRED|CREDENTIALS|401|403|FORBIDDEN/i.test(text)) return 'AUTH';
  if (/RATE.?LIMIT|TOO MANY|429|LIMIT (REACHED|TEMPORARY)|THROTTL|FLOOD|SLOW DOWN|SPAM/i.test(text)) return 'RATE_LIMIT';
  if (/TIMEOUT|TIMED OUT|ETIMEDOUT|ESOCKETTIMEDOUT|DEADLINE|ABORT|NO RESPONSE/i.test(text)) return 'TIMEOUT';
  if (/NOT CONNECTED|DISCONNECTED|CONNECTION (CLOSED|LOST|FAILURE|TERMINATED|RESET)|STREAM ERROR|SOCKET|RESTART REQUIRED|SESSION (CLOSED|NOT READY|NOT FOUND)|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|NETWORK ERROR|NOT OPEN/i.test(text)) return 'DISCONNECTED';
  if (/REFUS|REJECT|BLOCKED|NOT ACCEPTABLE|BAD REQUEST|400|FAILED TO SEND|SEND_FAILED|UNSUPPORTED|UNDELIVERABLE/i.test(text)) return 'REJECTED';
  return 'UNKNOWN';
}

export function describeDeliveryError(codeOrRaw: string | null | undefined): DeliveryErrorInfo {
  const code = isDeliveryErrorCode(codeOrRaw) ? String(codeOrRaw).toUpperCase() as DeliveryErrorCode : classifyDeliveryError(codeOrRaw);
  return { code, ...DEFINITIONS[code] };
}

export function isRecoverableDeliveryError(codeOrRaw: string | null | undefined): boolean {
  return describeDeliveryError(codeOrRaw).recoverable;
}

// Stored failures that the user can send again with "ENVIAR FILA"/"TENTAR NOVAMENTE".
export function isRecoverableMessage(message: { errorCode?: string | null; error?: string | null; status?: string }): boolean {
  if (message.status !== 'FAILED') return false;
  return describeDeliveryError(message.errorCode ?? message.error).recoverable;
}

// Whether the message still deserves an automatic retry after this failed attempt.
export function automaticRetryAllowed(code: DeliveryErrorCode): boolean {
  return code !== 'OPT_OUT' && code !== 'DISABLED' && code !== 'EMPTY_MESSAGE' && code !== 'UNKNOWN_TEMPLATE' && code !== 'INVALID_NUMBER' && code !== 'AUTH' && code !== 'REJECTED';
}
