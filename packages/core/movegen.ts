import { BoardState } from './board';
import {
  CastleRights,
  EMPTY_PIECE,
  type Move,
  MoveFlags,
  PieceType,
  type RuleConfig,
  Side,
  defaultRuleConfig,
  fileOf,
  isEmptyPiece,
  isValidFileRank,
  isValidSquare,
  makeSquare,
  opponent,
  rankOf,
} from './types';

export function castleKingDest(side: Side, flags: number): number {
  if (flags & MoveFlags.CastleKing) return side === Side.White ? makeSquare(6, 0) : makeSquare(6, 7);
  if (flags & MoveFlags.CastleQueen) return side === Side.White ? makeSquare(2, 0) : makeSquare(2, 7);
  return -1;
}

export function castleRookDest(side: Side, flags: number): number {
  if (flags & MoveFlags.CastleKing) return side === Side.White ? makeSquare(5, 0) : makeSquare(5, 7);
  if (flags & MoveFlags.CastleQueen) return side === Side.White ? makeSquare(3, 0) : makeSquare(3, 7);
  return -1;
}

export function castleRookOrigin(board: BoardState, side: Side, flags: number): number {
  if (flags & MoveFlags.CastleKing) {
    const file = side === Side.White ? board.castleRookFile[0] : board.castleRookFile[2];
    return makeSquare(file, side === Side.White ? 0 : 7);
  }
  if (flags & MoveFlags.CastleQueen) {
    const file = side === Side.White ? board.castleRookFile[1] : board.castleRookFile[3];
    return makeSquare(file, side === Side.White ? 0 : 7);
  }
  return -1;
}

export function moveLandingSquare(side: Side, move: Move): number {
  const kDest = castleKingDest(side, move.flags);
  return kDest >= 0 ? kDest : move.to;
}

export function applySingleSideMove(board: BoardState, side: Side, move: Move): BoardState {
  const next = board.clone();
  const p = next.at(move.from);
  if (isEmptyPiece(p) || p.side !== side) return next;

  const isCastle = (move.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0;
  if (isCastle) {
    const rFrom = castleRookOrigin(board, side, move.flags);
    const rTo = castleRookDest(side, move.flags);
    const kTo = castleKingDest(side, move.flags);
    const rook = next.at(rFrom);
    // Vacate BOTH king & rook first (handles Chess960 adjacent Kf1+Rg1 & stationary Kg1+Rh1)
    next.set(move.from, EMPTY_PIECE);
    next.set(rFrom, EMPTY_PIECE);
    next.set(rTo, rook);
    next.set(kTo, p);
    return next;
  }

  next.set(move.from, EMPTY_PIECE);

  if (move.flags & MoveFlags.EnPassant) {
    const capSq = side === Side.White ? move.to - 8 : move.to + 8;
    next.set(capSq, EMPTY_PIECE);
  }

  const finalType =
    (move.flags & MoveFlags.Promotion) && move.promotion !== PieceType.None
      ? move.promotion
      : p.type;
  next.set(move.to, { side, type: finalType });
  return next;
}

const PROMO_TYPES: PieceType[] = [
  PieceType.Queen,
  PieceType.Rook,
  PieceType.Bishop,
  PieceType.Knight,
];

function addPromotionMoves(out: Move[], from: number, to: number, baseFlags: number): void {
  for (const pt of PROMO_TYPES) {
    out.push({ from, to, promotion: pt, flags: baseFlags | MoveFlags.Promotion });
  }
}

function generatePseudoLegal(board: BoardState, side: Side, rules: RuleConfig): Move[] {
  const out: Move[] = [];
  const opp = opponent(side);
  const epTarget = board.epSquare[opp];

  for (let sq = 0; sq < 64; sq++) {
    const p = board.squares[sq];
    if (isEmptyPiece(p) || p.side !== side) continue;
    const f = fileOf(sq);
    const r = rankOf(sq);

    switch (p.type) {
      case PieceType.Pawn: {
        const dir = side === Side.White ? 1 : -1;
        const startRank = side === Side.White ? 1 : 6;
        const promoRank = side === Side.White ? 7 : 0;
        const nr = r + dir;

        if (isValidFileRank(f, nr) && isEmptyPiece(board.atFR(f, nr))) {
          const to = makeSquare(f, nr);
          if (nr === promoRank) {
            addPromotionMoves(out, sq, to, MoveFlags.None);
          } else {
            out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.None });
            if (r === startRank) {
              const nr2 = r + 2 * dir;
              if (isEmptyPiece(board.atFR(f, nr2))) {
                out.push({
                  from: sq,
                  to: makeSquare(f, nr2),
                  promotion: PieceType.None,
                  flags: MoveFlags.DoublePush,
                });
              }
            }
          }
        }

        for (const df of [-1, 1]) {
          const nf = f + df;
          if (!isValidFileRank(nf, nr)) continue;
          const to = makeSquare(nf, nr);
          const target = board.at(to);
          if (!isEmptyPiece(target) && target.side === opp) {
            if (nr === promoRank) {
              addPromotionMoves(out, sq, to, MoveFlags.CaptureOnPrev);
            } else {
              out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.CaptureOnPrev });
            }
          } else if (
            rules.selfCaptureThreatened &&
            !isEmptyPiece(target) &&
            target.side === side &&
            board.isPieceThreatened(to, side)
          ) {
            const sf = MoveFlags.CaptureOnPrev | MoveFlags.SelfCapture;
            if (nr === promoRank) {
              addPromotionMoves(out, sq, to, sf);
            } else {
              out.push({ from: sq, to, promotion: PieceType.None, flags: sf });
            }
          } else if (to === epTarget && isValidSquare(epTarget)) {
            const capSq = side === Side.White ? to - 8 : to + 8;
            const epPawn = board.at(capSq);
            if (epPawn.side === opp && epPawn.type === PieceType.Pawn) {
              out.push({
                from: sq,
                to,
                promotion: PieceType.None,
                flags: MoveFlags.EnPassant | MoveFlags.CaptureOnPrev,
              });
            }
          }
        }
        break;
      }

      case PieceType.Knight: {
        const kDF = [1, 2, 2, 1, -1, -2, -2, -1];
        const kDR = [2, 1, -1, -2, -2, -1, 1, 2];
        for (let i = 0; i < 8; i++) {
          const nf = f + kDF[i];
          const nr = r + kDR[i];
          if (!isValidFileRank(nf, nr)) continue;
          const to = makeSquare(nf, nr);
          const target = board.at(to);
          if (isEmptyPiece(target)) {
            out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.None });
          } else if (target.side === opp) {
            out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.CaptureOnPrev });
          } else if (rules.selfCaptureThreatened && board.isPieceThreatened(to, side)) {
            out.push({
              from: sq,
              to,
              promotion: PieceType.None,
              flags: MoveFlags.CaptureOnPrev | MoveFlags.SelfCapture,
            });
          }
        }
        break;
      }

      case PieceType.Bishop:
      case PieceType.Rook:
      case PieceType.Queen: {
        const kDF = [1, -1, 0, 0, 1, 1, -1, -1];
        const kDR = [0, 0, 1, -1, 1, -1, 1, -1];
        const dStart = p.type === PieceType.Bishop ? 4 : 0;
        const dEnd = p.type === PieceType.Rook ? 4 : 8;
        for (let d = dStart; d < dEnd; d++) {
          let nf = f + kDF[d];
          let nr = r + kDR[d];
          while (isValidFileRank(nf, nr)) {
            const to = makeSquare(nf, nr);
            const target = board.at(to);
            if (isEmptyPiece(target)) {
              out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.None });
            } else {
              if (target.side === opp) {
                out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.CaptureOnPrev });
              } else if (rules.selfCaptureThreatened && board.isPieceThreatened(to, side)) {
                out.push({
                  from: sq,
                  to,
                  promotion: PieceType.None,
                  flags: MoveFlags.CaptureOnPrev | MoveFlags.SelfCapture,
                });
              }
              break;
            }
            nf += kDF[d];
            nr += kDR[d];
          }
        }
        break;
      }

      case PieceType.King: {
        for (let dr = -1; dr <= 1; dr++) {
          for (let df = -1; df <= 1; df++) {
            if (df === 0 && dr === 0) continue;
            const nf = f + df;
            const nr = r + dr;
            if (!isValidFileRank(nf, nr)) continue;
            const to = makeSquare(nf, nr);
            const target = board.at(to);
            if (isEmptyPiece(target)) {
              out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.None });
            } else if (target.side === opp) {
              out.push({ from: sq, to, promotion: PieceType.None, flags: MoveFlags.CaptureOnPrev });
            } else if (rules.selfCaptureThreatened && board.isPieceThreatened(to, side)) {
              out.push({
                from: sq,
                to,
                promotion: PieceType.None,
                flags: MoveFlags.CaptureOnPrev | MoveFlags.SelfCapture,
              });
            }
          }
        }

        const homeRank = side === Side.White ? 0 : 7;
        if (r === homeRank && !board.isSquareAttacked(sq, opp)) {
          const tryCastle = (kingside: boolean): void => {
            const rightBit =
              side === Side.White
                ? kingside
                  ? CastleRights.WK
                  : CastleRights.WQ
                : kingside
                  ? CastleRights.BK
                  : CastleRights.BQ;
            if (!(board.castlingRights & rightBit)) return;

            const rookFile =
              side === Side.White
                ? kingside
                  ? board.castleRookFile[0]
                  : board.castleRookFile[1]
                : kingside
                  ? board.castleRookFile[2]
                  : board.castleRookFile[3];
            const rSq = makeSquare(rookFile, homeRank);
            const rook = board.at(rSq);
            if (rook.side !== side || rook.type !== PieceType.Rook) return;

            const kDestF = kingside ? 6 : 2;
            const rDestF = kingside ? 5 : 3;

            // All squares spanned by king & rook start/dest must be empty except king & rook themselves
            const spanMin = Math.min(f, kDestF, rookFile, rDestF);
            const spanMax = Math.max(f, kDestF, rookFile, rDestF);
            for (let cf = spanMin; cf <= spanMax; cf++) {
              const cSq = makeSquare(cf, homeRank);
              if (cSq === sq || cSq === rSq) continue;
              if (!isEmptyPiece(board.at(cSq))) return;
            }

            // King's path (including start and destination) must not be attacked
            const kMin = Math.min(f, kDestF);
            const kMax = Math.max(f, kDestF);
            for (let cf = kMin; cf <= kMax; cf++) {
              if (board.isSquareAttacked(makeSquare(cf, homeRank), opp)) return;
            }

            const stdCorner = kingside ? 7 : 0;
            const isStd = f === 4 && rookFile === stdCorner;
            out.push({
              from: sq,
              to: isStd ? makeSquare(kDestF, homeRank) : rSq,
              promotion: PieceType.None,
              flags: kingside ? MoveFlags.CastleKing : MoveFlags.CastleQueen,
            });
          };

          tryCastle(true);
          tryCastle(false);
        }
        break;
      }

      default:
        break;
    }
  }

  return out;
}

export function generateLegalMoves(
  board: BoardState,
  side: Side,
  rules: RuleConfig = defaultRuleConfig(),
): Move[] {
  if (board.findKing(side) < 0) return [];
  const pseudo = generatePseudoLegal(board, side, rules);
  const koBan = board.koBanSquare[side];
  const legal: Move[] = [];
  for (const m of pseudo) {
    const isCastle = (m.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0;
    // Bounce Ko-ban: cannot capture the bounced square on the immediately following round
    if (!isCastle && koBan >= 0 && m.to === koBan) continue;
    const test = applySingleSideMove(board, side, m);
    if (!test.isInCheck(side)) {
      legal.push(m);
    }
  }
  return legal;
}

export function generateLegalMovesFrom(
  board: BoardState,
  side: Side,
  fromSq: number,
  rules: RuleConfig = defaultRuleConfig(),
): Move[] {
  return generateLegalMoves(board, side, rules).filter((m) => m.from === fromSq);
}

export function validateMove(
  board: BoardState,
  side: Side,
  input: Pick<Move, 'from' | 'to' | 'promotion'>,
  rules: RuleConfig = defaultRuleConfig(),
): Move | null {
  const legal = generateLegalMoves(board, side, rules);
  for (const m of legal) {
    if (m.from === input.from && m.to === input.to && m.promotion === input.promotion) {
      return m;
    }
  }
  // Chess960 convenience: allow king->g1/c1/g8/c8 in addition to canonical king->rook
  for (const m of legal) {
    const isCastle = (m.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0;
    if (!isCastle || m.from !== input.from || m.promotion !== input.promotion) continue;
    if (castleKingDest(side, m.flags) === input.to) {
      return m;
    }
  }
  return null;
}
