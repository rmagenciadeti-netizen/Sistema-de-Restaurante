'use strict';

function onlyDigits(v) {
  return String(v || '').replace(/\D+/g, '');
}

function isValidCNPJ(value) {
  const c = onlyDigits(value);
  if (c.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(c)) return false;
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const dv = (weights) => {
    const sum = weights.reduce((acc, w, i) => acc + Number(c[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(w1);
  if (d1 !== Number(c[12])) return false;
  const d2 = dv(w2);
  return d2 === Number(c[13]);
}

function isValidCPF(value) {
  const c = onlyDigits(value);
  if (c.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(c)) return false;
  const dv = (len) => {
    let sum = 0;
    for (let i = 0; i < len; i += 1) sum += Number(c[i]) * (len + 1 - i);
    const r = (sum * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

function validateDoc(doc) {
  const d = onlyDigits(doc);
  if (d.length === 14) return { ok: isValidCNPJ(d), type: 'CNPJ', digits: d };
  if (d.length === 11) return { ok: isValidCPF(d), type: 'CPF', digits: d };
  return { ok: false, type: null, digits: d };
}

function formatCNPJ(value) {
  const c = onlyDigits(value);
  if (c.length !== 14) return value;
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
}

function formatCPF(value) {
  const c = onlyDigits(value);
  if (c.length !== 11) return value;
  return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
}

function formatCEP(value) {
  const c = onlyDigits(value);
  if (c.length !== 8) return value;
  return `${c.slice(0, 5)}-${c.slice(5)}`;
}

module.exports = { onlyDigits, isValidCNPJ, isValidCPF, validateDoc, formatCNPJ, formatCPF, formatCEP };
