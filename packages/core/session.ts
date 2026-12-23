import { BoardState } from './board';
import { validateMove } from './movegen';
import { resolveRound } from './resolver';
import {
  GameResult,
  type Move,
  type Piece,
  type RoundResolution,
  type RuleConfig,
  Side,
  defaultRuleConfig,
  isGameOver,
} from './types';

export class GameSession {
  public initialBoard: BoardState;
  public board: BoardState;
  public rules: RuleConfig;
  public history: RoundResolution[] = [];
  public redoStack: RoundResolution[] = [];
  public lostWhite: Piece[] = [];
  public lostBlack: Piece[] = [];
  public result: GameResult = GameResult.Ongoing;
  private hashCounts = new Map<string, number>();

  constructor(startBoard?: BoardState, rules?: RuleConfig) {
    this.rules = rules ? { ...rules } : defaultRuleConfig();
    this.initialBoard = startBoard ? startBoard.clone() : BoardState.initial();
    this.board = this.initialBoard.clone();
    this.rebuildHashCounts();
  }

  reset(startBoard: BoardState = BoardState.initial(), rules?: RuleConfig): void {
    if (rules) this.rules = { ...rules };
    this.initialBoard = startBoard.clone();
    this.initialBoard.updateHash();
    this.board = this.initialBoard.clone();
    this.history = [];
    this.redoStack = [];
    this.lostWhite = [];
    this.lostBlack = [];
    this.result = GameResult.Ongoing;
    this.rebuildHashCounts();
  }

  boardAtRound(roundIndex: number): BoardState {
    if (roundIndex <= 0 || this.history.length === 0) return this.initialBoard.clone();
    if (roundIndex >= this.history.length) return this.board.clone();
    return BoardState.fromFen(this.history[roundIndex - 1].nextFen);
  }

  setResult(result: GameResult): void {
    if (this.result === GameResult.Ongoing) {
      this.result = result;
    }
  }

  commitRound(
    whiteMove: Pick<Move, 'from' | 'to' | 'promotion'>,
    blackMove: Pick<Move, 'from' | 'to' | 'promotion'>,
  ): RoundResolution | null {
    if (isGameOver(this.result)) return null;
    if (!validateMove(this.board, Side.White, whiteMove, this.rules)) return null;
    if (!validateMove(this.board, Side.Black, blackMove, this.rules)) return null;

    const { res, nextState } = resolveRound(
      this.board,
      whiteMove,
      blackMove,
      this.rules,
      this.hashCounts,
    );
    res.roundNumber = this.history.length + 1;
    this.board = nextState;
    this.history.push(res);
    this.redoStack = [];
    const key = this.board.hash.toString(16);
    this.hashCounts.set(key, (this.hashCounts.get(key) ?? 0) + 1);
    this.lostWhite.push(...res.lostWhitePieces);
    this.lostBlack.push(...res.lostBlackPieces);
    this.result = res.result;
    return res;
  }

  undoRound(): boolean {
    const last = this.history.pop();
    if (!last) return false;
    this.redoStack.push(last);
    this.board =
      this.history.length === 0
        ? this.initialBoard.clone()
        : BoardState.fromFen(this.history[this.history.length - 1].nextFen);
    this.result = GameResult.Ongoing;
    this.rebuildLostAndHashes();
    return true;
  }

  redoRound(): RoundResolution | null {
    const item = this.redoStack.pop();
    if (!item) return null;
    this.history.push(item);
    this.board = BoardState.fromFen(item.nextFen);
    this.result = item.result;
    this.rebuildLostAndHashes();
    return item;
  }

  private rebuildHashCounts(): void {
    this.hashCounts.clear();
    const key0 = this.initialBoard.hash.toString(16);
    this.hashCounts.set(key0, 1);
  }

  private rebuildLostAndHashes(): void {
    this.lostWhite = [];
    this.lostBlack = [];
    this.rebuildHashCounts();
    for (const r of this.history) {
      this.lostWhite.push(...r.lostWhitePieces);
      this.lostBlack.push(...r.lostBlackPieces);
      const b = BoardState.fromFen(r.nextFen);
      const k = b.hash.toString(16);
      this.hashCounts.set(k, (this.hashCounts.get(k) ?? 0) + 1);
    }
  }
}
