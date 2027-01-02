'use strict';

// Regras de boleto bancário (FEBRABAN):
// - Código de barras: 44 dígitos = banco(3) + moeda(1) + DV(1) + fator vencimento(4) + valor(10) + campo livre(25)
// - Linha digitável: 47 dígitos = campo1(9)+DV1 + campo2(10)+DV2 + campo3(10)+DV3 + DV geral(1) + fator(4)+valor(10)
// - DV dos campos: módulo 10; DV do código de barras: módulo 11 (pesos 2..9)
// - Fator de vencimento: dias desde 07/10/1997; após 22/02/2025 reiniciou em 1000 (base 22/02/2025).

const BASE_DATE_OLD = Date.UTC(1997, 9, 7);
const BASE_DATE_NEW = Date.UTC(2025, 1, 22);
const DAY_MS = 86400000;

function onlyDigits(v) {
  return String(v == null ? '' : v).replace(/\D+/g, '');
}

function toDateUTC(dateStr) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateStr));
  if (!m) throw new Error(`Data inválida: ${dateStr}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function fatorVencimento(dateStr) {
  const t = toDateUTC(dateStr);
  if (t >= BASE_DATE_NEW) {
    const fator = 1000 + Math.round((t - BASE_DATE_NEW) / DAY_MS);
    if (fator > 9999) throw new Error('Data de vencimento fora do intervalo do fator de vencimento (máx. ~24 anos).');
    return fator;
  }
  const fator = Math.round((t - BASE_DATE_OLD) / DAY_MS);
  if (fator < 1000 || fator > 9999) throw new Error('Data de vencimento fora do intervalo do fator de vencimento.');
  return fator;
}

function vencimentoFromFator(fator) {
  const f = Number(fator);
  if (!Number.isInteger(f) || f < 1000 || f > 9999) return null;
  // Ciclo vigente (pós 22/02/2025): fator = 1000 + dias desde 22/02/2025.
  const d = new Date(BASE_DATE_NEW + (f - 1000) * DAY_MS);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function mod10(digits) {
  let sum = 0;
  let weight = 2;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let prod = Number(digits[i]) * weight;
    if (prod > 9) prod = Math.floor(prod / 10) + (prod % 10);
    sum += prod;
    weight = weight === 2 ? 1 : 2;
  }
  return (10 - (sum % 10)) % 10;
}

function mod11Barcode(digits43) {
  let sum = 0;
  let weight = 2;
  for (let i = digits43.length - 1; i >= 0; i -= 1) {
    sum += Number(digits43[i]) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const r = sum % 11;
  const dv = 11 - r;
  if (dv === 0 || dv === 10 || dv === 11) return 1;
  return dv;
}

function buildCampoLivre({ bankCode, nossoNumero, carteira = '017', conta = '000001', reservado = '0000' }) {
  const nn = onlyDigits(nossoNumero).padStart(11, '0');
  if (nn.length !== 11) throw new Error('Nosso número deve ter 11 dígitos.');
  const cart = onlyDigits(carteira).padStart(3, '0').slice(-3);
  const cta = onlyDigits(conta).padStart(7, '0').slice(-7);
  const res = onlyDigits(reservado || '0').padStart(4, '0').slice(-4);
  const campo = `${cart}${nn}${cta}${res}`;
  if (campo.length !== 25) throw new Error('Campo livre inválido.');
  return campo;
}

function buildBarcode({ bankCode, amount, dueDate, campoLivre, currency = '9' }) {
  const banco = onlyDigits(bankCode).padStart(3, '0').slice(-3);
  const fator = fatorVencimento(dueDate);
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isFinite(cents) || cents < 0) throw new Error('Valor inválido para boleto.');
  const valor = String(cents).padStart(10, '0');
  if (valor.length !== 10) throw new Error('Valor acima do limite do boleto.');
  const livre = onlyDigits(campoLivre);
  if (livre.length !== 25) throw new Error('Campo livre deve ter 25 dígitos.');
  const semDv = `${banco}${currency}${fator}${valor}${livre}`; // 43 dígitos
  const dv = mod11Barcode(semDv);
  const barcode = `${banco}${currency}${dv}${fator}${valor}${livre}`;
  return { barcode, dv, fator, valor, banco, moeda: currency, campoLivre: livre };
}

function linhaFromBarcode(barcode) {
  const bc = onlyDigits(barcode);
  if (bc.length !== 44) throw new Error('Código de barras deve ter 44 dígitos.');
  const banco = bc.slice(0, 3);
  const moeda = bc.slice(3, 4);
  const dv = bc.slice(4, 5);
  const fator = bc.slice(5, 9);
  const valor = bc.slice(9, 19);
  const livre = bc.slice(19, 44);
  const f1 = `${banco}${moeda}${livre.slice(0, 5)}`;
  const f2 = livre.slice(5, 15);
  const f3 = livre.slice(15, 25);
  const c1 = `${f1}${mod10(f1)}`;
  const c2 = `${f2}${mod10(f2)}`;
  const c3 = `${f3}${mod10(f3)}`;
  const linha = `${c1}${c2}${c3}${dv}${fator}${valor}`;
  return {
    linha,
    fields: { c1, c2, c3, dv, fator, valor },
  };
}

function formatLinhaDigitavel(linha) {
  const l = onlyDigits(linha);
  if (l.length !== 47) return linha;
  return `${l.slice(0, 5)}.${l.slice(5, 10)} ${l.slice(10, 15)}.${l.slice(15, 21)} ${l.slice(21, 26)}.${l.slice(26, 32)} ${l.slice(32, 33)} ${l.slice(33)}`;
}

function decodeLinhaDigitavel(linha) {
  const l = onlyDigits(linha);
  const errors = [];
  if (l.length !== 47) {
    return { ok: false, errors: ['Linha digitável deve ter 47 dígitos.'] };
  }
  const c1 = l.slice(0, 9);
  const d1 = l.slice(9, 10);
  const c2 = l.slice(10, 20);
  const d2 = l.slice(20, 21);
  const c3 = l.slice(21, 31);
  const d3 = l.slice(31, 32);
  const dvGeral = l.slice(32, 33);
  const fator = l.slice(33, 37);
  const valor = l.slice(37, 47);
  if (String(mod10(c1)) !== d1) errors.push('DV do campo 1 inválido.');
  if (String(mod10(c2)) !== d2) errors.push('DV do campo 2 inválido.');
  if (String(mod10(c3)) !== d3) errors.push('DV do campo 3 inválido.');
  const banco = c1.slice(0, 3);
  const moeda = c1.slice(3, 4);
  const livre = `${c1.slice(4)}${c2}${c3}`;
  const semDv = `${banco}${moeda}${fator}${valor}${livre}`;
  const dvCalc = mod11Barcode(semDv);
  if (String(dvCalc) !== dvGeral) errors.push('DV geral (módulo 11) inválido.');
  const barcode = `${banco}${moeda}${dvGeral}${fator}${valor}${livre}`;
  return {
    ok: errors.length === 0,
    errors,
    barcode,
    bankCode: banco,
    currency: moeda,
    dv: dvGeral,
    fator,
    amount: Number(valor) / 100,
    dueDate: vencimentoFromFator(fator),
  };
}

function generateNossoNumero({ bankCode, sequential }) {
  const prefix = onlyDigits(bankCode).padStart(2, '0').slice(-2);
  const seq = String(Number(sequential) % 1000000000).padStart(9, '0');
  return `${prefix}${seq}`;
}

function isValidNossoNumero(nn) {
  const v = onlyDigits(nn);
  return /^\d{11}$/.test(v) && !/^0+$/.test(v);
}

/**
 * Gera os dados completos de um boleto (nosso número, código de barras e linha digitável).
 */
function gerarBoleto({ bankCode, sequential, amount, dueDate, carteira, conta, reservado, currency }) {
  if (!/^\d{1,3}$/.test(String(bankCode || ''))) throw new Error('Código do banco inválido.');
  const nossoNumero = generateNossoNumero({ bankCode, sequential });
  const campoLivre = buildCampoLivre({ bankCode, nossoNumero, carteira, conta, reservado });
  const { barcode, fator } = buildBarcode({ bankCode, amount, dueDate, campoLivre, currency });
  const { linha } = linhaFromBarcode(barcode);
  return {
    nossoNumero,
    campoLivre,
    codigoBarras: barcode,
    linhaDigitavel: linha,
    linhaFormatada: formatLinhaDigitavel(linha),
    fatorVencimento: fator,
    amount: Number(amount),
    dueDate,
  };
}

// CRC16-CCITT (0xFFFF) usado no BR Code (PIX Copia e Cola)
function crc16(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i += 1) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(id, value) {
  const v = String(value);
  return `${id}${String(v.length).padStart(2, '0')}${v}`;
}

function makePixCopiaECola({ key, name, city, amount, txid }) {
  if (!key) return null;
  const clean = (s, max) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 ]/g, '').toUpperCase().slice(0, max);
  const merchant = tlv('00', 'BR.GOV.BCB.PIX') + tlv('01', key);
  const payload =
    tlv('00', '01') +
    tlv('26', merchant) +
    tlv('52', '0000') +
    tlv('53', '986') +
    (amount ? tlv('54', Number(amount).toFixed(2)) : '') +
    tlv('58', 'BR') +
    tlv('59', clean(name, 25) || 'RM AGENCIA DE TI') +
    tlv('60', clean(city, 15) || 'SAO PAULO') +
    tlv('62', tlv('05', String(txid || '***').replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || '***')) +
    '6304';
  return payload + crc16(payload);
}

module.exports = {
  onlyDigits,
  fatorVencimento,
  vencimentoFromFator,
  mod10,
  mod11Barcode,
  buildCampoLivre,
  buildBarcode,
  linhaFromBarcode,
  formatLinhaDigitavel,
  decodeLinhaDigitavel,
  generateNossoNumero,
  isValidNossoNumero,
  gerarBoleto,
  crc16,
  makePixCopiaECola,
};
