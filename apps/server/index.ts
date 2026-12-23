import { WebSocket, WebSocketServer } from 'ws';
import {
  BoardState,
  GameResult,
  GameSession,
  type Move,
  type RuleConfig,
  Side,
  chess960Fen,
  formatGameResultDetailRu,
  isGameOver,
  opponent,
  randomChess960Id,
  rulesEqual,
  validateMove,
} from '@syncchess/core';
import type { BotDifficulty, BotEngine } from '@syncchess/engine';
import {
  type LobbyChallenge,
  type ServerPacket,
  type SidePreference,
  parseClientPacket,
  serializePacket,
} from '@syncchess/proto';
import { createServerBotEngine } from './botEngine';

interface RoomState {
  id: string;
  session: GameSession;
  rules: RuleConfig;
  startFen: string;
  isPrivate: boolean;
  matchStarted: boolean;
  hostSide: 'white' | 'black' | 'random';
  timeControlSec: number;
  incrementSec: number;
  whiteTimeMs: number;
  blackTimeMs: number;
  lastClockTickMs: number;
  whiteClient: WebSocket | null;
  blackClient: WebSocket | null;
  whiteToken: string | null;
  blackToken: string | null;
  pendingWhite: Move | null;
  pendingBlack: Move | null;
  rematchWhite: boolean;
  rematchBlack: boolean;
  botSide: Side | null;
  botDifficulty: BotDifficulty | null;
  botRoundId: number;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

interface ClientInfo {
  room: RoomState | null;
  side: Side | null;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const WAITING_GRACE_MS = 60_000;
const MATCH_GRACE_MS = 300_000;

function generateRoomCode(existing: Map<string, RoomState>): string {
  for (let attempt = 0; attempt < 24; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
    }
    if (!existing.has(code)) return code;
  }
  return `R${Date.now().toString(36).toUpperCase().slice(-5)}`;
}

function send(ws: WebSocket | null, packet: ServerPacket): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(serializePacket(packet));
  }
}

function broadcast(room: RoomState, packet: ServerPacket): void {
  send(room.whiteClient, packet);
  send(room.blackClient, packet);
}

function isSeatFree(room: RoomState, side: Side): boolean {
  if (side === Side.White) return room.whiteClient === null && room.whiteToken === null;
  return room.blackClient === null && room.blackToken === null;
}

function pickSeatForJoin(room: RoomState, pref: SidePreference, token?: string): Side | null {
  // If caller already owns a seat via token, reclaim it!
  if (token) {
    if (room.whiteToken === token) return Side.White;
    if (room.blackToken === token) return Side.Black;
  }
  if (pref === 'white') return isSeatFree(room, Side.White) ? Side.White : null;
  if (pref === 'black') return isSeatFree(room, Side.Black) ? Side.Black : null;
  const wFree = isSeatFree(room, Side.White);
  const bFree = isSeatFree(room, Side.Black);
  if (wFree && bFree) return Math.random() < 0.5 ? Side.White : Side.Black;
  if (wFree) return Side.White;
  if (bFree) return Side.Black;
  return null;
}

function hostSideLabel(pref: SidePreference): 'white' | 'black' | 'random' {
  if (pref === 'white') return 'white';
  if (pref === 'black') return 'black';
  return 'random';
}

function isSideConnected(room: RoomState, side: Side): boolean {
  if (room.botSide === side) return true;
  return side === Side.White ? room.whiteClient !== null : room.blackClient !== null;
}

function roomJoinedPacket(room: RoomState, side: Side): ServerPacket {
  const whiteConn = isSideConnected(room, Side.White);
  const blackConn = isSideConnected(room, Side.Black);
  const connected = (whiteConn ? 1 : 0) + (blackConn ? 1 : 0);
  const myPending = side === Side.White ? room.pendingWhite : room.pendingBlack;
  const oppLocked =
    side === Side.White
      ? room.pendingBlack
        ? Side.Black
        : null
      : room.pendingWhite
        ? Side.White
        : null;
  return {
    type: 'room_joined',
    roomId: room.id,
    assignedSide: side,
    rules: { ...room.rules },
    fen: room.session.board.toFen(),
    playersConnected: room.matchStarted ? Math.max(connected, 2) : connected,
    isPrivate: room.isPrivate,
    whiteConnected: whiteConn,
    blackConnected: blackConn,
    roundNumber: room.session.history.length + 1,
    timeControlSec: room.timeControlSec,
    incrementSec: room.incrementSec,
    whiteTimeMs: room.whiteTimeMs,
    blackTimeMs: room.blackTimeMs,
    history: room.session.history,
    lostWhite: room.session.lostWhite,
    lostBlack: room.session.lostBlack,
    result: room.session.result,
    myPendingMove: myPending ? { ...myPending } : null,
    opponentLocked: oppLocked,
    botDifficulty: room.botDifficulty,
    botSide: room.botSide,
  };
}

function advanceClocks(room: RoomState, nowMs: number): void {
  if (room.timeControlSec <= 0 || isGameOver(room.session.result)) {
    room.lastClockTickMs = nowMs;
    return;
  }
  const roundNumber = room.session.history.length + 1;
  // Simultaneous clocks only start from Round 2 once both players are connected.
  if (roundNumber >= 2 && isSideConnected(room, Side.White) && isSideConnected(room, Side.Black)) {
    const dt = Math.max(0, nowMs - room.lastClockTickMs);
    if (!room.pendingWhite) room.whiteTimeMs = Math.max(0, room.whiteTimeMs - dt);
    if (!room.pendingBlack) room.blackTimeMs = Math.max(0, room.blackTimeMs - dt);

    if (room.whiteTimeMs === 0 && room.blackTimeMs === 0) {
      room.session.setResult(GameResult.DrawDoubleTimeout);
      broadcast(room, {
        type: 'match_ended',
        result: GameResult.DrawDoubleTimeout,
        reason: formatGameResultDetailRu(GameResult.DrawDoubleTimeout),
      });
    } else if (room.whiteTimeMs === 0) {
      room.session.setResult(GameResult.BlackWinsTimeout);
      broadcast(room, {
        type: 'match_ended',
        result: GameResult.BlackWinsTimeout,
        reason: formatGameResultDetailRu(GameResult.BlackWinsTimeout),
      });
    } else if (room.blackTimeMs === 0) {
      room.session.setResult(GameResult.WhiteWinsTimeout);
      broadcast(room, {
        type: 'match_ended',
        result: GameResult.WhiteWinsTimeout,
        reason: formatGameResultDetailRu(GameResult.WhiteWinsTimeout),
      });
    }
  }
  room.lastClockTickMs = nowMs;
}

export function startDedicatedServer(
  host = '0.0.0.0',
  port = 8080,
  botEngine: BotEngine = createServerBotEngine(),
): {
  wss: WebSocketServer;
  close: () => Promise<void>;
} {
  const rooms = new Map<string, RoomState>();
  const clients = new WeakMap<WebSocket, ClientInfo>();
  const lobbySubscribers = new Set<WebSocket>();
  const wss = new WebSocketServer({ host, port });

  const clearCleanupTimer = (room: RoomState): void => {
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
  };

  const scheduleCleanupIfEmpty = (room: RoomState): void => {
    if (room.whiteClient || room.blackClient) return;
    clearCleanupTimer(room);
    const delay = room.matchStarted ? MATCH_GRACE_MS : WAITING_GRACE_MS;
    room.cleanupTimer = setTimeout(() => {
      if (!room.whiteClient && !room.blackClient) {
        rooms.delete(room.id);
        broadcastLobby();
      }
    }, delay);
  };

  const buildLobbyList = (): LobbyChallenge[] => {
    const list: LobbyChallenge[] = [];
    for (const room of rooms.values()) {
      if (room.isPrivate || room.matchStarted || isGameOver(room.session.result)) continue;
      const seated = (room.whiteToken || room.whiteClient ? 1 : 0) + (room.blackToken || room.blackClient ? 1 : 0);
      if (seated !== 1) continue;
      list.push({
        roomId: room.id,
        timeControlSec: room.timeControlSec,
        incrementSec: room.incrementSec,
        rules: { ...room.rules },
        hostSide: room.hostSide,
      });
    }
    return list;
  };

  const broadcastLobby = (): void => {
    const pkt: ServerPacket = { type: 'lobby_list', challenges: buildLobbyList() };
    for (const sub of lobbySubscribers) {
      send(sub, pkt);
    }
  };

  // Explicit leave/cancel: clears seat token as well as socket
  const leaveCurrentRoomExplicitly = (ws: WebSocket, info: ClientInfo): void => {
    if (!info.room || info.side === null) return;
    const room = info.room;
    if (info.side === Side.White) {
      if (room.whiteClient === ws) room.whiteClient = null;
      room.whiteToken = null;
    } else {
      if (room.blackClient === ws) room.blackClient = null;
      room.blackToken = null;
    }
    info.room = null;
    info.side = null;

    if (room.botSide !== null) {
      room.botRoundId += 1;
      clearCleanupTimer(room);
      rooms.delete(room.id);
      return;
    }

    if (!room.whiteClient && !room.blackClient && !room.whiteToken && !room.blackToken) {
      clearCleanupTimer(room);
      rooms.delete(room.id);
    } else {
      broadcast(room, {
        type: 'player_status',
        whiteConnected: isSideConnected(room, Side.White),
        blackConnected: isSideConnected(room, Side.Black),
      });
      scheduleCleanupIfEmpty(room);
    }
    broadcastLobby();
  };

  // Disconnect (e.g. F5 reload or brief drop): keep seat tokens, pending moves, board, history & clocks!
  const disconnectSocketKeepSeat = (ws: WebSocket, info: ClientInfo): void => {
    if (!info.room || info.side === null) return;
    const room = info.room;
    if (info.side === Side.White && room.whiteClient === ws) room.whiteClient = null;
    if (info.side === Side.Black && room.blackClient === ws) room.blackClient = null;
    info.room = null;
    info.side = null;

    if (!room.whiteClient && !room.blackClient) {
      scheduleCleanupIfEmpty(room);
    } else {
      broadcast(room, {
        type: 'player_status',
        whiteConnected: isSideConnected(room, Side.White),
        blackConnected: isSideConnected(room, Side.Black),
      });
    }
    broadcastLobby();
  };

  const commitMoveForSide = (
    room: RoomState,
    side: Side,
    rawMove: Pick<Move, 'from' | 'to' | 'promotion'>,
  ): boolean => {
    advanceClocks(room, Date.now());
    if (isGameOver(room.session.result)) return false;
    const norm = validateMove(room.session.board, side, rawMove, room.rules);
    if (!norm) return false;

    if (side === Side.White) {
      room.pendingWhite = norm;
      if (!room.pendingBlack) {
        send(room.whiteClient, { type: 'move_accepted', move: norm });
        send(room.blackClient, { type: 'opponent_locked', side: Side.White });
      }
    } else {
      room.pendingBlack = norm;
      if (!room.pendingWhite) {
        send(room.blackClient, { type: 'move_accepted', move: norm });
        send(room.whiteClient, { type: 'opponent_locked', side: Side.Black });
      }
    }

    if (room.pendingWhite && room.pendingBlack) {
      const w = room.pendingWhite;
      const b = room.pendingBlack;
      room.pendingWhite = null;
      room.pendingBlack = null;
      const res = room.session.commitRound(w, b);
      if (res) {
        if (room.timeControlSec > 0 && res.roundNumber >= 2) {
          room.whiteTimeMs += room.incrementSec * 1000;
          room.blackTimeMs += room.incrementSec * 1000;
        }
        room.lastClockTickMs = Date.now();
        room.botRoundId += 1;
        broadcast(room, {
          type: 'round_resolved',
          resolution: res,
          whiteTimeMs: room.whiteTimeMs,
          blackTimeMs: room.blackTimeMs,
        });
        if (isGameOver(res.result)) {
          broadcast(room, {
            type: 'match_ended',
            result: res.result,
            reason: formatGameResultDetailRu(res.result),
          });
        } else if (room.botSide !== null) {
          scheduleBotMove(room);
        }
      }
    }
    return true;
  };

  const scheduleBotMove = (room: RoomState): void => {
    if (room.botSide === null || room.botDifficulty === null) return;
    if (isGameOver(room.session.result)) return;
    const botSide = room.botSide;
    const pendingForBot = botSide === Side.White ? room.pendingWhite : room.pendingBlack;
    if (pendingForBot !== null) return;

    const roundId = ++room.botRoundId;
    // Snapshot start-of-round position only — bot never peeks at the human's staged move!
    const fen = room.session.board.toFen();
    const rules = { ...room.rules };
    const difficulty = room.botDifficulty;

    void botEngine
      .think({ fen, side: botSide, rules, difficulty })
      .then((res) => {
        if (!rooms.has(room.id)) return;
        if (room.botRoundId !== roundId) return;
        if (isGameOver(room.session.result)) return;
        const alreadySet = botSide === Side.White ? room.pendingWhite : room.pendingBlack;
        if (alreadySet !== null) return;
        commitMoveForSide(room, botSide, res.move);
      })
      .catch(() => {
        // Keep room alive if bot computation throws unexpectedly
      });
  };

  const createRoom = (opts: {
    roomId?: string;
    isPrivate: boolean;
    rules: RuleConfig;
    timeControlSec: number;
    incrementSec: number;
    hostSide: SidePreference;
    startFen?: string;
    botSide?: Side | null;
    botDifficulty?: BotDifficulty | null;
  }): RoomState => {
    const id = opts.roomId ? opts.roomId.trim().toUpperCase() : generateRoomCode(rooms);
    const startFen =
      opts.startFen && opts.startFen.trim().length > 0
        ? opts.startFen.trim()
        : opts.rules.chess960
          ? chess960Fen(randomChess960Id())
          : BoardState.initial().toFen();
    const baseSec = Math.max(0, Math.floor(opts.timeControlSec || 0));
    const incSec = Math.max(0, Math.floor(opts.incrementSec || 0));
    const botSide = opts.botSide ?? null;
    const room: RoomState = {
      id,
      session: new GameSession(BoardState.fromFen(startFen), opts.rules),
      rules: { ...opts.rules },
      startFen,
      isPrivate: opts.isPrivate,
      matchStarted: botSide !== null,
      hostSide: hostSideLabel(opts.hostSide),
      timeControlSec: baseSec,
      incrementSec: incSec,
      whiteTimeMs: baseSec * 1000,
      blackTimeMs: baseSec * 1000,
      lastClockTickMs: Date.now(),
      whiteClient: null,
      blackClient: null,
      whiteToken: botSide === Side.White ? '__BOT__' : null,
      blackToken: botSide === Side.Black ? '__BOT__' : null,
      pendingWhite: null,
      pendingBlack: null,
      rematchWhite: false,
      rematchBlack: false,
      botSide,
      botDifficulty: opts.botDifficulty ?? null,
      botRoundId: 0,
      cleanupTimer: null,
    };
    rooms.set(id, room);
    return room;
  };

  const attachClientToRoom = (
    ws: WebSocket,
    info: ClientInfo,
    room: RoomState,
    pref: SidePreference,
    playerToken?: string,
  ): Side | null => {
    const side = pickSeatForJoin(room, pref, playerToken);
    if (side === null) return null;

    clearCleanupTimer(room);
    info.room = room;
    info.side = side;
    if (side === Side.White) {
      room.whiteClient = ws;
      if (playerToken) room.whiteToken = playerToken;
    } else {
      room.blackClient = ws;
      if (playerToken) room.blackToken = playerToken;
    }
    if ((room.whiteClient || room.whiteToken) && (room.blackClient || room.blackToken)) {
      room.matchStarted = true;
    }
    room.lastClockTickMs = Date.now();

    send(ws, roomJoinedPacket(room, side));
    broadcast(room, {
      type: 'player_status',
      whiteConnected: isSideConnected(room, Side.White),
      blackConnected: isSideConnected(room, Side.Black),
    });
    broadcastLobby();
    return side;
  };

  const tickInterval = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      advanceClocks(room, now);
    }
  }, 250);

  wss.on('connection', (ws) => {
    const info: ClientInfo = { room: null, side: null };
    clients.set(ws, info);

    ws.on('message', (data) => {
      const pkt = parseClientPacket(typeof data === 'string' ? data : data.toString('utf8'));
      if (!pkt) {
        send(ws, { type: 'error', message: 'Некорректный пакет.' });
        return;
      }

      if (pkt.type === 'ping') {
        send(ws, { type: 'pong', ts: pkt.ts });
        return;
      }

      if (pkt.type === 'list_lobby') {
        lobbySubscribers.add(ws);
        send(ws, { type: 'lobby_list', challenges: buildLobbyList() });
        return;
      }

      if (pkt.type === 'cancel_challenge' || pkt.type === 'leave_room') {
        leaveCurrentRoomExplicitly(ws, info);
        return;
      }

      if (pkt.type === 'rejoin_room') {
        const code = pkt.roomId.trim().toUpperCase();
        const room = rooms.get(code);
        if (!room) {
          send(ws, { type: 'error', message: 'Комната не найдена или истекла.' });
          return;
        }
        let side: Side | null = null;
        if (room.whiteToken && room.whiteToken === pkt.playerToken) side = Side.White;
        else if (room.blackToken && room.blackToken === pkt.playerToken) side = Side.Black;
        if (side === null) {
          send(ws, { type: 'error', message: 'Сессия не найдена для этой комнаты.' });
          return;
        }

        // Detach from any previous room first
        if (info.room && info.room !== room) leaveCurrentRoomExplicitly(ws, info);

        clearCleanupTimer(room);
        info.room = room;
        info.side = side;
        if (side === Side.White) room.whiteClient = ws;
        else room.blackClient = ws;
        room.lastClockTickMs = Date.now();

        send(ws, roomJoinedPacket(room, side));
        if (!room.matchStarted) {
          send(ws, { type: 'challenge_created', roomId: room.id, isPrivate: room.isPrivate });
        }
        broadcast(room, {
          type: 'player_status',
          whiteConnected: isSideConnected(room, Side.White),
          blackConnected: isSideConnected(room, Side.Black),
        });
        broadcastLobby();
        return;
      }

      if (pkt.type === 'create_bot_game') {
        leaveCurrentRoomExplicitly(ws, info);
        const humanSide: Side =
          pkt.sidePreference === 'white'
            ? Side.White
            : pkt.sidePreference === 'black'
              ? Side.Black
              : Math.random() < 0.5
                ? Side.White
                : Side.Black;
        const botSide = opponent(humanSide);
        const room = createRoom({
          isPrivate: true,
          rules: pkt.rules,
          timeControlSec: pkt.timeControlSec,
          incrementSec: pkt.incrementSec,
          hostSide: humanSide === Side.White ? 'white' : 'black',
          botSide,
          botDifficulty: pkt.difficulty,
        });
        const side = attachClientToRoom(
          ws,
          info,
          room,
          humanSide === Side.White ? 'white' : 'black',
          pkt.playerToken,
        );
        if (side !== null) {
          scheduleBotMove(room);
        }
        return;
      }

      if (pkt.type === 'create_challenge') {
        leaveCurrentRoomExplicitly(ws, info);
        const room = createRoom({
          isPrivate: Boolean(pkt.isPrivate),
          rules: pkt.rules,
          timeControlSec: pkt.timeControlSec,
          incrementSec: pkt.incrementSec,
          hostSide: pkt.sidePreference,
        });
        const side = attachClientToRoom(ws, info, room, pkt.sidePreference, pkt.playerToken);
        if (side !== null) {
          send(ws, { type: 'challenge_created', roomId: room.id, isPrivate: room.isPrivate });
        }
        return;
      }

      if (pkt.type === 'quick_match') {
        leaveCurrentRoomExplicitly(ws, info);
        const baseSec = Math.max(0, Math.floor(pkt.timeControlSec || 0));
        const incSec = Math.max(0, Math.floor(pkt.incrementSec || 0));

        let matched: RoomState | null = null;
        for (const room of rooms.values()) {
          if (room.isPrivate || room.matchStarted || isGameOver(room.session.result)) continue;
          const count = (room.whiteClient ? 1 : 0) + (room.blackClient ? 1 : 0);
          if (count !== 1) continue;
          if (room.timeControlSec !== baseSec || room.incrementSec !== incSec) continue;
          if (!rulesEqual(room.rules, pkt.rules)) continue;
          if (pkt.sidePreference === 'white' && !isSeatFree(room, Side.White)) continue;
          if (pkt.sidePreference === 'black' && !isSeatFree(room, Side.Black)) continue;
          matched = room;
          break;
        }

        if (matched) {
          attachClientToRoom(ws, info, matched, pkt.sidePreference, pkt.playerToken);
        } else {
          const room = createRoom({
            isPrivate: false,
            rules: pkt.rules,
            timeControlSec: baseSec,
            incrementSec: incSec,
            hostSide: pkt.sidePreference,
          });
          const side = attachClientToRoom(ws, info, room, pkt.sidePreference, pkt.playerToken);
          if (side !== null) {
            send(ws, { type: 'challenge_created', roomId: room.id, isPrivate: false });
          }
        }
        return;
      }

      if (pkt.type === 'accept_challenge') {
        const code = pkt.roomId.trim().toUpperCase();
        const room = rooms.get(code);
        if (!room || isGameOver(room.session.result)) {
          send(ws, { type: 'error', message: `Комната «${code}» не найдена.` });
          return;
        }
        if (info.room && info.room !== room) leaveCurrentRoomExplicitly(ws, info);
        const side = attachClientToRoom(ws, info, room, 'auto', pkt.playerToken);
        if (side === null) {
          send(ws, { type: 'error', message: `Комната «${code}» уже заполнена.` });
        }
        return;
      }

      if (pkt.type === 'join_room') {
        const roomId = pkt.roomId.trim().toUpperCase() || 'DEFAULT';
        if (info.room && info.room.id !== roomId) leaveCurrentRoomExplicitly(ws, info);
        let room = rooms.get(roomId);
        if (!room) {
          room = createRoom({
            roomId,
            isPrivate: true,
            rules: pkt.rules,
            timeControlSec: pkt.timeControlSec,
            incrementSec: pkt.incrementSec,
            hostSide: pkt.sidePreference,
            startFen: pkt.startFen,
          });
        }
        const side = attachClientToRoom(ws, info, room, pkt.sidePreference, pkt.playerToken);
        if (side === null) {
          send(ws, { type: 'error', message: `Комната «${roomId}» уже заполнена.` });
        }
        return;
      }

      if (!info.room || info.side === null) {
        send(ws, { type: 'error', message: 'Сначала подключитесь к комнате.' });
        return;
      }
      const room = info.room;
      const side = info.side;

      if (pkt.type === 'cancel_move') {
        if (!room.rules.allowCancelPending) {
          send(ws, { type: 'error', message: 'Отмена хода запрещена правилами партии.' });
          return;
        }
        if (side === Side.White && room.pendingWhite) {
          room.pendingWhite = null;
          broadcast(room, { type: 'move_cancelled', side: Side.White });
        } else if (side === Side.Black && room.pendingBlack) {
          room.pendingBlack = null;
          broadcast(room, { type: 'move_cancelled', side: Side.Black });
        }
        return;
      }

      if (pkt.type === 'submit_move') {
        if (isGameOver(room.session.result)) {
          send(ws, { type: 'error', message: 'Партия завершена.' });
          return;
        }
        if (!commitMoveForSide(room, side, pkt.move)) {
          send(ws, { type: 'error', message: 'Недопустимый ход.' });
        }
        return;
      }

      if (pkt.type === 'resign') {
        const result = side === Side.White ? GameResult.BlackWinsResign : GameResult.WhiteWinsResign;
        room.botRoundId += 1;
        room.session.setResult(result);
        broadcast(room, {
          type: 'match_ended',
          result,
          reason: formatGameResultDetailRu(result),
        });
        return;
      }

      if (pkt.type === 'rematch_request') {
        if (room.botSide !== null) {
          room.rematchWhite = true;
          room.rematchBlack = true;
        } else if (side === Side.White) {
          room.rematchWhite = true;
        } else {
          room.rematchBlack = true;
        }
        if (room.rematchWhite && room.rematchBlack) {
          room.rematchWhite = false;
          room.rematchBlack = false;
          room.pendingWhite = null;
          room.pendingBlack = null;
          room.botRoundId += 1;
          room.whiteTimeMs = room.timeControlSec * 1000;
          room.blackTimeMs = room.timeControlSec * 1000;
          room.lastClockTickMs = Date.now();
          if (room.rules.chess960) {
            room.startFen = chess960Fen(randomChess960Id());
          }
          room.session.reset(BoardState.fromFen(room.startFen), room.rules);
          if (room.whiteClient) send(room.whiteClient, roomJoinedPacket(room, Side.White));
          if (room.blackClient) send(room.blackClient, roomJoinedPacket(room, Side.Black));
          if (room.botSide !== null) scheduleBotMove(room);
        }
      }
    });

    ws.on('close', () => {
      lobbySubscribers.delete(ws);
      disconnectSocketKeepSeat(ws, info);
    });
  });

  return {
    wss,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(tickInterval);
        for (const room of rooms.values()) {
          clearCleanupTimer(room);
        }
        wss.close(() => resolve());
      }),
  };
}

// Direct CLI entrypoint when executed via `npm run server`
const isMain =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  process.argv[1].replace(/\\/g, '/').endsWith('/server/index.ts');

if (isMain) {
  const host = process.env.HOST ?? '0.0.0.0';
  const port = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080;
  startDedicatedServer(host, port);
  console.log(`SyncChess dedicated server listening on ws://${host}:${port}`);
}
