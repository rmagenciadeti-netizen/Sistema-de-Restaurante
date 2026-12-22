'use client';

// Sons da Central Global de Alertas — four distinct, recognizable patterns generated with the WebAudio API (no binary assets, no external service).
// The browser only allows audio after a real user interaction: the first click/key on any screen unlocks the context (see unlockAlertSounds), and the
// alert center shows a hint until that happens instead of pretending the sound played.
export type AlertSoundKey = 'newOrder' | 'printDone' | 'waiterCall' | 'humanHandoff' | 'printFailure';

export const ALERT_SOUND_KEYS: AlertSoundKey[] = ['newOrder', 'printDone', 'waiterCall', 'humanHandoff', 'printFailure'];

export const ALERT_SOUND_LABELS: Record<AlertSoundKey, string> = {
  newOrder: 'Novo pedido',
  printDone: 'Impressão encaminhada/confirmada',
  waiterCall: 'Chamada de garçom (QR da mesa)',
  humanHandoff: 'Cliente pedindo atendente humano',
  printFailure: 'Falha de impressão',
};

// Pure pattern data (also covered by a test): each event has its own rhythm and pitch, identifiable without looking at the screen.
type Tone = { freq: number; at: number; duration: number; type?: OscillatorType; gain?: number };
export const ALERT_SOUND_PATTERNS: Record<AlertSoundKey, Tone[]> = {
  // Two ascending tones (doorbell of a new sale).
  newOrder: [
    { freq: 659.25, at: 0, duration: 0.14 },
    { freq: 880, at: 0.16, duration: 0.2 },
  ],
  // Three short equal bips (machine saying "sent to the printer").
  printDone: [
    { freq: 880, at: 0, duration: 0.08, type: 'square', gain: 0.5 },
    { freq: 880, at: 0.16, duration: 0.08, type: 'square', gain: 0.5 },
    { freq: 880, at: 0.32, duration: 0.12, type: 'square', gain: 0.5 },
  ],
  // Classic "ding-dong" of the table bell.
  waiterCall: [
    { freq: 880, at: 0, duration: 0.32 },
    { freq: 659.25, at: 0.3, duration: 0.45 },
  ],
  // Soft rising triad (a person asking for help).
  humanHandoff: [
    { freq: 1046.5, at: 0, duration: 0.16, gain: 0.7 },
    { freq: 1318.5, at: 0.18, duration: 0.16, gain: 0.7 },
    { freq: 1568, at: 0.36, duration: 0.26, gain: 0.7 },
  ],
  // Low double buzz (something went wrong).
  printFailure: [
    { freq: 196, at: 0, duration: 0.22, type: 'sawtooth', gain: 0.6 },
    { freq: 185, at: 0.3, duration: 0.34, type: 'sawtooth', gain: 0.6 },
  ],
};

export type AlertSoundPrefs = { enabled: Record<AlertSoundKey, boolean>; volume: Record<AlertSoundKey, number>; repeatUrgent: boolean };
const STORAGE_KEY = 'rm.alert-sounds.v1';

const defaultPrefs = (): AlertSoundPrefs => ({
  enabled: { newOrder: true, printDone: true, waiterCall: true, humanHandoff: true, printFailure: true },
  volume: { newOrder: 0.8, printDone: 0.7, waiterCall: 0.9, humanHandoff: 0.9, printFailure: 0.9 },
  repeatUrgent: false,
});

export function loadAlertSoundPrefs(): AlertSoundPrefs {
  const base = defaultPrefs();
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<AlertSoundPrefs>;
    for (const key of ALERT_SOUND_KEYS) {
      if (typeof parsed.enabled?.[key] === 'boolean') base.enabled[key] = parsed.enabled[key]!;
      const volume = Number(parsed.volume?.[key]);
      if (Number.isFinite(volume)) base.volume[key] = Math.min(1, Math.max(0, volume));
    }
    if (typeof parsed.repeatUrgent === 'boolean') base.repeatUrgent = parsed.repeatUrgent;
    return base;
  } catch { return base; }
}

export function saveAlertSoundPrefs(prefs: AlertSoundPrefs) {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch { /* storage unavailable (private mode): prefs live for the session only */ }
}

let context: AudioContext | null = null;
let unlocked = false;
const listeners = new Set<(unlocked: boolean) => void>();

// True when sounds can actually play right now (context created/resumed). A blocked browser reports false and the UI says so.
export const alertSoundsUnlocked = () => unlocked && context !== null;

export function onAlertSoundsUnlock(listener: (unlocked: boolean) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Call on the first user gesture (pointerdown/keydown). Idempotent; safe on browsers without WebAudio.
export function unlockAlertSounds() {
  if (unlocked) return;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    context = context ?? new Ctor();
    void context.resume().then(() => {
      unlocked = true;
      listeners.forEach(listener => listener(true));
    }).catch(() => undefined);
  } catch { /* WebAudio unavailable: the visual layer keeps working */ }
}

// Plays one pattern now. Returns false when audio is still locked or unavailable (the caller never assumes the sound was heard).
export function playAlertSound(key: AlertSoundKey, prefs: AlertSoundPrefs): boolean {
  if (!prefs.enabled[key] || !context || context.state !== 'running') return false;
  const volume = Math.min(1, Math.max(0, prefs.volume[key]));
  if (volume <= 0) return false;
  const now = context.currentTime;
  for (const tone of ALERT_SOUND_PATTERNS[key]) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = tone.type ?? 'sine';
    oscillator.frequency.value = tone.freq;
    const peak = volume * (tone.gain ?? 1) * 0.35;
    const start = now + tone.at;
    const end = start + tone.duration;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak), start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  }
  return true;
}

// Test button: unlocks (a click is a gesture) and plays immediately.
export function testAlertSound(key: AlertSoundKey, prefs: AlertSoundPrefs) {
  unlockAlertSounds();
  return playAlertSound(key, prefs);
}