// Web Audio API synthesizer for SecretArea's calm ambient launcher soundscape ("Calm Song").
// Runs 100% client-side with zero external audio assets so it works offline across Windows, Linux, and macOS.

export type AmbientOsTone = 'windows' | 'linux' | 'macos' | 'default';

let defaultAudioCtx: AudioContext | null = null;
let defaultReverbNode: ConvolverNode | null = null;
let defaultMasterGain: GainNode | null = null;
let defaultCleanupNodes: AudioNode[] = [];
let defaultChordTimer: number | null = null;
let defaultBellTimer: number | null = null;
let defaultInitialBellTimer: number | null = null;
let isDefaultAmbientDesired = false;
let isDefaultAmbientStarted = false;
let defaultSessionToken = 0;
let defaultMasterVolume = 0.7;
let activeOsTone: AmbientOsTone = 'default';

const DEFAULT_AMBIENT_BASE_GAIN = 0.17;

/**
 * Registers user-gesture unlock listeners so suspended AudioContexts wake smoothly
 * on first pointer/keyboard interaction without piling up scheduled Web Audio nodes at t=0.
 */
export function attachAudioUnlockListeners(
  ctx: AudioContext,
  shouldContinue: () => boolean,
  onUnlocked: () => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('pointerdown', handleGesture, true);
    window.removeEventListener('keydown', handleGesture, true);
    window.removeEventListener('touchstart', handleGesture, true);
  };

  const handleGesture = () => {
    if (!shouldContinue()) {
      cleanup();
      return;
    }
    if (ctx.state === 'running') {
      cleanup();
      onUnlocked();
      return;
    }
    void ctx
      .resume()
      .then(() => {
        if (!shouldContinue()) {
          cleanup();
          return;
        }
        if (ctx.state === 'running') {
          cleanup();
          onUnlocked();
        }
      })
      .catch(() => {
        // Wait for a subsequent valid user gesture
      });
  };

  window.addEventListener('pointerdown', handleGesture, { passive: true, capture: true });
  window.addEventListener('keydown', handleGesture, { passive: true, capture: true });
  window.addEventListener('touchstart', handleGesture, { passive: true, capture: true });

  return cleanup;
}

let unlockCleanupFn: (() => void) | null = null;

function clearUnlockListeners(): void {
  if (unlockCleanupFn) {
    unlockCleanupFn();
    unlockCleanupFn = null;
  }
}

export function setDefaultAmbientOsTone(tone: AmbientOsTone): void {
  activeOsTone = tone;
}

export function setDefaultAmbientVolume(volume01: number): void {
  const clamped = Math.min(1, Math.max(0, Number.isFinite(volume01) ? volume01 : 0.7));
  defaultMasterVolume = clamped;

  if (defaultAudioCtx && defaultAudioCtx.state === 'suspended' && isDefaultAmbientDesired) {
    void defaultAudioCtx.resume().catch(() => {
      // Ignore autoplay lock until user interaction
    });
  }

  if (defaultAudioCtx && defaultMasterGain && isDefaultAmbientDesired && isDefaultAmbientStarted) {
    try {
      const now = defaultAudioCtx.currentTime;
      const targetGain =
        clamped <= 0.001 ? 0 : DEFAULT_AMBIENT_BASE_GAIN * Math.pow(clamped, 1.25);
      defaultMasterGain.gain.cancelScheduledValues(now);
      defaultMasterGain.gain.setValueAtTime(defaultMasterGain.gain.value, now);
      defaultMasterGain.gain.setTargetAtTime(targetGain, now, 0.04);
    } catch {
      // ignore gain ramp errors
    }
  }
}

function getDefaultAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;

  if (!defaultAudioCtx) {
    defaultAudioCtx = new Ctx();
  }
  return defaultAudioCtx;
}

function getWarmAirReverb(ctx: AudioContext): ConvolverNode | null {
  if (defaultReverbNode && defaultReverbNode.context === ctx) {
    return defaultReverbNode;
  }
  try {
    const duration = 2.8;
    const length = Math.floor(ctx.sampleRate * duration);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, 3.1);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.8 + white * 0.2;
        data[i] = lp * env * 0.44;
      }
    }

    const convolver = ctx.createConvolver();
    convolver.buffer = impulse;
    defaultReverbNode = convolver;
    return convolver;
  } catch {
    return null;
  }
}

interface CalmChord {
  root: number;
  padNotes: number[];
  bellNotes: number[];
}

// Gentle, serene Midnight Horizon progression: Fmaj9 -> Cmaj9 -> Am9 -> G6sus4
const CALM_AMBIENT_PROGRESSION: CalmChord[] = [
  {
    root: 87.31, // F2
    padNotes: [174.61, 220.0, 261.63, 329.63, 392.0], // F3 A3 C4 E4 G4
    bellNotes: [523.25, 659.25, 783.99, 880.0],
  },
  {
    root: 65.41, // C2
    padNotes: [130.81, 196.0, 246.94, 293.66, 329.63], // C3 G3 B3 D4 E4
    bellNotes: [493.88, 587.33, 659.25, 783.99],
  },
  {
    root: 55.0, // A1
    padNotes: [110.0, 164.81, 220.0, 246.94, 293.66], // A2 E3 A3 B3 D4
    bellNotes: [440.0, 523.25, 659.25, 783.99],
  },
  {
    root: 98.0, // G2
    padNotes: [146.83, 196.0, 220.0, 293.66, 329.63], // D3 G3 A3 D4 E4
    bellNotes: [440.0, 587.33, 659.25, 783.99],
  },
];

function triggerCalmPad(
  ctx: AudioContext,
  dryBus: AudioNode,
  wetBus: AudioNode,
  chord: CalmChord,
  durationSec: number
): void {
  const now = ctx.currentTime;

  const subOsc = ctx.createOscillator();
  const subGain = ctx.createGain();
  subOsc.type = 'sine';
  subOsc.frequency.setValueAtTime(chord.root, now);

  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(0.18, now + 1.8);
  subGain.gain.setValueAtTime(0.16, now + durationSec - 1.8);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 0.9);

  subOsc.connect(subGain);
  subGain.connect(dryBus);
  subOsc.start(now);
  subOsc.stop(now + durationSec + 1.0);

  chord.padNotes.forEach((freq, idx) => {
    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    const voiceGain = ctx.createGain();

    oscA.type = 'sine';
    oscB.type = idx < 2 ? 'sine' : 'triangle';
    oscA.frequency.setValueAtTime(freq, now);
    oscB.frequency.setValueAtTime(freq, now);

    oscA.detune.setValueAtTime(-3.2 - idx * 0.5, now);
    oscB.detune.setValueAtTime(3.2 + idx * 0.5, now);

    const peak = idx < 2 ? 0.08 : 0.045;
    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(peak, now + 1.9);
    voiceGain.gain.setValueAtTime(peak * 0.88, now + durationSec - 1.8);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec + 1.0);

    oscA.connect(voiceGain);
    oscB.connect(voiceGain);
    voiceGain.connect(dryBus);
    voiceGain.connect(wetBus);

    oscA.start(now);
    oscB.start(now);
    oscA.stop(now + durationSec + 1.1);
    oscB.stop(now + durationSec + 1.1);
  });
}

function triggerCalmBell(
  ctx: AudioContext,
  dryBus: AudioNode,
  wetBus: AudioNode,
  freq: number
): void {
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const overtone = ctx.createOscillator();
  const gain = ctx.createGain();
  const overtoneGain = ctx.createGain();
  const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

  osc.type = 'sine';
  overtone.type = 'sine';
  osc.frequency.setValueAtTime(freq, now);
  overtone.frequency.setValueAtTime(freq * 2, now);

  overtoneGain.gain.setValueAtTime(0.1, now);
  overtoneGain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.032, now + 0.06);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

  osc.connect(gain);
  overtone.connect(overtoneGain);
  overtoneGain.connect(gain);

  if (panner) {
    panner.pan.setValueAtTime((Math.random() - 0.5) * 0.75, now);
    gain.connect(panner);
    panner.connect(dryBus);
    panner.connect(wetBus);
  } else {
    gain.connect(dryBus);
    gain.connect(wetBus);
  }

  osc.start(now);
  overtone.start(now);
  osc.stop(now + 2.5);
  overtone.stop(now + 2.5);
}

let defaultVisibilityBound = false;
function ensureDefaultVisibilityListener(): void {
  if (defaultVisibilityBound || typeof document === 'undefined') return;
  defaultVisibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (!defaultAudioCtx) return;
    if (document.hidden) {
      if (defaultAudioCtx.state === 'running') {
        void defaultAudioCtx.suspend().catch(() => {});
      }
    } else if (isDefaultAmbientDesired && defaultAudioCtx.state === 'suspended') {
      void defaultAudioCtx.resume().catch(() => {});
    }
  });
}

function beginDefaultGraph(ctx: AudioContext, token: number): void {
  if (
    !isDefaultAmbientDesired ||
    isDefaultAmbientStarted ||
    token !== defaultSessionToken ||
    ctx.state !== 'running'
  ) {
    return;
  }

  try {
    isDefaultAmbientStarted = true;
    const now = ctx.currentTime;

    const master = ctx.createGain();
    const initialTargetGain =
      defaultMasterVolume <= 0.001
        ? 0.0001
        : DEFAULT_AMBIENT_BASE_GAIN * Math.pow(defaultMasterVolume, 1.25);
    master.gain.setValueAtTime(0.0001, now);
    master.gain.linearRampToValueAtTime(initialTargetGain, now + 1.8);
    master.connect(ctx.destination);

    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    const baseCutoff = activeOsTone === 'macos' ? 760 : activeOsTone === 'linux' ? 660 : 710;
    padFilter.frequency.setValueAtTime(baseCutoff, now);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.055, now);
    lfoGain.gain.setValueAtTime(190, now);
    lfo.connect(lfoGain);
    lfoGain.connect(padFilter.frequency);
    lfo.start(now);

    const wetGain = ctx.createGain();
    wetGain.gain.setValueAtTime(0.58, now);

    const reverb = getWarmAirReverb(ctx);
    padFilter.connect(master);
    if (reverb) {
      wetGain.connect(reverb);
      reverb.connect(master);
    } else {
      wetGain.connect(master);
    }

    defaultMasterGain = master;
    defaultCleanupNodes = [lfo, lfoGain, padFilter, wetGain, master];

    const chordDurationSec = 5.6;
    let chordIndex = 0;
    let bellStep = 0;

    const playNextChord = () => {
      if (
        !isDefaultAmbientDesired ||
        token !== defaultSessionToken ||
        !defaultMasterGain ||
        ctx.state !== 'running'
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) return;
      const chord = CALM_AMBIENT_PROGRESSION[chordIndex % CALM_AMBIENT_PROGRESSION.length];
      triggerCalmPad(ctx, padFilter, wetGain, chord, chordDurationSec);
      chordIndex++;
    };

    const playNextBell = () => {
      if (
        !isDefaultAmbientDesired ||
        token !== defaultSessionToken ||
        !defaultMasterGain ||
        ctx.state !== 'running'
      ) {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) return;
      const activeChord =
        CALM_AMBIENT_PROGRESSION[Math.max(0, chordIndex - 1) % CALM_AMBIENT_PROGRESSION.length];
      if (bellStep % 4 !== 3) {
        const pattern = [0, 2, 1, 3];
        const idx = pattern[bellStep % pattern.length] % activeChord.bellNotes.length;
        triggerCalmBell(ctx, padFilter, wetGain, activeChord.bellNotes[idx]);
      }
      bellStep++;
    };

    playNextChord();
    defaultInitialBellTimer = window.setTimeout(() => {
      defaultInitialBellTimer = null;
      if (isDefaultAmbientDesired && token === defaultSessionToken) {
        playNextBell();
      }
    }, 1200);

    defaultChordTimer = window.setInterval(playNextChord, chordDurationSec * 1000);
    defaultBellTimer = window.setInterval(playNextBell, 1850);
  } catch {
    isDefaultAmbientStarted = false;
    defaultMasterGain = null;
    defaultCleanupNodes = [];
  }
}

/** Starts calm ambient launcher background music (handles autoplay lock gracefully without chord stacking). */
export function startDefaultAmbientSound(osTone?: AmbientOsTone): void {
  if (osTone) {
    activeOsTone = osTone;
  }
  ensureDefaultVisibilityListener();
  const ctx = getDefaultAudioContext();
  if (!ctx) return;

  if (isDefaultAmbientDesired && isDefaultAmbientStarted) {
    return;
  }

  isDefaultAmbientDesired = true;
  defaultSessionToken += 1;
  const token = defaultSessionToken;

  if (ctx.state === 'running') {
    clearUnlockListeners();
    beginDefaultGraph(ctx, token);
    return;
  }

  clearUnlockListeners();
  unlockCleanupFn = attachAudioUnlockListeners(
    ctx,
    () => isDefaultAmbientDesired && token === defaultSessionToken,
    () => beginDefaultGraph(ctx, token)
  );

  void ctx
    .resume()
    .then(() => {
      if (isDefaultAmbientDesired && token === defaultSessionToken && ctx.state === 'running') {
        clearUnlockListeners();
        beginDefaultGraph(ctx, token);
      }
    })
    .catch(() => {
      // Unlock listener stays armed until user clicks/presses a key
    });
}

/** Smoothly fade out and stop the calm default launcher music. */
export function stopDefaultAmbientSound(): void {
  isDefaultAmbientDesired = false;
  isDefaultAmbientStarted = false;
  defaultSessionToken += 1;
  clearUnlockListeners();

  if (defaultInitialBellTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(defaultInitialBellTimer);
    defaultInitialBellTimer = null;
  }
  if (defaultChordTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(defaultChordTimer);
    defaultChordTimer = null;
  }
  if (defaultBellTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(defaultBellTimer);
    defaultBellTimer = null;
  }

  const ctx = defaultAudioCtx;
  const master = defaultMasterGain;
  const nodes = defaultCleanupNodes;

  defaultMasterGain = null;
  defaultCleanupNodes = [];

  if (!ctx || !master) return;

  try {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

    window.setTimeout(() => {
      for (const node of nodes) {
        try {
          if ('stop' in node && typeof (node as OscillatorNode).stop === 'function') {
            (node as OscillatorNode).stop();
          }
          node.disconnect();
        } catch {
          // ignore already stopped nodes
        }
      }
    }, 480);
  } catch {
    // ignore errors
  }
}
