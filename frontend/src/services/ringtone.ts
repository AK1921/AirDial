// Synthesizes free, original VMN ringtones and message chimes via Web Audio API.
// Zero copyrighted assets required.

let ringInterval: number | null = null;
let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => undefined);
  }
  return audioCtx;
}

if (typeof window !== 'undefined') {
  const unlock = () => {
    getAudioContext();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
}

function playTone(freq: number, durationMs: number, delayMs = 0, gainLevel = 0.14) {
  const ctx = getAudioContext();
  if (!ctx) return;

  const start = ctx.currentTime + delayMs / 1000;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);

  gain.gain.setValueAtTime(0.001, start);
  gain.gain.exponentialRampToValueAtTime(gainLevel, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, start + durationMs / 1000);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationMs / 1000 + 0.02);
}

export function startRingtone(ringtone = 'vmn-classic', vibrate = true) {
  stopRingtone();
  const playBurst = () => {
    if (ringtone === 'vmn-pulse') {
      playTone(523.25, 220, 0);
      playTone(659.25, 220, 260);
      playTone(783.99, 320, 520);
    } else {
      playTone(440, 350, 0);
      playTone(554.37, 350, 380);
    }
    if (vibrate && navigator.vibrate) {
      navigator.vibrate([300, 150, 300]);
    }
  };

  playBurst();
  ringInterval = window.setInterval(playBurst, 2200);
}

export function stopRingtone() {
  if (ringInterval !== null) {
    clearInterval(ringInterval);
    ringInterval = null;
  }
  if (navigator.vibrate) {
    navigator.vibrate(0);
  }
}

export function playMessageChime(vibrate = true) {
  playTone(659.25, 140, 0, 0.32);
  playTone(880, 200, 120, 0.35);
  if (vibrate && navigator.vibrate) {
    navigator.vibrate([140, 60, 140]);
  }
}

export function playInviteAlert(vibrate = true) {
  playTone(587.33, 180, 0, 0.45);
  playTone(783.99, 180, 180, 0.45);
  playTone(987.77, 260, 360, 0.5);
  if (vibrate && navigator.vibrate) {
    navigator.vibrate([250, 100, 250, 100, 300]);
  }
}

