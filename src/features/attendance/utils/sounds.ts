// src/features/attendance/utils/sounds.ts

let sharedCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  const audioWindow = window as Window & { webkitAudioContext?: typeof AudioContext };
  const AudioContextClass = window.AudioContext || audioWindow.webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!sharedCtx) sharedCtx = new AudioContextClass();
  if (sharedCtx.state === "suspended") {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

// Call this on first user tap  put in your page useEffect
export function unlockAudio() {
  const ctx = getCtx();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
}

export function playSound(kind:
  | "checkin-ontime"
  | "checkin-late"
  | "checkout"
  | "checkout-early"
  | "permission-request"
  | "permission-approved"
  | "permission-rejected"
) {
  const ctx = getCtx();
  if (!ctx) return;

  const play = (freq: number, duration: number, delay = 0, type: OscillatorType = "sine") => {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + delay);
      osc.stop(ctx.currentTime + delay + duration);
    } catch { /* ignore */ }
  };

  switch (kind) {
    case "checkin-ontime":
      play(523, 0.15, 0.0);
      play(659, 0.15, 0.15);
      play(784, 0.25, 0.30);
      break;
    case "checkin-late":
      play(330, 0.2, 0.0, "sawtooth");
      play(277, 0.3, 0.25, "sawtooth");
      break;
    case "checkout":
      play(659, 0.15, 0.0);
      play(523, 0.25, 0.18);
      break;
    case "checkout-early":
      play(440, 0.15, 0.0, "triangle");
      play(370, 0.15, 0.18, "triangle");
      play(311, 0.25, 0.36, "triangle");
      break;
    case "permission-request":
      play(880, 0.1, 0.0);
      play(880, 0.1, 0.15);
      break;
    case "permission-approved":
      play(523, 0.1, 0.0);
      play(659, 0.1, 0.12);
      play(784, 0.1, 0.24);
      play(1047, 0.3, 0.36);
      break;
    case "permission-rejected":
      play(440, 0.2, 0.0, "sawtooth");
      play(370, 0.2, 0.22, "sawtooth");
      play(294, 0.3, 0.44, "sawtooth");
      break;
  }
}
