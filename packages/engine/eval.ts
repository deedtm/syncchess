import { type BoardState, PieceType, Side, fileOf, isEmptyPiece, opponent, rankOf } from '@syncchess/core';

export const PIECE_VALUES: Record<PieceType, number> = {
  [PieceType.None]: 0,
  [PieceType.Pawn]: 100,
  [PieceType.Knight]: 320,
  [PieceType.Bishop]: 335,
  [PieceType.Rook]: 500,
  [PieceType.Queen]: 920,
  [PieceType.King]: 20000,
};

const PHASE_WEIGHTS: Record<PieceType, number> = {
  [PieceType.None]: 0,
  [PieceType.Pawn]: 0,
  [PieceType.Knight]: 1,
  [PieceType.Bishop]: 1,
  [PieceType.Rook]: 2,
  [PieceType.Queen]: 4,
  [PieceType.King]: 0,
};

const MAX_PHASE = 24;

// Tapered PeSTO-inspired piece-square tables indexed from White's perspective:
// sq = (rank << 3) | file, rank 0 = White home rank, rank 7 = Black home rank.
// Black mirrors rank via sq ^ 56, keeping evaluation strictly symmetric.

// Refined opening pawn PST: reward center control (d4/e4/c4) & intact king shield (f2/g2/h2),
// discourage premature flank pawn pushes (a4/g4/g5/h4/h5).
const MG_PAWN: readonly number[] = [
    0,   0,   0,   0,   0,   0,   0,   0,
  -10,  -4,  -4,  -8,  -8,   8,  10,   4,
  -12,  -6,   6,   8,   8,   6,  -2,  -8,
  -14,  -8,  14,  28,  28,   8, -14, -18,
  -16,  -8,  12,  26,  26,  10, -22, -26,
   -6,   0,  16,  28,  28,  16, -12, -16,
   28,  34,  42,  48,  48,  42,  32,  26,
    0,   0,   0,   0,   0,   0,   0,   0,
];

const EG_PAWN: readonly number[] = [
    0,   0,   0,   0,   0,   0,   0,   0,
    5,   6,   6,   5,   5,   6,   6,   5,
    8,   9,   9,  10,  10,   9,   9,   8,
   16,  16,  18,  20,  20,  18,  16,  16,
   28,  28,  30,  34,  34,  30,  28,  28,
   46,  46,  48,  52,  52,  48,  46,  46,
   78,  80,  82,  86,  86,  82,  80,  78,
    0,   0,   0,   0,   0,   0,   0,   0,
];

const MG_KNIGHT: readonly number[] = [
  -48, -36, -24, -20, -20, -24, -36, -48,
  -34, -18,  -4,   2,   2,  -4, -18, -34,
  -20,   2,  16,  20,  20,  16,   2, -20,
  -16,   8,  20,  26,  26,  20,   8, -16,
  -16,   8,  22,  28,  28,  22,   8, -16,
  -20,   6,  18,  22,  22,  18,   6, -20,
  -34, -18,  -2,   4,   4,  -2, -18, -34,
  -50, -38, -28, -24, -24, -28, -38, -50,
];

const EG_KNIGHT: readonly number[] = [
  -34, -24, -16, -12, -12, -16, -24, -34,
  -24, -10,   0,   4,   4,   0, -10, -24,
  -14,   2,  10,  14,  14,  10,   2, -14,
  -12,   4,  14,  18,  18,  14,   4, -12,
  -12,   4,  14,  18,  18,  14,   4, -12,
  -14,   2,  10,  14,  14,  10,   2, -14,
  -24, -10,   0,   4,   4,   0, -10, -24,
  -36, -26, -18, -14, -14, -18, -26, -36,
];

const MG_BISHOP: readonly number[] = [
  -20, -10, -10, -10, -10, -10, -10, -20,
  -10,   8,   2,   4,   4,   2,   8, -10,
  -10,   4,  12,  14,  14,  12,   4, -10,
  -10,  10,  10,  16,  16,  10,  10, -10,
  -10,   6,  14,  16,  16,  14,   6, -10,
  -10,   8,   8,  10,  10,   8,   8, -10,
  -10,   2,   2,   2,   2,   2,   2, -10,
  -20, -12, -10, -10, -10, -10, -12, -20,
];

const EG_BISHOP: readonly number[] = [
  -14,  -8,  -8,  -8,  -8,  -8,  -8, -14,
   -8,   0,   2,   2,   2,   2,   0,  -8,
   -8,   2,   6,   8,   8,   6,   2,  -8,
   -8,   2,   8,  10,  10,   8,   2,  -8,
   -8,   2,   8,  10,  10,   8,   2,  -8,
   -8,   2,   6,   8,   8,   6,   2,  -8,
   -8,   0,   2,   2,   2,   2,   0,  -8,
  -14,  -8,  -8,  -8,  -8,  -8,  -8, -14,
];

const MG_ROOK: readonly number[] = [
    0,   2,   6,  12,  12,   6,   2,   0,
   -4,   0,   0,   2,   2,   0,   0,  -4,
   -4,   0,   0,   2,   2,   0,   0,  -4,
   -4,   0,   0,   2,   2,   0,   0,  -4,
   -4,   0,   0,   2,   2,   0,   0,  -4,
   -4,   0,   0,   2,   2,   0,   0,  -4,
   10,  14,  14,  16,  16,  14,  14,  10,
    2,   4,   6,   8,   8,   6,   4,   2,
];

const EG_ROOK: readonly number[] = [
    0,   0,   2,   4,   4,   2,   0,   0,
    0,   0,   2,   4,   4,   2,   0,   0,
    0,   0,   2,   4,   4,   2,   0,   0,
    0,   0,   2,   4,   4,   2,   0,   0,
    0,   0,   2,   4,   4,   2,   0,   0,
    0,   0,   2,   4,   4,   2,   0,   0,
    6,   8,  10,  12,  12,  10,   8,   6,
    2,   4,   6,   8,   8,   6,   4,   2,
];

const MG_QUEEN: readonly number[] = [
  -18, -10,  -8,  -4,  -4,  -8, -10, -18,
  -10,   0,   4,   2,   2,   0,   0, -10,
   -8,   4,   6,   6,   6,   6,   0,  -8,
   -4,   0,   6,   6,   6,   6,   0,  -4,
   -4,   0,   6,   6,   6,   6,   0,  -4,
   -8,   0,   6,   6,   6,   6,   0,  -8,
  -10,   0,   0,   0,   0,   0,   0, -10,
  -18, -10,  -8,  -4,  -4,  -8, -10, -18,
];

const EG_QUEEN: readonly number[] = [
  -18, -10,  -8,  -6,  -6,  -8, -10, -18,
  -10,  -2,   2,   2,   2,   2,  -2, -10,
   -8,   2,   6,   6,   6,   6,   2,  -8,
   -6,   2,   6,   8,   8,   6,   2,  -6,
   -6,   2,   6,   8,   8,   6,   2,  -6,
   -8,   2,   6,   6,   6,   6,   2,  -8,
  -10,  -2,   2,   2,   2,   2,  -2, -10,
  -18, -10,  -8,  -6,  -6,  -8, -10, -18,
];

const MG_KING: readonly number[] = [
   20,  30,  10,  -4,  -4,  10,  30,  20,
   18,  20,  -2,  -8,  -8,  -2,  20,  18,
  -14, -20, -24, -28, -28, -24, -20, -14,
  -28, -34, -38, -42, -42, -38, -34, -28,
  -36, -42, -46, -50, -50, -46, -42, -36,
  -40, -46, -50, -52, -52, -50, -46, -40,
  -42, -46, -50, -52, -52, -50, -46, -42,
  -42, -46, -50, -52, -52, -50, -46, -42,
];

const EG_KING: readonly number[] = [
  -36, -22, -14,  -8,  -8, -14, -22, -36,
  -22,  -8,   2,   8,   8,   2,  -8, -22,
  -14,   2,  14,  20,  20,  14,   2, -14,
   -8,   8,  20,  26,  26,  20,   8,  -8,
   -8,   8,  20,  26,  26,  20,   8,  -8,
  -14,   2,  14,  20,  20,  14,   2, -14,
  -22,  -8,   2,   8,   8,   2,  -8, -22,
  -36, -22, -14,  -8,  -8, -14, -22, -36,
];

const MG_TABLES: Record<PieceType, readonly number[] | null> = {
  [PieceType.None]: null,
  [PieceType.Pawn]: MG_PAWN,
  [PieceType.Knight]: MG_KNIGHT,
  [PieceType.Bishop]: MG_BISHOP,
  [PieceType.Rook]: MG_ROOK,
  [PieceType.Queen]: MG_QUEEN,
  [PieceType.King]: MG_KING,
};

const EG_TABLES: Record<PieceType, readonly number[] | null> = {
  [PieceType.None]: null,
  [PieceType.Pawn]: EG_PAWN,
  [PieceType.Knight]: EG_KNIGHT,
  [PieceType.Bishop]: EG_BISHOP,
  [PieceType.Rook]: EG_ROOK,
  [PieceType.Queen]: EG_QUEEN,
  [PieceType.King]: EG_KING,
};

const PASSED_MG: readonly number[] = [0, 6, 12, 22, 38, 62, 100, 0];
const PASSED_EG: readonly number[] = [0, 10, 20, 38, 64, 102, 156, 0];

const KING_MISSING_SCORE = 25000;
const BISHOP_PAIR_BONUS = 32;
const CHECK_PENALTY = 50;
const DOUBLED_PAWN_PENALTY = 14;
const ISOLATED_PAWN_PENALTY = 12;
const OPEN_FILE_ROOK_BONUS = 24;
const SEMI_OPEN_ROOK_BONUS = 12;
const ROOK_ON_7TH_BONUS = 24;
const SHIELD_PAWN_BONUS = 14;

const KNIGHT_DIRS: readonly [number, number][] = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const ORTHO_DIRS: readonly [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];
const DIAG_DIRS: readonly [number, number][] = [
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];

/**
 * Checks if `sq` is attacked specifically by an enemy pawn of `bySide`.
 */
export function isSquareAttackedByPawn(board: BoardState, sq: number, bySide: Side): boolean {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const pr = bySide === Side.White ? r - 1 : r + 1;
  if (pr < 0 || pr > 7) return false;
  if (f > 0) {
    const p = board.squares[(pr << 3) | (f - 1)];
    if (p.side === bySide && p.type === PieceType.Pawn) return true;
  }
  if (f < 7) {
    const p = board.squares[(pr << 3) | (f + 1)];
    if (p.side === bySide && p.type === PieceType.Pawn) return true;
  }
  return false;
}

function countKnightMobility(board: BoardState, sq: number, side: Side): number {
  const f = fileOf(sq);
  const r = rankOf(sq);
  let count = 0;
  for (let i = 0; i < 8; i++) {
    const nf = f + KNIGHT_DIRS[i][0];
    const nr = r + KNIGHT_DIRS[i][1];
    if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
    const p = board.squares[(nr << 3) | nf];
    if (p.type === PieceType.None || p.side !== side) count++;
  }
  return count;
}

function countSliderMobility(
  board: BoardState,
  sq: number,
  side: Side,
  dirs: readonly [number, number][],
): number {
  const f = fileOf(sq);
  const r = rankOf(sq);
  let count = 0;
  for (let d = 0; d < dirs.length; d++) {
    const df = dirs[d][0];
    const dr = dirs[d][1];
    let nf = f + df;
    let nr = r + dr;
    while (nf >= 0 && nf <= 7 && nr >= 0 && nr <= 7) {
      const p = board.squares[(nr << 3) | nf];
      if (p.type === PieceType.None) {
        count++;
      } else {
        if (p.side !== side) count++;
        break;
      }
      nf += df;
      nr += dr;
    }
  }
  return count;
}

function pawnShieldScore(board: BoardState, kSq: number, side: Side): number {
  const kf = fileOf(kSq);
  const kr = rankOf(kSq);
  const relRank = side === Side.White ? kr : 7 - kr;
  if (relRank >= 3) {
    // Exposed / advanced king in middlegame
    return -18 * (relRank - 1);
  }
  const dir = side === Side.White ? 1 : -1;
  let bonus = 0;
  const fMin = Math.max(0, kf - 1);
  const fMax = Math.min(7, kf + 1);
  for (let f = fMin; f <= fMax; f++) {
    const r1 = kr + dir;
    const r2 = kr + 2 * dir;
    if (r1 >= 0 && r1 <= 7) {
      const p1 = board.squares[(r1 << 3) | f];
      if (p1.side === side && p1.type === PieceType.Pawn) {
        bonus += SHIELD_PAWN_BONUS;
        continue;
      }
    }
    if (r2 >= 0 && r2 <= 7) {
      const p2 = board.squares[(r2 << 3) | f];
      if (p2.side === side && p2.type === PieceType.Pawn) {
        bonus += SHIELD_PAWN_BONUS >> 1;
      }
    }
  }
  return bonus;
}

/**
 * Symmetric static evaluation in centipawns from White's perspective.
 * Positive favors White, negative favors Black.
 * evaluateBoard(BoardState.initial()) === 0.
 */
export function evaluateBoard(board: BoardState): number {
  let wKingSq = -1;
  let bKingSq = -1;
  let mgScore = 0;
  let egScore = 0;
  let phase = 0;
  let wBishops = 0;
  let bBishops = 0;

  const wPawnFiles = new Uint8Array(8);
  const bPawnFiles = new Uint8Array(8);
  const wMaxPawnRank = new Int8Array(8).fill(-1);
  const bMinPawnRank = new Int8Array(8).fill(8);

  const sqs = board.squares;

  // Pass 1: material, PSTs, phase, bishop count, pawn file stats, king squares
  for (let sq = 0; sq < 64; sq++) {
    const p = sqs[sq];
    if (isEmptyPiece(p)) continue;

    const f = fileOf(sq);
    const r = rankOf(sq);
    const sign = p.side === Side.White ? 1 : -1;

    if (p.type === PieceType.King) {
      if (p.side === Side.White) wKingSq = sq;
      else bKingSq = sq;
    } else if (p.type === PieceType.Pawn) {
      if (p.side === Side.White) {
        wPawnFiles[f]++;
        if (r > wMaxPawnRank[f]) wMaxPawnRank[f] = r;
      } else {
        bPawnFiles[f]++;
        if (r < bMinPawnRank[f]) bMinPawnRank[f] = r;
      }
    } else if (p.type === PieceType.Bishop) {
      if (p.side === Side.White) wBishops++;
      else bBishops++;
    }

    const baseVal = p.type === PieceType.King ? 0 : PIECE_VALUES[p.type];
    const tableSq = p.side === Side.White ? sq : sq ^ 56;
    mgScore += sign * (baseVal + (MG_TABLES[p.type]?.[tableSq] ?? 0));
    egScore += sign * (baseVal + (EG_TABLES[p.type]?.[tableSq] ?? 0));
    phase += PHASE_WEIGHTS[p.type];
  }

  if (wKingSq < 0 && bKingSq < 0) return 0;
  if (wKingSq < 0) return -KING_MISSING_SCORE;
  if (bKingSq < 0) return KING_MISSING_SCORE;

  // Bishop pair
  if (wBishops >= 2) {
    mgScore += BISHOP_PAIR_BONUS;
    egScore += BISHOP_PAIR_BONUS;
  }
  if (bBishops >= 2) {
    mgScore -= BISHOP_PAIR_BONUS;
    egScore -= BISHOP_PAIR_BONUS;
  }

  // Doubled & isolated pawns
  for (let f = 0; f < 8; f++) {
    if (wPawnFiles[f] > 1) {
      const pen = DOUBLED_PAWN_PENALTY * (wPawnFiles[f] - 1);
      mgScore -= pen;
      egScore -= pen;
    }
    if (bPawnFiles[f] > 1) {
      const pen = DOUBLED_PAWN_PENALTY * (bPawnFiles[f] - 1);
      mgScore += pen;
      egScore += pen;
    }
    if (wPawnFiles[f] > 0) {
      const hasNeighbor = (f > 0 && wPawnFiles[f - 1] > 0) || (f < 7 && wPawnFiles[f + 1] > 0);
      if (!hasNeighbor) {
        mgScore -= ISOLATED_PAWN_PENALTY;
        egScore -= ISOLATED_PAWN_PENALTY;
      }
    }
    if (bPawnFiles[f] > 0) {
      const hasNeighbor = (f > 0 && bPawnFiles[f - 1] > 0) || (f < 7 && bPawnFiles[f + 1] > 0);
      if (!hasNeighbor) {
        mgScore += ISOLATED_PAWN_PENALTY;
        egScore += ISOLATED_PAWN_PENALTY;
      }
    }
  }

  // Pass 2: passed pawns, rook files/7th rank, mobility, and hanging/attacked-piece awareness
  let tacticalAdj = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = sqs[sq];
    if (isEmptyPiece(p) || p.type === PieceType.King) continue;

    const side = p.side;
    const opp = opponent(side);
    const sign = side === Side.White ? 1 : -1;
    const f = fileOf(sq);
    const r = rankOf(sq);
    const relRank = side === Side.White ? r : 7 - r;

    if (p.type === PieceType.Pawn) {
      // Passed pawn check
      let passed = true;
      const fMin = Math.max(0, f - 1);
      const fMax = Math.min(7, f + 1);
      for (let nf = fMin; nf <= fMax; nf++) {
        if (side === Side.White) {
          if (bMinPawnRank[nf] < 8 && bMinPawnRank[nf] > r) {
            passed = false;
            break;
          }
        } else if (wMaxPawnRank[nf] >= 0 && wMaxPawnRank[nf] < r) {
          passed = false;
          break;
        }
      }
      if (passed) {
        mgScore += sign * PASSED_MG[relRank];
        egScore += sign * PASSED_EG[relRank];
      }
    } else if (p.type === PieceType.Knight) {
      const mob = countKnightMobility(board, sq, side);
      mgScore += sign * mob * 3;
      egScore += sign * mob * 3;
    } else if (p.type === PieceType.Bishop) {
      const mob = countSliderMobility(board, sq, side, DIAG_DIRS);
      mgScore += sign * mob * 4;
      egScore += sign * mob * 3;
    } else if (p.type === PieceType.Rook) {
      const ownPawns = side === Side.White ? wPawnFiles[f] : bPawnFiles[f];
      const oppPawns = side === Side.White ? bPawnFiles[f] : wPawnFiles[f];
      if (ownPawns === 0 && oppPawns === 0) {
        mgScore += sign * OPEN_FILE_ROOK_BONUS;
        egScore += sign * (OPEN_FILE_ROOK_BONUS >> 1);
      } else if (ownPawns === 0) {
        mgScore += sign * SEMI_OPEN_ROOK_BONUS;
        egScore += sign * (SEMI_OPEN_ROOK_BONUS >> 1);
      }
      if (relRank === 6) {
        mgScore += sign * ROOK_ON_7TH_BONUS;
        egScore += sign * ROOK_ON_7TH_BONUS;
      }
      const mob = countSliderMobility(board, sq, side, ORTHO_DIRS);
      mgScore += sign * mob * 2;
      egScore += sign * mob * 2;
    } else if (p.type === PieceType.Queen) {
      const mob =
        countSliderMobility(board, sq, side, ORTHO_DIRS) +
        countSliderMobility(board, sq, side, DIAG_DIRS);
      mgScore += sign * mob;
      egScore += sign * mob;
    }

    // Hanging & attacked-piece awareness (critical for simultaneous chess leaf nodes!)
    const val = PIECE_VALUES[p.type];
    const attackedByEnemy = board.isSquareAttacked(sq, opp);
    if (attackedByEnemy) {
      if (p.type !== PieceType.Pawn && isSquareAttackedByPawn(board, sq, opp)) {
        // Attacked by a pawn: severe penalty even if defended (~42% of value differential)
        tacticalAdj -= sign * Math.round((val - 100) * 0.42);
      } else {
        const defended = board.isSquareAttacked(sq, side);
        if (!defended) {
          // Completely undefended attacked piece (~38% of piece value)
          tacticalAdj -= sign * Math.round(val * 0.38);
        } else {
          // Defended piece under tension (~8% pressure)
          tacticalAdj -= sign * Math.round(val * 0.08);
        }
      }
    }
  }

  // King safety (MG-only)
  mgScore += pawnShieldScore(board, wKingSq, Side.White);
  mgScore -= pawnShieldScore(board, bKingSq, Side.Black);

  const clampedPhase = phase > MAX_PHASE ? MAX_PHASE : phase;
  let score =
    Math.round((mgScore * clampedPhase + egScore * (MAX_PHASE - clampedPhase)) / MAX_PHASE) +
    tacticalAdj;

  if (board.isInCheck(Side.White)) score -= CHECK_PENALTY;
  if (board.isInCheck(Side.Black)) score += CHECK_PENALTY;

  return score;
}

export function evaluateForSide(board: BoardState, side: Side): number {
  const s = evaluateBoard(board);
  return side === Side.White ? s : -s;
}
