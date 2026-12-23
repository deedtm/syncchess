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

  constructor() {
    for (const [key, src] of Object.entries(SOUND_PATHS) as [SoundName, string][]) {
      const a = new Audio(src);
      a.preload = 'auto';
      this.audioCache.set(key, a);
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  unlock(): void {
    if (this.unlocked) return;
    this.unlocked = true;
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
}
