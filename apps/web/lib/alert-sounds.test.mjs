import assert from 'node:assert/strict';
import test from 'node:test';

const lib = () => import('./alert-sounds.ts');

test('os quatro sons da operação (e a falha) têm padrões distintos, identificáveis sem olhar a tela', async () => {
  const { ALERT_SOUND_KEYS, ALERT_SOUND_PATTERNS } = await lib();
  assert.deepEqual(ALERT_SOUND_KEYS, ['newOrder', 'printDone', 'waiterCall', 'humanHandoff', 'printFailure']);
  const shapes = ALERT_SOUND_KEYS.map(key => JSON.stringify(ALERT_SOUND_PATTERNS[key]));
  assert.equal(new Set(shapes).size, ALERT_SOUND_KEYS.length, 'cada evento tem um padrão próprio');
  for (const key of ALERT_SOUND_KEYS) {
    const tones = ALERT_SOUND_PATTERNS[key];
    assert.ok(tones.length >= 2, `${key} tem mais de um tom`);
    for (const tone of tones) {
      assert.ok(Number.isFinite(tone.freq) && tone.freq > 0 && tone.freq < 4000, `${key}: frequência audível`);
      assert.ok(Number.isFinite(tone.at) && tone.at >= 0 && Number.isFinite(tone.duration) && tone.duration > 0, `${key}: tempos válidos`);
    }
  }
  // Ritmo diferente entre os eventos principais: o "ding-dong" do garçom dura bem mais que o bip ascendente do pedido.
  const span = key => Math.max(...ALERT_SOUND_PATTERNS[key].map(tone => tone.at + tone.duration));
  assert.ok(span('waiterCall') > span('newOrder') * 1.5);
  assert.ok(span('humanHandoff') > span('printDone'));
});

test('preferências de som: padrão ligado, volume limitado a 0–1 e gravação segura sem localStorage (node)', async () => {
  const { loadAlertSoundPrefs, saveAlertSoundPrefs, playAlertSound } = await lib();
  const prefs = loadAlertSoundPrefs();
  assert.equal(prefs.enabled.newOrder, true);
  assert.equal(prefs.enabled.waiterCall, true);
  assert.equal(prefs.repeatUrgent, false);
  for (const key of Object.keys(prefs.volume)) assert.ok(prefs.volume[key] > 0 && prefs.volume[key] <= 1);
  assert.doesNotThrow(() => saveAlertSoundPrefs(prefs), 'sem window/localStorage no node, gravar não pode quebrar');
  assert.equal(loadAlertSoundPrefs().enabled.printDone, true);
  // Áudio bloqueado/indisponível (sem AudioContext no node): tocar devolve false e nada quebra.
  assert.equal(playAlertSound('newOrder', prefs), false);
});