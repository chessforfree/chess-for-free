import type { SoundEffect } from '../chess/replay';

let audioCtx: AudioContext | null = null;
let hasUserTap = false;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

/**
 * Starts/unlocks Web Audio strictly after a user tap/interaction.
 */
export function unlockAudioOnUserTap(): void {
  hasUserTap = true;
  const Ctor = getAudioContextConstructor();
  if (!Ctor) {
    return;
  }
  try {
    if (!audioCtx) {
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
  } catch {
    // Ignore audio initialization failures in restricted environments
  }
}

function playTone(
  ctx: AudioContext,
  opts: {
    readonly freqStart: number;
    readonly freqEnd: number;
    readonly durationSec: number;
    readonly gainPeak: number;
    readonly type: OscillatorType;
    readonly delaySec?: number;
  },
): void {
  const start = ctx.currentTime + (opts.delaySec ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freqStart, start);
  osc.frequency.exponentialRampToValueAtTime(
    Math.max(40, opts.freqEnd),
    start + opts.durationSec,
  );

  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(opts.gainPeak, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + opts.durationSec);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(start);
  osc.stop(start + opts.durationSec + 0.01);
}

export function playChessSound(effect: SoundEffect | null, enabled: boolean): void {
  if (!effect || !enabled || !hasUserTap || !audioCtx) {
    return;
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }

  try {
    switch (effect) {
      case 'move':
        playTone(audioCtx, {
          freqStart: 220,
          freqEnd: 110,
          durationSec: 0.075,
          gainPeak: 0.16,
          type: 'triangle',
        });
        break;
      case 'capture':
        playTone(audioCtx, {
          freqStart: 340,
          freqEnd: 95,
          durationSec: 0.1,
          gainPeak: 0.22,
          type: 'sawtooth',
        });
        break;
      case 'castle':
        playTone(audioCtx, {
          freqStart: 240,
          freqEnd: 130,
          durationSec: 0.06,
          gainPeak: 0.15,
          type: 'triangle',
          delaySec: 0,
        });
        playTone(audioCtx, {
          freqStart: 280,
          freqEnd: 140,
          durationSec: 0.065,
          gainPeak: 0.15,
          type: 'triangle',
          delaySec: 0.075,
        });
        break;
      case 'check':
        playTone(audioCtx, {
          freqStart: 540,
          freqEnd: 460,
          durationSec: 0.11,
          gainPeak: 0.18,
          type: 'sine',
        });
        playTone(audioCtx, {
          freqStart: 680,
          freqEnd: 620,
          durationSec: 0.12,
          gainPeak: 0.14,
          type: 'sine',
          delaySec: 0.06,
        });
        break;
      case 'promotion':
        playTone(audioCtx, {
          freqStart: 440,
          freqEnd: 660,
          durationSec: 0.14,
          gainPeak: 0.18,
          type: 'sine',
        });
        playTone(audioCtx, {
          freqStart: 660,
          freqEnd: 880,
          durationSec: 0.16,
          gainPeak: 0.15,
          type: 'sine',
          delaySec: 0.08,
        });
        break;
      case 'gameEnd':
        playTone(audioCtx, {
          freqStart: 440,
          freqEnd: 440,
          durationSec: 0.18,
          gainPeak: 0.16,
          type: 'triangle',
        });
        playTone(audioCtx, {
          freqStart: 554,
          freqEnd: 554,
          durationSec: 0.24,
          gainPeak: 0.16,
          type: 'triangle',
          delaySec: 0.11,
        });
        break;
    }
  } catch {
    // Never let audio synthesis errors disrupt replay
  }
}
