import test from 'node:test';
import assert from 'node:assert/strict';
import { matchStatement, parseOfx, parseStatementCsv, reconcileStatement } from './bank-statement';

test('parses OFX transactions with sign and date', () => {
  const ofx = '<OFX><STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261105120000<TRNAMT>150.50<MEMO>PIX RECEBIDO</STMTTRN><STMTTRN><DTPOSTED>20261106<TRNAMT>-80.00<NAME>FORNECEDOR</STMTTRN></OFX>';
  assert.deepEqual(parseOfx(ofx), [{ date: '2026-11-05', amount: 150.5, description: 'PIX RECEBIDO' }, { date: '2026-11-06', amount: -80, description: 'FORNECEDOR' }]);
});

test('parses Brazilian CSV statements', () => {
  const csv = 'Data;Descrição;Valor\n05/11/2026;Pix cliente;"1.234,56"\n06/11/2026;Aluguel;-2.000,00\nlixo;x;y';
  assert.deepEqual(parseStatementCsv(csv), [{ date: '2026-11-05', amount: 1234.56, description: 'Pix cliente' }, { date: '2026-11-06', amount: -2000, description: 'Aluguel' }]);
  assert.deepEqual(parseStatementCsv('a;b\n1;2'), []);
});

test('matches by signed amount within the date tolerance, one entry per line', () => {
  const entries = [
    { id: 'a', type: 'INCOME' as const, amount: 100, date: '2026-11-05', description: '' }, { id: 'b', type: 'INCOME' as const, amount: 100, date: '2026-11-07', description: '' },
    { id: 'c', type: 'EXPENSE' as const, amount: 100, date: '2026-11-05', description: '' }, { id: 'd', type: 'INCOME' as const, amount: 55, date: '2026-10-01', description: '' },
  ];
  const lines = [{ date: '2026-11-06', amount: 100, description: '' }, { date: '2026-11-06', amount: 100, description: '' }, { date: '2026-11-06', amount: 100, description: '' }, { date: '2026-11-06', amount: -100, description: '' }];
  const result = matchStatement(lines, entries);
  assert.deepEqual(result.matches.map(match => match.entryId), ['a', 'b', null, 'c']);
  assert.deepEqual(result.unmatchedEntries.map(entry => entry.id), ['d']);
});

test('reconciles exact matches and classifies fee, partial, duplicate and unmatched divergences', () => {
  const entries = [
    { id: 'exact', type: 'INCOME' as const, amount: 100, date: '2026-11-05', description: 'Venda 1' },
    { id: 'fee', type: 'INCOME' as const, amount: 200, date: '2026-11-05', description: 'Venda cartão' },
    { id: 'partial', type: 'INCOME' as const, amount: 500, date: '2026-11-05', description: 'Venda parcial' },
    { id: 'missing', type: 'INCOME' as const, amount: 75, date: '2026-11-05', description: 'Venda sem extrato' },
  ];
  const lines = [
    { date: '2026-11-06', amount: 100, description: 'PIX' },
    { date: '2026-11-06', amount: 100, description: 'PIX repetido' },
    { date: '2026-11-06', amount: 194, description: 'Cartão líquido' },
    { date: '2026-11-06', amount: 300, description: 'Parcial' },
    { date: '2026-11-06', amount: 10, description: 'Depósito avulso' },
  ];
  const result = reconcileStatement(lines, entries, { toleranceDays: 3, maxFeeRate: 0.15 });
  assert.deepEqual(result.matches.map(match => match.entryId), ['exact', null, null, null, null]);
  const byType = (type: string) => result.divergences.filter(item => item.type === type);
  assert.equal(byType('DUPLICATE_PAYMENT')[0].suggestionEntryId, 'exact');
  assert.equal(byType('FEE_DIVERGENCE')[0].suggestionEntryId, 'fee');
  assert.equal(byType('FEE_DIVERGENCE')[0].difference, 6);
  assert.equal(byType('PARTIAL_RECEIPT')[0].suggestionEntryId, 'partial');
  assert.equal(byType('PARTIAL_RECEIPT')[0].difference, 200);
  assert.equal(byType('UNMATCHED_LINE')[0].line?.amount, 10);
  assert.deepEqual(byType('UNMATCHED_ENTRY').map(item => item.entryId), ['missing']);
  assert.deepEqual(result.suggestedEntryIds.sort(), ['fee', 'partial']);
});

test('a line within 15% of the expected amount is a fee divergence, not a partial receipt', () => {
  const entries = [{ id: 'sale', type: 'INCOME' as const, amount: 120, date: '2026-11-05', description: 'Venda' }];
  const feeLine = reconcileStatement([{ date: '2026-11-05', amount: 115.2, description: 'Cartão' }], entries);
  assert.equal(feeLine.divergences[0].type, 'FEE_DIVERGENCE');
  const partialLine = reconcileStatement([{ date: '2026-11-05', amount: 60, description: 'Parcial' }], entries);
  assert.equal(partialLine.divergences[0].type, 'PARTIAL_RECEIPT');
  assert.deepEqual(partialLine.matches.map(match => match.entryId), [null]);
});
