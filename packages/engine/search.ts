import {
  BoardState,
  GameResult,
  type Move,
  MoveFlags,
  PieceType,
  type RuleConfig,
  Side,
  applySingleSideMove,
  fileOf,
  generateLegalMoves,
  isEmptyPiece,
  opponent,
  rankOf,
  resolveRoundFast,
  validateMove,
} from '@syncchess/core';
import { PIECE_VALUES, evaluateForSide, isSquareAttackedByPawn } from './eval';
import { pickBookMove } from './openingBook';
import type { BotDifficulty, BotThinkRequest, BotThinkResult } from './types';

interface DifficultyProfile {
  maxCandidates: number;
  defaultBudgetMs: number;
  temperature: number;
  nashIters: number;
  blunderRate: number;
  // Stage 2: exact Depth-2 simultaneous matrix refinement on coreK x coreK cells
  d2CoreK: number;
  d2ChildK: number;
  // Stage 3: selective Depth-3 Nash-weighted deepening
  useDepth3: boolean;
  d3ChildK: number;
  d3LeafK: number;
  // Pure Nash pruning thresholds (for strong tiers)
  pureNash: boolean;
  minProb: number;
  maxGapCp: number;
}

const PROFILES: Record<BotDifficulty, DifficultyProfile> = {
  easy: {
    maxCandidates: 12,
    defaultBudgetMs: 90,
    temperature: 110,
    nashIters: 45,
    blunderRate: 0.14,
    d2CoreK: 0,
    d2ChildK: 0,
    useDepth3: false,
    d3ChildK: 0,
    d3LeafK: 0,
    pureNash: false,
    minProb: 0,
    maxGapCp: 999,
  },
  medium: {
    maxCandidates: 18,
    defaultBudgetMs: 220,
    temperature: 18,
    nashIters: 90,
    blunderRate: 0,
    d2CoreK: 4,
    d2ChildK: 4,
    useDepth3: false,
    d3ChildK: 0,
    d3LeafK: 0,
    pureNash: false,
    minProb: 0,
    maxGapCp: 999,
  },
  hard: {
    maxCandidates: 24,
    defaultBudgetMs: 500,
    temperature: 0,
    nashIters: 140,
    blunderRate: 0,
    d2CoreK: 7,
    d2ChildK: 6,
    useDepth3: true,
    d3ChildK: 5,
    d3LeafK: 4,
    pureNash: true,
    minProb: 0.04,
    maxGapCp: 25,
  },
  master: {
    maxCandidates: 28,
    defaultBudgetMs: 1200,
    temperature: 0,
    nashIters: 200,
    blunderRate: 0,
    d2CoreK: 9,
    d2ChildK: 7,
    useDepth3: true,
    d3ChildK: 5,
    d3LeafK: 4,
    pureNash: true,
    minProb: 0.06,
    maxGapCp: 15,
  },
};

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t = (t + 0x6d2b79f5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function yieldEventLoop(): Promise<void> {
  if (typeof setImmediate === 'function') {
    return new Promise<void>((resolve) => setImmediate(resolve));
  }
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function centerBonus(sq: number): number {
  const f = fileOf(sq);
  const r = rankOf(sq);
  const dist = Math.abs(f - 3.5) + Math.abs(r - 3.5);
  return Math.round((7 - dist) * 6);
}

function resultScoreForSide(result: GameResult, side: Side): number | null {
  switch (result) {
    case GameResult.Ongoing:
      return null;
    case GameResult.WhiteWinsCheckmate:
    case GameResult.WhiteWinsKingCaptured:
    case GameResult.WhiteWinsTimeout:
    case GameResult.WhiteWinsResign:
      return side === Side.White ? 25000 : -25000;
    case GameResult.BlackWinsCheckmate:
    case GameResult.BlackWinsKingCaptured:
    case GameResult.BlackWinsTimeout:
    case GameResult.BlackWinsResign:
      return side === Side.Black ? 25000 : -25000;
    default:
      return 0;
  }
}

export function scoreMoveHeuristic(
  board: BoardState,
  side: Side,
  move: Move,
): number {
  const mover = board.at(move.from);
  const target = board.at(move.to);
  const opp = opponent(side);
  let score = 0;

  // MVV-LVA captures
  if ((move.flags & MoveFlags.EnPassant) !== 0) {
    score += 1200 + PIECE_VALUES[PieceType.Pawn] * 10 - PIECE_VALUES[mover.type];
  } else if ((move.flags & MoveFlags.SelfCapture) !== 0) {
    // Rule 8c: rescuing threatened material
    score += 180 + PIECE_VALUES[target.type];
  } else if (!isEmptyPiece(target) && target.side === opp) {
    const victimVal = target.type === PieceType.King ? 25000 : PIECE_VALUES[target.type];
    const attackerVal = mover.type === PieceType.King ? 100 : PIECE_VALUES[mover.type];
    score += 1200 + victimVal * 10 - attackerVal;
  }

  // Promotions (prefer queen)
  if ((move.flags & MoveFlags.Promotion) !== 0) {
    score += PIECE_VALUES[move.promotion] * 5;
  }

  // Castling
  if ((move.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0) {
    score += 220;
  }

  const destAttackedByPawn = isSquareAttackedByPawn(board, move.to, opp);
  const destAttacked = destAttackedByPawn || board.isSquareAttacked(move.to, opp);

  // Escape / retreat priority for attacked non-pawn, non-king pieces
  if (mover.type !== PieceType.Pawn && mover.type !== PieceType.King) {
    const val = PIECE_VALUES[mover.type];
    const srcAttacked = board.isSquareAttacked(move.from, opp);
    if (srcAttacked) {
      if (!destAttacked) {
        score += val * 4;
      } else if (!destAttackedByPawn && board.isSquareAttacked(move.to, side)) {
        score += val * 2;
      }
    }

    // Penalize stepping onto squares attacked by enemy pawns or undefended enemy attacks
    if (destAttackedByPawn) {
      score -= val * 2;
    } else if (destAttacked && !board.isSquareAttacked(move.to, side)) {
      score -= Math.round(val * 1.4);
    }
  }

  // Tactical check threat detection (only when destination isn't trivially suicidal)
  const oppKingSq = board.findKing(opp);
  if (oppKingSq >= 0 && !destAttackedByPawn) {
    const test = applySingleSideMove(board, side, move);
    if (test.isSquareAttacked(oppKingSq, side)) {
      score += 260;
    }
  }

  // Opening development & center control
  const homeRank = side === Side.White ? 0 : 7;
  if (
    (mover.type === PieceType.Knight || mover.type === PieceType.Bishop) &&
    rankOf(move.from) === homeRank
  ) {
    score += 80;
  }
  if (mover.type === PieceType.Pawn) {
    const f = fileOf(move.from);
    const isCenterFile = f >= 2 && f <= 5;
    const advance = side === Side.White ? rankOf(move.to) : 7 - rankOf(move.to);
    if (isCenterFile) {
      score += advance * 14 + ((move.flags & MoveFlags.DoublePush) ? 55 : 0);
    } else if (f === 0 || f === 7 || f === 6) {
      // Discourage early flank pawn pushes in candidate ordering
      score -= (move.flags & MoveFlags.DoublePush) ? 35 : 10;
    } else {
      score += advance * 5;
    }
  }
  score += centerBonus(move.to) - Math.round(centerBonus(move.from) * 0.4);

  return score;
}

export function rankMoves(
  board: BoardState,
  side: Side,
  moves: Move[],
  maxCount?: number,
): Move[] {
  if (moves.length <= 1) return [...moves];
  const scored = moves.map((move) => ({
    move,
    score: scoreMoveHeuristic(board, side, move),
  }));
  scored.sort((a, b) => b.score - a.score);
  const out = scored.map((s) => s.move);
  return maxCount && out.length > maxCount ? out.slice(0, maxCount) : out;
}

export interface NashResult {
  rowStrategy: number[];
  colStrategy: number[];
  value: number;
}

/**
 * Computes an approximate Nash equilibrium for a two-player zero-sum matrix game
 * using Regret Matching+ (CFR+ style: zero-floored regrets + linear iteration weighting).
 * `payoff[r][c]` is the row player's payoff.
 */
export function solveMatrixNash(payoff: number[][], iterations = 100): NashResult {
  const m = payoff.length;
  const n = m > 0 ? payoff[0].length : 0;
  if (m === 0 || n === 0) {
    return { rowStrategy: [], colStrategy: [], value: 0 };
  }
  if (m === 1) {
    let minVal = Infinity;
    let minIdx = 0;
    for (let c = 0; c < n; c++) {
      if (payoff[0][c] < minVal) {
        minVal = payoff[0][c];
        minIdx = c;
      }
    }
    const colStrategy = new Array<number>(n).fill(0);
    colStrategy[minIdx] = 1;
    return { rowStrategy: [1], colStrategy, value: minVal };
  }
  if (n === 1) {
    let maxVal = -Infinity;
    let maxIdx = 0;
    for (let r = 0; r < m; r++) {
      if (payoff[r][0] > maxVal) {
        maxVal = payoff[r][0];
        maxIdx = r;
      }
    }
    const rowStrategy = new Array<number>(m).fill(0);
    rowStrategy[maxIdx] = 1;
    return { rowStrategy, colStrategy: [1], value: maxVal };
  }

  const rowRegret = new Float64Array(m);
  const colRegret = new Float64Array(n);
  const rowSum = new Float64Array(m);
  const colSum = new Float64Array(n);
  const rowP = new Float64Array(m);
  const colP = new Float64Array(n);
  const rowU = new Float64Array(m);
  const colU = new Float64Array(n);

  for (let it = 0; it < iterations; it++) {
    let rPos = 0;
    for (let r = 0; r < m; r++) {
      const v = rowRegret[r];
      rowP[r] = v;
      rPos += v;
    }
    if (rPos > 1e-12) {
      const inv = 1 / rPos;
      for (let r = 0; r < m; r++) rowP[r] *= inv;
    } else {
      const inv = 1 / m;
      for (let r = 0; r < m; r++) rowP[r] = inv;
    }

    let cPos = 0;
    for (let c = 0; c < n; c++) {
      const v = colRegret[c];
      colP[c] = v;
      cPos += v;
    }
    if (cPos > 1e-12) {
      const inv = 1 / cPos;
      for (let c = 0; c < n; c++) colP[c] *= inv;
    } else {
      const inv = 1 / n;
      for (let c = 0; c < n; c++) colP[c] = inv;
    }

    // Linear averaging (CFR+) accelerates convergence dramatically
    const w = it + 1;
    for (let r = 0; r < m; r++) rowSum[r] += w * rowP[r];
    for (let c = 0; c < n; c++) colSum[c] += w * colP[c];

    let expected = 0;
    for (let r = 0; r < m; r++) {
      const row = payoff[r];
      let sum = 0;
      for (let c = 0; c < n; c++) sum += row[c] * colP[c];
      rowU[r] = sum;
      expected += rowP[r] * sum;
    }

    for (let c = 0; c < n; c++) {
      let sum = 0;
      for (let r = 0; r < m; r++) sum += payoff[r][c] * rowP[r];
      colU[c] = sum;
    }

    // Regret Matching+: floor regrets at 0 immediately
    for (let r = 0; r < m; r++) {
      const next = rowRegret[r] + rowU[r] - expected;
      rowRegret[r] = next > 0 ? next : 0;
    }
    // Column player minimizes row player's payoff
    for (let c = 0; c < n; c++) {
      const next = colRegret[c] + expected - colU[c];
      colRegret[c] = next > 0 ? next : 0;
    }
  }

  const rowStrategy = new Array<number>(m);
  const colStrategy = new Array<number>(n);
  let rTot = 0;
  let cTot = 0;
  for (let r = 0; r < m; r++) rTot += rowSum[r];
  for (let c = 0; c < n; c++) cTot += colSum[c];
  for (let r = 0; r < m; r++) rowStrategy[r] = rTot > 0 ? rowSum[r] / rTot : 1 / m;
  for (let c = 0; c < n; c++) colStrategy[c] = cTot > 0 ? colSum[c] / cTot : 1 / n;

  let value = 0;
  for (let r = 0; r < m; r++) {
    const row = payoff[r];
    for (let c = 0; c < n; c++) value += rowStrategy[r] * colStrategy[c] * row[c];
  }

  return { rowStrategy, colStrategy, value };
}

function expectedRowScores(payoff: number[][], colStrategy: number[]): number[] {
  const out = new Array<number>(payoff.length).fill(0);
  for (let r = 0; r < payoff.length; r++) {
    const row = payoff[r];
    let s = 0;
    for (let c = 0; c < colStrategy.length; c++) s += row[c] * colStrategy[c];
    out[r] = s;
  }
  return out;
}

function expectedColScores(payoff: number[][], rowStrategy: number[]): number[] {
  const n = payoff.length > 0 ? payoff[0].length : 0;
  const out = new Array<number>(n).fill(0);
  for (let c = 0; c < n; c++) {
    let s = 0;
    for (let r = 0; r < payoff.length; r++) s += payoff[r][c] * rowStrategy[r];
    out[c] = s;
  }
  return out;
}

function pickTopIndices(
  strategy: number[],
  expected: number[],
  k: number,
  maximize: boolean,
): number[] {
  const m = strategy.length;
  if (m <= k) return Array.from({ length: m }, (_, i) => i);

  // Normalize expected score spread for blending with Nash probability
  let minE = Infinity;
  let maxE = -Infinity;
  for (let i = 0; i < m; i++) {
    if (expected[i] < minE) minE = expected[i];
    if (expected[i] > maxE) maxE = expected[i];
  }
  const span = Math.max(1, maxE - minE);

  const scored = Array.from({ length: m }, (_, i) => {
    const normE = maximize ? (expected[i] - minE) / span : (maxE - expected[i]) / span;
    return { i, rank: strategy[i] * 2.5 + normE };
  });
  scored.sort((a, b) => b.rank - a.rank);
  return scored.slice(0, k).map((x) => x.i);
}

interface TTEntry {
  depth: number;
  value: number;
}

const MAX_TT_SIZE = 40000;

function evalNodeFast(
  state: BoardState,
  side: Side,
  rules: RuleConfig,
  depth: number,
  branchK: number,
  leafK: number,
  tt: Map<bigint, TTEntry>,
): number {
  if (depth <= 0) {
    return evaluateForSide(state, side);
  }

  const cached = tt.get(state.hash);
  if (cached && cached.depth >= depth) {
    return cached.value;
  }

  const opp = opponent(side);
  const myLegal = generateLegalMoves(state, side, rules);
  const oppLegal = generateLegalMoves(state, opp, rules);
  if (myLegal.length === 0 || oppLegal.length === 0) {
    const val = evaluateForSide(state, side);
    if (tt.size < MAX_TT_SIZE) tt.set(state.hash, { depth, value: val });
    return val;
  }

  const k = depth >= 2 ? branchK : leafK;
  const myTop = rankMoves(state, side, myLegal, k);
  const oppTop = rankMoves(state, opp, oppLegal, k);
  const m = myTop.length;
  const n = oppTop.length;

  const sub: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  for (let r = 0; r < m; r++) {
    for (let c = 0; c < n; c++) {
      const wMove = side === Side.White ? myTop[r] : oppTop[c];
      const bMove = side === Side.White ? oppTop[c] : myTop[r];
      const { nextState, result } = resolveRoundFast(state, wMove, bMove, rules);
      const terminal = resultScoreForSide(result, side);
      if (terminal !== null) {
        sub[r][c] = terminal;
      } else if (depth === 1) {
        sub[r][c] = evaluateForSide(nextState, side);
      } else {
        sub[r][c] = evalNodeFast(nextState, side, rules, depth - 1, branchK, leafK, tt);
      }
    }
  }

  const nashIters = depth >= 2 ? 70 : 40;
  const value = solveMatrixNash(sub, nashIters).value;
  if (tt.size < MAX_TT_SIZE) tt.set(state.hash, { depth, value });
  return value;
}

function sampleMove(
  strategy: number[],
  expectedScores: number[],
  profile: DifficultyProfile,
  rng: () => number,
  openingRound: boolean,
  nashValue: number,
  difficulty: BotDifficulty,
): number {
  const m = strategy.length;
  if (m <= 1) return 0;

  let bestScore = -Infinity;
  for (let i = 0; i < m; i++) {
    if (expectedScores[i] > bestScore) bestScore = expectedScores[i];
  }

  if (profile.blunderRate > 0 && rng() < profile.blunderRate) {
    return Math.floor(rng() * m);
  }

  // Out-of-book opening diversity for Rounds 1-5 when position is balanced (|score| < 180)
  if (profile.pureNash && openingRound && Math.abs(nashValue) < 180) {
    const gap = difficulty === 'master' ? 20 : 28;
    const weights = new Float64Array(m);
    let sum = 0;
    for (let i = 0; i < m; i++) {
      if (bestScore - expectedScores[i] <= gap) {
        const soft = Math.exp((expectedScores[i] - bestScore) / 14);
        const w = soft * 0.65 + strategy[i] * 0.35;
        weights[i] = w;
        sum += w;
      }
    }
    if (sum > 1e-12) {
      let r = rng() * sum;
      for (let i = 0; i < m; i++) {
        if (weights[i] <= 0) continue;
        r -= weights[i];
        if (r <= 0) return i;
      }
    }
  }

  if (profile.pureNash) {
    // Sharp pure-Nash sampling: drop low-probability and suboptimal lines completely
    const weights = new Float64Array(m);
    let sum = 0;
    for (let i = 0; i < m; i++) {
      if (strategy[i] >= profile.minProb && bestScore - expectedScores[i] <= profile.maxGapCp) {
        weights[i] = strategy[i];
        sum += strategy[i];
      }
    }
    if (sum <= 1e-12) {
      let bestIdx = 0;
      for (let i = 1; i < m; i++) {
        if (expectedScores[i] > expectedScores[bestIdx]) bestIdx = i;
      }
      return bestIdx;
    }
    let r = rng() * sum;
    for (let i = 0; i < m; i++) {
      if (weights[i] <= 0) continue;
      r -= weights[i];
      if (r <= 0) return i;
    }
    return m - 1;
  }

  // Soft Nash + Boltzmann blend for Easy / Medium
  const weights = new Float64Array(m);
  let sum = 0;
  const temp = Math.max(1, profile.temperature);
  for (let i = 0; i < m; i++) {
    const diff = Math.max(-600, expectedScores[i] - bestScore);
    const boltz = Math.exp(diff / temp);
    const w = Math.max(0, strategy[i] * 0.7 + boltz * 0.3);
    weights[i] = w;
    sum += w;
  }
  if (sum <= 1e-12) return 0;
  let r = rng() * sum;
  for (let i = 0; i < m; i++) {
    r -= weights[i];
    if (r <= 0) return i;
  }
  return m - 1;
}

interface RootSearchState {
  board: BoardState;
  side: Side;
  rules: RuleConfig;
  profile: DifficultyProfile;
  budgetMs: number;
  startTs: number;
  rng: () => number;
  myMoves: Move[];
  oppMoves: Move[];
  payoff: number[][];
  cells: Array<Array<{ nextState: BoardState; result: GameResult }>>;
  tt: Map<bigint, TTEntry>;
  nodes: number;
}

function initRootSearch(req: BotThinkRequest): RootSearchState | null {
  const board = BoardState.fromFen(req.fen);
  const side = req.side;
  const opp = opponent(side);
  const profile = PROFILES[req.difficulty];
  const budgetMs = req.timeBudgetMs && req.timeBudgetMs > 0 ? req.timeBudgetMs : profile.defaultBudgetMs;
  const rng = req.seed !== undefined ? mulberry32(req.seed) : Math.random;
  const startTs = nowMs();

  const myAll = generateLegalMoves(board, side, req.rules);
  if (myAll.length === 0) return null;

  const oppAll = generateLegalMoves(board, opp, req.rules);
  const myMoves = rankMoves(board, side, myAll, profile.maxCandidates);
  const oppMoves = rankMoves(board, opp, oppAll, profile.maxCandidates);

  const m = myMoves.length;
  const n = oppMoves.length;

  if (n === 0) {
    return {
      board,
      side,
      rules: req.rules,
      profile,
      budgetMs,
      startTs,
      rng,
      myMoves: [myMoves[0]],
      oppMoves: [],
      payoff: [[evaluateForSide(board, side)]],
      cells: [[{ nextState: board, result: GameResult.Ongoing }]],
      tt: new Map<bigint, TTEntry>(),
      nodes: 1,
    };
  }

  // Stage 1: full Depth-1 simultaneous matrix using resolveRoundFast
  const payoff: number[][] = Array.from({ length: m }, () => new Array<number>(n).fill(0));
  const cells: Array<Array<{ nextState: BoardState; result: GameResult }>> = Array.from(
    { length: m },
    () => new Array<{ nextState: BoardState; result: GameResult }>(n),
  );

  for (let r = 0; r < m; r++) {
    for (let c = 0; c < n; c++) {
      const wMove = side === Side.White ? myMoves[r] : oppMoves[c];
      const bMove = side === Side.White ? oppMoves[c] : myMoves[r];
      const { nextState, result } = resolveRoundFast(board, wMove, bMove, req.rules);
      const terminal = resultScoreForSide(result, side);
      payoff[r][c] = terminal !== null ? terminal : evaluateForSide(nextState, side);
      cells[r][c] = { nextState, result };
    }
  }

  return {
    board,
    side,
    rules: req.rules,
    profile,
    budgetMs,
    startTs,
    rng,
    myMoves,
    oppMoves,
    payoff,
    cells,
    tt: new Map<bigint, TTEntry>(),
    nodes: m * n,
  };
}

function buildDepth2Pairs(ctx: RootSearchState): Array<[number, number]> {
  const nash1 = solveMatrixNash(ctx.payoff, ctx.profile.nashIters);
  const expRow = expectedRowScores(ctx.payoff, nash1.colStrategy);
  const expCol = expectedColScores(ctx.payoff, nash1.rowStrategy);
  const coreRows = pickTopIndices(nash1.rowStrategy, expRow, ctx.profile.d2CoreK, true);
  const coreCols = pickTopIndices(nash1.colStrategy, expCol, ctx.profile.d2CoreK, false);

  const pairs: Array<[number, number]> = [];
  for (const r of coreRows) {
    for (const c of coreCols) {
      pairs.push([r, c]);
    }
  }
  return pairs;
}

function buildDepth3Pairs(ctx: RootSearchState): Array<[number, number]> {
  const nash2 = solveMatrixNash(ctx.payoff, ctx.profile.nashIters);
  const expRow = expectedRowScores(ctx.payoff, nash2.colStrategy);
  const expCol = expectedColScores(ctx.payoff, nash2.rowStrategy);
  const topRows = pickTopIndices(nash2.rowStrategy, expRow, 3, true);
  const topCols = pickTopIndices(nash2.colStrategy, expCol, 3, false);

  const importance = new Map<number, { r: number; c: number; weight: number }>();
  const m = ctx.myMoves.length;
  const n = ctx.oppMoves.length;

  for (let r = 0; r < m; r++) {
    const rp = nash2.rowStrategy[r];
    if (rp < 0.02) continue;
    for (let c = 0; c < n; c++) {
      const cp = nash2.colStrategy[c];
      if (cp < 0.02) continue;
      const key = r * 128 + c;
      importance.set(key, { r, c, weight: rp * cp });
    }
  }

  // Always include top-3 x top-3 expected cells for robustness
  for (const r of topRows) {
    for (const c of topCols) {
      const key = r * 128 + c;
      if (!importance.has(key)) {
        importance.set(key, { r, c, weight: 0.0001 });
      }
    }
  }

  return [...importance.values()]
    .sort((a, b) => b.weight - a.weight)
    .map((x) => [x.r, x.c]);
}

function refineCell(ctx: RootSearchState, r: number, c: number, depth: number): void {
  const cell = ctx.cells[r][c];
  const terminal = resultScoreForSide(cell.result, ctx.side);
  if (terminal !== null) {
    ctx.payoff[r][c] = terminal;
    return;
  }
  const branchK = depth >= 2 ? ctx.profile.d3ChildK : ctx.profile.d2ChildK;
  const leafK = depth >= 2 ? ctx.profile.d3LeafK : ctx.profile.d2ChildK;
  ctx.payoff[r][c] = evalNodeFast(
    cell.nextState,
    ctx.side,
    ctx.rules,
    depth,
    branchK,
    leafK,
    ctx.tt,
  );
  ctx.nodes += 1;
}

function finalizeRoot(ctx: RootSearchState, req: BotThinkRequest): BotThinkResult {
  const m = ctx.myMoves.length;
  let chosenIdx = 0;
  let score = 0;

  if (ctx.oppMoves.length === 0 || m === 1) {
    chosenIdx = 0;
    score = Math.round(ctx.payoff[0]?.[0] ?? 0);
  } else {
    const nash = solveMatrixNash(ctx.payoff, ctx.profile.nashIters);
    const expRow = expectedRowScores(ctx.payoff, nash.colStrategy);
    score = Math.round(nash.value);
    chosenIdx = sampleMove(
      nash.rowStrategy,
      expRow,
      ctx.profile,
      ctx.rng,
      ctx.board.fullmoveNumber <= 5,
      score,
      req.difficulty,
    );
  }

  const candidate = ctx.myMoves[chosenIdx] ?? ctx.myMoves[0];
  const validated = validateMove(ctx.board, req.side, candidate, req.rules);
  const finalMove = validated ?? generateLegalMoves(ctx.board, req.side, req.rules)[0];
  if (!finalMove) {
    throw new Error('No legal move available for bot');
  }

  return {
    move: finalMove,
    score,
    iterations: Math.max(1, ctx.nodes),
    elapsedMs: Math.max(0, Math.round(nowMs() - ctx.startTs)),
  };
}

function tryOpeningBook(req: BotThinkRequest): BotThinkResult | null {
  const start = nowMs();
  const rng = req.seed !== undefined ? mulberry32(req.seed) : Math.random;
  const board = BoardState.fromFen(req.fen);
  const move = pickBookMove(board, req.side, req.rules, req.difficulty, rng);
  if (!move) return null;
  return {
    move,
    score: 0,
    iterations: 1,
    elapsedMs: Math.max(0, Math.round(nowMs() - start)),
  };
}

/**
 * Synchronous iterative-deepening simultaneous matrix Nash search (Web Worker & unit tests).
 */
export function computeBotMove(req: BotThinkRequest): BotThinkResult {
  const book = tryOpeningBook(req);
  if (book) return book;

  const ctx = initRootSearch(req);
  if (!ctx) throw new Error('No legal move available for bot');

  const deadline = ctx.startTs + ctx.budgetMs;

  if (ctx.oppMoves.length > 0 && ctx.myMoves.length > 1) {
    // Stage 2: exact Depth-2 simultaneous matrix refinement on coreK x coreK
    if (ctx.profile.d2CoreK > 0) {
      const pairs = buildDepth2Pairs(ctx);
      for (let i = 0; i < pairs.length; i++) {
        if (i > 0 && nowMs() >= deadline) break;
        refineCell(ctx, pairs[i][0], pairs[i][1], 1);
      }
    }

    // Stage 3: selective Depth-3 Nash-weighted deepening
    if (ctx.profile.useDepth3 && nowMs() < deadline) {
      const pairs = buildDepth3Pairs(ctx);
      for (let i = 0; i < pairs.length; i++) {
        if (nowMs() >= deadline) break;
        refineCell(ctx, pairs[i][0], pairs[i][1], 2);
      }
    }
  }

  return finalizeRoot(ctx, req);
}

/**
 * Non-blocking async iterative-deepening simultaneous matrix Nash search (Node.js server).
 * Yields to the event loop every ~8ms so other WebSocket rooms stay responsive.
 */
export async function computeBotMoveAsync(req: BotThinkRequest): Promise<BotThinkResult> {
  const book = tryOpeningBook(req);
  if (book) return book;

  const ctx = initRootSearch(req);
  if (!ctx) throw new Error('No legal move available for bot');

  const deadline = ctx.startTs + ctx.budgetMs;
  let sliceStart = nowMs();

  if (ctx.oppMoves.length > 0 && ctx.myMoves.length > 1) {
    if (ctx.profile.d2CoreK > 0) {
      const pairs = buildDepth2Pairs(ctx);
      for (let i = 0; i < pairs.length; i++) {
        if (i > 0 && nowMs() >= deadline) break;
        refineCell(ctx, pairs[i][0], pairs[i][1], 1);
        if (nowMs() - sliceStart >= 8) {
          await yieldEventLoop();
          sliceStart = nowMs();
        }
      }
    }

    if (ctx.profile.useDepth3 && nowMs() < deadline) {
      const pairs = buildDepth3Pairs(ctx);
      for (let i = 0; i < pairs.length; i++) {
        if (nowMs() >= deadline) break;
        refineCell(ctx, pairs[i][0], pairs[i][1], 2);
        if (nowMs() - sliceStart >= 8) {
          await yieldEventLoop();
          sliceStart = nowMs();
        }
      }
    }
  }

  return finalizeRoot(ctx, req);
}
