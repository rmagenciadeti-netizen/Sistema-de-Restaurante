import { emailProviders, type EmailMessage } from '../providers';

export class EmailUnavailableError extends Error {
  constructor() { super('O envio de e-mail (SMTP) não está configurado no servidor. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD e SMTP_FROM.'); }
}

// The SMTP provider already configured for the platform (password recovery, automations). It only delivers messages: signing is done by the platform.
// Delivery runs inside an HTTP request, so a mail server that accepts the connection and then stops answering must not hold it (or the signer's browser) for minutes.
const deliveryTimeoutMs = () => (Number(process.env.CONTRACT_MAIL_TIMEOUT_MS) > 0 ? Number(process.env.CONTRACT_MAIL_TIMEOUT_MS) : 20_000);
export async function deliver(message: EmailMessage): Promise<void> {
  const provider = emailProviders.get('smtp');
  if (!provider) throw new EmailUnavailableError();
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([provider.send(message), new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('O servidor de e-mail não respondeu a tempo.')), deliveryTimeoutMs()); })]);
  } finally { clearTimeout(timer); }
}
export const emailConfigured = () => Boolean(emailProviders.get('smtp'));

const esc = (value: string) => value.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]!));
const br = (iso: string | Date) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// Black, gold and white, like the rest of the RM products. Inline styles only: mail clients ignore style sheets.
function layout(providerName: string, title: string, body: string, footer: string): string {
  return `<div style="background:#111;padding:24px 12px;font-family:Arial,Helvetica,sans-serif"><div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden">
<div style="background:#111;padding:18px 24px;border-bottom:3px solid #b8902a"><div style="color:#d4af37;font-size:18px;font-weight:bold">${esc(providerName)}</div><div style="color:#bbb;font-size:12px">RM Restaurant</div></div>
<div style="padding:24px;color:#222;font-size:14px;line-height:1.55"><h2 style="margin:0 0 14px;font-size:17px;color:#111">${esc(title)}</h2>${body}</div>
<div style="padding:14px 24px;background:#f7f3e8;color:#666;font-size:11px;line-height:1.5">${footer}</div></div></div>`;
}
const button = (href: string, label: string) => `<p style="margin:22px 0"><a href="${esc(href)}" style="display:inline-block;background:#111;color:#d4af37;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold;border:1px solid #b8902a">${esc(label)}</a></p>`;
const SAFE_FOOTER = 'Esta mensagem foi enviada pelo RM Restaurant. Se você não reconhece este contrato, ignore o e-mail ou fale com a RM Agência de TI; ninguém pede senhas por e-mail.';

export type MailBase = { providerName: string; contractNumber: string; kind: 'CONTRACT' | 'ADDENDUM'; clientName: string };
const noun = (kind: 'CONTRACT' | 'ADDENDUM') => (kind === 'ADDENDUM' ? 'aditivo' : 'contrato');

export function invitationMail(o: MailBase & { to: string; signerName: string; link: string; expiresAt: Date; message?: string | null; pdf: Buffer; reminder?: boolean }): EmailMessage {
  const what = `${noun(o.kind)} nº ${o.contractNumber}`;
  const body = `<p>Olá, ${esc(o.signerName)}.</p><p>${o.reminder ? 'Reenviamos o convite para a' : 'A ' + esc(o.providerName) + ' enviou para a sua'} assinatura eletrônica do <strong>${esc(what)}</strong> da empresa <strong>${esc(o.clientName)}</strong>.</p>${o.message ? `<p style="background:#f7f3e8;padding:10px 12px;border-left:3px solid #b8902a">${esc(o.message)}</p>` : ''}
<p>Leia todas as cláusulas, confirme a sua identidade e assine pelo link individual abaixo. O PDF segue anexado para a sua conferência.</p>${button(o.link, 'Revisar e assinar')}
<p style="font-size:12px;color:#555">O link é pessoal e expira em <strong>${esc(br(o.expiresAt))}</strong>. Para assinar, você receberá um código de 6 dígitos neste e-mail. Não compartilhe o link.</p>`;
  return {
    to: o.to, subject: `${o.reminder ? 'Lembrete: ' : ''}${o.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} ${o.contractNumber} — assinatura eletrônica | ${o.providerName}`,
    text: `Olá, ${o.signerName}.\n\nO ${what} da empresa ${o.clientName} está disponível para assinatura eletrônica.\nAssine em: ${o.link}\nO link é pessoal e expira em ${br(o.expiresAt)}. O PDF segue anexado.\n\n${o.providerName}`,
    html: layout(o.providerName, `Assinatura eletrônica — ${what}`, body, SAFE_FOOTER),
    attachments: [{ filename: `${o.contractNumber}.pdf`, content: o.pdf, contentType: 'application/pdf' }],
  };
}

export function otpMail(o: MailBase & { to: string; signerName: string; code: string; minutes: number }): EmailMessage {
  const body = `<p>Olá, ${esc(o.signerName)}.</p><p>Seu código para assinar o ${esc(noun(o.kind))} nº <strong>${esc(o.contractNumber)}</strong> é:</p>
<p style="font-size:30px;letter-spacing:8px;font-weight:bold;color:#111;background:#f7f3e8;padding:14px 18px;text-align:center;border:1px solid #b8902a;border-radius:8px">${esc(o.code)}</p>
<p style="font-size:12px;color:#555">O código vale por ${o.minutes} minutos e só pode ser usado neste contrato. Se não foi você quem pediu, ignore esta mensagem.</p>`;
  return { to: o.to, subject: `Seu código de assinatura: ${o.code}`, text: `Seu código para assinar o ${noun(o.kind)} nº ${o.contractNumber}: ${o.code}\nValidade: ${o.minutes} minutos. Se não foi você, ignore.`, html: layout(o.providerName, 'Código de verificação', body, SAFE_FOOTER) };
}

export function signedMail(o: MailBase & { to: string; cc?: string[]; signerName: string; signedAt: Date; pdf: Buffer; hash: string }): EmailMessage {
  const body = `<p>Olá, ${esc(o.signerName)}.</p><p>O ${esc(noun(o.kind))} nº <strong>${esc(o.contractNumber)}</strong> de <strong>${esc(o.clientName)}</strong> foi assinado eletronicamente em <strong>${esc(br(o.signedAt))}</strong>.</p>
<p>Segue anexo o PDF final assinado, que inclui o certificado de assinatura com as evidências (data, hora, IP e hash do documento).</p><p style="font-size:11px;color:#555;word-break:break-all">SHA-256 do documento assinado: ${esc(o.hash)}</p>`;
  return {
    to: o.to, ...(o.cc?.length ? { cc: o.cc } : {}), subject: `${o.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} ${o.contractNumber} assinado | ${o.providerName}`,
    text: `O ${noun(o.kind)} nº ${o.contractNumber} de ${o.clientName} foi assinado em ${br(o.signedAt)}. O PDF assinado segue anexo.`, html: layout(o.providerName, 'Documento assinado', body, SAFE_FOOTER),
    attachments: [{ filename: `${o.contractNumber}-assinado.pdf`, content: o.pdf, contentType: 'application/pdf' }],
  };
}

export function staffMail(o: { to: string; providerName: string; subject: string; lines: string[]; link?: string }): EmailMessage {
  const body = `${o.lines.map(line => `<p>${esc(line)}</p>`).join('')}${o.link ? button(o.link, 'Abrir no painel') : ''}`;
  return { to: o.to, subject: o.subject, text: `${o.lines.join('\n')}${o.link ? `\n${o.link}` : ''}`, html: layout(o.providerName, o.subject, body, 'Aviso automático do RM Painel Admin.') };
}

export function documentMail(o: MailBase & { to: string; cc?: string[]; recipientName: string; pdf: Buffer; signed: boolean }): EmailMessage {
  const what = `${noun(o.kind)} nº ${o.contractNumber}`;
  const body = `<p>Olá, ${esc(o.recipientName)}.</p><p>Reenviamos o ${esc(what)} de <strong>${esc(o.clientName)}</strong>${o.signed ? ' (versão assinada)' : ''}. O PDF segue anexado.</p>`;
  return {
    to: o.to, ...(o.cc?.length ? { cc: o.cc } : {}), subject: `${o.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} ${o.contractNumber}${o.signed ? ' (assinado)' : ''} | ${o.providerName}`,
    text: `Reenviamos o ${what} de ${o.clientName}. O PDF segue anexado.`, html: layout(o.providerName, `${o.kind === 'ADDENDUM' ? 'Aditivo' : 'Contrato'} ${o.contractNumber}`, body, SAFE_FOOTER),
    attachments: [{ filename: `${o.contractNumber}${o.signed ? '-assinado' : ''}.pdf`, content: o.pdf, contentType: 'application/pdf' }],
  };
}
