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

  playBotSyllable(step: number, ch = ''): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const lower = ch.toLowerCase();
      const isVowel = 'aeiouаеёиоуыэюя'.includes(lower);
      const isExcite = ch === '?' || ch === '!' || ch === ')';
      const dur = isVowel ? 0.078 : 0.062;

      // Dual oscillator (saw + triangle sub) for a punchy cartoon "bla-bla-bla" voice
      const oscMain = ctx.createOscillator();
      const oscSub = ctx.createOscillator();
      const mixSub = ctx.createGain();
      const form1 = ctx.createBiquadFilter();
      const form2 = ctx.createBiquadFilter();
      const gain1 = ctx.createGain();
      const gain2 = ctx.createGain();
      const master = ctx.createGain();

      const notes = [0, 4, 7, 2, 9, 5, 11, 3];
      const semi = notes[step % notes.length];
      const jitter = (Math.random() - 0.5) * 42;
      const base = 240 * Math.pow(2, semi / 12) + jitter + (isExcite ? 55 : 0);

      oscMain.type = 'sawtooth';
      oscSub.type = 'triangle';
      oscMain.frequency.setValueAtTime(base * 0.84, now);
      oscMain.frequency.exponentialRampToValueAtTime(base * 1.18, now + dur * 0.35);
      oscMain.frequency.exponentialRampToValueAtTime(base * (isExcite ? 1.24 : 0.9), now + dur);

      oscSub.frequency.setValueAtTime(base * 0.5, now);
      oscSub.frequency.exponentialRampToValueAtTime(base * 0.58, now + dur * 0.4);
      oscSub.frequency.exponentialRampToValueAtTime(base * 0.45, now + dur);

      // Cycle vowel formants (F1/F2) for recognizable "ba / ble / bo / bu / bi" chatter
      const vowels: readonly [number, number][] = [
        [720, 1320],
        [520, 1920],
        [440, 1240],
        [640, 1680],
        [840, 2220],
      ];
      const [f1, f2] = vowels[step % vowels.length];

      form1.type = 'bandpass';
      form1.frequency.setValueAtTime(f1, now);
      form1.Q.value = 3.8;
      gain1.gain.value = 0.95;

      form2.type = 'bandpass';
      form2.frequency.setValueAtTime(f2, now);
      form2.Q.value = 5.0;
      gain2.gain.value = 0.65;

      mixSub.gain.value = 0.36;

      master.gain.setValueAtTime(0.0001, now);
      master.gain.linearRampToValueAtTime(0.22, now + 0.005);
      master.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.012);

      oscMain.connect(form1);
      oscMain.connect(form2);
      oscSub.connect(mixSub);
      mixSub.connect(form1);
      form1.connect(gain1);
      form2.connect(gain2);
      gain1.connect(master);
      gain2.connect(master);
      master.connect(ctx.destination);

      oscMain.start(now);
      oscSub.start(now);
      oscMain.stop(now + dur + 0.018);
      oscSub.stop(now + dur + 0.018);
    } catch {
      // Ignore Web Audio errors in restricted environments
    }
  }
}
