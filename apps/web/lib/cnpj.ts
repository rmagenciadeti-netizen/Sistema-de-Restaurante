export const onlyDigits = (value: string) => value.replace(/\D/g, '');

// Same rule as the API (apps/api/src/lib/cnpj.ts), including the alphanumeric CNPJ issued since July 2026; the server stays the authority.
export const normalizeCnpj = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, '');

export function isValidCnpj(value: string): boolean {
  const cnpj = normalizeCnpj(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const check = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const rest = weights.reduce((total, weight, index) => total + weight * (cnpj.charCodeAt(index) - 48), 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(cnpj[12]) && check(13) === Number(cnpj[13]);
}

export const maskCnpj = (value: string) => normalizeCnpj(value).slice(0, 14).replace(/^([0-9A-Z]{2})([0-9A-Z])/, '$1.$2').replace(/^([0-9A-Z]{2})\.([0-9A-Z]{3})([0-9A-Z])/, '$1.$2.$3').replace(/\.([0-9A-Z]{3})([0-9A-Z])/, '.$1/$2').replace(/([0-9A-Z]{4})(\d)/, '$1-$2');
