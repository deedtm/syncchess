export const Side = {
  White: 0,
  Black: 1,
} as const;
export type Side = (typeof Side)[keyof typeof Side];

export function opponent(side: Side): Side {
  return side === Side.White ? Side.Black : Side.White;
}

export const PieceType = {
  None: 0,
  Pawn: 1,
  Knight: 2,
  Bishop: 3,
  Rook: 4,
  Queen: 5,
  King: 6,
} as const;
export type PieceType = (typeof PieceType)[keyof typeof PieceType];

export interface Piece {
  readonly side: Side;
  readonly type: PieceType;
}

export const EMPTY_PIECE: Piece = { side: Side.White, type: PieceType.None };

export function isEmptyPiece(p: Piece): boolean {
  return p.type === PieceType.None;
}

export function piecesEqual(a: Piece, b: Piece): boolean {
  return a.type === b.type && (a.type === PieceType.None || a.side === b.side);
}

export function pieceIndex12(p: Piece): number {
  if (p.type === PieceType.None) return -1;
  return (p.side === Side.White ? 0 : 6) + (p.type - 1);
}

export function pieceCode(p: Piece): string {
  if (p.type === PieceType.None) return '';
  const prefix = p.side === Side.White ? 'w' : 'b';
  switch (p.type) {
    case PieceType.Pawn: return `${prefix}P`;
    case PieceType.Knight: return `${prefix}N`;
    case PieceType.Bishop: return `${prefix}B`;
    case PieceType.Rook: return `${prefix}R`;
    case PieceType.Queen: return `${prefix}Q`;
    case PieceType.King: return `${prefix}K`;
    default: return '';
  }
}

export function pieceFenChar(p: Piece): string {
  if (p.type === PieceType.None) return '';
  const ch =
    p.type === PieceType.Pawn ? 'p' :
    p.type === PieceType.Knight ? 'n' :
    p.type === PieceType.Bishop ? 'b' :
    p.type === PieceType.Rook ? 'r' :
    p.type === PieceType.Queen ? 'q' : 'k';
  return p.side === Side.White ? ch.toUpperCase() : ch;
}

export function pieceFromFenChar(ch: string): Piece {
  const isWhite = ch >= 'A' && ch <= 'Z';
  const low = ch.toLowerCase();
  const type: PieceType =
    low === 'p' ? PieceType.Pawn :
    low === 'n' ? PieceType.Knight :
    low === 'b' ? PieceType.Bishop :
    low === 'r' ? PieceType.Rook :
    low === 'q' ? PieceType.Queen :
    low === 'k' ? PieceType.King : PieceType.None;
  if (type === PieceType.None) return EMPTY_PIECE;
  return { side: isWhite ? Side.White : Side.Black, type };
}

export const MoveFlags = {
  None: 0,
  CaptureOnPrev: 1 << 0,
  DoublePush: 1 << 1,
  EnPassant: 1 << 2,
  CastleKing: 1 << 3,
  CastleQueen: 1 << 4,
  Promotion: 1 << 5,
  SelfCapture: 1 << 6,
} as const;

export const DirectSwapRule = {
  DestroyBoth: 0,
  StayInPlace: 1,
  SwapPlaces: 2,
} as const;
export type DirectSwapRule = (typeof DirectSwapRule)[keyof typeof DirectSwapRule];

export const SelfCaptureClashRule = {
  DestroyAllThree: 0,
  SelfCapturerSurvives: 1,
} as const;
export type SelfCaptureClashRule = (typeof SelfCaptureClashRule)[keyof typeof SelfCaptureClashRule];

export interface RuleConfig {
  delayedKingAttack: boolean;
  directSwap: DirectSwapRule;
  selfCaptureThreatened: boolean;
  selfCaptureClash: SelfCaptureClashRule;
  allowCancelPending: boolean;
  chess960: boolean;
}

export function defaultRuleConfig(): RuleConfig {
  return {
    delayedKingAttack: false,
    directSwap: DirectSwapRule.DestroyBoth,
    selfCaptureThreatened: false,
    selfCaptureClash: SelfCaptureClashRule.DestroyAllThree,
    allowCancelPending: true,
    chess960: false,
  };
}

export function rulesEqual(a: RuleConfig, b: RuleConfig): boolean {
  return (
    a.delayedKingAttack === b.delayedKingAttack &&
    a.directSwap === b.directSwap &&
    a.selfCaptureThreatened === b.selfCaptureThreatened &&
    a.selfCaptureClash === b.selfCaptureClash &&
    a.allowCancelPending === b.allowCancelPending &&
    a.chess960 === b.chess960
  );
}

export function isClassicRules(r: RuleConfig): boolean {
  return (
    !r.delayedKingAttack &&
    r.directSwap === DirectSwapRule.DestroyBoth &&
    !r.selfCaptureThreatened &&
    !r.chess960
  );
}

export interface Move {
  from: number;
  to: number;
  promotion: PieceType;
  flags: number;
}

export function isValidMoveObj(m: Move | null | undefined): m is Move {
  return !!m && m.from >= 0 && m.from < 64 && m.to >= 0 && m.to < 64 && m.from !== m.to;
}

export function movesMatch(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && a.promotion === b.promotion;
}

export function moveToUci(m: Move): string {
  if (!isValidMoveObj(m)) return '0000';
  let s = squareToString(m.from) + squareToString(m.to);
  if (m.promotion !== PieceType.None) {
    s +=
      m.promotion === PieceType.Queen ? 'q' :
      m.promotion === PieceType.Rook ? 'r' :
      m.promotion === PieceType.Bishop ? 'b' : 'n';
  }
  return s;
}

export const CastleRights = {
  None: 0,
  WK: 1 << 0,
  WQ: 1 << 1,
  BK: 1 << 2,
  BQ: 1 << 3,
} as const;

export const EventFlags = {
  None: 0,
  WhiteCapture: 1 << 0,
  BlackCapture: 1 << 1,
  WhiteEnPassant: 1 << 2,
  BlackEnPassant: 1 << 3,
  WhiteSwerved: 1 << 4,
  BlackSwerved: 1 << 5,
  SameSquareCollision: 1 << 6,
  HeadOnCollision: 1 << 7,
  RookCollision: 1 << 8,
  KingCapturedPawn: 1 << 9,
  WhitePromotion: 1 << 10,
  BlackPromotion: 1 << 11,
  WhiteCastle: 1 << 12,
  BlackCastle: 1 << 13,
  WhiteInCheck: 1 << 14,
  BlackInCheck: 1 << 15,
  PerpCrossing: 1 << 16,
  KingLost: 1 << 17,
  WhiteSelfCapture: 1 << 18,
  BlackSelfCapture: 1 << 19,
  SwapBounced: 1 << 20,
  DelayedKingCancelled: 1 << 21,
  SelfCaptureCounter: 1 << 22,
} as const;

export const GameResult = {
  Ongoing: 0,
  WhiteWinsCheckmate: 1,
  BlackWinsCheckmate: 2,
  WhiteWinsKingCaptured: 3,
  BlackWinsKingCaptured: 4,
  WhiteWinsTimeout: 5,
  BlackWinsTimeout: 6,
  DrawMutualCheckmate: 7,
  DrawMutualKingDestruction: 8,
  DrawStalemate: 9,
  DrawInsufficientMaterial: 10,
  DrawThreefoldRepetition: 11,
  DrawFiftyMoveRule: 12,
  DrawDoubleTimeout: 13,
  WhiteWinsResign: 14,
  BlackWinsResign: 15,
} as const;
export type GameResult = (typeof GameResult)[keyof typeof GameResult];

export function isGameOver(r: GameResult): boolean {
  return r !== GameResult.Ongoing;
}

export function isValidFileRank(file: number, rank: number): boolean {
  return file >= 0 && file < 8 && rank >= 0 && rank < 8;
}

export function isValidSquare(sq: number): boolean {
  return sq >= 0 && sq < 64;
}

export function fileOf(sq: number): number {
  return sq & 7;
}

export function rankOf(sq: number): number {
  return sq >> 3;
}

export function makeSquare(file: number, rank: number): number {
  return (rank << 3) | file;
}

export function squareToString(sq: number): string {
  if (!isValidSquare(sq)) return '--';
  return String.fromCharCode(97 + fileOf(sq)) + String(rankOf(sq) + 1);
}

export function squareFromString(s: string): number {
  if (s.length !== 2) return -1;
  const f = s.charCodeAt(0) - 97;
  const r = s.charCodeAt(1) - 49;
  if (!isValidFileRank(f, r)) return -1;
  return makeSquare(f, r);
}

export interface BoardSnapshot {
  squares: number[]; // 64 packed ints: 0 = empty, else ((side << 3) | type)
  castlingRights: number;
  castleRookFile?: [number, number, number, number]; // [WK, WQ, BK, BQ]
  epSquare: [number, number];
  koBanSquare: [number, number];
  halfmoveClock: number;
  fullmoveNumber: number;
  hash: string; // bigint decimal/hex string for JSON serialization
}

export interface MoveAnimTrack {
  piece: Piece;
  from: number;
  to: number;
  destroyed: boolean;
  promoted: boolean;
  promoType: PieceType;
  isCastleRook: boolean;
  didCapture: boolean;
  targetSwerved: boolean;
  bouncedHome: boolean;
  delayedSecond: boolean;
  collideSq: number;
}

export interface RoundResolution {
  roundNumber: number;
  prevFen: string;
  nextFen: string;
  whiteMove: Move;
  blackMove: Move;
  events: number;
  collisionSq: number;
  collisionSq2: number;
  swerveSq: number;
  swerveSq2: number;
  lostWhitePieces: Piece[];
  lostBlackPieces: Piece[];
  animTracks: MoveAnimTrack[];
  result: GameResult;
  whiteSan: string;
  blackSan: string;
  shortEventRu: string;
  summaryRu: string;
}
