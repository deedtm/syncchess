import { computeBotMoveAsync } from './search';
import type { BotEngine, BotThinkRequest, BotThinkResult } from './types';

export * from './types';
export * from './eval';
export * from './openingBook';
export * from './search';

interface WorkerOutbound {
  id: number;
  result?: BotThinkResult;
  error?: string;
}

/**
 * Browser-side Web Worker wrapper for Offline Bot mode.
 * Falls back cleanly to async main-thread computation if Workers are unavailable.
 */
export class BrowserWorkerBotEngine implements BotEngine {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (r: BotThinkResult) => void; reject: (e: Error) => void }
  >();

  private ensureWorker(): Worker | null {
    if (this.worker) return this.worker;
    if (typeof Worker === 'undefined') return null;
    try {
      const w = new Worker(new URL('./browserWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.addEventListener('message', (evt: MessageEvent<WorkerOutbound>) => {
        const { id, result, error } = evt.data;
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        if (result) entry.resolve(result);
        else entry.reject(new Error(error ?? 'Bot worker failed'));
      });
      w.addEventListener('error', (evt) => {
        const err = new Error(evt.message || 'Bot worker error');
        for (const entry of this.pending.values()) entry.reject(err);
        this.pending.clear();
        this.worker = null;
      });
      this.worker = w;
      return w;
    } catch {
      return null;
    }
  }

  async think(req: BotThinkRequest): Promise<BotThinkResult> {
    const worker = this.ensureWorker();
    if (!worker) {
      return computeBotMoveAsync(req);
    }
    const id = this.nextId++;
    return new Promise<BotThinkResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ id, req });
    }).catch(() => computeBotMoveAsync(req));
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const entry of this.pending.values()) {
      entry.reject(new Error('Bot worker disposed'));
    }
    this.pending.clear();
  }
}
