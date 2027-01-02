'use strict';

// Cliente SMTP mínimo (fallback quando nodemailer não está disponível).
// Suporta EHLO, STARTTLS (porta 587), TLS implícito (porta 465), AUTH LOGIN e envio de mensagem texto/HTML simples.

const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');

function readReply(socket, state) {
  return new Promise((resolve, reject) => {
    let buffer = state.buffer;
    let lines = [];
    const check = () => {
      let idx;
      while ((idx = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        lines.push(line);
        if (/^\d{3} /.test(line)) {
          state.buffer = buffer;
          resolve({ code: Number(line.slice(0, 3)), lines, text: lines.join('\n') });
          return true;
        }
      }
      return false;
    };
    if (check()) return;
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      if (check()) cleanup();
    };
    const onError = (err) => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(new Error('Conexão SMTP encerrada inesperadamente.')); };
    const cleanup = () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

async function connect({ host, port, secure, rejectUnauthorized = true }) {
  const state = { buffer: '' };
  const socket = await new Promise((resolve, reject) => {
    const opts = { host, port, rejectUnauthorized, servername: host };
    const s = secure ? tls.connect(opts) : net.connect({ host, port });
    const evt = secure ? 'secureConnect' : 'connect';
    s.once(evt, () => resolve(s));
    s.once('error', reject);
    const timer = setTimeout(() => { s.destroy(); reject(new Error('Tempo esgotado ao conectar no SMTP.')); }, 12000);
    s.once(evt, () => clearTimeout(timer));
  });
  return { socket, state };
}

async function upgradeTLS(socket, host, rejectUnauthorized) {
  return new Promise((resolve, reject) => {
    const secured = tls.connect({ socket, servername: host, rejectUnauthorized });
    secured.once('secureConnect', () => resolve(secured));
    secured.once('error', reject);
  });
}

function cmd(socket, state, line) {
  socket.write(`${line}\r\n`);
  return readReply(socket, state);
}

function encodeHeader(str) {
  const s = String(str || '');
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  return `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`;
}

function buildMessage({ from, to, subject, text, html, replyTo }) {
  const boundary = `rmg-${Date.now().toString(36)}`;
  const headers = [
    `From: ${from}`,
    `To: ${Array.isArray(to) ? to.join(', ') : to}`,
    replyTo ? `Reply-To: ${replyTo}` : null,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${Date.now()}.${Math.random().toString(36).slice(2)}@rm-gestao>`,
    'MIME-Version: 1.0',
  ].filter(Boolean);
  if (html) {
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    return [
      headers.join('\r\n'),
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      text || '',
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      html,
      `--${boundary}--`,
      '',
    ].join('\r\n');
  }
  headers.push('Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit');
  return [headers.join('\r\n'), '', text || '', ''].join('\r\n');
}

async function sendMail(config, message) {
  const {
    host, port = 587, secure = false, user, password, from, rejectUnauthorized = true,
  } = config;
  if (!host) throw new Error('Servidor SMTP não configurado.');
  let { socket, state } = await connect({ host, port, secure, rejectUnauthorized });
  const close = () => { try { socket.end(); socket.destroy(); } catch { /* ignore */ } };
  try {
    let r = await readReply(socket, state);
    if (r.code !== 220) throw new Error(`SMTP saudação inesperada: ${r.text}`);
    const hostname = os.hostname() || 'localhost';
    r = await cmd(socket, state, `EHLO ${hostname}`);
    if (r.code !== 250) throw new Error(`SMTP EHLO falhou: ${r.text}`);
    if (!secure && r.lines.some((l) => /STARTTLS/i.test(l))) {
      r = await cmd(socket, state, 'STARTTLS');
      if (r.code !== 220) throw new Error(`SMTP STARTTLS falhou: ${r.text}`);
      state.buffer = '';
      socket = await upgradeTLS(socket, host, rejectUnauthorized);
      r = await cmd(socket, state, `EHLO ${hostname}`);
      if (r.code !== 250) throw new Error(`SMTP EHLO pós-TLS falhou: ${r.text}`);
    }
    if (user) {
      r = await cmd(socket, state, 'AUTH LOGIN');
      if (r.code !== 334) throw new Error(`SMTP AUTH LOGIN rejeitado: ${r.text}`);
      r = await cmd(socket, state, Buffer.from(String(user), 'utf8').toString('base64'));
      if (r.code !== 334) throw new Error(`SMTP usuário rejeitado: ${r.text}`);
      r = await cmd(socket, state, Buffer.from(String(password || ''), 'utf8').toString('base64'));
      if (r.code !== 235) throw new Error(`SMTP autenticação falhou: ${r.text}`);
    }
    const fromAddr = from || user;
    const envelopeFrom = /<([^>]+)>/.exec(fromAddr || '')?.[1] || fromAddr;
    const recipients = (Array.isArray(message.to) ? message.to : [message.to]).map((t) => (/<([^>]+)>/.exec(t)?.[1] || t));
    r = await cmd(socket, state, `MAIL FROM:<${envelopeFrom}>`);
    if (r.code !== 250) throw new Error(`SMTP MAIL FROM rejeitado: ${r.text}`);
    for (const rcpt of recipients) {
      r = await cmd(socket, state, `RCPT TO:<${rcpt}>`);
      if (r.code !== 250 && r.code !== 251) throw new Error(`SMTP RCPT TO rejeitado (${rcpt}): ${r.text}`);
    }
    r = await cmd(socket, state, 'DATA');
    if (r.code !== 354) throw new Error(`SMTP DATA rejeitado: ${r.text}`);
    const raw = buildMessage({ from: fromAddr, to: message.to, subject: message.subject, text: message.text, html: message.html, replyTo: message.replyTo });
    // dot-stuffing
    const stuffed = raw.split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n');
    socket.write(`${stuffed}\r\n.\r\n`);
    r = await readReply(socket, state);
    if (r.code !== 250) throw new Error(`SMTP envio rejeitado: ${r.text}`);
    try { await cmd(socket, state, 'QUIT'); } catch { /* ignore */ }
    close();
    return { ok: true, response: r.text, messageId: /ok/i.test(r.text) ? r.text : '' };
  } catch (err) {
    close();
    throw err;
  }
}

module.exports = { sendMail, buildMessage, encodeHeader };
