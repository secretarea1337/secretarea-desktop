// Self-contained Web Audio API glassy sound synthesizer + Anti-Double-Boot reload guard.
// Zero external audio files — synthesized in real time via AudioContext with localStorage mute persistence.

export const RELOAD_SOUND_MUTED_KEY = 'secretarea_reload_sound_muted';
export const RELOAD_COMPLETED_AT_KEY = 'secretarea_reload_completed_at';

export interface ReloadAudioConfig {
  enabled?: boolean;
  volume?: number; // 0..1
}

let sharedBootAudioCtx: AudioContext | null = null;
let audioUnlockBound = false;

export function isReloadSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(RELOAD_SOUND_MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function setReloadSoundMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RELOAD_SOUND_MUTED_KEY, muted ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
}

export function markReloadCompleted(timestamp = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(RELOAD_COMPLETED_AT_KEY, String(timestamp));
  } catch {
    // ignore storage errors
  }
}

/**
 * Checks whether a manual reload finished recently (default 6000ms),
 * and immediately clears the sessionStorage guard so future fresh boots still display cleanly.
 */
export function wasRecentlyReloaded(maxAgeMs = 6000): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(RELOAD_COMPLETED_AT_KEY);
    if (!raw) return false;
    window.sessionStorage.removeItem(RELOAD_COMPLETED_AT_KEY);
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    const elapsed = Date.now() - ts;
    return elapsed >= 0 && elapsed <= maxAgeMs;
  } catch {
    return false;
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;

  if (!sharedBootAudioCtx) {
    sharedBootAudioCtx = new Ctx();
  }

  if (sharedBootAudioCtx.state === 'suspended') {
    void sharedBootAudioCtx.resume().catch(() => {
      // Unlocks automatically upon first user gesture
    });
    if (!audioUnlockBound) {
      audioUnlockBound = true;
      const unlock = () => {
        if (sharedBootAudioCtx && sharedBootAudioCtx.state === 'suspended') {
          void sharedBootAudioCtx.resume().catch(() => {});
        }
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        audioUnlockBound = false;
      };
      window.addEventListener('pointerdown', unlock, { capture: true, once: true, passive: true });
      window.addEventListener('keydown', unlock, { capture: true, once: true, passive: true });
    }
  }

  return sharedBootAudioCtx;
}

function resolveGainScale(config: ReloadAudioConfig): number | null {
  if (config.enabled === false || isReloadSoundMuted()) return null;
  const raw = typeof config.volume === 'number' && Number.isFinite(config.volume) ? config.volume : 0.7;
  const clamped = Math.max(0, Math.min(1, raw));
  if (clamped <= 0.005) return null;
  return Math.pow(clamped, 1.15);
}

/**
 * Start (0ms):
 * Soft bandpass-filtered noise shimmer (1600Hz -> 3600Hz, 0.34s)
 * + ascending notes C5 (523.25Hz) -> E5 (659.25Hz) -> G5 (783.99Hz) -> D6 (1174.66Hz) spaced 65ms apart.
 */
export function playReloadStartSound(config: ReloadAudioConfig = {}): void {
  const gainScale = resolveGainScale(config);
  if (gainScale === null) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;

    // 1. Soft bandpass-filtered noise shimmer (1600Hz -> 3600Hz, 0.34s)
    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 0.34));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channelData = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      channelData[i] = Math.random() * 2 - 1;
    }

    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = buffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.setValueAtTime(2.4, now);
    bandpass.frequency.setValueAtTime(1600, now);
    bandpass.frequency.exponentialRampToValueAtTime(3600, now + 0.34);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.022 * gainScale, now + 0.04);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);

    noiseSource.connect(bandpass);
    bandpass.connect(noiseGain);
    noiseGain.connect(ctx.destination);

    noiseSource.start(now);
    noiseSource.stop(now + 0.35);

    // 2. Ascending glassy arpeggio: C5 -> E5 -> G5 -> D6 spaced 65ms apart
    const notes = [523.25, 659.25, 783.99, 1174.66];
    notes.forEach((freq, idx) => {
      const startAt = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, startAt);

      noteGain.gain.setValueAtTime(0.0001, startAt);
      noteGain.gain.linearRampToValueAtTime(0.036 * gainScale, startAt + 0.014);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.28);

      osc.connect(noteGain);
      noteGain.connect(ctx.destination);

      osc.start(startAt);
      osc.stop(startAt + 0.3);
    });
  } catch {
    // Ignore audio context errors silently
  }
}

/**
 * Stage (780ms):
 * Soft sine chime at 783.99Hz (G5).
 */
export function playReloadStageSound(config: ReloadAudioConfig = {}): void {
  const gainScale = resolveGainScale(config);
  if (gainScale === null) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(783.99, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.038 * gainScale, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.26);
  } catch {
    // Ignore audio context errors silently
  }
}

/**
 * Complete (1680ms):
 * Crisp chord resolve: E5 (659.25Hz) + B5 (987.77Hz) + E6 (1318.51Hz).
 */
export function playReloadCompleteSound(config: ReloadAudioConfig = {}): void {
  const gainScale = resolveGainScale(config);
  if (gainScale === null) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const chord = [
      { freq: 659.25, delay: 0, peak: 0.036 },
      { freq: 987.77, delay: 0.025, peak: 0.03 },
      { freq: 1318.51, delay: 0.05, peak: 0.028 },
    ];

    for (const voice of chord) {
      const t = now + voice.delay;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(voice.freq, t);

      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(voice.peak * gainScale, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.56);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(t);
      osc.stop(t + 0.58);
    }
  } catch {
    // Ignore audio context errors silently
  }
}
