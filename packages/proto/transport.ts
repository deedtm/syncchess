import {
  BoardState,
  GameResult,
  GameSession,
  type Move,
  type RuleConfig,
  Side,
  formatGameResultDetailRu,
  isGameOver,
  validateMove,
} from '@syncchess/core';
import {
  type BotGamePayload,
  type ChallengePayload,
  type ClientPacket,
  type JoinRoomPayload,
  type ServerPacket,
  parseServerPacket,
  serializePacket,
} from './packets';

export type PacketListener = (packet: ServerPacket) => void;
export type ConnectionState = 'connecting' | 'online' | 'offline';

export interface GameTransport {
  connect(payload: JoinRoomPayload): Promise<void>;
  disconnect(): void;
  submitMove(side: Side, move: Pick<Move, 'from' | 'to' | 'promotion'>): void;
  resign(side: Side): void;
  requestRematch(): void;
  onPacket(listener: PacketListener): () => void;
}

/**
 * Integrated local server running inside the browser for Sandbox & Hotseat.
 * Follows the exact same packet contract as the dedicated WebSocket server.
 */
export class LocalIntegratedTransport implements GameTransport {
  public readonly session = new GameSession();
  private listeners = new Set<PacketListener>();
  private pendingWhite: Move | null = null;
  private pendingBlack: Move | null = null;
  private timeControlSec = 0;
  private incrementSec = 0;
  private whiteTimeMs = 0;
  private blackTimeMs = 0;
  private startFen = BoardState.initial().toFen();

  onPacket(listener: PacketListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(packet: ServerPacket): void {
    for (const cb of this.listeners) cb(packet);
  }

  async connect(payload: JoinRoomPayload): Promise<void> {
    this.timeControlSec = payload.timeControlSec;
    this.incrementSec = payload.incrementSec;
    this.whiteTimeMs = payload.timeControlSec * 1000;
    this.blackTimeMs = payload.timeControlSec * 1000;
    this.startFen = payload.startFen ?? BoardState.initial().toFen();
    this.session.reset(BoardState.fromFen(this.startFen), payload.rules);
    this.pendingWhite = null;
    this.pendingBlack = null;

    this.emit({
      type: 'room_joined',
      roomId: payload.roomId,
      assignedSide: null,
      rules: { ...payload.rules },
      fen: this.session.board.toFen(),
      playersConnected: 2,
      isPrivate: false,
      whiteConnected: true,
      blackConnected: true,
      roundNumber: 1,
      timeControlSec: this.timeControlSec,
      incrementSec: this.incrementSec,
      whiteTimeMs: this.whiteTimeMs,
      blackTimeMs: this.blackTimeMs,
      history: [],
      lostWhite: [],
      lostBlack: [],
      result: GameResult.Ongoing,
      myPendingMove: null,
      opponentLocked: null,
      botDifficulty: null,
      botSide: null,
    });
  }

  disconnect(): void {
    this.pendingWhite = null;
    this.pendingBlack = null;
  }

  clearPending(side?: Side): void {
    if (side === Side.White) this.pendingWhite = null;
    else if (side === Side.Black) this.pendingBlack = null;
    else {
      this.pendingWhite = null;
      this.pendingBlack = null;
    }
  }

  syncClocks(whiteMs: number, blackMs: number): void {
    this.whiteTimeMs = Math.max(0, whiteMs);
    this.blackTimeMs = Math.max(0, blackMs);
  }

  submitMove(side: Side, move: Pick<Move, 'from' | 'to' | 'promotion'>): void {
    if (isGameOver(this.session.result)) {
      this.emit({ type: 'error', message: 'Партия уже завершена.' });
      return;
    }
    const norm = validateMove(this.session.board, side, move, this.session.rules);
    if (!norm) {
      this.emit({ type: 'error', message: 'Недопустимый ход.' });
      return;
    }
    if (side === Side.White) {
      this.pendingWhite = norm;
      if (!this.pendingBlack) {
        this.emit({ type: 'opponent_locked', side: Side.White });
      }
    } else {
      this.pendingBlack = norm;
      if (!this.pendingWhite) {
        this.emit({ type: 'opponent_locked', side: Side.Black });
      }
    }

    if (this.pendingWhite && this.pendingBlack) {
      const w = this.pendingWhite;
      const b = this.pendingBlack;
      this.pendingWhite = null;
      this.pendingBlack = null;
      const res = this.session.commitRound(w, b);
      if (res) {
        if (this.timeControlSec > 0 && res.roundNumber >= 2) {
          this.whiteTimeMs += this.incrementSec * 1000;
          this.blackTimeMs += this.incrementSec * 1000;
        }
        this.emit({
          type: 'round_resolved',
          resolution: res,
          whiteTimeMs: this.whiteTimeMs,
          blackTimeMs: this.blackTimeMs,
        });
        if (isGameOver(res.result)) {
          this.emit({
            type: 'match_ended',
            result: res.result,
            reason: formatGameResultDetailRu(res.result),
          });
        }
      }
    }
  }

  resign(side: Side): void {
    const result = side === Side.White ? GameResult.BlackWinsResign : GameResult.WhiteWinsResign;
    this.session.setResult(result);
    this.emit({ type: 'match_ended', result, reason: formatGameResultDetailRu(result) });
  }

  requestRematch(startFen?: string): void {
    this.whiteTimeMs = this.timeControlSec * 1000;
    this.blackTimeMs = this.timeControlSec * 1000;
    this.pendingWhite = null;
    this.pendingBlack = null;
    if (startFen) this.startFen = startFen;
    this.session.reset(BoardState.fromFen(this.startFen), this.session.rules);
    this.emit({
      type: 'room_joined',
      roomId: 'local',
      assignedSide: null,
      rules: { ...this.session.rules },
      fen: this.session.board.toFen(),
      playersConnected: 2,
      isPrivate: false,
      whiteConnected: true,
      blackConnected: true,
      roundNumber: 1,
      timeControlSec: this.timeControlSec,
      incrementSec: this.incrementSec,
      whiteTimeMs: this.whiteTimeMs,
      blackTimeMs: this.blackTimeMs,
      history: [],
      lostWhite: [],
      lostBlack: [],
      result: GameResult.Ongoing,
      myPendingMove: null,
      opponentLocked: null,
      botDifficulty: null,
      botSide: null,
    });
  }

  getPendingMove(side: Side): Move | null {
    return side === Side.White ? this.pendingWhite : this.pendingBlack;
  }

  updateRules(rules: RuleConfig): void {
    this.session.rules = { ...rules };
  }
}

/**
 * Dedicated server transport connecting over WebSocket to any SyncChess server.
 */
export class WebSocketTransport implements GameTransport {
  private ws: WebSocket | null = null;
  private listeners = new Set<PacketListener>();
  private stateListeners = new Set<(state: ConnectionState) => void>();
  public readonly url: string;
  public state: ConnectionState = 'offline';

  constructor(url: string) {
    this.url = url;
  }

  onPacket(listener: PacketListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStateChange(listener: (state: ConnectionState) => void): () => void {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  private setState(next: ConnectionState): void {
    this.state = next;
    for (const cb of this.stateListeners) cb(next);
  }

  private emit(packet: ServerPacket): void {
    for (const cb of this.listeners) cb(packet);
  }

  private sendRaw(packet: ClientPacket): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(serializePacket(packet));
    }
  }

  connectLobby(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.sendRaw({ type: 'list_lobby' });
      return Promise.resolve();
    }
    this.disconnect();
    this.setState('connecting');

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      try {
        const ws = new WebSocket(this.url);
        this.ws = ws;

        ws.addEventListener('open', () => {
          if (this.ws !== ws) return;
          settled = true;
          this.setState('online');
          this.sendRaw({ type: 'list_lobby' });
          resolve();
        });

        ws.addEventListener('message', (evt) => {
          if (this.ws !== ws) return;
          const text = typeof evt.data === 'string' ? evt.data : String(evt.data);
          const packet = parseServerPacket(text);
          if (packet) this.emit(packet);
        });

        ws.addEventListener('error', () => {
          if (this.ws !== ws) return;
          this.setState('offline');
          if (!settled) {
            settled = true;
            reject(new Error(`Сервер ${this.url} недоступен.`));
          }
        });

        ws.addEventListener('close', () => {
          if (this.ws === ws) {
            this.ws = null;
            this.setState('offline');
          }
        });
      } catch (err) {
        this.setState('offline');
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async connect(payload: JoinRoomPayload): Promise<void> {
    await this.connectLobby();
    this.sendRaw({ type: 'join_room', ...payload });
  }

  disconnect(): void {
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      this.setState('offline');
      ws.close();
    }
  }

  listLobby(): void {
    this.sendRaw({ type: 'list_lobby' });
  }

  quickMatch(payload: ChallengePayload): void {
    this.sendRaw({
      type: 'quick_match',
      sidePreference: payload.sidePreference,
      rules: payload.rules,
      timeControlSec: payload.timeControlSec,
      incrementSec: payload.incrementSec,
      playerToken: payload.playerToken,
    });
  }

  createChallenge(payload: ChallengePayload): void {
    this.sendRaw({
      type: 'create_challenge',
      isPrivate: Boolean(payload.isPrivate),
      sidePreference: payload.sidePreference,
      rules: payload.rules,
      timeControlSec: payload.timeControlSec,
      incrementSec: payload.incrementSec,
      playerToken: payload.playerToken,
    });
  }

  createBotGame(payload: BotGamePayload): void {
    this.sendRaw({
      type: 'create_bot_game',
      sidePreference: payload.sidePreference,
      difficulty: payload.difficulty,
      rules: payload.rules,
      timeControlSec: payload.timeControlSec,
      incrementSec: payload.incrementSec,
      playerToken: payload.playerToken,
    });
  }

  acceptChallenge(roomId: string, playerToken?: string): void {
    this.sendRaw({
      type: 'accept_challenge',
      roomId: roomId.trim().toUpperCase(),
      playerToken,
    });
  }

  rejoinRoom(roomId: string, playerToken: string): void {
    this.sendRaw({
      type: 'rejoin_room',
      roomId: roomId.trim().toUpperCase(),
      playerToken,
    });
  }

  leaveRoom(): void {
    this.sendRaw({ type: 'leave_room' });
  }

  cancelChallenge(): void {
    this.sendRaw({ type: 'cancel_challenge' });
  }

  submitMove(_side: Side, move: Pick<Move, 'from' | 'to' | 'promotion'>): void {
    this.sendRaw({ type: 'submit_move', move });
  }

  cancelMove(): void {
    this.sendRaw({ type: 'cancel_move' });
  }

  resign(_side: Side): void {
    this.sendRaw({ type: 'resign' });
  }

  requestRematch(): void {
    this.sendRaw({ type: 'rematch_request' });
  }
}
