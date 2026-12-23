import {
  type BoardState,
  type Move,
  PieceType,
  type RuleConfig,
  Side,
  squareFromString,
  validateMove,
} from '@syncchess/core';
import type { BotDifficulty } from './types';

interface WeightedMove {
  uci: string;
  w: number;
}

interface BookEntry {
  white: readonly WeightedMove[];
  black: readonly WeightedMove[];
}

// Keyed by first 3 FEN tokens: "<placement> w <castling>"
const OPENING_BOOK: Record<string, BookEntry> = {
  // Round 1 (initial position)
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'e2e4', w: 24 },
      { uci: 'd2d4', w: 22 },
      { uci: 'g1f3', w: 16 },
      { uci: 'c2c4', w: 14 },
      { uci: 'b1c3', w: 10 },
      { uci: 'e2e3', w: 6 },
      { uci: 'd2d3', w: 4 },
      { uci: 'g2g3', w: 4 },
    ],
    black: [
      { uci: 'e7e5', w: 24 },
      { uci: 'd7d5', w: 22 },
      { uci: 'g8f6', w: 16 },
      { uci: 'c7c5', w: 14 },
      { uci: 'b8c6', w: 10 },
      { uci: 'e7e6', w: 6 },
      { uci: 'd7d6', w: 4 },
      { uci: 'g7g6', w: 4 },
    ],
  },
  // 1. e4 | e5
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'g1f3', w: 26 },
      { uci: 'b1c3', w: 18 },
      { uci: 'f1c4', w: 18 },
      { uci: 'f1b5', w: 14 },
      { uci: 'd2d4', w: 14 },
      { uci: 'f2f4', w: 10 },
    ],
    black: [
      { uci: 'g8f6', w: 24 },
      { uci: 'b8c6', w: 24 },
      { uci: 'f8c5', w: 18 },
      { uci: 'f8b4', w: 14 },
      { uci: 'd7d6', w: 10 },
      { uci: 'd7d5', w: 10 },
    ],
  },
  // 1. d4 | d5
  'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'c2c4', w: 28 },
      { uci: 'g1f3', w: 22 },
      { uci: 'b1c3', w: 18 },
      { uci: 'c1f4', w: 18 },
      { uci: 'e2e3', w: 14 },
    ],
    black: [
      { uci: 'c7c5', w: 22 },
      { uci: 'g8f6', w: 24 },
      { uci: 'b8c6', w: 18 },
      { uci: 'c8f5', w: 18 },
      { uci: 'e7e6', w: 18 },
    ],
  },
  // 1. e4 | c5
  'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'g1f3', w: 28 },
      { uci: 'b1c3', w: 22 },
      { uci: 'd2d4', w: 18 },
      { uci: 'c2c3', w: 16 },
      { uci: 'f1c4', w: 16 },
    ],
    black: [
      { uci: 'b8c6', w: 24 },
      { uci: 'd7d6', w: 22 },
      { uci: 'e7e6', w: 20 },
      { uci: 'g7g6', w: 17 },
      { uci: 'g8f6', w: 17 },
    ],
  },
  // 1. d4 | Nf6
  'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'c2c4', w: 26 },
      { uci: 'g1f3', w: 24 },
      { uci: 'b1c3', w: 18 },
      { uci: 'c1f4', w: 18 },
      { uci: 'c1g5', w: 14 },
    ],
    black: [
      { uci: 'e7e6', w: 24 },
      { uci: 'g7g6', w: 22 },
      { uci: 'd7d5', w: 20 },
      { uci: 'c7c5', w: 18 },
      { uci: 'd7d6', w: 16 },
    ],
  },
  // 1. e4 | Nf6
  'rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'b1c3', w: 26 },
      { uci: 'e4e5', w: 24 },
      { uci: 'd2d3', w: 16 },
      { uci: 'f1c4', w: 18 },
      { uci: 'g1f3', w: 16 },
    ],
    black: [
      { uci: 'd7d5', w: 22 },
      { uci: 'e7e5', w: 26 },
      { uci: 'b8c6', w: 20 },
      { uci: 'd7d6', w: 16 },
      { uci: 'g7g6', w: 16 },
    ],
  },
  // 1. c4 | e5
  'rnbqkbnr/pppp1ppp/8/4p3/2P5/8/PP1PPPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'b1c3', w: 26 },
      { uci: 'g1f3', w: 24 },
      { uci: 'g2g3', w: 20 },
      { uci: 'e2e3', w: 15 },
      { uci: 'd2d3', w: 15 },
    ],
    black: [
      { uci: 'g8f6', w: 26 },
      { uci: 'b8c6', w: 24 },
      { uci: 'f8b4', w: 18 },
      { uci: 'd7d6', w: 16 },
      { uci: 'f8c5', w: 16 },
    ],
  },
  // 1. Nf3 | Nf6
  'rnbqkb1r/pppppppp/5n2/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq': {
    white: [
      { uci: 'c2c4', w: 24 },
      { uci: 'd2d4', w: 26 },
      { uci: 'g2g3', w: 18 },
      { uci: 'b1c3', w: 16 },
      { uci: 'e2e3', w: 16 },
    ],
    black: [
      { uci: 'c7c5', w: 22 },
      { uci: 'd7d5', w: 26 },
      { uci: 'g7g6', w: 18 },
      { uci: 'b8c6', w: 18 },
      { uci: 'e7e6', w: 16 },
    ],
  },
  // 1. e4 | d5
  'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'e4d5', w: 26 },
      { uci: 'b1c3', w: 22 },
      { uci: 'e4e5', w: 20 },
      { uci: 'g1f3', w: 16 },
      { uci: 'd2d4', w: 16 },
    ],
    black: [
      { uci: 'd5e4', w: 24 },
      { uci: 'g8f6', w: 22 },
      { uci: 'c7c6', w: 18 },
      { uci: 'e7e6', w: 18 },
      { uci: 'b8c6', w: 18 },
    ],
  },
  // 1. d4 | e5
  'rnbqkbnr/pppp1ppp/8/4p3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'd4e5', w: 26 },
      { uci: 'g1f3', w: 22 },
      { uci: 'd4d5', w: 20 },
      { uci: 'b1c3', w: 16 },
      { uci: 'e2e4', w: 16 },
    ],
    black: [
      { uci: 'e5d4', w: 24 },
      { uci: 'b8c6', w: 22 },
      { uci: 'd7d6', w: 18 },
      { uci: 'f8c5', w: 18 },
      { uci: 'g8f6', w: 18 },
    ],
  },
  // 1. e4 | e6
  'rnbqkbnr/pppp1ppp/4p3/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'd2d4', w: 30 },
      { uci: 'g1f3', w: 26 },
      { uci: 'b1c3', w: 24 },
      { uci: 'f1d3', w: 20 },
    ],
    black: [
      { uci: 'd7d5', w: 30 },
      { uci: 'c7c5', w: 26 },
      { uci: 'g8f6', w: 24 },
      { uci: 'b8c6', w: 20 },
    ],
  },
  // 1. d4 | e6
  'rnbqkbnr/pppp1ppp/4p3/8/3P4/8/PPP1PPPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'c2c4', w: 28 },
      { uci: 'g1f3', w: 26 },
      { uci: 'e2e4', w: 24 },
      { uci: 'c1f4', w: 22 },
    ],
    black: [
      { uci: 'd7d5', w: 28 },
      { uci: 'g8f6', w: 26 },
      { uci: 'c7c5', w: 24 },
      { uci: 'f8b4', w: 22 },
    ],
  },
  // 1. Nf3 | d5
  'rnbqkbnr/ppp1pppp/8/3p4/8/5N2/PPPPPPPP/RNBQKB1R w KQkq': {
    white: [
      { uci: 'd2d4', w: 28 },
      { uci: 'c2c4', w: 26 },
      { uci: 'g2g3', w: 24 },
      { uci: 'e2e3', w: 22 },
    ],
    black: [
      { uci: 'g8f6', w: 28 },
      { uci: 'c7c5', w: 26 },
      { uci: 'e7e6', w: 24 },
      { uci: 'c8f5', w: 22 },
    ],
  },
  // 1. e4 | d6
  'rnbqkbnr/ppp1pppp/3p4/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq': {
    white: [
      { uci: 'd2d4', w: 30 },
      { uci: 'g1f3', w: 26 },
      { uci: 'b1c3', w: 24 },
      { uci: 'f1c4', w: 20 },
    ],
    black: [
      { uci: 'g8f6', w: 28 },
      { uci: 'g7g6', w: 26 },
      { uci: 'e7e5', w: 24 },
      { uci: 'b8c6', w: 22 },
    ],
  },
};

function parseUci(uci: string): Pick<Move, 'from' | 'to' | 'promotion'> | null {
  if (uci.length < 4) return null;
  const from = squareFromString(uci.slice(0, 2));
  const to = squareFromString(uci.slice(2, 4));
  if (from < 0 || to < 0) return null;
  return { from, to, promotion: PieceType.None };
}

function bookKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return `${parts[0] ?? ''} ${parts[1] ?? 'w'} ${parts[2] ?? '-'}`;
}

/**
 * Samples a rule-validated move from the simultaneous-chess opening book.
 * Returns null when out of book or when `easy` rolls off-book.
 */
export function pickBookMove(
  board: BoardState,
  side: Side,
  rules: RuleConfig,
  difficulty: BotDifficulty,
  rng: () => number,
): Move | null {
  if (board.fullmoveNumber > 3) return null;
  if (difficulty === 'easy' && rng() < 0.5) return null;

  const entry = OPENING_BOOK[bookKey(board.toFen())];
  if (!entry) return null;

  const list = side === Side.White ? entry.white : entry.black;
  const valid: Array<{ move: Move; w: number }> = [];
  let totalW = 0;

  for (const item of list) {
    const parsed = parseUci(item.uci);
    if (!parsed) continue;
    const norm = validateMove(board, side, parsed, rules);
    if (!norm) continue;
    valid.push({ move: norm, w: item.w });
    totalW += item.w;
  }

  if (valid.length === 0 || totalW <= 0) return null;

  let r = rng() * totalW;
  for (const item of valid) {
    r -= item.w;
    if (r <= 0) return item.move;
  }
  return valid[valid.length - 1].move;
}
