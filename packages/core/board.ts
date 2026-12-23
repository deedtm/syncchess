import {
  type BoardSnapshot,
  CastleRights,
  EMPTY_PIECE,
  type Piece,
  PieceType,
  Side,
  fileOf,
  isEmptyPiece,
  isValidFileRank,
  isValidSquare,
  makeSquare,
  opponent,
  pieceFenChar,
  pieceFromFenChar,
  pieceIndex12,
  rankOf,
  squareFromString,
  squareToString,
} from './types';
import { ZOBRIST_CASTLE, ZOBRIST_EP, ZOBRIST_KO, ZOBRIST_PIECE } from './zobrist';

function packPiece(p: Piece): number {
  if (p.type === PieceType.None) return 0;
  return (p.side << 3) | p.type;
}

function unpackPiece(v: number): Piece {
  if (v === 0) return EMPTY_PIECE;
  return {
    side: ((v >> 3) & 1) as Side,
    type: (v & 7) as PieceType,
  };
}

export class BoardState {
  public readonly squares: Piece[];
  public castlingRights = CastleRights.None as number;
  public castleRookFile: [number, number, number, number] = [7, 0, 7, 0]; // [WK, WQ, BK, BQ]
  public epSquare: [number, number] = [-1, -1];
  public koBanSquare: [number, number] = [-1, -1];
  public halfmoveClock = 0;
  public fullmoveNumber = 1;
  public hash = 0n;

  constructor() {
    this.squares = Array.from({ length: 64 }, () => EMPTY_PIECE);
  }

  static empty(): BoardState {
    const b = new BoardState();
    b.updateHash();
    return b;
  }

  static initial(): BoardState {
    const b = new BoardState();
    b.loadFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    return b;
  }

  static fromFen(fen: string): BoardState {
    const b = new BoardState();
    if (!b.loadFen(fen)) {
      throw new Error(`Invalid FEN: ${fen}`);
    }
    return b;
  }

  static fromSnapshot(snap: BoardSnapshot): BoardState {
    const b = new BoardState();
    for (let i = 0; i < 64; i++) {
      b.squares[i] = unpackPiece(snap.squares[i] ?? 0);
    }
    b.castlingRights = snap.castlingRights;
    b.castleRookFile = snap.castleRookFile
      ? [snap.castleRookFile[0], snap.castleRookFile[1], snap.castleRookFile[2], snap.castleRookFile[3]]
      : [7, 0, 7, 0];
    b.epSquare = [snap.epSquare[0], snap.epSquare[1]];
    b.koBanSquare = snap.koBanSquare ? [snap.koBanSquare[0], snap.koBanSquare[1]] : [-1, -1];
    b.halfmoveClock = snap.halfmoveClock;
    b.fullmoveNumber = snap.fullmoveNumber;
    b.updateHash();
    return b;
  }

  clone(): BoardState {
    const b = new BoardState();
    for (let i = 0; i < 64; i++) {
      b.squares[i] = this.squares[i];
    }
    b.castlingRights = this.castlingRights;
    b.castleRookFile = [
      this.castleRookFile[0],
      this.castleRookFile[1],
      this.castleRookFile[2],
      this.castleRookFile[3],
    ];
    b.epSquare = [this.epSquare[0], this.epSquare[1]];
    b.koBanSquare = [this.koBanSquare[0], this.koBanSquare[1]];
    b.halfmoveClock = this.halfmoveClock;
    b.fullmoveNumber = this.fullmoveNumber;
    b.hash = this.hash;
    return b;
  }

  toSnapshot(): BoardSnapshot {
    return {
      squares: this.squares.map(packPiece),
      castlingRights: this.castlingRights,
      castleRookFile: [
        this.castleRookFile[0],
        this.castleRookFile[1],
        this.castleRookFile[2],
        this.castleRookFile[3],
      ],
      epSquare: [this.epSquare[0], this.epSquare[1]],
      koBanSquare: [this.koBanSquare[0], this.koBanSquare[1]],
      halfmoveClock: this.halfmoveClock,
      fullmoveNumber: this.fullmoveNumber,
      hash: this.hash.toString(16),
    };
  }

  at(sq: number): Piece {
    return isValidSquare(sq) ? this.squares[sq] : EMPTY_PIECE;
  }

  atFR(file: number, rank: number): Piece {
    return isValidFileRank(file, rank) ? this.squares[makeSquare(file, rank)] : EMPTY_PIECE;
  }

  set(sq: number, piece: Piece): void {
    if (isValidSquare(sq)) {
      this.squares[sq] = isEmptyPiece(piece) ? EMPTY_PIECE : { side: piece.side, type: piece.type };
    }
  }

  findKing(side: Side): number {
    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (p.side === side && p.type === PieceType.King) return sq;
    }
    return -1;
  }

  isSquareAttacked(sq: number, bySide: Side): boolean {
    if (!isValidSquare(sq)) return false;
    const f = fileOf(sq);
    const r = rankOf(sq);

    // 1. Pawns
    const pawnRank = bySide === Side.White ? r - 1 : r + 1;
    if (pawnRank >= 0 && pawnRank < 8) {
      for (const df of [-1, 1]) {
        const pf = f + df;
        if (pf >= 0 && pf < 8) {
          const p = this.atFR(pf, pawnRank);
          if (p.side === bySide && p.type === PieceType.Pawn) return true;
        }
      }
    }

    // 2. Knights
    const kDF = [1, 2, 2, 1, -1, -2, -2, -1];
    const kDR = [2, 1, -1, -2, -2, -1, 1, 2];
    for (let i = 0; i < 8; i++) {
      const nf = f + kDF[i];
      const nr = r + kDR[i];
      if (isValidFileRank(nf, nr)) {
        const p = this.atFR(nf, nr);
        if (p.side === bySide && p.type === PieceType.Knight) return true;
      }
    }

    // 3. King
    for (let dr = -1; dr <= 1; dr++) {
      for (let df = -1; df <= 1; df++) {
        if (df === 0 && dr === 0) continue;
        const nf = f + df;
        const nr = r + dr;
        if (isValidFileRank(nf, nr)) {
          const p = this.atFR(nf, nr);
          if (p.side === bySide && p.type === PieceType.King) return true;
        }
      }
    }

    // 4. Orthogonal sliders (Rook / Queen)
    const orthoDirs: [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [df, dr] of orthoDirs) {
      let nf = f + df;
      let nr = r + dr;
      while (isValidFileRank(nf, nr)) {
        const p = this.atFR(nf, nr);
        if (!isEmptyPiece(p)) {
          if (p.side === bySide && (p.type === PieceType.Rook || p.type === PieceType.Queen)) {
            return true;
          }
          break;
        }
        nf += df;
        nr += dr;
      }
    }

    // 5. Diagonal sliders (Bishop / Queen)
    const diagDirs: [number, number][] = [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];
    for (const [df, dr] of diagDirs) {
      let nf = f + df;
      let nr = r + dr;
      while (isValidFileRank(nf, nr)) {
        const p = this.atFR(nf, nr);
        if (!isEmptyPiece(p)) {
          if (p.side === bySide && (p.type === PieceType.Bishop || p.type === PieceType.Queen)) {
            return true;
          }
          break;
        }
        nf += df;
        nr += dr;
      }
    }

    return false;
  }

  isInCheck(side: Side): boolean {
    const kSq = this.findKing(side);
    if (kSq < 0) return false;
    return this.isSquareAttacked(kSq, opponent(side));
  }

  // Rule 8c: Friendly King can never be self-captured!
  isPieceThreatened(sq: number, owner: Side): boolean {
    const p = this.at(sq);
    if (isEmptyPiece(p) || p.side !== owner || p.type === PieceType.King) return false;
    return this.isSquareAttacked(sq, opponent(owner));
  }

  isInsufficientMaterial(): boolean {
    let wBishops = 0;
    let bBishops = 0;
    let wKnights = 0;
    let bKnights = 0;
    let wBishopColor = -1;
    let bBishopColor = -1;

    for (let sq = 0; sq < 64; sq++) {
      const p = this.squares[sq];
      if (isEmptyPiece(p) || p.type === PieceType.King) continue;
      if (p.type === PieceType.Pawn || p.type === PieceType.Rook || p.type === PieceType.Queen) {
        return false;
      }
      const sqColor = (fileOf(sq) + rankOf(sq)) & 1;
      if (p.type === PieceType.Knight) {
        if (p.side === Side.White) wKnights++;
        else bKnights++;
      } else if (p.type === PieceType.Bishop) {
        if (p.side === Side.White) {
          wBishops++;
          wBishopColor = sqColor;
        } else {
          bBishops++;
          bBishopColor = sqColor;
        }
      }
    }

    const total = wBishops + bBishops + wKnights + bKnights;
    if (total === 0) return true;
    if (total === 1) return true;
    if (wKnights === 0 && bKnights === 0 && wBishops === 1 && bBishops === 1 && wBishopColor === bBishopColor) {
      return true;
    }
    return false;
  }

  updateHash(): void {
    let h = 0n;
    for (let sq = 0; sq < 64; sq++) {
      const idx = pieceIndex12(this.squares[sq]);
      if (idx >= 0) {
        h ^= ZOBRIST_PIECE[idx][sq];
      }
    }
    h ^= ZOBRIST_CASTLE[this.castlingRights & 0x0f];
    const epW = isValidSquare(this.epSquare[0]) ? this.epSquare[0] : 64;
    const epB = isValidSquare(this.epSquare[1]) ? this.epSquare[1] : 64;
    h ^= ZOBRIST_EP[0][epW];
    h ^= ZOBRIST_EP[1][epB];
    const koW = isValidSquare(this.koBanSquare[0]) ? this.koBanSquare[0] : 64;
    const koB = isValidSquare(this.koBanSquare[1]) ? this.koBanSquare[1] : 64;
    h ^= ZOBRIST_KO[0][koW];
    h ^= ZOBRIST_KO[1][koB];
    this.hash = h;
  }

  loadFen(fen: string): boolean {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 1) return false;

    const rows = parts[0].split('/');
    if (rows.length !== 8) return false;

    for (let i = 0; i < 64; i++) this.squares[i] = EMPTY_PIECE;

    for (let rIdx = 0; rIdx < 8; rIdx++) {
      const rank = 7 - rIdx;
      const row = rows[rIdx];
      let file = 0;
      for (let i = 0; i < row.length; i++) {
        const ch = row[i];
        if (ch >= '1' && ch <= '8') {
          file += ch.charCodeAt(0) - 48;
        } else {
          const p = pieceFromFenChar(ch);
          if (isEmptyPiece(p) || file >= 8) return false;
          this.set(makeSquare(file, rank), p);
          file++;
        }
      }
      if (file !== 8) return false;
    }

    this.castlingRights = CastleRights.None;
    this.castleRookFile = [7, 0, 7, 0];
    const castleStr = parts[2] ?? '-';
    if (castleStr !== '-') {
      const findKingFileOnRank = (side: Side, rank: number): number => {
        for (let f = 0; f < 8; f++) {
          const p = this.atFR(f, rank);
          if (p.side === side && p.type === PieceType.King) return f;
        }
        return 4;
      };
      const findOuterRook = (side: Side, rank: number, kFile: number, kingside: boolean): number => {
        if (kingside) {
          for (let f = 7; f > kFile; f--) {
            const p = this.atFR(f, rank);
            if (p.side === side && p.type === PieceType.Rook) return f;
          }
          return 7;
        }
        for (let f = 0; f < kFile; f++) {
          const p = this.atFR(f, rank);
          if (p.side === side && p.type === PieceType.Rook) return f;
        }
        return 0;
      };

      const wKF = findKingFileOnRank(Side.White, 0);
      const bKF = findKingFileOnRank(Side.Black, 7);

      for (let i = 0; i < castleStr.length; i++) {
        const ch = castleStr[i];
        if (ch === 'K') {
          this.castlingRights |= CastleRights.WK;
          this.castleRookFile[0] = findOuterRook(Side.White, 0, wKF, true);
        } else if (ch === 'Q') {
          this.castlingRights |= CastleRights.WQ;
          this.castleRookFile[1] = findOuterRook(Side.White, 0, wKF, false);
        } else if (ch === 'k') {
          this.castlingRights |= CastleRights.BK;
          this.castleRookFile[2] = findOuterRook(Side.Black, 7, bKF, true);
        } else if (ch === 'q') {
          this.castlingRights |= CastleRights.BQ;
          this.castleRookFile[3] = findOuterRook(Side.Black, 7, bKF, false);
        } else if (ch >= 'A' && ch <= 'H') {
          const file = ch.charCodeAt(0) - 65;
          if (file > wKF) {
            this.castlingRights |= CastleRights.WK;
            this.castleRookFile[0] = file;
          } else if (file < wKF) {
            this.castlingRights |= CastleRights.WQ;
            this.castleRookFile[1] = file;
          }
        } else if (ch >= 'a' && ch <= 'h') {
          const file = ch.charCodeAt(0) - 97;
          if (file > bKF) {
            this.castlingRights |= CastleRights.BK;
            this.castleRookFile[2] = file;
          } else if (file < bKF) {
            this.castlingRights |= CastleRights.BQ;
            this.castleRookFile[3] = file;
          }
        }
      }
    }

    this.epSquare = [-1, -1];
    const epStr = parts[3] ?? '-';
    if (epStr !== '-' && epStr.length >= 2) {
      // Support dual ep encoded as "e3,e6" or standard single square
      for (const token of epStr.split(',')) {
        const sq = squareFromString(token);
        if (isValidSquare(sq)) {
          const rk = rankOf(sq);
          if (rk === 2) this.epSquare[Side.White] = sq;
          else if (rk === 5) this.epSquare[Side.Black] = sq;
          else {
            const stm = parts[1] ?? 'w';
            this.epSquare[stm === 'w' ? Side.Black : Side.White] = sq;
          }
        }
      }
    }

    this.halfmoveClock = Math.max(0, Number.parseInt(parts[4] ?? '0', 10) || 0);
    this.fullmoveNumber = Math.max(1, Number.parseInt(parts[5] ?? '1', 10) || 1);
    this.koBanSquare = [-1, -1];
    const koToken = parts[6];
    if (koToken && koToken.startsWith('ko:')) {
      const [wTok, bTok] = koToken.slice(3).split(',');
      const wSq = wTok && wTok !== '-' ? squareFromString(wTok) : -1;
      const bSq = bTok && bTok !== '-' ? squareFromString(bTok) : -1;
      this.koBanSquare = [isValidSquare(wSq) ? wSq : -1, isValidSquare(bSq) ? bSq : -1];
    }
    this.updateHash();
    return true;
  }

  toFen(): string {
    const ranks: string[] = [];
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      let line = '';
      for (let f = 0; f < 8; f++) {
        const p = this.atFR(f, r);
        if (isEmptyPiece(p)) {
          empty++;
        } else {
          if (empty > 0) {
            line += String(empty);
            empty = 0;
          }
          line += pieceFenChar(p);
        }
      }
      if (empty > 0) line += String(empty);
      ranks.push(line);
    }

    const isStandardCastle =
      (!(this.castlingRights & CastleRights.WK) || this.castleRookFile[0] === 7) &&
      (!(this.castlingRights & CastleRights.WQ) || this.castleRookFile[1] === 0) &&
      (!(this.castlingRights & CastleRights.BK) || this.castleRookFile[2] === 7) &&
      (!(this.castlingRights & CastleRights.BQ) || this.castleRookFile[3] === 0) &&
      (!(this.castlingRights & (CastleRights.WK | CastleRights.WQ)) ||
        (this.atFR(4, 0).side === Side.White && this.atFR(4, 0).type === PieceType.King)) &&
      (!(this.castlingRights & (CastleRights.BK | CastleRights.BQ)) ||
        (this.atFR(4, 7).side === Side.Black && this.atFR(4, 7).type === PieceType.King));

    let castle = '';
    if (isStandardCastle) {
      if (this.castlingRights & CastleRights.WK) castle += 'K';
      if (this.castlingRights & CastleRights.WQ) castle += 'Q';
      if (this.castlingRights & CastleRights.BK) castle += 'k';
      if (this.castlingRights & CastleRights.BQ) castle += 'q';
    } else {
      if (this.castlingRights & CastleRights.WK) castle += String.fromCharCode(65 + this.castleRookFile[0]);
      if (this.castlingRights & CastleRights.WQ) castle += String.fromCharCode(65 + this.castleRookFile[1]);
      if (this.castlingRights & CastleRights.BK) castle += String.fromCharCode(97 + this.castleRookFile[2]);
      if (this.castlingRights & CastleRights.BQ) castle += String.fromCharCode(97 + this.castleRookFile[3]);
    }
    if (!castle) castle = '-';

    const eps: string[] = [];
    if (isValidSquare(this.epSquare[0])) eps.push(squareToString(this.epSquare[0]));
    if (isValidSquare(this.epSquare[1])) eps.push(squareToString(this.epSquare[1]));
    const epStr = eps.length > 0 ? eps.join(',') : '-';

    const base = `${ranks.join('/')} w ${castle} ${epStr} ${this.halfmoveClock} ${this.fullmoveNumber}`;
    if (isValidSquare(this.koBanSquare[0]) || isValidSquare(this.koBanSquare[1])) {
      const kw = isValidSquare(this.koBanSquare[0]) ? squareToString(this.koBanSquare[0]) : '-';
      const kb = isValidSquare(this.koBanSquare[1]) ? squareToString(this.koBanSquare[1]) : '-';
      return `${base} ko:${kw},${kb}`;
    }
    return base;
  }
}
