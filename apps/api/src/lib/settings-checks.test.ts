import test from 'node:test';
import assert from 'node:assert/strict';
import { brandingIdentityOf, SETTINGS_SECTIONS } from './settings';
import { settingsSectionIssues } from './settings-checks';
import { isPublicStoreImageKind, isStoreImageKind, STORE_IMAGE_KINDS } from './store-images';

const scheduling = (patch: object) => SETTINGS_SECTIONS.scheduling.parse(patch);

test('scheduling blocked period and slots are validated', () => {
  assert.deepEqual(settingsSectionIssues('scheduling', scheduling({})), []);
  assert.deepEqual(settingsSectionIssues('scheduling', scheduling({ blockedFrom: '2026-12-24', blockedTo: '2026-12-24' })), []);
  assert.equal(settingsSectionIssues('scheduling', scheduling({ blockedFrom: '2026-12-25', blockedTo: '2026-12-24' })).length, 1);
  assert.equal(settingsSectionIssues('scheduling', scheduling({ blockedFrom: '2026-12-25' })).length, 1);
  assert.equal(settingsSectionIssues('scheduling', scheduling({ slots: [{ day: 1, start: '12:00', end: '12:00' }] })).length, 1);
});

test('weekly hours need start before end', () => {
  assert.deepEqual(settingsSectionIssues('hours', SETTINGS_SECTIONS.hours.parse({ weekly: [{ day: 1, start: '09:00', end: '18:00' }] })), []);
  assert.equal(settingsSectionIssues('hours', SETTINGS_SECTIONS.hours.parse({ weekly: [{ day: 1, start: '18:00', end: '09:00' }] })).length, 1);
});

test('visual identity: branding accepts the four identities and old PDV values, and CUSTOM_LOGO is a public image kind', () => {
  for (const identity of ['CROWN', 'CHEF', 'ROBOT', 'CUSTOM']) {
    assert.equal(SETTINGS_SECTIONS.branding.parse({ identity }).identity, identity);
  }
  assert.equal(SETTINGS_SECTIONS.branding.parse({}).identity, 'CROWN', 'existing clients keep the current crown without saving anything');
  assert.equal(SETTINGS_SECTIONS.branding.safeParse({ identity: 'UNKNOWN' }).success, false);
  assert.equal(brandingIdentityOf(null), 'CROWN');
  assert.equal(brandingIdentityOf({ branding: { identity: 'CHEF' } }), 'CHEF');
  assert.equal(brandingIdentityOf({ branding: { identity: 'CUSTOM' } }), 'CUSTOM');
  assert.equal(brandingIdentityOf({ branding: { identity: 'ROBOT' } }), 'ROBOT');
  assert.equal(brandingIdentityOf({ branding: { identity: 'SOMETHING' } }), 'CROWN', 'unknown stored values fall back to the crown');
  assert.equal(brandingIdentityOf({ branding: 'broken' }), 'CROWN');
  // The PDV keeps ROBOT and LOGO and adds the current crown and the original chef hat.
  for (const identity of ['ROBOT', 'LOGO', 'CROWN', 'CHEF']) {
    assert.equal(SETTINGS_SECTIONS.pdv.parse({ identity }).identity, identity);
  }
  assert.equal(isStoreImageKind('CUSTOM_LOGO'), true);
  assert.equal(isPublicStoreImageKind('CUSTOM_LOGO'), true, 'every screen shows the custom logo without sign-in');
  assert.equal(isPublicStoreImageKind('FISCAL_LOGO'), false, 'role-specific logos stay behind auth');
  assert.ok((STORE_IMAGE_KINDS as readonly string[]).includes('CUSTOM_LOGO'));
});
