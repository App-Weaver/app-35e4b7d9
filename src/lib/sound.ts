const MUTE_KEY = "tileforge_muted";

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (isMuted()) return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function isMuted(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

export function triggerHaptic(pattern: number | number[]): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    navigator.vibrate(pattern);
  } catch {
    // ignore unsupported platforms
  }
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = "triangle",
  gainPeak = 0.12,
  delay = 0,
  freqEnd?: number,
) {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  if (freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playTilePickup(): void {
  playTone(520, 0.055, "triangle", 0.08, 0, 680);
  triggerHaptic(8);
}

export function playTilePlace(multiplier?: string): void {
  const base =
    multiplier === "TW"
      ? 540
      : multiplier === "DW" || multiplier === "ST"
        ? 460
        : multiplier === "TL"
          ? 420
          : multiplier === "DL"
            ? 380
            : 320;
  playTone(base, 0.075, "triangle", 0.12, 0, base * 0.72);
  if (multiplier && multiplier !== "NM") {
    playTone(base * 1.5, 0.09, "sine", 0.07, 0.03);
  }
  triggerHaptic(12);
}

export function playTileRecall(): void {
  playTone(380, 0.06, "sine", 0.07, 0, 260);
}

export function playShuffle(): void {
  playTone(290, 0.045, "triangle", 0.06, 0, 340);
  playTone(350, 0.045, "triangle", 0.06, 0.045, 410);
  playTone(420, 0.05, "triangle", 0.06, 0.09, 480);
  triggerHaptic(10);
}

export function playError(): void {
  playTone(185, 0.12, "sawtooth", 0.06, 0, 130);
  playTone(145, 0.14, "sawtooth", 0.05, 0.08, 110);
  triggerHaptic([18, 28, 18]);
}

export function playWordScore(points: number, wordCount: number, comboStep: number): void {
  // Ascending pitch shift (+1 to +2 semitones per combo step)
  const semitoneShift = Math.min(10, Math.max(0, comboStep)) * 1.5;
  const mult = Math.pow(2, semitoneShift / 12);
  const notes = points >= 30 ? [440, 554.37, 659.25, 880] : points >= 16 ? [440, 554.37, 659.25] : [392, 493.88];
  const extraSteps = Math.min(2, Math.max(0, wordCount - 1));
  const finalNotes = extraSteps > 0 ? [...notes, 987.77] : notes;
  finalNotes.forEach((n, idx) => {
    playTone(n * mult, 0.16, "triangle", 0.11, idx * 0.055);
  });
  triggerHaptic(points >= 24 ? [16, 20, 28] : [14, 18]);
}

export function playBingo(): void {
  const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
  chord.forEach((freq, idx) => {
    playTone(freq, 0.24, "triangle", 0.13, idx * 0.06);
  });
  triggerHaptic([20, 25, 25, 25, 40]);
}

export function playPerkSelect(): void {
  playTone(440, 0.1, "sine", 0.09, 0);
  playTone(659.25, 0.16, "triangle", 0.11, 0.06);
  triggerHaptic(16);
}

export function playGameEnd(won: boolean): void {
  if (won) {
    [440, 554.37, 659.25, 880].forEach((f, i) => playTone(f, 0.22, "triangle", 0.11, i * 0.08));
    triggerHaptic([16, 24, 32]);
  } else {
    [330, 293.66, 246.94].forEach((f, i) => playTone(f, 0.2, "sine", 0.09, i * 0.1));
    triggerHaptic([24, 36]);
  }
}
