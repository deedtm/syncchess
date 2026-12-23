import { PieceType } from './types';

function pieceCharUpper(t: PieceType): string {
  switch (t) {
    case PieceType.Knight: return 'N';
    case PieceType.Bishop: return 'B';
    case PieceType.Rook: return 'R';
    case PieceType.Queen: return 'Q';
    case PieceType.King: return 'K';
    default: return '';
  }
}

// Official Scharnagl knight-pair placement table (index 0..9 -> positions among 5 remaining empty squares)
const KNIGHT_PAIRS: readonly [number, number][] = [
  [0, 1], [0, 2], [0, 3], [0, 4],
  [1, 2], [1, 3], [1, 4],
  [2, 3], [2, 4],
  [3, 4],
];

/**
 * Generates the official Scharnagl Chess960 back rank for position ID 0..959.
 * ID 518 produces standard chess: RNBQKBNR.
 */
export function chess960BackRank(id: number): PieceType[] {
  let n = Math.floor(id) % 960;
  if (n < 0) n += 960;

  const rank: PieceType[] = new Array<PieceType>(8).fill(PieceType.None);

  // 1. Light-square bishop (files 1,3,5,7 -> indices 1,3,5,7 on rank 0)
  const b1 = n % 4;
  n = Math.floor(n / 4);
  rank[b1 * 2 + 1] = PieceType.Bishop;

  // 2. Dark-square bishop (files 0,2,4,6)
  const b2 = n % 4;
  n = Math.floor(n / 4);
  rank[b2 * 2] = PieceType.Bishop;

  // 3. Queen on remaining 6 empty squares
  const qIdx = n % 6;
  n = Math.floor(n / 6);
  let empty: number[] = [];
  for (let i = 0; i < 8; i++) if (rank[i] === PieceType.None) empty.push(i);
  rank[empty[qIdx]] = PieceType.Queen;

  // 4. Two knights on remaining 5 empty squares
  const [n1, n2] = KNIGHT_PAIRS[n];
  empty = [];
  for (let i = 0; i < 8; i++) if (rank[i] === PieceType.None) empty.push(i);
  rank[empty[n1]] = PieceType.Knight;
  rank[empty[n2]] = PieceType.Knight;

  // 5. Remaining 3 empty squares strictly become Rook, King, Rook
  empty = [];
  for (let i = 0; i < 8; i++) if (rank[i] === PieceType.None) empty.push(i);
  rank[empty[0]] = PieceType.Rook;
  rank[empty[1]] = PieceType.King;
  rank[empty[2]] = PieceType.Rook;

  return rank;
}

export function randomChess960Id(): number {
  return Math.floor(Math.random() * 960);
}

/**
 * Builds the starting FEN for a Chess960 ID (0..959).
 * Uses standard `KQkq` for ID 518 and Shredder-FEN rook file letters (e.g. `GCgc`) otherwise.
 */
export function chess960Fen(id: number): string {
  const rank = chess960BackRank(id);
  const wRank = rank.map(pieceCharUpper).join('');
  const bRank = wRank.toLowerCase();

  let kFile = -1;
  let qRookFile = -1;
  let kRookFile = -1;
  for (let f = 0; f < 8; f++) {
    if (rank[f] === PieceType.King) kFile = f;
    else if (rank[f] === PieceType.Rook) {
      if (qRookFile < 0) qRookFile = f;
      else kRookFile = f;
    }
  }

  const isStandard = kFile === 4 && qRookFile === 0 && kRookFile === 7;
  const castling = isStandard
    ? 'KQkq'
    : String.fromCharCode(65 + kRookFile) +
      String.fromCharCode(65 + qRookFile) +
      String.fromCharCode(97 + kRookFile) +
      String.fromCharCode(97 + qRookFile);

  return `${bRank}/pppppppp/8/8/8/8/PPPPPPPP/${wRank} w ${castling} - 0 1`;
}
