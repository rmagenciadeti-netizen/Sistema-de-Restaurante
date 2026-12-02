export const onlyDigits = (value: string) => value.replace(/\D/g, '');

// Receita Federal alphanumeric CNPJ (issued since July 2026): 12 letters/digits + 2 numeric check digits. Letters count as their ASCII code minus 48 in the
// same módulo 11 rule, so every numeric CNPJ keeps validating exactly as before.
export const normalizeCnpj = (value: string) => value.toUpperCase().replace(/[^0-9A-Z]/g, '');

// Official check digits (módulo 11); sequences of one repeated character are rejected.
export function isValidCnpj(value: string): boolean {
  const cnpj = normalizeCnpj(value);
  if (!/^[0-9A-Z]{12}\d{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const check = (length: number) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((total, weight, index) => total + weight * (cnpj.charCodeAt(index) - 48), 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return check(12) === Number(cnpj[12]) && check(13) === Number(cnpj[13]);
}

export const formatCnpj = (value: string) => normalizeCnpj(value).replace(/^([0-9A-Z]{2})([0-9A-Z]{3})([0-9A-Z]{3})([0-9A-Z]{4})(\d{2})$/, '$1.$2.$3/$4-$5');
