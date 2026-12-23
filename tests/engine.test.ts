import { describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  BoardState,
  CastleRights,
  DirectSwapRule,
  EventFlags,
  GameResult,
  GameSession,
  MoveFlags,
  PieceType,
  type RuleConfig,
  SelfCaptureClashRule,
  Side,
  chess960BackRank,
  chess960Fen,
  defaultRuleConfig,
  generateLegalMoves,
  resolveRound,
  resolveRoundFast,
  squareFromString,
  squareToString,
  validateMove,
} from '@syncchess/core';
import {
  BOT_DIFFICULTIES,
  computeBotMove,
  evaluateBoard,
  solveMatrixNash,
} from '@syncchess/engine';
import {
  LocalIntegratedTransport,
  type ServerPacket,
  parseServerPacket,
  serializePacket,
} from '@syncchess/proto';
import { startDedicatedServer } from '../apps/server';

function mk(from: string, to: string, promo: PieceType = PieceType.None) {
  return { from: squareFromString(from), to: squareFromString(to), promotion: promo };
}

describe('SyncChess pure TS core engine', () => {
  it('1. Initial legal move counts (20 W, 20 B)', () => {
    const b = BoardState.initial();
    expect(generateLegalMoves(b, Side.White)).toHaveLength(20);
    expect(generateLegalMoves(b, Side.Black)).toHaveLength(20);
  });

  it('2. Simultaneous opening 1. e4 | e5 with dual en passant cleared next round', () => {
    const s = new GameSession();
    const r1 = s.commitRound(mk('e2', 'e4'), mk('e7', 'e5'));
    expect(r1).not.toBeNull();
    expect(s.board.at(squareFromString('e4'))).toEqual({ side: Side.White, type: PieceType.Pawn });
    expect(s.board.at(squareFromString('e5'))).toEqual({ side: Side.Black, type: PieceType.Pawn });
    expect(s.board.epSquare[Side.White]).toBe(squareFromString('e3'));
    expect(s.board.epSquare[Side.Black]).toBe(squareFromString('e6'));

    const r2 = s.commitRound(mk('g1', 'f3'), mk('b8', 'c6'));
    expect(r2).not.toBeNull();
    expect(s.board.epSquare).toEqual([-1, -1]);
  });

  it('3. Same-square collision (Nc2-d4 vs Ne6-d4 mutual destruction)', () => {
    const b = BoardState.fromFen('4k3/8/4n3/8/8/8/2N5/4K3 w - - 0 1');
    const { res, nextState } = resolveRound(b, mk('c2', 'd4'), mk('e6', 'd4'));
    expect(res.events & EventFlags.SameSquareCollision).toBeTruthy();
    expect(nextState.at(squareFromString('d4')).type).toBe(PieceType.None);
    expect(res.lostWhitePieces).toHaveLength(1);
    expect(res.lostBlackPieces).toHaveLength(1);
  });

  it('4. Direct swap mutual destruction (e4xd5 vs d5xe4)', () => {
    const b = BoardState.fromFen('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    const { res, nextState } = resolveRound(b, mk('e4', 'd5'), mk('d5', 'e4'));
    expect(res.events & EventFlags.HeadOnCollision).toBeTruthy();
    expect(nextState.at(squareFromString('d5')).type).toBe(PieceType.None);
    expect(nextState.at(squareFromString('e4')).type).toBe(PieceType.None);
  });

  it('5. Collinear head-on slider collision (Ra1-a4 vs Ra4-a2)', () => {
    const b = BoardState.fromFen('4k3/8/8/8/r7/8/8/R3K3 w - - 0 1');
    const { res, nextState } = resolveRound(b, mk('a1', 'a4'), mk('a4', 'a2'));
    expect(res.events & EventFlags.HeadOnCollision).toBeTruthy();
    expect(nextState.at(squareFromString('a4')).type).toBe(PieceType.None);
    expect(nextState.at(squareFromString('a2')).type).toBe(PieceType.None);
  });

  it('6. Collinear same-direction chase -> Black swerves', () => {
    const b = BoardState.fromFen('4k3/8/8/8/r7/8/8/R3K3 w - - 0 1');
    const { res, nextState } = resolveRound(b, mk('a1', 'a4'), mk('a4', 'a6'));
    expect(res.events & EventFlags.BlackSwerved).toBeTruthy();
    expect(nextState.at(squareFromString('a4'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(nextState.at(squareFromString('a6'))).toEqual({ side: Side.Black, type: PieceType.Rook });
  });

  it('7. Perpendicular slider crossing and knight leap survive', () => {
    const b1 = BoardState.fromFen('4k3/8/8/8/7r/8/8/B3K3 w - - 0 1');
    const r1 = resolveRound(b1, mk('a1', 'h8'), mk('h4', 'a4'));
    expect(r1.res.events & EventFlags.PerpCrossing).toBeTruthy();
    expect(r1.nextState.at(squareFromString('h8'))).toEqual({ side: Side.White, type: PieceType.Bishop });
    expect(r1.nextState.at(squareFromString('a4'))).toEqual({ side: Side.Black, type: PieceType.Rook });

    const b2 = BoardState.fromFen('4k3/8/8/8/7r/8/6N1/4K3 w - - 0 1');
    const r2 = resolveRound(b2, mk('g2', 'f4'), mk('h4', 'a4'));
    expect(r2.res.events & EventFlags.SameSquareCollision).toBe(0);
    expect(r2.nextState.at(squareFromString('f4'))).toEqual({ side: Side.White, type: PieceType.Knight });
    expect(r2.nextState.at(squareFromString('a4'))).toEqual({ side: Side.Black, type: PieceType.Rook });
  });

  it('8. Swerve dodge vs stationary capture', () => {
    const b = BoardState.fromFen('4k3/8/8/3q4/8/8/8/3QK3 w - - 0 1');
    const dodge = resolveRound(b, mk('d1', 'd5'), mk('d5', 'h5'));
    expect(dodge.res.events & EventFlags.BlackSwerved).toBeTruthy();
    expect(dodge.nextState.at(squareFromString('d5'))).toEqual({ side: Side.White, type: PieceType.Queen });
    expect(dodge.nextState.at(squareFromString('h5'))).toEqual({ side: Side.Black, type: PieceType.Queen });

    const cap = resolveRound(b, mk('d1', 'd5'), mk('e8', 'f8'));
    expect(cap.res.events & EventFlags.WhiteCapture).toBeTruthy();
    expect(cap.res.lostBlackPieces).toHaveLength(1);
  });

  it('9. King captures forward-pushing pawn on same destination', () => {
    const b = BoardState.fromFen('4k3/8/4p3/8/4K3/8/8/8 w - - 0 1');
    const { res, nextState } = resolveRound(b, mk('e4', 'e5'), mk('e6', 'e5'));
    expect(res.events & EventFlags.KingCapturedPawn).toBeTruthy();
    expect(nextState.at(squareFromString('e5'))).toEqual({ side: Side.White, type: PieceType.King });
    expect(res.lostBlackPieces).toHaveLength(1);
    expect(res.lostWhitePieces).toHaveLength(0);
  });

  it('10. Dual simultaneous en passant captures and swerve', () => {
    const bSim = BoardState.fromFen('4k3/3p4/8/4P3/3p4/8/4P3/4K3 w - - 0 1');
    const step1 = resolveRound(bSim, mk('e2', 'e4'), mk('d7', 'd5'));
    expect(step1.nextState.epSquare[Side.White]).toBe(squareFromString('e3'));
    expect(step1.nextState.epSquare[Side.Black]).toBe(squareFromString('d6'));

    const step2 = resolveRound(step1.nextState, mk('e5', 'd6'), mk('d4', 'e3'));
    expect(step2.res.events & EventFlags.WhiteEnPassant).toBeTruthy();
    expect(step2.res.events & EventFlags.BlackEnPassant).toBeTruthy();
    expect(step2.nextState.at(squareFromString('d5')).type).toBe(PieceType.None);
    expect(step2.nextState.at(squareFromString('e4')).type).toBe(PieceType.None);

    const bSwerve = BoardState.fromFen('4k3/3p4/8/4P3/8/8/4P3/4K3 w - - 0 1');
    const sStep1 = resolveRound(bSwerve, mk('e2', 'e4'), mk('d7', 'd5'));
    const swerve = resolveRound(sStep1.nextState, mk('e5', 'd6'), mk('d5', 'd4'));
    expect(swerve.res.events & EventFlags.BlackSwerved).toBeTruthy();
  });

  it('11. Simultaneous promotion & promotion collision', () => {
    const b = BoardState.fromFen('4k3/P7/8/8/8/8/7p/4K3 w - - 0 1');
    const p1 = resolveRound(b, mk('a7', 'a8', PieceType.Queen), mk('h2', 'h1', PieceType.Knight));
    expect(p1.nextState.at(squareFromString('a8'))).toEqual({ side: Side.White, type: PieceType.Queen });
    expect(p1.nextState.at(squareFromString('h1'))).toEqual({ side: Side.Black, type: PieceType.Knight });

    const bCol = BoardState.fromFen('2r1k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const p2 = resolveRound(bCol, mk('a7', 'a8', PieceType.Queen), mk('c8', 'a8'));
    expect(p2.res.events & EventFlags.SameSquareCollision).toBeTruthy();
    expect(p2.nextState.at(squareFromString('a8')).type).toBe(PieceType.None);
  });

  it('12. Simultaneous castling & transit check rejection', () => {
    const b = BoardState.fromFen('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    const c1 = resolveRound(b, mk('e1', 'g1'), mk('e8', 'c8'));
    expect(c1.nextState.at(squareFromString('g1'))).toEqual({ side: Side.White, type: PieceType.King });
    expect(c1.nextState.at(squareFromString('f1'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(c1.nextState.at(squareFromString('c8'))).toEqual({ side: Side.Black, type: PieceType.King });
    expect(c1.nextState.at(squareFromString('d8'))).toEqual({ side: Side.Black, type: PieceType.Rook });

    const bAtk = BoardState.fromFen('4kr2/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(validateMove(bAtk, Side.White, mk('e1', 'g1'))).toBeNull();
  });

  it('13. Single checkmate, mutual checkmate, stalemate, insufficient material, threefold', () => {
    const bMate = BoardState.fromFen('6k1/5ppp/8/3r4/8/8/5P1P/4R1K1 w - - 0 1');
    const rMate = resolveRound(bMate, mk('e1', 'e8'), mk('d5', 'd1'));
    expect(rMate.res.result).toBe(GameResult.WhiteWinsCheckmate);

    // Genuine legal mutual checkmate: Qh6-g7# (guarded by Pf6) & Qh3-g2# (guarded by Pf3)
    const bMut = BoardState.fromFen('6k1/5p1p/5P1Q/6p1/6P1/5p1q/5P2/6K1 w - - 0 1');
    const rMut = resolveRound(bMut, mk('h6', 'g7'), mk('h3', 'g2'));
    expect(rMut.res.result).toBe(GameResult.DrawMutualCheckmate);

    const bStale = BoardState.fromFen('7k/5K2/8/8/p7/8/P5Q1/8 w - - 0 1');
    const rStale = resolveRound(bStale, mk('g2', 'g6'), mk('a4', 'a3'));
    expect(rStale.res.result).toBe(GameResult.DrawStalemate);

    const bInsuff = BoardState.fromFen('4k3/8/8/8/8/8/3q4/3NK3 w - - 0 1');
    const rInsuff = resolveRound(bInsuff, mk('e1', 'd2'), mk('e8', 'f8'));
    expect(rInsuff.res.result).toBe(GameResult.DrawInsufficientMaterial);

    const s = new GameSession(BoardState.fromFen('4k3/7r/8/8/8/8/8/R3K3 w - - 0 1'));
    s.commitRound(mk('a1', 'a2'), mk('h7', 'h6'));
    s.commitRound(mk('a2', 'a1'), mk('h6', 'h7'));
    s.commitRound(mk('a1', 'a2'), mk('h7', 'h6'));
    const r4 = s.commitRound(mk('a2', 'a1'), mk('h6', 'h7'));
    expect(r4?.result).toBe(GameResult.DrawThreefoldRepetition);
  });

  it('14. Rule 8a delayed king attack cancellations and mutual strike', () => {
    const rules: RuleConfig = { ...defaultRuleConfig(), delayedKingAttack: true };

    const b1 = BoardState.fromFen('4k3/8/5n2/7Q/8/8/P7/K7 w - - 0 1');
    const r1 = resolveRound(b1, mk('h5', 'e8'), mk('f6', 'h5'), rules);
    expect(r1.res.events & EventFlags.DelayedKingCancelled).toBeTruthy();
    expect(r1.res.result).toBe(GameResult.Ongoing);
    expect(r1.nextState.at(squareFromString('e8'))).toEqual({ side: Side.Black, type: PieceType.King });
    expect(r1.nextState.at(squareFromString('h5'))).toEqual({ side: Side.Black, type: PieceType.Knight });

    const b2 = BoardState.fromFen('4k3/8/6n1/8/4R3/8/8/K7 w - - 0 1');
    const r2 = resolveRound(b2, mk('e4', 'e8'), mk('g6', 'e7'), rules);
    expect(r2.res.events & EventFlags.DelayedKingCancelled).toBeTruthy();
    expect(r2.nextState.at(squareFromString('e4'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(r2.nextState.at(squareFromString('e7'))).toEqual({ side: Side.Black, type: PieceType.Knight });

    const b3 = BoardState.fromFen('4k3/3P4/8/8/8/8/8/K7 w - - 0 1');
    const r3 = resolveRound(b3, mk('d7', 'e8', PieceType.Queen), mk('e8', 'f8'), rules);
    expect(r3.res.events & EventFlags.DelayedKingCancelled).toBeTruthy();
    expect(r3.nextState.at(squareFromString('d7'))).toEqual({ side: Side.White, type: PieceType.Pawn });
    expect(r3.nextState.at(squareFromString('f8'))).toEqual({ side: Side.Black, type: PieceType.King });

    // In strict legal validation, leaving own King in check while capturing opponent's King is rejected
    const b4 = BoardState.fromFen('4k2R/8/8/8/8/8/8/r3K3 w - - 0 1');
    expect(validateMove(b4, Side.White, mk('h8', 'e8'), rules)).toBeNull();
    expect(validateMove(b4, Side.Black, mk('a1', 'e1'), rules)).toBeNull();
  });

  it('15. Rule 8b direct swap StayInPlace and SwapPlaces', () => {
    const stay: RuleConfig = { ...defaultRuleConfig(), directSwap: DirectSwapRule.StayInPlace };
    const swap: RuleConfig = { ...defaultRuleConfig(), directSwap: DirectSwapRule.SwapPlaces };

    const b = BoardState.fromFen('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    const rStay = resolveRound(b, mk('e4', 'd5'), mk('d5', 'e4'), stay);
    expect(rStay.res.events & EventFlags.SwapBounced).toBeTruthy();
    expect(rStay.nextState.at(squareFromString('e4'))).toEqual({ side: Side.White, type: PieceType.Pawn });
    expect(rStay.nextState.at(squareFromString('d5'))).toEqual({ side: Side.Black, type: PieceType.Pawn });

    const bPromo = BoardState.fromFen('1b2k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    const rSwap = resolveRound(bPromo, mk('a7', 'b8', PieceType.Queen), mk('b8', 'a7'), swap);
    expect(rSwap.nextState.at(squareFromString('b8'))).toEqual({ side: Side.White, type: PieceType.Queen });
    expect(rSwap.nextState.at(squareFromString('a7'))).toEqual({ side: Side.Black, type: PieceType.Bishop });

    const rNoPromo = resolveRound(bPromo, mk('a7', 'b8', PieceType.Queen), mk('b8', 'a7'), stay);
    expect(rNoPromo.nextState.at(squareFromString('a7'))).toEqual({ side: Side.White, type: PieceType.Pawn });
    expect(rNoPromo.nextState.at(squareFromString('b8'))).toEqual({ side: Side.Black, type: PieceType.Bishop });
  });

  it('15b. Rule 8b mandatory bounce Ko-ban: forbids recapturing bounced square for 1 round (FEN & Zobrist)', () => {
    const stayKo: RuleConfig = {
      ...defaultRuleConfig(),
      directSwap: DirectSwapRule.StayInPlace,
    };

    // White pawn e4 & Knight c3 both attack d5; Black pawn d5 attacks e4
    const b = BoardState.fromFen('4k3/8/8/3p4/4P3/2N5/8/4K3 w - - 0 1');
    const rBounce = resolveRound(b, mk('e4', 'd5'), mk('d5', 'e4'), stayKo);
    expect(rBounce.res.events & EventFlags.SwapBounced).toBeTruthy();
    expect(rBounce.nextState.koBanSquare).toEqual([squareFromString('d5'), squareFromString('e4')]);
    expect(rBounce.nextState.hash).not.toBe(b.hash);

    // FEN round-trip preserves ko:d5,e4
    const fen = rBounce.nextState.toFen();
    expect(fen).toContain('ko:d5,e4');
    const restored = BoardState.fromFen(fen);
    expect(restored.koBanSquare).toEqual([squareFromString('d5'), squareFromString('e4')]);
    expect(restored.hash).toBe(rBounce.nextState.hash);

    // On Round N+1 neither White pawn e4 nor White knight c3 can capture d5, and Black cannot capture e4
    expect(validateMove(rBounce.nextState, Side.White, mk('e4', 'd5'), stayKo)).toBeNull();
    expect(validateMove(rBounce.nextState, Side.White, mk('c3', 'd5'), stayKo)).toBeNull();
    expect(validateMove(rBounce.nextState, Side.Black, mk('d5', 'e4'), stayKo)).toBeNull();
    // Moving elsewhere remains legal!
    expect(validateMove(rBounce.nextState, Side.White, mk('e4', 'e5'), stayKo)).not.toBeNull();

    // After a different round, Ko-ban expires and recapture is legal again
    const rNext = resolveRound(rBounce.nextState, mk('c3', 'b1'), mk('e8', 'f8'), stayKo);
    expect(rNext.nextState.koBanSquare).toEqual([-1, -1]);
    expect(validateMove(rNext.nextState, Side.White, mk('e4', 'd5'), stayKo)).not.toBeNull();
  });

  it('15c. Rule 8b mandatory swap Ko-ban: forbids recapturing swapped square for 1 round (FEN & Zobrist)', () => {
    const swapKo: RuleConfig = {
      ...defaultRuleConfig(),
      directSwap: DirectSwapRule.SwapPlaces,
    };

    // White rook d4 swaps with Black rook d5; White knight c3 can also attack d4 after the swap
    const b = BoardState.fromFen('4k3/8/8/3r4/3R4/2N5/8/4K3 w - - 0 1');
    const rSwap = resolveRound(b, mk('d4', 'd5'), mk('d5', 'd4'), swapKo);
    expect(rSwap.nextState.at(squareFromString('d5'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(rSwap.nextState.at(squareFromString('d4'))).toEqual({ side: Side.Black, type: PieceType.Rook });
    // After swap, White cannot capture d4 (where Black landed) and Black cannot capture d5 (where White landed)
    expect(rSwap.nextState.koBanSquare).toEqual([squareFromString('d4'), squareFromString('d5')]);
    expect(rSwap.nextState.hash).not.toBe(b.hash);

    const fen = rSwap.nextState.toFen();
    expect(fen).toContain('ko:d4,d5');
    const restored = BoardState.fromFen(fen);
    expect(restored.koBanSquare).toEqual([squareFromString('d4'), squareFromString('d5')]);
    expect(restored.hash).toBe(rSwap.nextState.hash);

    // Recapturing the swapped square is illegal for either side (by rook or another piece)
    expect(validateMove(rSwap.nextState, Side.White, mk('d5', 'd4'), swapKo)).toBeNull();
    expect(validateMove(rSwap.nextState, Side.White, mk('c3', 'd4'), swapKo)).toBeNull();
    expect(validateMove(rSwap.nextState, Side.Black, mk('d4', 'd5'), swapKo)).toBeNull();
    // Moving elsewhere remains legal
    expect(validateMove(rSwap.nextState, Side.White, mk('d5', 'e5'), swapKo)).not.toBeNull();

    // After 1 round of other moves, Ko-ban clears and capture is legal again
    const rNext = resolveRound(rSwap.nextState, mk('c3', 'b1'), mk('e8', 'f8'), swapKo);
    expect(rNext.nextState.koBanSquare).toEqual([-1, -1]);
    expect(validateMove(rNext.nextState, Side.White, mk('d5', 'd4'), swapKo)).not.toBeNull();
    expect(validateMove(rNext.nextState, Side.Black, mk('d4', 'd5'), swapKo)).not.toBeNull();
  });

  it('16. Rule 8c self-capture: DestroyAllThree vs SelfCapturerSurvives', () => {
    const r3Cfg: RuleConfig = {
      ...defaultRuleConfig(),
      selfCaptureThreatened: true,
      selfCaptureClash: SelfCaptureClashRule.DestroyAllThree,
    };
    const r2Cfg: RuleConfig = {
      ...defaultRuleConfig(),
      selfCaptureThreatened: true,
      selfCaptureClash: SelfCaptureClashRule.SelfCapturerSurvives,
    };

    const b = BoardState.fromFen('3qk3/8/8/8/3P4/2P1P3/8/4K3 w - - 0 1');
    const selfCap = validateMove(b, Side.White, mk('c3', 'd4'), r3Cfg);
    expect(selfCap).not.toBeNull();
    expect(selfCap!.flags & MoveFlags.SelfCapture).toBeTruthy();

    const bSafe = BoardState.fromFen('4k3/8/8/8/3P4/2P5/8/4K3 w - - 0 1');
    expect(validateMove(bSafe, Side.White, mk('c3', 'd4'), r3Cfg)).toBeNull();

    const bKing = BoardState.fromFen('3qk3/8/8/8/3K4/3R4/8/8 w - - 0 1');
    expect(validateMove(bKing, Side.White, mk('d3', 'd4'), r3Cfg)).toBeNull();

    const col3 = resolveRound(b, mk('c3', 'd4'), mk('d8', 'd4'), r3Cfg);
    expect(col3.res.events & EventFlags.SameSquareCollision).toBeTruthy();
    expect(col3.nextState.at(squareFromString('d4')).type).toBe(PieceType.None);
    expect(col3.res.lostWhitePieces).toHaveLength(2);
    expect(col3.res.lostBlackPieces).toHaveLength(1);

    const bQueen = BoardState.fromFen('4k3/8/8/4p3/3P4/8/8/3QK3 w - - 0 1');
    const col2 = resolveRound(bQueen, mk('d1', 'd4'), mk('e5', 'd4'), r2Cfg);
    expect(col2.res.events & EventFlags.SelfCaptureCounter).toBeTruthy();
    expect(col2.res.events & EventFlags.WhiteSelfCapture).toBeTruthy();
    expect(col2.nextState.at(squareFromString('d4'))).toEqual({ side: Side.White, type: PieceType.Queen });
    expect(col2.res.lostWhitePieces).toEqual([{ side: Side.White, type: PieceType.Pawn }]);
    expect(col2.res.lostBlackPieces).toEqual([{ side: Side.Black, type: PieceType.Pawn }]);

    const bRook = BoardState.fromFen('4k2r/8/8/8/8/8/5N2/4K2R w Kk - 0 1');
    const rookClash = resolveRound(bRook, mk('f2', 'h1'), mk('h8', 'h1'), r2Cfg);
    expect(rookClash.res.events & EventFlags.SelfCaptureCounter).toBeTruthy();
    expect(rookClash.nextState.at(squareFromString('h1'))).toEqual({ side: Side.White, type: PieceType.Knight });
    expect(rookClash.nextState.castlingRights & CastleRights.WK).toBe(0);
    expect(rookClash.nextState.castlingRights & CastleRights.BK).toBe(0);
    expect(rookClash.res.lostWhitePieces).toHaveLength(1);
    expect(rookClash.res.lostBlackPieces).toHaveLength(1);

    const bPromo = BoardState.fromFen('1N1r1k2/P7/8/8/8/8/8/4K3 w - - 0 1');
    const promoClash = resolveRound(bPromo, mk('a7', 'b8', PieceType.Queen), mk('d8', 'b8'), r2Cfg);
    expect(promoClash.res.events & EventFlags.SelfCaptureCounter).toBeTruthy();
    expect(promoClash.res.events & EventFlags.WhitePromotion).toBeTruthy();
    expect(promoClash.nextState.at(squareFromString('b8'))).toEqual({ side: Side.White, type: PieceType.Queen });
    expect(promoClash.res.lostWhitePieces).toHaveLength(1);
    expect(promoClash.res.lostBlackPieces).toHaveLength(1);
  });

  it('17. Proto serialization & LocalIntegratedTransport secret staging', async () => {
    const t = new LocalIntegratedTransport();
    const seen: string[] = [];
    t.onPacket((p) => {
      const roundTripped = parseServerPacket(serializePacket(p));
      expect(roundTripped).not.toBeNull();
      seen.push(p.type);
    });
    await t.connect({
      roomId: 'local-test',
      sidePreference: 'auto',
      rules: defaultRuleConfig(),
      timeControlSec: 180,
      incrementSec: 2,
    });
    t.submitMove(Side.White, mk('e2', 'e4'));
    expect(seen).toContain('opponent_locked');
    expect(seen).not.toContain('round_resolved');
    t.submitMove(Side.Black, mk('e7', 'e5'));
    expect(seen).toContain('round_resolved');
    expect(t.session.history).toHaveLength(1);
    expect(t.session.undoRound()).toBe(true);
    expect(t.session.history).toHaveLength(0);
    expect(t.session.redoRound()).not.toBeNull();
    expect(t.session.history).toHaveLength(1);
  });

  it('18. Dedicated WebSocket server keeps White move secret until Black submits', async () => {
    const srv = startDedicatedServer('127.0.0.1', 0);
    await new Promise<void>((resolve) => srv.wss.once('listening', () => resolve()));
    const addr = srv.wss.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    const url = `ws://127.0.0.1:${addr.port}`;

    const wPkts: ServerPacket[] = [];
    const bPkts: ServerPacket[] = [];
    const openWs = (sink: ServerPacket[]) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (d) => {
          const p = parseServerPacket(d.toString('utf8'));
          if (p) sink.push(p);
        });
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const waitFor = (sink: ServerPacket[], pred: (p: ServerPacket) => boolean) =>
      new Promise<ServerPacket>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const found = sink.find(pred);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > 3000) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for WS packet'));
          }
        }, 15);
      });

    const wWs = await openWs(wPkts);
    const bWs = await openWs(bPkts);
    try {
      wWs.send(
        serializePacket({
          type: 'join_room',
          roomId: 'room-42',
          sidePreference: 'white',
          rules: defaultRuleConfig(),
          timeControlSec: 180,
          incrementSec: 2,
        }),
      );
      bWs.send(
        serializePacket({
          type: 'join_room',
          roomId: 'room-42',
          sidePreference: 'black',
          rules: defaultRuleConfig(),
          timeControlSec: 180,
          incrementSec: 2,
        }),
      );
      await Promise.all([
        waitFor(wPkts, (p) => p.type === 'room_joined'),
        waitFor(bPkts, (p) => p.type === 'room_joined'),
      ]);

      wWs.send(serializePacket({ type: 'submit_move', move: mk('e2', 'e4') }));
      const locked = await waitFor(bPkts, (p) => p.type === 'opponent_locked');
      expect(locked).toEqual({ type: 'opponent_locked', side: Side.White });
      expect(JSON.stringify(bPkts)).not.toContain('e4');

      bWs.send(serializePacket({ type: 'submit_move', move: mk('e7', 'e5') }));
      const [wRes, bRes] = await Promise.all([
        waitFor(wPkts, (p) => p.type === 'round_resolved'),
        waitFor(bPkts, (p) => p.type === 'round_resolved'),
      ]);
      expect(wRes.type).toBe('round_resolved');
      expect(bRes.type).toBe('round_resolved');
      if (wRes.type === 'round_resolved' && bRes.type === 'round_resolved') {
        expect(wRes.resolution.nextFen).toBe(bRes.resolution.nextFen);
        expect(wRes.resolution.whiteSan).toBe('e4');
        expect(wRes.resolution.blackSan).toBe('e5');
      }
    } finally {
      wWs.close();
      bWs.close();
      await srv.close();
    }
  });

  it('19. Dedicated server quick_match pairs matching players and private rooms work by code', async () => {
    const srv = startDedicatedServer('127.0.0.1', 0);
    await new Promise<void>((resolve) => srv.wss.once('listening', () => resolve()));
    const addr = srv.wss.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    const url = `ws://127.0.0.1:${addr.port}`;

    const openWs = (sink: ServerPacket[]) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (d) => {
          const p = parseServerPacket(d.toString('utf8'));
          if (p) sink.push(p);
        });
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const waitFor = <T extends ServerPacket>(sink: ServerPacket[], pred: (p: ServerPacket) => p is T) =>
      new Promise<T>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const found = sink.find(pred);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > 3000) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for WS packet'));
          }
        }, 15);
      });

    const p1: ServerPacket[] = [];
    const p2: ServerPacket[] = [];
    const p3: ServerPacket[] = [];
    const p4: ServerPacket[] = [];
    const ws1 = await openWs(p1);
    const ws2 = await openWs(p2);
    const ws3 = await openWs(p3);
    const ws4 = await openWs(p4);
    try {
      const rules = defaultRuleConfig();
      // Quick match pairs ws1 & ws2 into same room
      ws1.send(serializePacket({ type: 'quick_match', sidePreference: 'auto', rules, timeControlSec: 180, incrementSec: 2 }));
      const j1 = await waitFor(p1, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');
      ws2.send(serializePacket({ type: 'quick_match', sidePreference: 'auto', rules, timeControlSec: 180, incrementSec: 2 }));
      const j2 = await waitFor(p2, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');
      expect(j2.roomId).toBe(j1.roomId);
      expect(j2.playersConnected).toBe(2);

      // Private friend room connects by 6-char code
      ws3.send(serializePacket({ type: 'create_challenge', isPrivate: true, sidePreference: 'white', rules, timeControlSec: 0, incrementSec: 0 }));
      const created = await waitFor(p3, (p): p is Extract<ServerPacket, { type: 'challenge_created' }> => p.type === 'challenge_created');
      expect(created.isPrivate).toBe(true);
      expect(created.roomId).toHaveLength(6);

      ws4.send(serializePacket({ type: 'accept_challenge', roomId: created.roomId.toLowerCase() }));
      const j4 = await waitFor(p4, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');
      expect(j4.roomId).toBe(created.roomId);
      expect(j4.playersConnected).toBe(2);
    } finally {
      ws1.close();
      ws2.close();
      ws3.close();
      ws4.close();
      await srv.close();
    }
  });

  it('20. Dedicated server cancel_move honors allowCancelPending rule', async () => {
    const srv = startDedicatedServer('127.0.0.1', 0);
    await new Promise<void>((resolve) => srv.wss.once('listening', () => resolve()));
    const addr = srv.wss.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    const url = `ws://127.0.0.1:${addr.port}`;

    const openWs = (sink: ServerPacket[]) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (d) => {
          const p = parseServerPacket(d.toString('utf8'));
          if (p) sink.push(p);
        });
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const waitFor = <T extends ServerPacket>(sink: ServerPacket[], pred: (p: ServerPacket) => p is T) =>
      new Promise<T>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const found = sink.find(pred);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > 3000) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for WS packet'));
          }
        }, 15);
      });

    const pW: ServerPacket[] = [];
    const pB: ServerPacket[] = [];
    const pW2: ServerPacket[] = [];
    const pB2: ServerPacket[] = [];
    const wWs = await openWs(pW);
    const bWs = await openWs(pB);
    const wWs2 = await openWs(pW2);
    const bWs2 = await openWs(pB2);
    try {
      // Allow cancel = true
      const allowRules = { ...defaultRuleConfig(), allowCancelPending: true };
      wWs.send(serializePacket({ type: 'join_room', roomId: 'CANCEL1', sidePreference: 'white', rules: allowRules, timeControlSec: 0, incrementSec: 0 }));
      bWs.send(serializePacket({ type: 'join_room', roomId: 'CANCEL1', sidePreference: 'black', rules: allowRules, timeControlSec: 0, incrementSec: 0 }));
      await Promise.all([
        waitFor(pW, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined'),
        waitFor(pB, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined'),
      ]);

      wWs.send(serializePacket({ type: 'submit_move', move: mk('e2', 'e4') }));
      await waitFor(pW, (p): p is Extract<ServerPacket, { type: 'move_accepted' }> => p.type === 'move_accepted');
      await waitFor(pB, (p): p is Extract<ServerPacket, { type: 'opponent_locked' }> => p.type === 'opponent_locked');

      wWs.send(serializePacket({ type: 'cancel_move' }));
      await Promise.all([
        waitFor(pW, (p): p is Extract<ServerPacket, { type: 'move_cancelled' }> => p.type === 'move_cancelled'),
        waitFor(pB, (p): p is Extract<ServerPacket, { type: 'move_cancelled' }> => p.type === 'move_cancelled'),
      ]);

      wWs.send(serializePacket({ type: 'submit_move', move: mk('d2', 'd4') }));
      bWs.send(serializePacket({ type: 'submit_move', move: mk('e7', 'e5') }));
      const resolved = await waitFor(pW, (p): p is Extract<ServerPacket, { type: 'round_resolved' }> => p.type === 'round_resolved');
      expect(resolved.resolution.whiteSan).toBe('d4');
      expect(resolved.resolution.blackSan).toBe('e5');

      // Allow cancel = false
      const forbidRules = { ...defaultRuleConfig(), allowCancelPending: false };
      wWs2.send(serializePacket({ type: 'join_room', roomId: 'CANCEL2', sidePreference: 'white', rules: forbidRules, timeControlSec: 0, incrementSec: 0 }));
      bWs2.send(serializePacket({ type: 'join_room', roomId: 'CANCEL2', sidePreference: 'black', rules: forbidRules, timeControlSec: 0, incrementSec: 0 }));
      await Promise.all([
        waitFor(pW2, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined'),
        waitFor(pB2, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined'),
      ]);

      wWs2.send(serializePacket({ type: 'submit_move', move: mk('e2', 'e4') }));
      await waitFor(pW2, (p): p is Extract<ServerPacket, { type: 'move_accepted' }> => p.type === 'move_accepted');
      wWs2.send(serializePacket({ type: 'cancel_move' }));
      const err = await waitFor(pW2, (p): p is Extract<ServerPacket, { type: 'error' }> => p.type === 'error');
      expect(err.message).toContain('запрещена');

      bWs2.send(serializePacket({ type: 'submit_move', move: mk('e7', 'e5') }));
      const resolved2 = await waitFor(pW2, (p): p is Extract<ServerPacket, { type: 'round_resolved' }> => p.type === 'round_resolved');
      expect(resolved2.resolution.whiteSan).toBe('e4');
    } finally {
      wWs.close();
      bWs.close();
      wWs2.close();
      bWs2.close();
      await srv.close();
    }
  });

  it('21. Dedicated server preserves room, history & pending move on disconnect/rejoin', async () => {
    const srv = startDedicatedServer('127.0.0.1', 0);
    await new Promise<void>((resolve) => srv.wss.once('listening', () => resolve()));
    const addr = srv.wss.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    const url = `ws://127.0.0.1:${addr.port}`;

    const openWs = (sink: ServerPacket[]) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (d) => {
          const p = parseServerPacket(d.toString('utf8'));
          if (p) sink.push(p);
        });
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const waitFor = <T extends ServerPacket>(sink: ServerPacket[], pred: (p: ServerPacket) => p is T) =>
      new Promise<T>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const found = sink.find(pred);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > 3000) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for WS packet'));
          }
        }, 15);
      });

    const tokW = 'white-token-12345';
    const tokB = 'black-token-67890';
    const pW1: ServerPacket[] = [];
    const pB: ServerPacket[] = [];
    const pW2: ServerPacket[] = [];
    const wWs1 = await openWs(pW1);
    const bWs = await openWs(pB);
    let wWs2: WebSocket | null = null;
    try {
      wWs1.send(serializePacket({ type: 'create_challenge', isPrivate: true, sidePreference: 'white', rules: defaultRuleConfig(), timeControlSec: 180, incrementSec: 2, playerToken: tokW }));
      const created = await waitFor(pW1, (p): p is Extract<ServerPacket, { type: 'challenge_created' }> => p.type === 'challenge_created');

      // Disconnect solo host & rejoin before anyone else joins
      wWs1.close();
      await new Promise((r) => setTimeout(r, 80));
      const wWsSolo = await openWs(pW1);
      pW1.length = 0;
      wWsSolo.send(serializePacket({ type: 'rejoin_room', roomId: created.roomId, playerToken: tokW }));
      const soloJoin = await waitFor(pW1, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');
      expect(soloJoin.roomId).toBe(created.roomId);
      expect(soloJoin.playersConnected).toBe(1);

      // Black joins, play Round 1, White submits tentative move for Round 2
      bWs.send(serializePacket({ type: 'accept_challenge', roomId: created.roomId, playerToken: tokB }));
      await waitFor(pB, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');

      wWsSolo.send(serializePacket({ type: 'submit_move', move: mk('e2', 'e4') }));
      bWs.send(serializePacket({ type: 'submit_move', move: mk('e7', 'e5') }));
      await waitFor(pB, (p): p is Extract<ServerPacket, { type: 'round_resolved' }> => p.type === 'round_resolved');

      wWsSolo.send(serializePacket({ type: 'submit_move', move: mk('g1', 'f3') }));
      await waitFor(pW1, (p): p is Extract<ServerPacket, { type: 'move_accepted' }> => p.type === 'move_accepted');

      // Simulate page reload (disconnect & rejoin with same playerToken)
      wWsSolo.close();
      await new Promise((r) => setTimeout(r, 80));
      wWs2 = await openWs(pW2);
      wWs2.send(serializePacket({ type: 'rejoin_room', roomId: created.roomId, playerToken: tokW }));
      const rejoined = await waitFor(pW2, (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined');
      expect(rejoined.assignedSide).toBe(Side.White);
      expect(rejoined.history).toHaveLength(1);
      expect(rejoined.myPendingMove?.from).toBe(squareFromString('g1'));
      expect(rejoined.myPendingMove?.to).toBe(squareFromString('f3'));
      expect(rejoined.playersConnected).toBe(2);
    } finally {
      wWs1.close();
      wWs2?.close();
      bWs.close();
      await srv.close();
    }
  });

  it('22. Bot evaluation is symmetric on initial board & Regret Matching solves RPS', () => {
    const initial = BoardState.initial();
    expect(evaluateBoard(initial)).toBe(0);

    const rps = [
      [0, -1, 1],
      [1, 0, -1],
      [-1, 1, 0],
    ];
    const nash = solveMatrixNash(rps, 400);
    expect(Math.abs(nash.value)).toBeLessThan(0.08);
    for (const p of nash.rowStrategy) {
      expect(p).toBeGreaterThan(0.24);
      expect(p).toBeLessThan(0.43);
    }
    for (const p of nash.colStrategy) {
      expect(p).toBeGreaterThan(0.24);
      expect(p).toBeLessThan(0.43);
    }
  });

  it('23. Bot computes legal moves for all 4 difficulties, obeys Ko-ban, and takes hanging queen', () => {
    const startFen = BoardState.initial().toFen();
    const rules = defaultRuleConfig();
    for (const difficulty of BOT_DIFFICULTIES) {
      const res = computeBotMove({
        fen: startFen,
        side: Side.White,
        rules,
        difficulty,
        seed: 42,
        timeBudgetMs: 120,
      });
      const valid = validateMove(BoardState.fromFen(startFen), Side.White, res.move, rules);
      expect(valid).not.toBeNull();
    }

    // Bounce Ko-ban: White rook on d4 vs Black rook on d5 after bounce (ko:d5,d4)
    const koFen = '4k3/8/8/3r4/3R4/8/8/4K3 w - - 0 2 ko:d5,d4';
    const koRules = { ...defaultRuleConfig(), directSwap: DirectSwapRule.StayInPlace };
    const koRes = computeBotMove({
      fen: koFen,
      side: Side.White,
      rules: koRules,
      difficulty: 'medium',
      seed: 7,
    });
    expect(koRes.move.to).not.toBe(squareFromString('d5'));
    expect(validateMove(BoardState.fromFen(koFen), Side.White, koRes.move, koRules)).not.toBeNull();

    // Strictly hanging Black queen on a4 while Black king on e8 is checked by Nf6 (queen cannot move or capture Nf6)
    const qFen = '4k3/8/5N2/8/q7/8/8/R4K2 w - - 0 1';
    const qRes = computeBotMove({
      fen: qFen,
      side: Side.White,
      rules,
      difficulty: 'hard',
      seed: 11,
      timeBudgetMs: 250,
    });
    expect(qRes.move.from).toBe(squareFromString('a1'));
    expect(qRes.move.to).toBe(squareFromString('a4'));
  });

  it('24. Dedicated server create_bot_game resolves round 1 independently and survives rejoin', async () => {
    const srv = startDedicatedServer('127.0.0.1', 0);
    await new Promise<void>((resolve) => srv.wss.once('listening', () => resolve()));
    const addr = srv.wss.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP port');
    const url = `ws://127.0.0.1:${addr.port}`;

    const openWs = (sink: ServerPacket[]) =>
      new Promise<WebSocket>((resolve, reject) => {
        const ws = new WebSocket(url);
        ws.on('message', (d) => {
          const p = parseServerPacket(d.toString('utf8'));
          if (p) sink.push(p);
        });
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });

    const waitFor = <T extends ServerPacket>(sink: ServerPacket[], pred: (p: ServerPacket) => p is T) =>
      new Promise<T>((resolve, reject) => {
        const start = Date.now();
        const timer = setInterval(() => {
          const found = sink.find(pred);
          if (found) {
            clearInterval(timer);
            resolve(found);
          } else if (Date.now() - start > 4000) {
            clearInterval(timer);
            reject(new Error('Timed out waiting for WS packet'));
          }
        }, 15);
      });

    const tok = 'human-bot-tok-999';
    const p1: ServerPacket[] = [];
    const p2: ServerPacket[] = [];
    const ws1 = await openWs(p1);
    let ws2: WebSocket | null = null;
    try {
      ws1.send(
        serializePacket({
          type: 'create_bot_game',
          sidePreference: 'white',
          difficulty: 'easy',
          rules: defaultRuleConfig(),
          timeControlSec: 180,
          incrementSec: 2,
          playerToken: tok,
        }),
      );
      const joined = await waitFor(
        p1,
        (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined',
      );
      expect(joined.assignedSide).toBe(Side.White);
      expect(joined.botSide).toBe(Side.Black);
      expect(joined.botDifficulty).toBe('easy');
      expect(joined.playersConnected).toBe(2);

      // Submit human move; bot resolves independently for Round 1
      ws1.send(serializePacket({ type: 'submit_move', move: mk('e2', 'e4') }));
      const resolved = await waitFor(
        p1,
        (p): p is Extract<ServerPacket, { type: 'round_resolved' }> => p.type === 'round_resolved',
      );
      expect(resolved.resolution.roundNumber).toBe(1);
      expect(resolved.resolution.whiteSan).toBe('e4');
      expect(resolved.resolution.blackSan.length).toBeGreaterThan(0);

      // Rejoin preserves bot metadata & history
      ws1.close();
      await new Promise((r) => setTimeout(r, 80));
      ws2 = await openWs(p2);
      ws2.send(serializePacket({ type: 'rejoin_room', roomId: joined.roomId, playerToken: tok }));
      const rejoined = await waitFor(
        p2,
        (p): p is Extract<ServerPacket, { type: 'room_joined' }> => p.type === 'room_joined',
      );
      expect(rejoined.botDifficulty).toBe('easy');
      expect(rejoined.botSide).toBe(Side.Black);
      expect(rejoined.history).toHaveLength(1);
    } finally {
      ws1.close();
      ws2?.close();
      await srv.close();
    }
  });

  it('25. resolveRoundFast matches resolveRound across classic, 8a, 8b+Ko, and 8c rules', () => {
    const cases: Array<{
      name: string;
      fen: string;
      w: [string, string];
      b: [string, string];
      rules: RuleConfig;
    }> = [
      {
        name: 'opening',
        fen: BoardState.initial().toFen(),
        w: ['e2', 'e4'],
        b: ['e7', 'e5'],
        rules: defaultRuleConfig(),
      },
      {
        name: 'head-on collision',
        fen: '4k3/8/8/3r4/3R4/8/8/4K3 w - - 0 1',
        w: ['d4', 'd5'],
        b: ['d5', 'd4'],
        rules: defaultRuleConfig(),
      },
      {
        name: '8b bounce + Ko-ban',
        fen: '4k3/8/8/3r4/3R4/8/8/4K3 w - - 0 1',
        w: ['d4', 'd5'],
        b: ['d5', 'd4'],
        rules: { ...defaultRuleConfig(), directSwap: DirectSwapRule.StayInPlace },
      },
      {
        name: '8b swap + Ko-ban',
        fen: '4k3/8/8/3r4/3R4/8/8/4K3 w - - 0 1',
        w: ['d4', 'd5'],
        b: ['d5', 'd4'],
        rules: { ...defaultRuleConfig(), directSwap: DirectSwapRule.SwapPlaces },
      },
      {
        name: '8a delayed king attack',
        fen: '4k3/8/5n2/7Q/8/8/P7/K7 w - - 0 1',
        w: ['h5', 'e8'],
        b: ['f6', 'h5'],
        rules: { ...defaultRuleConfig(), delayedKingAttack: true },
      },
      {
        name: '8c self-capturer survives',
        fen: '4k3/8/8/4p3/3P4/8/8/3QK3 w - - 0 1',
        w: ['d1', 'd4'],
        b: ['e5', 'd4'],
        rules: {
          ...defaultRuleConfig(),
          selfCaptureThreatened: true,
          selfCaptureClash: SelfCaptureClashRule.SelfCapturerSurvives,
        },
      },
    ];

    for (const c of cases) {
      const board = BoardState.fromFen(c.fen);
      const wm = validateMove(board, Side.White, mk(c.w[0], c.w[1]), c.rules);
      const bm = validateMove(board, Side.Black, mk(c.b[0], c.b[1]), c.rules);
      expect(wm, c.name).not.toBeNull();
      expect(bm, c.name).not.toBeNull();
      const slow = resolveRound(board, wm!, bm!, c.rules);
      const fast = resolveRoundFast(board, wm!, bm!, c.rules);
      expect(fast.nextState.toFen(), c.name).toBe(slow.nextState.toFen());
      expect(fast.result, c.name).toBe(slow.res.result);
    }
  });

  it('26. Strong bot plays principled opening moves, rescues threatened queen, and eval flags hanging pieces', () => {
    const startFen = BoardState.initial().toFen();
    const rules = defaultRuleConfig();
    const weakFlankMoves = new Set(['g4', 'g5', 'h4', 'h5', 'a4', 'a5']);

    // Check eval symmetry and hanging piece penalty
    expect(evaluateBoard(BoardState.initial())).toBe(0);
    const hangingQueen = BoardState.fromFen('4k3/8/8/4p3/3Q4/8/8/4K3 w - - 0 1');
    const safeQueen = BoardState.fromFen('4k3/8/8/4p3/8/3Q4/8/4K3 w - - 0 1');
    expect(evaluateBoard(hangingQueen)).toBeLessThan(evaluateBoard(safeQueen) - 200);

    // Master & Hard avoid weak flank pawn blunders in the opening across seeds
    for (const seed of [1, 7, 42]) {
      const mRes = computeBotMove({
        fen: startFen,
        side: Side.White,
        rules,
        difficulty: 'master',
        seed,
        timeBudgetMs: 450,
      });
      const dest = squareToString(mRes.move.to);
      expect(weakFlankMoves.has(dest)).toBe(false);

      const hRes = computeBotMove({
        fen: startFen,
        side: Side.Black,
        rules,
        difficulty: 'hard',
        seed,
        timeBudgetMs: 300,
      });
      const bDest = squareToString(hRes.move.to);
      expect(weakFlankMoves.has(bDest)).toBe(false);
    }

    // Hard rescues Black queen on d5 attacked by White pawn on c4 (moves queen off d5)
    const rescueFen = '4k3/8/8/3q4/2P5/8/8/4K3 w - - 0 1';
    const rRes = computeBotMove({
      fen: rescueFen,
      side: Side.Black,
      rules,
      difficulty: 'hard',
      seed: 5,
      timeBudgetMs: 350,
    });
    expect(rRes.move.from).toBe(squareFromString('d5'));
    expect(rRes.move.to).not.toBe(squareFromString('c4'));
  });

  it('27. Bot opening book provides diverse principled openings for White and Black', () => {
    const startFen = BoardState.initial().toFen();
    const afterE4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6,e3 0 2';
    const rules = defaultRuleConfig();
    const weakFlankMoves = new Set(['g4', 'g5', 'h4', 'h5', 'a4', 'a5']);

    const wMoves = new Set<string>();
    const bMovesStart = new Set<string>();
    const bMovesE4E5 = new Set<string>();

    for (let seed = 1; seed <= 25; seed++) {
      const wRes = computeBotMove({ fen: startFen, side: Side.White, rules, difficulty: 'master', seed });
      expect(validateMove(BoardState.fromFen(startFen), Side.White, wRes.move, rules)).not.toBeNull();
      const wDest = squareToString(wRes.move.to);
      expect(weakFlankMoves.has(wDest)).toBe(false);
      wMoves.add(squareToString(wRes.move.from) + wDest);

      const bRes = computeBotMove({ fen: startFen, side: Side.Black, rules, difficulty: 'hard', seed });
      expect(validateMove(BoardState.fromFen(startFen), Side.Black, bRes.move, rules)).not.toBeNull();
      const bDest = squareToString(bRes.move.to);
      expect(weakFlankMoves.has(bDest)).toBe(false);
      bMovesStart.add(squareToString(bRes.move.from) + bDest);

      const b2Res = computeBotMove({ fen: afterE4E5, side: Side.Black, rules, difficulty: 'hard', seed });
      expect(validateMove(BoardState.fromFen(afterE4E5), Side.Black, b2Res.move, rules)).not.toBeNull();
      const b2Dest = squareToString(b2Res.move.to);
      expect(weakFlankMoves.has(b2Dest)).toBe(false);
      bMovesE4E5.add(squareToString(b2Res.move.from) + b2Dest);
    }

    expect(wMoves.size).toBeGreaterThanOrEqual(4);
    expect(bMovesStart.size).toBeGreaterThanOrEqual(4);
    expect(bMovesE4E5.size).toBeGreaterThanOrEqual(4);
  });

  it('28. Chess960 Scharnagl generator covers all 960 positions and round-trips Shredder FEN', () => {
    // ID 518 must be standard chess
    expect(chess960Fen(518)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

    const seen = new Set<string>();
    for (let id = 0; id < 960; id++) {
      const rank = chess960BackRank(id);
      expect(rank).toHaveLength(8);
      const bFiles: number[] = [];
      const rFiles: number[] = [];
      let kFile = -1;
      for (let f = 0; f < 8; f++) {
        if (rank[f] === PieceType.Bishop) bFiles.push(f);
        else if (rank[f] === PieceType.Rook) rFiles.push(f);
        else if (rank[f] === PieceType.King) kFile = f;
      }
      expect(bFiles).toHaveLength(2);
      // Bishops must stand on opposite colors
      expect((bFiles[0] + bFiles[1]) % 2).toBe(1);
      expect(rFiles).toHaveLength(2);
      // King must be strictly between both rooks
      expect(rFiles[0]).toBeLessThan(kFile);
      expect(kFile).toBeLessThan(rFiles[1]);

      const fen = chess960Fen(id);
      seen.add(fen);
      const b = BoardState.fromFen(fen);
      expect(b.toFen()).toBe(fen);
      expect(b.castleRookFile).toEqual([rFiles[1], rFiles[0], rFiles[1], rFiles[0]]);
    }
    expect(seen.size).toBe(960);
  });

  it('29. Chess960 simultaneous castling handles adjacent/stationary kings, attacked transit, and bot legality', () => {
    const rules960: RuleConfig = { ...defaultRuleConfig(), chess960: true };

    // Adjacent Kf1 + Rg1 (kingside castling swaps Kf1->g1 and Rg1->f1)
    const adjFen = '4k3/8/8/8/8/8/8/5KR1 w G - 0 1';
    const adjBoard = BoardState.fromFen(adjFen);
    const wCastle = validateMove(adjBoard, Side.White, mk('f1', 'g1'), rules960);
    expect(wCastle).not.toBeNull();
    expect(wCastle!.flags & MoveFlags.CastleKing).toBeTruthy();

    const bm = validateMove(adjBoard, Side.Black, mk('e8', 'd8'), rules960)!;
    const slow = resolveRound(adjBoard, wCastle!, bm, rules960);
    const fast = resolveRoundFast(adjBoard, wCastle!, bm, rules960);
    expect(fast.nextState.toFen()).toBe(slow.nextState.toFen());
    expect(slow.nextState.at(squareFromString('g1'))).toEqual({ side: Side.White, type: PieceType.King });
    expect(slow.nextState.at(squareFromString('f1'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(slow.nextState.castlingRights & CastleRights.WK).toBe(0);

    // Stationary King on g1 with Rook on h1 (castling encoded as g1->h1; king stays g1, rook moves to f1)
    const statFen = '4k3/8/8/8/8/8/8/6KR w H - 0 1';
    const statBoard = BoardState.fromFen(statFen);
    const statCastle = validateMove(statBoard, Side.White, mk('g1', 'h1'), rules960);
    expect(statCastle).not.toBeNull();
    expect(statCastle!.flags & MoveFlags.CastleKing).toBeTruthy();
    const statRes = resolveRound(statBoard, statCastle!, mk('e8', 'd8'), rules960);
    expect(statRes.nextState.at(squareFromString('g1'))).toEqual({ side: Side.White, type: PieceType.King });
    expect(statRes.nextState.at(squareFromString('f1'))).toEqual({ side: Side.White, type: PieceType.Rook });
    expect(statRes.nextState.at(squareFromString('h1')).type).toBe(PieceType.None);

    // Attacked transit square blocks castling (Black rook on f8 attacks f1 on d1->g1 castling path)
    const atkFen = '5r1k/8/8/8/8/8/8/3K3R w H - 0 1';
    const atkBoard = BoardState.fromFen(atkFen);
    expect(validateMove(atkBoard, Side.White, mk('d1', 'h1'), rules960)).toBeNull();
    expect(validateMove(atkBoard, Side.White, mk('d1', 'g1'), rules960)).toBeNull();

    // Moving non-corner rook clears only its own right
    const rookMoveFen = chess960Fen(0);
    const rmBoard = BoardState.fromFen(rookMoveFen);
    const qFile = rmBoard.castleRookFile[1];
    const kFile = rmBoard.castleRookFile[0];
    expect(qFile).toBeLessThan(kFile);
    const b2Board = BoardState.fromFen('4k3/8/8/8/8/8/8/1R2K1R1 w GB - 0 1');
    const rmRes = resolveRound(b2Board, mk('g1', 'g2'), mk('e8', 'd8'), rules960);
    expect(rmRes.nextState.castlingRights & CastleRights.WK).toBe(0);
    expect(rmRes.nextState.castlingRights & CastleRights.WQ).toBeTruthy();

    // Bot produces strictly legal moves on Chess960 positions
    const botFen = chess960Fen(42);
    const botRes = computeBotMove({ fen: botFen, side: Side.White, rules: rules960, difficulty: 'medium', seed: 9 });
    expect(validateMove(BoardState.fromFen(botFen), Side.White, botRes.move, rules960)).not.toBeNull();
  });
});
