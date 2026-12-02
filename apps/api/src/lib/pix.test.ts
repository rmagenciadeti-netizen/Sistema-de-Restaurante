import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPixCode, crc16, normalizePixKey, pixForOrder, pixTxid } from './pix';

// Reads a BR Code back: [id, value] pairs of the first level.
function fields(code: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (let at = 0; at < code.length;) { const length = Number(code.slice(at + 2, at + 4)); result[code.slice(at, at + 2)] = code.slice(at + 4, at + 4 + length); at += 4 + length; }
  return result;
}

test('pix: the CRC is the standard CRC-16/CCITT-FALSE and matches the example of the Central Bank manual', () => {
  assert.equal(crc16('123456789'), '29B1');
  assert.equal(crc16('00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304'), '1D3D');
});

test('pix: keys are accepted in the five kinds the banks know, normalized as the bank wants them', () => {
  assert.deepEqual(normalizePixKey('529.982.247-25'), { key: '52998224725', type: 'CPF' });
  assert.deepEqual(normalizePixKey('11.222.333/0001-81'), { key: '11222333000181', type: 'CNPJ' });
  assert.deepEqual(normalizePixKey('  Contato@Restaurante.com.br '), { key: 'contato@restaurante.com.br', type: 'EMAIL' });
  assert.deepEqual(normalizePixKey('+55 (11) 99999-8888'), { key: '+5511999998888', type: 'PHONE' });
  assert.deepEqual(normalizePixKey('123E4567-E12B-12D1-A456-426655440000'), { key: '123e4567-e12b-12d1-a456-426655440000', type: 'EVP' });
  for (const bad of ['', '   ', '11999998888', '123.456.789-00', '11.222.333/0001-80', 'sem-arroba', '+1 555 0100', 'x'.repeat(78)]) assert.equal(normalizePixKey(bad), null, `"${bad}" is not a Pix key`);
});

test('pix: the code carries the key, the value of the order, the restaurant and the order code, and is sealed by its CRC', () => {
  const code = buildPixCode({ key: '52998224725', merchantName: 'Lanchonete São João & Cia', city: 'São Paulo', amount: 63.8, txid: pixTxid('P-MX5R7UQA0O') });
  assert.equal(code.slice(-8, -4), '6304');
  assert.equal(code.slice(-4), crc16(code.slice(0, -4)), 'the CRC covers everything before it');
  const top = fields(code);
  assert.deepEqual([top['00'], top['01'], top['52'], top['53'], top['54'], top['58'], top['59'], top['60']], ['01', '11', '0000', '986', '63.80', 'BR', 'LANCHONETE SAO JOAO CIA', 'SAO PAULO']);
  assert.deepEqual(fields(top['26']), { '00': 'br.gov.bcb.pix', '01': '52998224725' });
  assert.deepEqual(fields(top['62']), { '05': 'PMX5R7UQA0O' });
  assert.equal(pixTxid('!!!'), '***', 'a code without letters or digits falls back to the generic id');
  const long = buildPixCode({ key: 'a@b.co', merchantName: 'N'.repeat(40), city: 'C'.repeat(30), amount: 1, txid: 'T'.repeat(40) });
  assert.deepEqual([fields(long)['59'].length, fields(long)['60'].length, fields(fields(long)['62'])['05'].length], [25, 15, 25], 'the fields respect the limits of the standard');
  assert.throws(() => buildPixCode({ key: 'a@b.co', merchantName: 'X', city: 'Y', amount: 0, txid: '***' }), /INVALID_PIX_AMOUNT/);
});

test('pix: an order gets a code only when the restaurant has a valid key', () => {
  const base = { merchantName: 'Vitrine', city: 'Sinop', total: 63.82, orderCode: 'P-ABC123' };
  const charge = pixForOrder({ ...base, pixKey: '+5566999123456' });
  assert.deepEqual([charge?.amount, fields(charge!.code)['54']], [63.82, '63.82']);
  assert.equal(pixForOrder({ ...base, pixKey: '' }), null);
  assert.equal(pixForOrder({ ...base, pixKey: 'não é chave' }), null);
  assert.equal(pixForOrder({ ...base, pixKey: '+5566999123456', total: 0 }), null);
});
