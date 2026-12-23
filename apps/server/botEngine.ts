import { BoardState, validateMove } from '@syncchess/core';
import {
  type BotEngine,
  type BotThinkRequest,
  type BotThinkResult,
  computeBotMoveAsync,
} from '@syncchess/engine';

/**
 * In-process async simultaneous-chess bot engine for the dedicated Node.js server.
 * Yields to the event loop every ~8ms so other WebSocket rooms stay responsive.
 */
export class LocalServerBotEngine implements BotEngine {
  async think(req: BotThinkRequest): Promise<BotThinkResult> {
    return computeBotMoveAsync(req);
  }
}

/**
 * HTTP client adapter for an external Rust/C++/GPU bot engine microservice.
 * Contract: POST <endpointUrl> with JSON BotThinkRequest -> returns JSON BotThinkResult.
 * Falls back cleanly to LocalServerBotEngine on timeout, network error, or illegal move.
 */
export class RemoteHttpBotEngine implements BotEngine {
  private readonly endpointUrl: string;
  private readonly fallback: BotEngine;
  private readonly timeoutMs: number;

  constructor(
    endpointUrl: string,
    fallback: BotEngine = new LocalServerBotEngine(),
    timeoutMs = 5000,
  ) {
    this.endpointUrl = endpointUrl;
    this.fallback = fallback;
    this.timeoutMs = timeoutMs;
  }

  async think(req: BotThinkRequest): Promise<BotThinkResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Remote bot HTTP ${res.status}`);
      }
      const data = (await res.json()) as Partial<BotThinkResult>;
      if (!data.move) {
        throw new Error('Remote bot response missing move');
      }
      const board = BoardState.fromFen(req.fen);
      const valid = validateMove(board, req.side, data.move, req.rules);
      if (!valid) {
        throw new Error('Remote bot returned an illegal move');
      }
      return {
        move: valid,
        score: typeof data.score === 'number' ? data.score : 0,
        iterations: typeof data.iterations === 'number' ? data.iterations : 1,
        elapsedMs: typeof data.elapsedMs === 'number' ? data.elapsedMs : 0,
      };
    } catch {
      return this.fallback.think(req);
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createServerBotEngine(): BotEngine {
  const remoteUrl =
    typeof process !== 'undefined' ? process.env.BOT_ENGINE_URL?.trim() : undefined;
  const local = new LocalServerBotEngine();
  if (remoteUrl && (remoteUrl.startsWith('http://') || remoteUrl.startsWith('https://'))) {
    return new RemoteHttpBotEngine(remoteUrl, local);
  }
  return local;
}
