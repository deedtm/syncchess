import { BoardState } from './board';
import {
  EventFlags,
  GameResult,
  type Move,
  MoveFlags,
  PieceType,
  type RoundResolution,
  Side,
  fileOf,
  isEmptyPiece,
  isGameOver,
  isValidMoveObj,
  squareToString,
} from './types';

function pieceSanChar(type: PieceType): string {
  switch (type) {
    case PieceType.Knight: return 'N';
    case PieceType.Bishop: return 'B';
    case PieceType.Rook: return 'R';
    case PieceType.Queen: return 'Q';
    case PieceType.King: return 'K';
    default: return '';
  }
}

export function pieceNameRu(type: PieceType): string {
  switch (type) {
    case PieceType.Pawn: return 'пешка';
    case PieceType.Knight: return 'конь';
    case PieceType.Bishop: return 'слон';
    case PieceType.Rook: return 'ладья';
    case PieceType.Queen: return 'ферзь';
    case PieceType.King: return 'король';
    default: return 'фигура';
  }
}

export function formatMoveSan(boardBefore: BoardState, side: Side, move: Move, givesCheck: boolean): string {
  if (!isValidMoveObj(move)) return '—';
  if (move.flags & MoveFlags.CastleKing) return givesCheck ? 'O-O+' : 'O-O';
  if (move.flags & MoveFlags.CastleQueen) return givesCheck ? 'O-O-O+' : 'O-O-O';

  const p = boardBefore.at(move.from);
  let out = '';
  const target = boardBefore.at(move.to);
  const isCap =
    (move.flags & (MoveFlags.CaptureOnPrev | MoveFlags.EnPassant)) !== 0 ||
    (!isEmptyPiece(target) && target.side !== side);

  if (p.type === PieceType.Pawn) {
    if (isCap) {
      out += String.fromCharCode(97 + fileOf(move.from)) + 'x';
    }
  } else {
    out += pieceSanChar(p.type);
    out += squareToString(move.from);
    out += isCap ? 'x' : '-';
  }

  out += squareToString(move.to);

  if ((move.flags & MoveFlags.Promotion) && move.promotion !== PieceType.None) {
    out += '=' + pieceSanChar(move.promotion);
  }
  if (move.flags & MoveFlags.EnPassant) {
    out += ' e.p.';
  }
  if (givesCheck) {
    out += '+';
  }
  return out;
}

export function formatRoundEventShortRu(events: number): string {
  if (events & EventFlags.KingLost) return 'Король пал';
  if (events & EventFlags.DelayedKingCancelled) return 'Отменён';
  if (events & EventFlags.SelfCaptureCounter) return 'Перехват';
  if (events & EventFlags.SwapBounced) return 'Отскок';
  if (events & EventFlags.HeadOnCollision) return 'Лобовое';
  if (events & EventFlags.SameSquareCollision) return 'Столкновение';
  if (events & EventFlags.KingCapturedPawn) return 'Перехват';
  if (events & (EventFlags.WhiteSelfCapture | EventFlags.BlackSelfCapture)) return 'Само-взятие';
  if (events & (EventFlags.WhiteSwerved | EventFlags.BlackSwerved)) return 'Уклонение';
  if (events & (EventFlags.WhiteInCheck | EventFlags.BlackInCheck)) return 'Шах';
  return '';
}

export function formatRoundSummaryRu(res: RoundResolution): string {
  if (isGameOver(res.result)) {
    return `${formatGameResultRu(res.result)} — ${formatGameResultDetailRu(res.result)}`;
  }

  const prefix = `Раунд ${res.roundNumber}: `;
  if (res.events & EventFlags.DelayedKingCancelled) {
    return `${prefix}Удар по королю отложен и сорван первым ходом соперника!`;
  }
  if (res.events & EventFlags.SwapBounced) {
    return `${prefix}Встречный обмен — обе фигуры отскочили и остались на своих клетках.`;
  }
  if (res.events & EventFlags.HeadOnCollision) {
    return `${prefix}Лобовое столкновение! Обе фигуры уничтожены.`;
  }
  if (res.events & EventFlags.SelfCaptureCounter) {
    return `${prefix}Перехват на ${squareToString(res.collisionSq)} — своя фигура выжила, цель и враг погибли!`;
  }
  if (res.events & EventFlags.SameSquareCollision) {
    return `${prefix}Столкновение на ${squareToString(res.collisionSq)} — фигуры уничтожены!`;
  }
  if (res.events & EventFlags.KingCapturedPawn) {
    return `${prefix}Король перехватил идущую вперёд пешку!`;
  }
  if ((res.events & EventFlags.WhiteSelfCapture) && (res.events & EventFlags.BlackSelfCapture)) {
    return `${prefix}Обе стороны пожертвовали своими фигурами под боем!`;
  }
  if (res.events & EventFlags.WhiteSelfCapture) {
    return `${prefix}Белые сняли свою фигуру под боем на ${squareToString(res.whiteMove.to)}.`;
  }
  if (res.events & EventFlags.BlackSelfCapture) {
    return `${prefix}Чёрные сняли свою фигуру под боем на ${squareToString(res.blackMove.to)}.`;
  }
  if ((res.events & EventFlags.WhiteSwerved) && (res.events & EventFlags.BlackSwerved)) {
    return `${prefix}Взаимное уклонение — фигуры благополучно разошлись!`;
  }
  if (res.events & EventFlags.BlackSwerved) {
    return `${prefix}Уклонение! Чёрная фигура ушла с ${squareToString(res.swerveSq)}.`;
  }
  if (res.events & EventFlags.WhiteSwerved) {
    return `${prefix}Уклонение! Белая фигура ушла с ${squareToString(res.swerveSq)}.`;
  }
  if ((res.events & EventFlags.WhiteInCheck) && (res.events & EventFlags.BlackInCheck)) {
    return `${prefix}Обоюдный шах! Оба короля под боем.`;
  }
  if (res.events & EventFlags.WhiteInCheck) return `${prefix}Шах белому королю!`;
  if (res.events & EventFlags.BlackInCheck) return `${prefix}Шах чёрному королю!`;
  if (res.events & (EventFlags.WhiteEnPassant | EventFlags.BlackEnPassant)) {
    return `${prefix}Успешное взятие на проходе!`;
  }
  if ((res.events & EventFlags.WhiteCapture) && (res.events & EventFlags.BlackCapture)) {
    return `${prefix}Взаимные взятия: обе стороны потеряли фигуры.`;
  }
  if (res.events & EventFlags.WhiteCapture) {
    return `${prefix}Белые взяли фигуру на ${squareToString(res.whiteMove.to)}.`;
  }
  if (res.events & EventFlags.BlackCapture) {
    return `${prefix}Чёрные взяли фигуру на ${squareToString(res.blackMove.to)}.`;
  }
  if (res.events & EventFlags.PerpCrossing) {
    return `${prefix}Траектории пересеклись, но фигуры разошлись без столкновения.`;
  }
  if (res.events & (EventFlags.WhitePromotion | EventFlags.BlackPromotion)) {
    return `${prefix}Превращение пешки!`;
  }
  if (res.events & (EventFlags.WhiteCastle | EventFlags.BlackCastle)) {
    return `${prefix}Рокировка выполнена.`;
  }
  return `${prefix}${res.whiteSan} | ${res.blackSan}`;
}

export function formatGameResultRu(result: GameResult): string {
  switch (result) {
    case GameResult.WhiteWinsCheckmate:
    case GameResult.WhiteWinsKingCaptured:
    case GameResult.WhiteWinsTimeout:
    case GameResult.WhiteWinsResign:
      return 'Победа Белых!';
    case GameResult.BlackWinsCheckmate:
    case GameResult.BlackWinsKingCaptured:
    case GameResult.BlackWinsTimeout:
    case GameResult.BlackWinsResign:
      return 'Победа Чёрных!';
    case GameResult.DrawMutualCheckmate:
    case GameResult.DrawMutualKingDestruction:
    case GameResult.DrawStalemate:
    case GameResult.DrawInsufficientMaterial:
    case GameResult.DrawFiftyMoveRule:
    case GameResult.DrawThreefoldRepetition:
    case GameResult.DrawDoubleTimeout:
      return 'Ничья!';
    default:
      return 'Партия идёт';
  }
}

export function formatGameResultDetailRu(result: GameResult): string {
  switch (result) {
    case GameResult.WhiteWinsCheckmate: return 'Чёрному королю поставлен мат.';
    case GameResult.BlackWinsCheckmate: return 'Белому королю поставлен мат.';
    case GameResult.WhiteWinsKingCaptured: return 'Чёрный король уничтожен в столкновении.';
    case GameResult.BlackWinsKingCaptured: return 'Белый король уничтожен в столкновении.';
    case GameResult.WhiteWinsTimeout: return 'У Чёрных истекло время.';
    case GameResult.BlackWinsTimeout: return 'У Белых истекло время.';
    case GameResult.WhiteWinsResign: return 'Чёрные сдались.';
    case GameResult.BlackWinsResign: return 'Белые сдались.';
    case GameResult.DrawMutualCheckmate: return 'Взаимный одновременный мат.';
    case GameResult.DrawMutualKingDestruction: return 'Оба короля уничтожены одновременно.';
    case GameResult.DrawStalemate: return 'Пат — у одной из сторон нет ходов.';
    case GameResult.DrawInsufficientMaterial: return 'Недостаточно материала для мата.';
    case GameResult.DrawFiftyMoveRule: return 'Правило 50 раундов без взятий и ходов пешками.';
    case GameResult.DrawThreefoldRepetition: return 'Троекратное повторение позиции.';
    case GameResult.DrawDoubleTimeout: return 'Время истекло у обоих игроков одновременно.';
    default: return '';
  }
}

export type NotationLocale = 'en' | 'ru';

export function formatRoundEventShortEn(events: number): string {
  if (events & EventFlags.KingLost) return 'King lost';
  if (events & EventFlags.DelayedKingCancelled) return 'Cancelled';
  if (events & EventFlags.SelfCaptureCounter) return 'Intercept';
  if (events & EventFlags.SwapBounced) return 'Bounce';
  if (events & EventFlags.HeadOnCollision) return 'Head-on';
  if (events & EventFlags.SameSquareCollision) return 'Collision';
  if (events & EventFlags.KingCapturedPawn) return 'Intercept';
  if (events & (EventFlags.WhiteSelfCapture | EventFlags.BlackSelfCapture)) return 'Self-capture';
  if (events & (EventFlags.WhiteSwerved | EventFlags.BlackSwerved)) return 'Dodge';
  if (events & (EventFlags.WhiteInCheck | EventFlags.BlackInCheck)) return 'Check';
  return '';
}

export function formatRoundSummaryEn(res: RoundResolution): string {
  if (isGameOver(res.result)) {
    return `${formatGameResultEn(res.result)} — ${formatGameResultDetailEn(res.result)}`;
  }

  const prefix = `Round ${res.roundNumber}: `;
  if (res.events & EventFlags.DelayedKingCancelled) {
    return `${prefix}Delayed king attack cancelled by opponent's move!`;
  }
  if (res.events & EventFlags.SwapBounced) {
    return `${prefix}Direct swap bounce — both pieces returned to their squares.`;
  }
  if (res.events & EventFlags.HeadOnCollision) {
    return `${prefix}Head-on collision! Both pieces destroyed.`;
  }
  if (res.events & EventFlags.SelfCaptureCounter) {
    return `${prefix}Intercept on ${squareToString(res.collisionSq)} — friendly attacker survived!`;
  }
  if (res.events & EventFlags.SameSquareCollision) {
    return `${prefix}Collision on ${squareToString(res.collisionSq)} — both pieces destroyed!`;
  }
  if (res.events & EventFlags.KingCapturedPawn) {
    return `${prefix}King intercepted an advancing pawn!`;
  }
  if ((res.events & EventFlags.WhiteSelfCapture) && (res.events & EventFlags.BlackSelfCapture)) {
    return `${prefix}Both sides self-captured threatened pieces!`;
  }
  if (res.events & EventFlags.WhiteSelfCapture) {
    return `${prefix}White self-captured a threatened piece on ${squareToString(res.whiteMove.to)}.`;
  }
  if (res.events & EventFlags.BlackSelfCapture) {
    return `${prefix}Black self-captured a threatened piece on ${squareToString(res.blackMove.to)}.`;
  }
  if ((res.events & EventFlags.WhiteSwerved) && (res.events & EventFlags.BlackSwerved)) {
    return `${prefix}Mutual dodge — pieces swapped safely!`;
  }
  if (res.events & EventFlags.BlackSwerved) {
    return `${prefix}Dodge! Black piece escaped from ${squareToString(res.swerveSq)}.`;
  }
  if (res.events & EventFlags.WhiteSwerved) {
    return `${prefix}Dodge! White piece escaped from ${squareToString(res.swerveSq)}.`;
  }
  if ((res.events & EventFlags.WhiteInCheck) && (res.events & EventFlags.BlackInCheck)) {
    return `${prefix}Mutual check! Both kings are under attack.`;
  }
  if (res.events & EventFlags.WhiteInCheck) return `${prefix}Check to White king!`;
  if (res.events & EventFlags.BlackInCheck) return `${prefix}Check to Black king!`;
  if (res.events & (EventFlags.WhiteEnPassant | EventFlags.BlackEnPassant)) {
    return `${prefix}En passant capture!`;
  }
  if ((res.events & EventFlags.WhiteCapture) && (res.events & EventFlags.BlackCapture)) {
    return `${prefix}Mutual captures: both sides lost pieces.`;
  }
  if (res.events & EventFlags.WhiteCapture) {
    return `${prefix}White captured on ${squareToString(res.whiteMove.to)}.`;
  }
  if (res.events & EventFlags.BlackCapture) {
    return `${prefix}Black captured on ${squareToString(res.blackMove.to)}.`;
  }
  if (res.events & EventFlags.PerpCrossing) {
    return `${prefix}Paths crossed without collision.`;
  }
  if (res.events & (EventFlags.WhitePromotion | EventFlags.BlackPromotion)) {
    return `${prefix}Pawn promoted!`;
  }
  if (res.events & (EventFlags.WhiteCastle | EventFlags.BlackCastle)) {
    return `${prefix}Castling completed.`;
  }
  return `${prefix}${res.whiteSan} | ${res.blackSan}`;
}

export function formatGameResultEn(result: GameResult): string {
  switch (result) {
    case GameResult.WhiteWinsCheckmate:
    case GameResult.WhiteWinsKingCaptured:
    case GameResult.WhiteWinsTimeout:
    case GameResult.WhiteWinsResign:
      return 'White wins!';
    case GameResult.BlackWinsCheckmate:
    case GameResult.BlackWinsKingCaptured:
    case GameResult.BlackWinsTimeout:
    case GameResult.BlackWinsResign:
      return 'Black wins!';
    case GameResult.DrawMutualCheckmate:
    case GameResult.DrawMutualKingDestruction:
    case GameResult.DrawStalemate:
    case GameResult.DrawInsufficientMaterial:
    case GameResult.DrawFiftyMoveRule:
    case GameResult.DrawThreefoldRepetition:
    case GameResult.DrawDoubleTimeout:
      return 'Draw!';
    default:
      return 'Game ongoing';
  }
}

export function formatGameResultDetailEn(result: GameResult): string {
  switch (result) {
    case GameResult.WhiteWinsCheckmate: return 'Black king is checkmated.';
    case GameResult.BlackWinsCheckmate: return 'White king is checkmated.';
    case GameResult.WhiteWinsKingCaptured: return 'Black king destroyed in a collision.';
    case GameResult.BlackWinsKingCaptured: return 'White king destroyed in a collision.';
    case GameResult.WhiteWinsTimeout: return 'Black ran out of time.';
    case GameResult.BlackWinsTimeout: return 'White ran out of time.';
    case GameResult.WhiteWinsResign: return 'Black resigned.';
    case GameResult.BlackWinsResign: return 'White resigned.';
    case GameResult.DrawMutualCheckmate: return 'Mutual simultaneous checkmate.';
    case GameResult.DrawMutualKingDestruction: return 'Both kings destroyed simultaneously.';
    case GameResult.DrawStalemate: return 'Stalemate — one side has no legal moves.';
    case GameResult.DrawInsufficientMaterial: return 'Insufficient material to checkmate.';
    case GameResult.DrawFiftyMoveRule: return '50-round rule without captures or pawn moves.';
    case GameResult.DrawThreefoldRepetition: return 'Threefold repetition.';
    case GameResult.DrawDoubleTimeout: return 'Both players ran out of time simultaneously.';
    default: return '';
  }
}

export function formatRoundEventShort(events: number, locale: NotationLocale = 'en'): string {
  return locale === 'ru' ? formatRoundEventShortRu(events) : formatRoundEventShortEn(events);
}

export function formatRoundSummary(res: RoundResolution, locale: NotationLocale = 'en'): string {
  return locale === 'ru' ? formatRoundSummaryRu(res) : formatRoundSummaryEn(res);
}

export function formatGameResult(result: GameResult, locale: NotationLocale = 'en'): string {
  return locale === 'ru' ? formatGameResultRu(result) : formatGameResultEn(result);
}

export function formatGameResultDetail(result: GameResult, locale: NotationLocale = 'en'): string {
  return locale === 'ru' ? formatGameResultDetailRu(result) : formatGameResultDetailEn(result);
}
