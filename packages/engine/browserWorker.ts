import { computeBotMove } from './search';
import type { BotThinkRequest, BotThinkResult } from './types';

interface WorkerInbound {
  id: number;
  req: BotThinkRequest;
}

interface WorkerOutbound {
  id: number;
  result?: BotThinkResult;
  error?: string;
}

self.addEventListener('message', (evt: MessageEvent<WorkerInbound>) => {
  const { id, req } = evt.data;
  try {
    const result = computeBotMove(req);
    const out: WorkerOutbound = { id, result };
    self.postMessage(out);
  } catch (err) {
    const out: WorkerOutbound = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(out);
  }
});
