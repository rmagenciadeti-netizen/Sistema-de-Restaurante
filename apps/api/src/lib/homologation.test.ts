import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOMOLOGATION_STATUS_LABEL, JUSTIFIED_ACTIONS, nextStatus, transitionProblem } from './homologation';
import { licenseDenial } from './licensing';

// The golden path of the homologation flow: developed → requested → analyzed → approved → published.
test('the homologation flow follows the order of the owner: request, analysis, decision, publication', () => {
  assert.equal(transitionProblem('IN_DEVELOPMENT', 'submit'), null);
  assert.equal(nextStatus('IN_DEVELOPMENT', 'submit'), 'AWAITING_HOMOLOGATION');
  assert.equal(nextStatus('AWAITING_HOMOLOGATION', 'start-review'), 'IN_REVIEW');
  assert.equal(nextStatus('IN_REVIEW', 'approve'), 'APPROVED');
  assert.equal(nextStatus('APPROVED', 'publish'), 'PUBLISHED');
  assert.equal(nextStatus('PUBLISHED', 'suspend'), 'SUSPENDED');
  assert.equal(nextStatus('SUSPENDED', 'reactivate'), 'PUBLISHED');
});

test('rejection needs the module to be in review and reanalysis reopens decided flows', () => {
  assert.equal(nextStatus('IN_REVIEW', 'reject'), 'REJECTED');
  assert.equal(nextStatus('REJECTED', 'reanalyze'), 'IN_REVIEW');
  assert.equal(nextStatus('APPROVED', 'reanalyze'), 'IN_REVIEW');
  assert.equal(nextStatus('PUBLISHED', 'reanalyze'), 'IN_REVIEW');
  // Corrections go back to "Aguardando homologação" so the submission happens again.
  assert.equal(nextStatus('IN_REVIEW', 'request-changes'), 'AWAITING_HOMOLOGATION');
});

test('illegal transitions are refused with a readable message, never silently', () => {
  assert.match(transitionProblem('PUBLISHED', 'approve') ?? '', /não é permitida/);
  assert.match(transitionProblem('AWAITING_HOMOLOGATION', 'publish') ?? '', /não é permitida/);
  assert.match(transitionProblem('IN_REVIEW', 'submit') ?? '', /não é permitida/);
  assert.match(transitionProblem('IN_DEVELOPMENT', 'unknown-action' as never) ?? '', /desconhecida/);
});

test('reject, request-changes and suspend always demand a written justification', () => {
  assert.deepEqual([...JUSTIFIED_ACTIONS].sort(), ['reject', 'request-changes', 'suspend']);
});

test('every state has a Portuguese label for the panel', () => {
  for (const status of ['IN_DEVELOPMENT', 'AWAITING_HOMOLOGATION', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED', 'SUSPENDED'] as const) {
    assert.ok(HOMOLOGATION_STATUS_LABEL[status].length > 3, `missing label for ${status}`);
  }
});

// §7: the legacy "no license row = unrestricted" rule never applies to the RM Central de Comando.
test('the command-center module requires an explicit grant even without a license row', () => {
  const url = '/api/v1/command-center/overview';
  assert.match(licenseDenial(null, [], url) ?? '', /RM Central de Comando/, 'no license + no grant = blocked');
  assert.equal(licenseDenial(null, ['command-center'], url), null, 'no license but an explicit grant = allowed (the legacy exception is intentional for this module)');
  // The other modules keep the legacy behaviour: without a license row nothing is gated.
  assert.equal(licenseDenial(null, [], '/api/v1/orders'), null);
  // With an active license the general rule still applies to the Central.
  const license = { status: 'ACTIVE' as never, validUntil: null };
  assert.match(licenseDenial(license, [], url) ?? '', /RM Central de Comando|not included/);
  assert.equal(licenseDenial(license, ['command-center'], url), null);
});

test('support stays reachable in every license situation, as before', () => {
  const suspended = { status: 'SUSPENDED' as never, validUntil: null };
  assert.equal(licenseDenial(suspended, [], '/api/v1/support'), null);
});
