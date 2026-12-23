export type SoundName =
  | 'move'
  | 'capture'
  | 'confirm'
  | 'error'
  | 'notify'
  | 'lowTime';

const SOUND_PATHS: Record<SoundName, string> = {
  move: './sounds/Move.mp3',
  capture: './sounds/Capture.mp3',
  confirm: './sounds/Confirmation.mp3',
  error: './sounds/Error.mp3',
  notify: './sounds/GenericNotify.mp3',
  lowTime: './sounds/LowTime.mp3',
};

export class SoundManager {
  private enabled = true;
  private audioCache = new Map<SoundName, HTMLAudioElement>();
  private unlocked = false;
  private ctx: AudioContext | null = null;

  constructor() {
    for (const [key, src] of Object.entries(SOUND_PATHS) as [SoundName, string][]) {
      const a = new Audio(src);
      a.preload = 'auto';
      this.audioCache.set(key, a);
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
      return this.ctx;
    } catch {
      return null;
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    this.ensureContext();
    // Prime audio context cleanly on first user gesture
    const first = this.audioCache.get('move');
    if (first) {
      first.muted = true;
      const p = first.play();
      if (p) {
        p.then(() => {
          first.pause();
          first.currentTime = 0;
          first.muted = false;
        }).catch(() => {
          first.muted = false;
        });
      }
    }
  }

  play(name: SoundName): void {
    if (!this.enabled) return;
    const base = this.audioCache.get(name);
    if (!base) return;
    try {
      const clone = base.cloneNode() as HTMLAudioElement;
      clone.volume = name === 'notify' ? 0.55 : 0.72;
      void clone.play().catch(() => {});
    } catch {
      // Autoplay blocked before gesture
    }
  }

  playBotSyllable(step: number): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      // Playful Undertale/Animal-Crossing-like "bla-bla-bla" blip
      const pattern = [0, 5, 2, 7, 4, 9, 3, 6];
      const semitone = pattern[step % pattern.length];
      const jitter = (Math.random() - 0.5) * 34;
      const freq = 255 * Math.pow(2, semitone / 12) + jitter;

      osc.type = step % 3 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * (step % 2 === 0 ? 1.16 : 0.88), now + 0.045);

      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(720 + ((step * 210) % 820), now);
      filter.Q.value = 3.2;

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.095, now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.056);
    } catch {
      // Ignore Web Audio errors in restricted environments
    }
  }
}
