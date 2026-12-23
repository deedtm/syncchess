import type { GameResult, Move, Piece, RoundResolution, RuleConfig, Side } from '@syncchess/core/types';
import type { BotDifficulty } from '@syncchess/engine/types';

export type { BotDifficulty };
export type SidePreference = 'auto' | 'white' | 'black';

export interface LobbyChallenge {
  roomId: string;
  timeControlSec: number;
  incrementSec: number;
  rules: RuleConfig;
  hostSide: 'white' | 'black' | 'random';
}

export interface JoinRoomPayload {
  roomId: string;
  sidePreference: SidePreference;
  rules: RuleConfig;
  timeControlSec: number;
  incrementSec: number;
  startFen?: string;
  playerToken?: string;
}

export interface ChallengePayload {
  sidePreference: SidePreference;
  rules: RuleConfig;
  timeControlSec: number;
  incrementSec: number;
  isPrivate?: boolean;
  playerToken?: string;
}

export interface BotGamePayload {
  sidePreference: SidePreference;
  difficulty: BotDifficulty;
  rules: RuleConfig;
  timeControlSec: number;
  incrementSec: number;
  playerToken?: string;
}

export type ClientPacket =
  | ({ type: 'join_room' } & JoinRoomPayload)
  | { type: 'list_lobby' }
  | {
      type: 'quick_match';
      sidePreference: SidePreference;
      rules: RuleConfig;
      timeControlSec: number;
      incrementSec: number;
      playerToken?: string;
    }
  | {
      type: 'create_challenge';
      isPrivate: boolean;
      sidePreference: SidePreference;
      rules: RuleConfig;
      timeControlSec: number;
      incrementSec: number;
      playerToken?: string;
    }
  | ({ type: 'create_bot_game' } & BotGamePayload)
  | { type: 'accept_challenge'; roomId: string; playerToken?: string }
  | { type: 'rejoin_room'; roomId: string; playerToken: string }
  | { type: 'leave_room' }
  | { type: 'cancel_challenge' }
  | { type: 'submit_move'; move: Pick<Move, 'from' | 'to' | 'promotion'> }
  | { type: 'cancel_move' }
  | { type: 'resign' }
  | { type: 'rematch_request' }
  | { type: 'ping'; ts: number };

export type ServerPacket =
  | {
      type: 'room_joined';
      roomId: string;
      assignedSide: Side | null;
      rules: RuleConfig;
      fen: string;
      playersConnected: number;
      isPrivate: boolean;
      whiteConnected: boolean;
      blackConnected: boolean;
      roundNumber: number;
      timeControlSec: number;
      incrementSec: number;
      whiteTimeMs: number;
      blackTimeMs: number;
      history: RoundResolution[];
      lostWhite: Piece[];
      lostBlack: Piece[];
      result: GameResult;
      myPendingMove: Move | null;
      opponentLocked: Side | null;
      botDifficulty?: BotDifficulty | null;
      botSide?: Side | null;
    }
  | { type: 'lobby_list'; challenges: LobbyChallenge[] }
  | { type: 'challenge_created'; roomId: string; isPrivate: boolean }
  | { type: 'player_status'; whiteConnected: boolean; blackConnected: boolean }
  | { type: 'move_accepted'; move: Move }
  | { type: 'move_cancelled'; side: Side }
  | { type: 'opponent_locked'; side: Side }
  | {
      type: 'round_resolved';
      resolution: RoundResolution;
      whiteTimeMs: number;
      blackTimeMs: number;
    }
  | { type: 'match_ended'; result: GameResult; reason: string }
  | { type: 'error'; message: string }
  | { type: 'pong'; ts: number };

export function serializePacket(packet: ClientPacket | ServerPacket): string {
  return JSON.stringify(packet);
}

export function parseServerPacket(raw: string): ServerPacket | null {
  try {
    const obj = JSON.parse(raw) as unknown;
    if (!obj || typeof obj !== 'object' || !('type' in obj)) return null;
    return obj as ServerPacket;
  } catch {
    return null;
  }
}

export function parseClientPacket(raw: string): ClientPacket | null {
  try {
    const obj = JSON.parse(raw) as unknown;
    if (!obj || typeof obj !== 'object' || !('type' in obj)) return null;
    return obj as ClientPacket;
  } catch {
    return null;
  }
}
