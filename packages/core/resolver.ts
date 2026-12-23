import { BoardState } from './board';
import {
  castleRookDest,
  castleRookOrigin,
  generateLegalMoves,
  moveLandingSquare,
  validateMove,
} from './movegen';
import {
  formatGameResultDetailRu,
  formatGameResultRu,
  formatMoveSan,
  formatRoundEventShortRu,
  formatRoundSummaryRu,
} from './notation';
import {
  CastleRights,
  DirectSwapRule,
  EMPTY_PIECE,
  EventFlags,
  GameResult,
  type Move,
  MoveFlags,
  type Piece,
  PieceType,
  type RoundResolution,
  type RuleConfig,
  SelfCaptureClashRule,
  Side,
  defaultRuleConfig,
  fileOf,
  isEmptyPiece,
  makeSquare,
  opponent,
  piecesEqual,
  rankOf,
} from './types';

function signInt(v: number): number {
  return v > 0 ? 1 : v < 0 ? -1 : 0;
}

function areOppositeCollinearCrossing(
  pA: Piece,
  aFrom: number,
  aTo: number,
  pB: Piece,
  bFrom: number,
  bTo: number,
): boolean {
  if (pA.type === PieceType.Knight || pB.type === PieceType.Knight) return false;
  const af0 = fileOf(aFrom);
  const ar0 = rankOf(aFrom);
  const af1 = fileOf(aTo);
  const ar1 = rankOf(aTo);
  const bf0 = fileOf(bFrom);
  const br0 = rankOf(bFrom);
  const bf1 = fileOf(bTo);
  const br1 = rankOf(bTo);

  const adf = af1 - af0;
  const adr = ar1 - ar0;
  const bdf = bf1 - bf0;
  const bdr = br1 - br0;

  const adx = signInt(adf);
  const ady = signInt(adr);
  const bdx = signInt(bdf);
  const bdy = signInt(bdr);

  if (adx === 0 && ady === 0) return false;
  if (adx !== -bdx || ady !== -bdy) return false;

  const cross = (bf0 - af0) * ady - (br0 - ar0) * adx;
  if (cross !== 0) return false;

  const pA1 = adf * adx + adr * ady;
  const pB0 = (bf0 - af0) * adx + (br0 - ar0) * ady;
  const pB1 = (bf1 - af0) * adx + (br1 - ar0) * ady;

  return pB0 > 0 && pB1 <= pA1;
}

function isNonCollinearCrossing(
  pA: Piece,
  aFrom: number,
  aTo: number,
  pB: Piece,
  bFrom: number,
  bTo: number,
): boolean {
  if (pA.type === PieceType.Knight || pB.type === PieceType.Knight) return false;
  if (aTo === bTo) return false;

  const collectInterior = (from: number, to: number): number[] => {
    const out: number[] = [];
    const f0 = fileOf(from);
    const r0 = rankOf(from);
    const f1 = fileOf(to);
    const r1 = rankOf(to);
    const df = signInt(f1 - f0);
    const dr = signInt(r1 - r0);
    let cf = f0 + df;
    let cr = r0 + dr;
    while (cf !== f1 || cr !== r1) {
      out.push(makeSquare(cf, cr));
      cf += df;
      cr += dr;
    }
    return out;
  };

  const sA = collectInterior(aFrom, aTo);
  const sB = new Set(collectInterior(bFrom, bTo));
  return sA.some((sq) => sB.has(sq));
}

function isForwardPawnPush(p: Piece, from: number, to: number): boolean {
  return p.type === PieceType.Pawn && fileOf(from) === fileOf(to);
}

function isSliderPathClear(board: BoardState, from: number, to: number): boolean {
  const f0 = fileOf(from);
  const r0 = rankOf(from);
  const f1 = fileOf(to);
  const r1 = rankOf(to);
  const df = signInt(f1 - f0);
  const dr = signInt(r1 - r0);
  let cf = f0 + df;
  let cr = r0 + dr;
  while (cf !== f1 || cr !== r1) {
    if (!isEmptyPiece(board.atFR(cf, cr))) return false;
    cf += df;
    cr += dr;
  }
  return true;
}

function addLost(list: Piece[], p: Piece): void {
  if (!isEmptyPiece(p)) list.push(p);
}

function updateCastleRightsForMove(
  stateBefore: BoardState,
  next: BoardState,
  m: Move,
  mDest: number,
  rFrom: number,
): void {
  const wK = stateBefore.findKing(Side.White);
  const bK = stateBefore.findKing(Side.Black);
  const wKR = makeSquare(stateBefore.castleRookFile[0], 0);
  const wQR = makeSquare(stateBefore.castleRookFile[1], 0);
  const bKR = makeSquare(stateBefore.castleRookFile[2], 7);
  const bQR = makeSquare(stateBefore.castleRookFile[3], 7);

  if (wK >= 0 && (m.from === wK || mDest === wK)) {
    next.castlingRights &= ~(CastleRights.WK | CastleRights.WQ);
  }
  if (m.from === wKR || mDest === wKR || rFrom === wKR) {
    next.castlingRights &= ~CastleRights.WK;
  }
  if (m.from === wQR || mDest === wQR || rFrom === wQR) {
    next.castlingRights &= ~CastleRights.WQ;
  }
  if (bK >= 0 && (m.from === bK || mDest === bK)) {
    next.castlingRights &= ~(CastleRights.BK | CastleRights.BQ);
  }
  if (m.from === bKR || mDest === bKR || rFrom === bKR) {
    next.castlingRights &= ~CastleRights.BK;
  }
  if (m.from === bQR || mDest === bQR || rFrom === bQR) {
    next.castlingRights &= ~CastleRights.BQ;
  }
}

function evaluateOutcomeFast(next: BoardState, rules: RuleConfig): GameResult {
  const wKingSq = next.findKing(Side.White);
  const bKingSq = next.findKing(Side.Black);
  if (wKingSq < 0 && bKingSq < 0) return GameResult.DrawMutualKingDestruction;
  if (wKingSq < 0) return GameResult.BlackWinsKingCaptured;
  if (bKingSq < 0) return GameResult.WhiteWinsKingCaptured;

  const wInCheck = next.isInCheck(Side.White);
  const bInCheck = next.isInCheck(Side.Black);

  let nonKingCount = 0;
  for (let sq = 0; sq < 64; sq++) {
    const t = next.squares[sq].type;
    if (t !== PieceType.None && t !== PieceType.King) nonKingCount++;
  }

  if (wInCheck || bInCheck || nonKingCount <= 10) {
    const wHasMoves = generateLegalMoves(next, Side.White, rules).length > 0;
    const bHasMoves = generateLegalMoves(next, Side.Black, rules).length > 0;
    const wMated = wInCheck && !wHasMoves;
    const bMated = bInCheck && !bHasMoves;
    if (wMated && bMated) return GameResult.DrawMutualCheckmate;
    if (bMated) return GameResult.WhiteWinsCheckmate;
    if (wMated) return GameResult.BlackWinsCheckmate;
    if (!wHasMoves || !bHasMoves) return GameResult.DrawStalemate;
  }

  if (next.isInsufficientMaterial()) return GameResult.DrawInsufficientMaterial;
  if (next.halfmoveClock >= 100) return GameResult.DrawFiftyMoveRule;
  return GameResult.Ongoing;
}

function finalizeOutcomeAndNotation(
  state: BoardState,
  next: BoardState,
  wMove: Move,
  bMove: Move,
  rules: RuleConfig,
  positionCounts: Map<string, number> | undefined,
  res: RoundResolution,
): void {
  res.nextFen = next.toFen();

  const wKingSq = next.findKing(Side.White);
  const bKingSq = next.findKing(Side.Black);
  if (wKingSq < 0 && bKingSq < 0) {
    res.events |= EventFlags.KingLost;
    res.result = GameResult.DrawMutualKingDestruction;
  } else if (wKingSq < 0) {
    res.events |= EventFlags.KingLost;
    res.result = GameResult.BlackWinsKingCaptured;
  } else if (bKingSq < 0) {
    res.events |= EventFlags.KingLost;
    res.result = GameResult.WhiteWinsKingCaptured;
  } else {
    const wInCheck = next.isInCheck(Side.White);
    const bInCheck = next.isInCheck(Side.Black);
    if (wInCheck) res.events |= EventFlags.WhiteInCheck;
    if (bInCheck) res.events |= EventFlags.BlackInCheck;

    const wHasMoves = generateLegalMoves(next, Side.White, rules).length > 0;
    const bHasMoves = generateLegalMoves(next, Side.Black, rules).length > 0;
    const wMated = wInCheck && !wHasMoves;
    const bMated = bInCheck && !bHasMoves;

    if (wMated && bMated) {
      res.result = GameResult.DrawMutualCheckmate;
    } else if (bMated) {
      res.result = GameResult.WhiteWinsCheckmate;
    } else if (wMated) {
      res.result = GameResult.BlackWinsCheckmate;
    } else if (!wHasMoves || !bHasMoves) {
      res.result = GameResult.DrawStalemate;
    } else if (next.isInsufficientMaterial()) {
      res.result = GameResult.DrawInsufficientMaterial;
    } else if (next.halfmoveClock >= 100) {
      res.result = GameResult.DrawFiftyMoveRule;
    } else if (positionCounts) {
      const seen = positionCounts.get(next.hash.toString(16)) ?? 0;
      if (seen + 1 >= 3) {
        res.result = GameResult.DrawThreefoldRepetition;
      }
    }
  }

  const wGivesCheck = (res.events & EventFlags.BlackInCheck) !== 0;
  const bGivesCheck = (res.events & EventFlags.WhiteInCheck) !== 0;
  res.whiteSan = formatMoveSan(state, Side.White, wMove, wGivesCheck);
  res.blackSan = formatMoveSan(state, Side.Black, bMove, bGivesCheck);
  res.shortEventRu = formatRoundEventShortRu(res.events);
  res.summaryRu = formatRoundSummaryRu(res);
}

function createEmptyResolution(
  state: BoardState,
  wMove: Move,
  bMove: Move,
  fastMode = false,
): RoundResolution {
  return {
    roundNumber: state.fullmoveNumber,
    prevFen: fastMode ? '' : state.toFen(),
    nextFen: '',
    whiteMove: wMove,
    blackMove: bMove,
    events: EventFlags.None,
    collisionSq: -1,
    collisionSq2: -1,
    swerveSq: -1,
    swerveSq2: -1,
    lostWhitePieces: [],
    lostBlackPieces: [],
    animTracks: [],
    result: GameResult.Ongoing,
    whiteSan: '',
    blackSan: '',
    shortEventRu: '',
    summaryRu: '',
  };
}

function resolveDelayedKingAttack(
  state: BoardState,
  wMove: Move,
  bMove: Move,
  firstSide: Side,
  rules: RuleConfig,
  positionCounts?: Map<string, number>,
  fastMode = false,
): { res: RoundResolution; nextState: BoardState } {
  const res = createEmptyResolution(state, wMove, bMove, fastMode);
  const secondSide = opponent(firstSide);
  const firstMove = firstSide === Side.White ? wMove : bMove;
  const secondMove = secondSide === Side.White ? wMove : bMove;

  const firstPiece = state.at(firstMove.from);
  const secondPiece = state.at(secondMove.from);
  const firstDest = moveLandingSquare(firstSide, firstMove);
  const secondDest = moveLandingSquare(secondSide, secondMove);
  const fRFrom = castleRookOrigin(state, firstSide, firstMove.flags);
  const fRTo = castleRookDest(firstSide, firstMove.flags);
  const fRook = fRFrom >= 0 ? state.at(fRFrom) : EMPTY_PIECE;

  const mid = state.clone();
  mid.epSquare = [-1, -1];
  mid.koBanSquare = [-1, -1];
  mid.fullmoveNumber = state.fullmoveNumber + 1;

  let firstDidCap = false;
  let secondDidCap = false;
  let firstSwerved = false;
  let secondExecuted = false;
  let secondDestroyedInStep1 = false;

  const addSideLost = (s: Side, p: Piece): void => {
    if (s === Side.White) addLost(res.lostWhitePieces, p);
    else addLost(res.lostBlackPieces, p);
  };

  // Step 1: execute non-king-attacker move alone
  mid.set(firstMove.from, EMPTY_PIECE);
  if (fRFrom >= 0) {
    mid.set(fRFrom, EMPTY_PIECE);
    res.events |= firstSide === Side.White ? EventFlags.WhiteCastle : EventFlags.BlackCastle;
  }

  if (firstMove.flags & MoveFlags.EnPassant) {
    const capSq = firstSide === Side.White ? firstMove.to - 8 : firstMove.to + 8;
    const epEnemy = mid.at(capSq);
    if (epEnemy.side === secondSide && epEnemy.type === PieceType.Pawn) {
      mid.set(capSq, EMPTY_PIECE);
      addSideLost(secondSide, epEnemy);
      res.events |=
        firstSide === Side.White
          ? EventFlags.WhiteCapture | EventFlags.WhiteEnPassant
          : EventFlags.BlackCapture | EventFlags.BlackEnPassant;
      firstDidCap = true;
      if (capSq === secondMove.from) secondDestroyedInStep1 = true;
    }
  } else {
    const prev = mid.at(firstMove.to);
    if (!isEmptyPiece(prev)) {
      mid.set(firstMove.to, EMPTY_PIECE);
      if (prev.side === firstSide) {
        addSideLost(firstSide, prev);
        res.events |= firstSide === Side.White ? EventFlags.WhiteSelfCapture : EventFlags.BlackSelfCapture;
      } else {
        addSideLost(secondSide, prev);
        res.events |= firstSide === Side.White ? EventFlags.WhiteCapture : EventFlags.BlackCapture;
        firstDidCap = true;
        if (firstMove.to === secondMove.from) secondDestroyedInStep1 = true;
      }
    }
  }

  let placedFirst: Piece = firstPiece;
  if ((firstMove.flags & MoveFlags.Promotion) && firstMove.promotion !== PieceType.None) {
    placedFirst = { side: firstPiece.side, type: firstMove.promotion };
    res.events |= firstSide === Side.White ? EventFlags.WhitePromotion : EventFlags.BlackPromotion;
  }
  mid.set(firstDest, placedFirst);
  if (fRFrom >= 0) mid.set(fRTo, fRook);
  if (firstMove.flags & MoveFlags.DoublePush) {
    mid.epSquare[firstSide] = (firstMove.from + firstDest) >> 1;
  }
  updateCastleRightsForMove(state, mid, firstMove, firstDest, fRFrom);

  // Step 2: attempt delayed King attack on `mid`
  const atkOnMid = mid.at(secondMove.from);
  let canExecute = !secondDestroyedInStep1 && !isEmptyPiece(atkOnMid) && piecesEqual(atkOnMid, secondPiece);

  if (canExecute) {
    const destOnMid = mid.at(secondMove.to);
    if (
      !isEmptyPiece(destOnMid) &&
      destOnMid.side === secondSide &&
      !(rules.selfCaptureThreatened && mid.isPieceThreatened(secondMove.to, secondSide))
    ) {
      canExecute = false;
    }
  }
  if (
    canExecute &&
    (atkOnMid.type === PieceType.Bishop || atkOnMid.type === PieceType.Rook || atkOnMid.type === PieceType.Queen)
  ) {
    if (!isSliderPathClear(mid, secondMove.from, secondMove.to)) {
      canExecute = false;
    }
  }
  if (canExecute && atkOnMid.type === PieceType.Pawn && fileOf(secondMove.from) !== fileOf(secondMove.to)) {
    const targetMid = mid.at(secondMove.to);
    if (isEmptyPiece(targetMid) || targetMid.side !== firstSide) {
      canExecute = false;
    }
  }

  if (canExecute) {
    secondExecuted = true;
    mid.set(secondMove.from, EMPTY_PIECE);
    const victim = mid.at(secondMove.to);
    if (!isEmptyPiece(victim)) {
      mid.set(secondMove.to, EMPTY_PIECE);
      if (victim.side === secondSide) {
        addSideLost(secondSide, victim);
        res.events |= secondSide === Side.White ? EventFlags.WhiteSelfCapture : EventFlags.BlackSelfCapture;
      } else {
        addSideLost(firstSide, victim);
        res.events |= secondSide === Side.White ? EventFlags.WhiteCapture : EventFlags.BlackCapture;
        secondDidCap = true;
      }
    } else if (!isEmptyPiece(state.at(secondMove.to)) && state.at(secondMove.to).side === firstSide) {
      res.events |= firstSide === Side.White ? EventFlags.WhiteSwerved : EventFlags.BlackSwerved;
      res.swerveSq = secondMove.to;
      firstSwerved = true;
    }

    let placedSecond: Piece = atkOnMid;
    if ((secondMove.flags & MoveFlags.Promotion) && secondMove.promotion !== PieceType.None) {
      placedSecond = { side: atkOnMid.side, type: secondMove.promotion };
      res.events |= secondSide === Side.White ? EventFlags.WhitePromotion : EventFlags.BlackPromotion;
    }
    mid.set(secondDest, placedSecond);
    updateCastleRightsForMove(state, mid, secondMove, secondDest, -1);
  } else {
    res.events |= EventFlags.DelayedKingCancelled;
    res.collisionSq = secondDestroyedInStep1 ? secondMove.from : secondMove.to;
  }

  const anyPawn = firstPiece.type === PieceType.Pawn || (secondExecuted && secondPiece.type === PieceType.Pawn);
  const anyRemoved = res.lostWhitePieces.length > 0 || res.lostBlackPieces.length > 0;
  mid.halfmoveClock = anyPawn || anyRemoved ? 0 : state.halfmoveClock + 2;
  mid.updateHash();

  if (fastMode) {
    res.result = evaluateOutcomeFast(mid, rules);
    return { res, nextState: mid };
  }

  res.animTracks.push({
    piece: firstPiece,
    from: firstMove.from,
    to: firstDest,
    destroyed: false,
    promoted: (firstMove.flags & MoveFlags.Promotion) !== 0,
    promoType: firstMove.promotion,
    isCastleRook: false,
    didCapture: firstDidCap,
    targetSwerved: firstSwerved,
    bouncedHome: false,
    delayedSecond: false,
    collideSq: -1,
  });
  if (fRFrom >= 0) {
    res.animTracks.push({
      piece: fRook,
      from: fRFrom,
      to: fRTo,
      destroyed: false,
      promoted: false,
      promoType: PieceType.None,
      isCastleRook: true,
      didCapture: false,
      targetSwerved: false,
      bouncedHome: false,
      delayedSecond: false,
      collideSq: -1,
    });
  }
  res.animTracks.push({
    piece: secondPiece,
    from: secondMove.from,
    to: secondExecuted ? secondMove.to : secondMove.from,
    destroyed: secondDestroyedInStep1,
    promoted: secondExecuted && (secondMove.flags & MoveFlags.Promotion) !== 0,
    promoType: secondMove.promotion,
    isCastleRook: false,
    didCapture: secondDidCap,
    targetSwerved: false,
    bouncedHome: !secondExecuted && !secondDestroyedInStep1,
    delayedSecond: true,
    collideSq: secondDestroyedInStep1 ? secondMove.from : -1,
  });

  finalizeOutcomeAndNotation(state, mid, wMove, bMove, rules, positionCounts, res);
  return { res, nextState: mid };
}

function resolveRoundInternal(
  state: BoardState,
  wMove: Move,
  bMove: Move,
  rules: RuleConfig,
  positionCounts: Map<string, number> | undefined,
  fastMode: boolean,
): { res: RoundResolution; nextState: BoardState } {
  // Rule 8a: Delayed King-attack priority when strictly one side attacks the enemy King
  if (rules.delayedKingAttack) {
    const wKingSq = state.findKing(Side.White);
    const bKingSq = state.findKing(Side.Black);
    const wStrikesKing = bKingSq >= 0 && wMove.to === bKingSq;
    const bStrikesKing = wKingSq >= 0 && bMove.to === wKingSq;
    if (wStrikesKing !== bStrikesKing) {
      const firstSide = wStrikesKing ? Side.Black : Side.White;
      return resolveDelayedKingAttack(state, wMove, bMove, firstSide, rules, positionCounts, fastMode);
    }
  }

  const res = createEmptyResolution(state, wMove, bMove, fastMode);
  const wPiece = state.at(wMove.from);
  const bPiece = state.at(bMove.from);

  const wDest = moveLandingSquare(Side.White, wMove);
  const bDest = moveLandingSquare(Side.Black, bMove);

  const wRFrom = castleRookOrigin(state, Side.White, wMove.flags);
  const wRTo = castleRookDest(Side.White, wMove.flags);
  const wRook = wRFrom >= 0 ? state.at(wRFrom) : EMPTY_PIECE;

  const bRFrom = castleRookOrigin(state, Side.Black, bMove.flags);
  const bRTo = castleRookDest(Side.Black, bMove.flags);
  const bRook = bRFrom >= 0 ? state.at(bRFrom) : EMPTY_PIECE;

  if (wMove.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) res.events |= EventFlags.WhiteCastle;
  if (bMove.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) res.events |= EventFlags.BlackCastle;

  // 1. Vacate moving pieces at t = 0
  const next = state.clone();
  next.epSquare = [-1, -1];
  next.koBanSquare = [-1, -1];
  next.fullmoveNumber = state.fullmoveNumber + 1;
  next.set(wMove.from, EMPTY_PIECE);
  next.set(bMove.from, EMPTY_PIECE);
  if (wRFrom >= 0) next.set(wRFrom, EMPTY_PIECE);
  if (bRFrom >= 0) next.set(bRFrom, EMPTY_PIECE);

  let wAlive = true;
  let bAlive = true;
  let wStayHome = false;
  let bStayHome = false;
  let wRookAlive = wRFrom >= 0;
  let bRookAlive = bRFrom >= 0;
  let wDestroyedInCrash = false;
  let bDestroyedInCrash = false;
  let wRookDestroyed = false;
  let bRookDestroyed = false;
  let wCollideSq = -1;
  let bCollideSq = -1;
  let wRookCollideSq = -1;
  let bRookCollideSq = -1;
  let handledSwapAllowPass = false;
  let wDidCapture = false;
  let bDidCapture = false;
  let handledSelfCaptureClash = false;

  // 2. Rule A + 8b: direct swap vs collinear head-on
  const wIsCastle = wRFrom >= 0;
  const bIsCastle = bRFrom >= 0;
  const directSwap = !wIsCastle && !bIsCastle && wMove.from === bDest && bMove.from === wDest;
  const sameDest = wDest === bDest;
  const collinearHeadOn =
    !directSwap && !sameDest && areOppositeCollinearCrossing(wPiece, wMove.from, wDest, bPiece, bMove.from, bDest);

  if (directSwap) {
    if (rules.directSwap === DirectSwapRule.StayInPlace) {
      wStayHome = true;
      bStayHome = true;
      res.events |= EventFlags.SwapBounced;
      res.collisionSq = wDest;
      res.collisionSq2 = bDest;
      // Mandatory Ko-ban: neither side may capture the bounced square on the next round
      next.koBanSquare = [wDest, bDest];
    } else if (rules.directSwap === DirectSwapRule.SwapPlaces) {
      handledSwapAllowPass = true;
      res.events |= EventFlags.WhiteSwerved | EventFlags.BlackSwerved;
      res.swerveSq = wMove.from;
      res.swerveSq2 = bMove.from;
      // Mandatory Ko-ban: after swapping A <-> B, White is at B (bMove.from) and Black is at A (wMove.from);
      // neither side may capture the swapped opponent square on the next round.
      next.koBanSquare = [wMove.from, bMove.from];
    } else {
      wAlive = false;
      bAlive = false;
      wDestroyedInCrash = true;
      bDestroyedInCrash = true;
      res.events |= EventFlags.HeadOnCollision;
      res.collisionSq = wDest;
      res.collisionSq2 = bDest;
      wCollideSq = wDest;
      bCollideSq = bDest;
      addLost(res.lostWhitePieces, wPiece);
      addLost(res.lostBlackPieces, bPiece);
    }
  } else if (collinearHeadOn) {
    wAlive = false;
    bAlive = false;
    wDestroyedInCrash = true;
    bDestroyedInCrash = true;
    res.events |= EventFlags.HeadOnCollision;
    const midF = (fileOf(wMove.from) + fileOf(bMove.from)) >> 1;
    const midR = (rankOf(wMove.from) + rankOf(bMove.from)) >> 1;
    const midSq = makeSquare(midF, midR);
    res.collisionSq = midSq;
    wCollideSq = midSq;
    bCollideSq = midSq;
    addLost(res.lostWhitePieces, wPiece);
    addLost(res.lostBlackPieces, bPiece);
  }

  // 3. Rule B: same-destination collision (incl. Rule 8c stationary 3rd piece!)
  if (wAlive && bAlive && !wStayHome && !bStayHome && sameDest) {
    const wIsKing = wPiece.type === PieceType.King;
    const bIsKing = bPiece.type === PieceType.King;
    if (wIsKing && isForwardPawnPush(bPiece, bMove.from, bDest)) {
      bAlive = false;
      bDestroyedInCrash = true;
      bCollideSq = bDest;
      res.events |= EventFlags.WhiteCapture | EventFlags.KingCapturedPawn;
      addLost(res.lostBlackPieces, bPiece);
    } else if (bIsKing && isForwardPawnPush(wPiece, wMove.from, wDest)) {
      wAlive = false;
      wDestroyedInCrash = true;
      wCollideSq = wDest;
      res.events |= EventFlags.BlackCapture | EventFlags.KingCapturedPawn;
      addLost(res.lostWhitePieces, wPiece);
    } else {
      const stationaryOcc = state.at(wDest);
      const isStationary =
        !isEmptyPiece(stationaryOcc) &&
        wDest !== wMove.from &&
        wDest !== bMove.from &&
        wDest !== wRFrom &&
        wDest !== bRFrom;

      if (isStationary && rules.selfCaptureClash === SelfCaptureClashRule.SelfCapturerSurvives) {
        // Stationary target & enemy attacker die; friendly self-capturing attacker survives on `wDest`!
        next.set(wDest, EMPTY_PIECE);
        res.collisionSq = wDest;
        res.events |= EventFlags.SelfCaptureCounter;
        handledSelfCaptureClash = true;
        if (stationaryOcc.side === Side.White) {
          addLost(res.lostWhitePieces, stationaryOcc);
          addLost(res.lostBlackPieces, bPiece);
          res.events |= EventFlags.WhiteCapture | EventFlags.WhiteSelfCapture;
          wDidCapture = true;
          bAlive = false;
          bDestroyedInCrash = true;
          bCollideSq = bDest;
        } else {
          addLost(res.lostBlackPieces, stationaryOcc);
          addLost(res.lostWhitePieces, wPiece);
          res.events |= EventFlags.BlackCapture | EventFlags.BlackSelfCapture;
          bDidCapture = true;
          wAlive = false;
          wDestroyedInCrash = true;
          wCollideSq = wDest;
        }
      } else {
        if (isStationary) {
          next.set(wDest, EMPTY_PIECE);
          handledSelfCaptureClash = true;
          if (stationaryOcc.side === Side.White) {
            addLost(res.lostWhitePieces, stationaryOcc);
            res.events |= EventFlags.BlackCapture | EventFlags.WhiteSelfCapture;
          } else {
            addLost(res.lostBlackPieces, stationaryOcc);
            res.events |= EventFlags.WhiteCapture | EventFlags.BlackSelfCapture;
          }
        }
        wAlive = false;
        bAlive = false;
        wDestroyedInCrash = true;
        bDestroyedInCrash = true;
        wCollideSq = wDest;
        bCollideSq = bDest;
        res.collisionSq = wDest;
        res.events |= EventFlags.SameSquareCollision;
        addLost(res.lostWhitePieces, wPiece);
        addLost(res.lostBlackPieces, bPiece);
      }
    }
  }

  // 4. Castling rook collision sub-checks
  if (wRookAlive && bAlive && !bStayHome) {
    const swapWithRook = wRFrom === bDest && bMove.from === wRTo;
    const sameWithRook = wRTo === bDest;
    const headOnRook =
      !swapWithRook && !sameWithRook && areOppositeCollinearCrossing(wRook, wRFrom, wRTo, bPiece, bMove.from, bDest);
    if (swapWithRook || sameWithRook || headOnRook) {
      wRookAlive = false;
      bAlive = false;
      wRookDestroyed = true;
      bDestroyedInCrash = true;
      wRookCollideSq = wRTo;
      bCollideSq = bDest;
      if (res.collisionSq < 0) res.collisionSq = wRTo;
      else res.collisionSq2 = wRTo;
      res.events |=
        EventFlags.RookCollision | (sameWithRook ? EventFlags.SameSquareCollision : EventFlags.HeadOnCollision);
      addLost(res.lostWhitePieces, wRook);
      addLost(res.lostBlackPieces, bPiece);
    }
  }
  if (bRookAlive && wAlive && !wStayHome) {
    const swapWithRook = bRFrom === wDest && wMove.from === bRTo;
    const sameWithRook = bRTo === wDest;
    const headOnRook =
      !swapWithRook && !sameWithRook && areOppositeCollinearCrossing(bRook, bRFrom, bRTo, wPiece, wMove.from, wDest);
    if (swapWithRook || sameWithRook || headOnRook) {
      bRookAlive = false;
      wAlive = false;
      bRookDestroyed = true;
      wDestroyedInCrash = true;
      bRookCollideSq = bRTo;
      wCollideSq = wDest;
      if (res.collisionSq < 0) res.collisionSq = bRTo;
      else res.collisionSq2 = bRTo;
      res.events |=
        EventFlags.RookCollision | (sameWithRook ? EventFlags.SameSquareCollision : EventFlags.HeadOnCollision);
      addLost(res.lostBlackPieces, bRook);
      addLost(res.lostWhitePieces, wPiece);
    }
  }

  if (
    wAlive &&
    bAlive &&
    !wStayHome &&
    !bStayHome &&
    !handledSwapAllowPass &&
    isNonCollinearCrossing(wPiece, wMove.from, wDest, bPiece, bMove.from, bDest)
  ) {
    res.events |= EventFlags.PerpCrossing;
  }

  // 5. Rule C: swerve/dodge vs stationary capture vs 8c self-capture
  let wSwervedFlag = handledSwapAllowPass;
  let bSwervedFlag = handledSwapAllowPass;

  const recordSwerveSq = (sq: number): void => {
    if (res.swerveSq < 0) res.swerveSq = sq;
    else if (res.swerveSq2 < 0 && res.swerveSq !== sq) res.swerveSq2 = sq;
  };

  if (!wStayHome && !handledSwapAllowPass && !handledSelfCaptureClash && !wIsCastle) {
    if (wMove.flags & MoveFlags.EnPassant) {
      const capSq = wMove.to - 8;
      const epEnemy = state.at(capSq);
      if (epEnemy.side === Side.Black && epEnemy.type === PieceType.Pawn) {
        if (bMove.from === capSq && !bStayHome) {
          if (!bDestroyedInCrash) {
            res.events |= EventFlags.BlackSwerved;
            bSwervedFlag = true;
            recordSwerveSq(capSq);
          }
        } else if (wAlive) {
          next.set(capSq, EMPTY_PIECE);
          res.events |= EventFlags.WhiteCapture | EventFlags.WhiteEnPassant;
          wDidCapture = true;
          addLost(res.lostBlackPieces, epEnemy);
        }
      }
    } else {
      const prevAtWTo = state.at(wMove.to);
      if (!isEmptyPiece(prevAtWTo) && prevAtWTo.side === Side.Black) {
        const blackMovedIt = (bMove.from === wMove.to && !bStayHome) || bRFrom === wMove.to;
        if (blackMovedIt) {
          if (!bDestroyedInCrash && !(bRFrom === wMove.to && bRookDestroyed) && wAlive) {
            res.events |= EventFlags.BlackSwerved;
            bSwervedFlag = true;
            recordSwerveSq(wMove.to);
          }
        } else if (wAlive) {
          next.set(wMove.to, EMPTY_PIECE);
          res.events |= EventFlags.WhiteCapture;
          wDidCapture = true;
          addLost(res.lostBlackPieces, prevAtWTo);
        }
      } else if (!isEmptyPiece(prevAtWTo) && prevAtWTo.side === Side.White && wAlive && wMove.to !== wMove.from) {
        next.set(wMove.to, EMPTY_PIECE);
        res.events |= EventFlags.WhiteSelfCapture;
        wDidCapture = true;
        addLost(res.lostWhitePieces, prevAtWTo);
      }
    }
  }

  if (!bStayHome && !handledSwapAllowPass && !handledSelfCaptureClash && !bIsCastle) {
    if (bMove.flags & MoveFlags.EnPassant) {
      const capSq = bMove.to + 8;
      const epEnemy = state.at(capSq);
      if (epEnemy.side === Side.White && epEnemy.type === PieceType.Pawn) {
        if (wMove.from === capSq && !wStayHome) {
          if (!wDestroyedInCrash) {
            res.events |= EventFlags.WhiteSwerved;
            wSwervedFlag = true;
            recordSwerveSq(capSq);
          }
        } else if (bAlive) {
          next.set(capSq, EMPTY_PIECE);
          res.events |= EventFlags.BlackCapture | EventFlags.BlackEnPassant;
          bDidCapture = true;
          addLost(res.lostWhitePieces, epEnemy);
        }
      }
    } else {
      const prevAtBTo = state.at(bMove.to);
      if (!isEmptyPiece(prevAtBTo) && prevAtBTo.side === Side.White) {
        const whiteMovedIt = (wMove.from === bMove.to && !wStayHome) || wRFrom === bMove.to;
        if (whiteMovedIt) {
          if (!wDestroyedInCrash && !(wRFrom === bMove.to && wRookDestroyed) && bAlive) {
            res.events |= EventFlags.WhiteSwerved;
            wSwervedFlag = true;
            recordSwerveSq(bMove.to);
          }
        } else if (bAlive) {
          next.set(bMove.to, EMPTY_PIECE);
          res.events |= EventFlags.BlackCapture;
          bDidCapture = true;
          addLost(res.lostWhitePieces, prevAtBTo);
        }
      } else if (!isEmptyPiece(prevAtBTo) && prevAtBTo.side === Side.Black && bAlive && bMove.to !== bMove.from) {
        next.set(bMove.to, EMPTY_PIECE);
        res.events |= EventFlags.BlackSelfCapture;
        bDidCapture = true;
        addLost(res.lostBlackPieces, prevAtBTo);
      }
    }
  }

  // 6. Place surviving / bounced pieces
  if (wStayHome) {
    next.set(wMove.from, wPiece);
  } else if (wAlive) {
    let finalW = wPiece;
    if ((wMove.flags & MoveFlags.Promotion) && wMove.promotion !== PieceType.None) {
      finalW = { side: wPiece.side, type: wMove.promotion };
      res.events |= EventFlags.WhitePromotion;
    }
    next.set(wDest, finalW);
    if (wMove.flags & MoveFlags.DoublePush) {
      next.epSquare[Side.White] = (wMove.from + wDest) >> 1;
    }
  }
  if (wRookAlive) next.set(wRTo, wRook);

  if (bStayHome) {
    next.set(bMove.from, bPiece);
  } else if (bAlive) {
    let finalB = bPiece;
    if ((bMove.flags & MoveFlags.Promotion) && bMove.promotion !== PieceType.None) {
      finalB = { side: bPiece.side, type: bMove.promotion };
      res.events |= EventFlags.BlackPromotion;
    }
    next.set(bDest, finalB);
    if (bMove.flags & MoveFlags.DoublePush) {
      next.epSquare[Side.Black] = (bMove.from + bDest) >> 1;
    }
  }
  if (bRookAlive) next.set(bRTo, bRook);

  // 7. Castling rights (stationary rook destroyed in 8c clash clears rights normally; bounced pieces don't)
  const updateCastleSafe = (m: Move, mDest: number, rFrom: number, stayedHome: boolean): void => {
    if (stayedHome) return;
    updateCastleRightsForMove(state, next, m, mDest, rFrom);
  };
  updateCastleSafe(wMove, wDest, wRFrom, wStayHome);
  updateCastleSafe(bMove, bDest, bRFrom, bStayHome);

  // 8. Halfmove clock & hash
  const anyPawnProgress = (!wStayHome && wPiece.type === PieceType.Pawn) || (!bStayHome && bPiece.type === PieceType.Pawn);
  const anyRemoved = res.lostWhitePieces.length > 0 || res.lostBlackPieces.length > 0;
  next.halfmoveClock = anyPawnProgress || anyRemoved ? 0 : state.halfmoveClock + 2;
  next.updateHash();

  if (fastMode) {
    res.result = evaluateOutcomeFast(next, rules);
    return { res, nextState: next };
  }

  // 9. Animation tracks
  res.animTracks.push({
    piece: wPiece,
    from: wMove.from,
    to: wDest,
    destroyed: wDestroyedInCrash,
    promoted: wAlive && !wStayHome && (wMove.flags & MoveFlags.Promotion) !== 0,
    promoType: wMove.promotion,
    isCastleRook: false,
    didCapture: wDidCapture,
    targetSwerved: wSwervedFlag,
    bouncedHome: wStayHome,
    delayedSecond: false,
    collideSq: wCollideSq,
  });
  if (wRFrom >= 0) {
    res.animTracks.push({
      piece: wRook,
      from: wRFrom,
      to: wRTo,
      destroyed: wRookDestroyed,
      promoted: false,
      promoType: PieceType.None,
      isCastleRook: true,
      didCapture: false,
      targetSwerved: false,
      bouncedHome: false,
      delayedSecond: false,
      collideSq: wRookCollideSq,
    });
  }
  res.animTracks.push({
    piece: bPiece,
    from: bMove.from,
    to: bDest,
    destroyed: bDestroyedInCrash,
    promoted: bAlive && !bStayHome && (bMove.flags & MoveFlags.Promotion) !== 0,
    promoType: bMove.promotion,
    isCastleRook: false,
    didCapture: bDidCapture,
    targetSwerved: bSwervedFlag,
    bouncedHome: bStayHome,
    delayedSecond: false,
    collideSq: bCollideSq,
  });
  if (bRFrom >= 0) {
    res.animTracks.push({
      piece: bRook,
      from: bRFrom,
      to: bRTo,
      destroyed: bRookDestroyed,
      promoted: false,
      promoType: PieceType.None,
      isCastleRook: true,
      didCapture: false,
      targetSwerved: false,
      bouncedHome: false,
      delayedSecond: false,
      collideSq: bRookCollideSq,
    });
  }

  finalizeOutcomeAndNotation(state, next, wMove, bMove, rules, positionCounts, res);
  return { res, nextState: next };
}

export function resolveRound(
  state: BoardState,
  rawWhiteMove: Pick<Move, 'from' | 'to' | 'promotion'>,
  rawBlackMove: Pick<Move, 'from' | 'to' | 'promotion'>,
  rules: RuleConfig = defaultRuleConfig(),
  positionCounts?: Map<string, number>,
): { res: RoundResolution; nextState: BoardState } {
  const wMove = validateMove(state, Side.White, rawWhiteMove, rules);
  const bMove = validateMove(state, Side.Black, rawBlackMove, rules);
  if (!wMove || !bMove) {
    throw new Error('Attempted to resolve round with an illegal move');
  }
  return resolveRoundInternal(state, wMove, bMove, rules, positionCounts, false);
}

/**
 * Zero-overhead simultaneous round resolver for bot search.
 * Caller must pass pre-validated legal Move objects (with flags) from generateLegalMoves.
 * Shares the exact same rules/collision/8a/8b+Ko/8c logic as resolveRound.
 */
export function resolveRoundFast(
  state: BoardState,
  wMove: Move,
  bMove: Move,
  rules: RuleConfig = defaultRuleConfig(),
): { nextState: BoardState; result: GameResult } {
  const { res, nextState } = resolveRoundInternal(state, wMove, bMove, rules, undefined, true);
  return { nextState, result: res.result };
}

export { formatGameResultDetailRu, formatGameResultRu };
