// ============================================================================
// GymPulse — Web Audio Chimes, Haptics & Screen Wake Lock
// ============================================================================

let audioCtx = null;
let wakeLock = null;

function ensureCtx() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, duration = 0.14, volume = 0.18, type = 'sine', delay = 0) {
  const ctx = ensureCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.03);
}

export function vibrate(pattern, enabled = true) {
  if (!enabled || !navigator.vibrate) return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // ignore unsupported
  }
}

export function playTick(sound = true) {
  if (!sound) return;
  playTone(620, 0.055, 0.09, 'triangle');
}

export function playCountdownBeep(sound = true, haptics = true) {
  if (sound) playTone(760, 0.09, 0.14, 'sine');
  vibrate(30, haptics);
}

export function playRestDone(sound = true, haptics = true) {
  if (sound) {
    playTone(880, 0.15, 0.2, 'sine', 0);
    playTone(1174, 0.22, 0.22, 'sine', 0.16);
  }
  vibrate([80, 50, 140], haptics);
}

export function playSprintStart(sound = true, haptics = true) {
  if (sound) {
    playTone(587, 0.1, 0.2, 'square', 0);
    playTone(880, 0.1, 0.2, 'square', 0.11);
    playTone(1174, 0.2, 0.22, 'square', 0.22);
  }
  vibrate([120, 40, 120], haptics);
}

export function playWalkStart(sound = true, haptics = true) {
  if (sound) {
    playTone(660, 0.14, 0.16, 'sine', 0);
    playTone(440, 0.22, 0.16, 'sine', 0.15);
  }
  vibrate([100], haptics);
}

export function playCheckHaptic(haptics = true) {
  vibrate(25, haptics);
}

export async function requestWakeLock(enabled = true) {
  if (!enabled || !('wakeLock' in navigator)) return;
  try {
    if (!wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => {
        wakeLock = null;
      });
    }
  } catch {
    // ignore if denied or battery saver
  }
}

export function releaseWakeLock() {
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}
