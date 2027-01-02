'use strict';

class HttpError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.detail = detail;
  }
}

async function fetchJson(url, options = {}) {
  const timeoutMs = options.timeoutMs || 10000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let body = null;
    const ct = res.headers.get('content-type') || '';
    if (text) {
      try { body = JSON.parse(text); } catch { body = ct.includes('json') ? null : text; }
    }
    return { ok: res.ok, status: res.status, headers: res.headers, body, text };
  } catch (err) {
    if (err.name === 'AbortError') throw new HttpError(`Tempo esgotado ao conectar em ${new URL(url).host}`, 504);
    throw new HttpError(`Falha de conexão com ${safeHost(url)}: ${err.cause?.code || err.message}`, 502);
  } finally {
    clearTimeout(timer);
  }
}

function safeHost(url) {
  try { return new URL(url).host; } catch { return url; }
}

module.exports = { fetchJson, HttpError, safeHost };
