export const onlyDigits = (value: string) => value.replace(/\D/g, '');

// 000.000.000-00 while typing; more than 11 digits is a CNPJ (00.000.000/0000-00), as accepted by "CPF/CNPJ na nota".
export function maskDocument(value: string): string {
  const d = onlyDigits(value).slice(0, 14);
  if (d.length <= 11) return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1-$2');
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}

const allEqual = (digits: string) => /^(\d)\1+$/.test(digits);

export function isValidCpf(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 11 || allEqual(d)) return false;
  for (const length of [9, 10]) {
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(d[index]) * (length + 1 - index);
    if (((sum * 10) % 11) % 10 !== Number(d[length])) return false;
  }
  return true;
}

export function isValidCnpj(value: string): boolean {
  const d = onlyDigits(value);
  if (d.length !== 14 || allEqual(d)) return false;
  for (const length of [12, 13]) {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let sum = 0;
    for (let index = 0; index < length; index += 1) sum += Number(d[index]) * weights[index];
    if ((sum % 11 < 2 ? 0 : 11 - (sum % 11)) !== Number(d[length])) return false;
  }
  return true;
}

export const isValidDocument = (value: string) => isValidCpf(value) || isValidCnpj(value);

// (11) 99999-9999 while typing; keeps a country code the customer typed.
export function maskPhone(value: string): string {
  let d = onlyDigits(value);
  const prefix = d.length > 11 && d.startsWith('55') ? '+55 ' : '';
  if (prefix) d = d.slice(2);
  d = d.slice(0, 11);
  if (d.length === 0) return prefix.trim();
  if (d.length <= 2) return `${prefix}(${d}`;
  const area = `(${d.slice(0, 2)}) `;
  const rest = d.slice(2);
  return `${prefix}${area}${rest.length > 4 ? `${rest.slice(0, rest.length - 4)}-${rest.slice(-4)}` : rest}`;
}

export const isValidPhone = (value: string) => { const d = onlyDigits(value); const local = d.startsWith('55') && d.length > 11 ? d.slice(2) : d; return local.length === 10 || local.length === 11; };

export const maskCep = (value: string) => { const d = onlyDigits(value).slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };

// The document shown back to the customer without exposing it entirely: 529.***.***-25
export function hideDocument(digits: string): string {
  const d = onlyDigits(digits);
  return d.length === 11 ? `${d.slice(0, 3)}.***.***-${d.slice(9)}` : d.length === 14 ? `${d.slice(0, 2)}.***.***/****-${d.slice(12)}` : '';
}
