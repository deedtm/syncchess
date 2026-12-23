import {
  BoardState,
  EventFlags,
  type Move,
  MoveFlags,
  type Piece,
  PieceType,
  type RoundResolution,
  Side,
  castleKingDest,
  fileOf,
  isEmptyPiece,
  makeSquare,
  moveLandingSquare,
  pieceCode,
  rankOf,
  squareToString,
} from '@syncchess/core';
import { type Locale, t } from '../i18n';
import type { GameMode } from '../state/settings';
import { BOT_ICON_SVG } from './botTaunts';
import { ICONS } from './icons';

export interface BoardViewState {
  locale: Locale;
  phase: 'lobby' | 'ingame';
  mode: GameMode;
  setupMode: boolean;
  sandboxSubMode?: 'setup' | 'play';
  board: BoardState;
  flipped: boolean;
  selectedSq: number;
  legalMovesForSelected: Move[];
  lastRound: RoundResolution | null;
  pendingWhite: Move | null;
  pendingBlack: Move | null;
  revealWhitePending: boolean;
  opponentLocked: Side | null;
  hotseatCurtain: boolean;
  activeSideLabel: string;
  activeTurnSide: Side | null;
  whiteTimeMs: number;
  blackTimeMs: number;
  hasTimer: boolean;
  roundNumber: number;
  clocksTickingWhite: boolean;
  clocksTickingBlack: boolean;
  lostWhite: Piece[];
  lostBlack: Piece[];
  replayRoundIdx: number | null;
  lobbyBrush: Piece | null;
  stagedConfirmMove: Move | null;
  stagedConfirmSide: Side | null;
  tentativeMove: Move | null;
  tentativeSide: Side | null;
  canCancelTentative: boolean;
  whiteLabel?: string;
  blackLabel?: string;
  botSide?: Side | null;
  mobileStatusText?: string | null;
  mobileMovesSnippet?: string;
  canUndo?: boolean;
  canStepBack?: boolean;
  canStepForward?: boolean;
  isGameOver?: boolean;
}

export interface BoardCallbacks {
  onSquareClick: (sq: number) => void;
  onPieceSelect: (sq: number) => void;
  onClearSelection: () => void;
  onPieceDrop: (fromSq: number, toSq: number) => void;
  onLobbyPlace: (piece: Piece, toSq: number) => void;
  onLobbyMove: (fromSq: number, toSq: number) => void;
  onLobbyRemove: (sq: number) => void;
  onLobbyBrushSelect: (piece: Piece | null) => void;
  onFlip: () => void;
  onLobbyReset: () => void;
  onLobby960?: () => void;
  onLobbyClear: () => void;
  onToggleSandboxMode?: () => void;
  onBotSyllable?: (step: number, ch?: string) => void;
  onConfirmStaged: () => void;
  onCancelStaged: () => void;
  onCancelTentative: () => void;
  onOpenCurtain: () => void;
  onToggleDrawer: () => void;
  onStepBack: () => void;
  onStepForward: () => void;
  onUndo: () => void;
  onResign: () => void;
  onExitToLobby: () => void;
}

const PIECE_VALUES: Record<PieceType, number> = {
  [PieceType.None]: 0,
  [PieceType.Pawn]: 1,
  [PieceType.Knight]: 3,
  [PieceType.Bishop]: 3,
  [PieceType.Rook]: 5,
  [PieceType.Queen]: 9,
  [PieceType.King]: 0,
};

function formatClock(ms: number): string {
  const clamped = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function calcMaterial(board: BoardState, side: Side): number {
  let sum = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = board.at(sq);
    if (!isEmptyPiece(p) && p.side === side) sum += PIECE_VALUES[p.type];
  }
  return sum;
}

function sqToGridXY(sq: number, flipped: boolean): { col: number; row: number } {
  const f = fileOf(sq);
  const r = rankOf(sq);
  return {
    col: flipped ? 7 - f : f,
    row: flipped ? r : 7 - r,
  };
}

function sortCaptured(pieces: Piece[]): Piece[] {
  return [...pieces].sort((a, b) => PIECE_VALUES[b.type] - PIECE_VALUES[a.type]);
}

const TRAY_TYPES: PieceType[] = [
  PieceType.Queen,
  PieceType.Rook,
  PieceType.Bishop,
  PieceType.Knight,
  PieceType.Pawn,
  PieceType.King,
];

export class BoardView {
  private readonly root: HTMLElement;
  private readonly cb: BoardCallbacks;

  private columnEl!: HTMLElement;
  private mobileTopBarEl!: HTMLElement;
  private mobileActionBarEl!: HTMLElement;
  private topBarEl!: HTMLElement;
  private bottomBarEl!: HTMLElement;
  private boardFrameEl!: HTMLElement;
  private gridEl!: HTMLElement;
  private animLayerEl!: HTMLElement;
  private curtainEl!: HTMLElement;
  private botSpeechEl!: HTMLElement;
  private botAvatarEl!: HTMLElement;
  private botSpeechNameEl!: HTMLElement;
  private botSpeechTextEl!: HTMLElement;
  private botTypeTimer: number | null = null;
  private botHideTimer: number | null = null;

  private dragGhostEl: HTMLImageElement | null = null;
  private dragSource:
    | { kind: 'board'; fromSq: number; piece: Piece; wasAlreadySelected: boolean }
    | { kind: 'tray'; piece: Piece }
    | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;
  private lastHoverSq = -1;
  private lastState: BoardViewState | null = null;
  private currentPhase: 'lobby' | 'ingame' | null = null;

  constructor(container: HTMLElement, callbacks: BoardCallbacks) {
    this.root = container;
    this.cb = callbacks;
    this.buildShell();
    this.bindGlobalPointer();
  }

  private buildShell(): void {
    this.root.innerHTML = '';
    this.mobileTopBarEl = document.createElement('div');
    this.mobileTopBarEl.className = 'mobile-top-bar';

    this.mobileActionBarEl = document.createElement('div');
    this.mobileActionBarEl.className = 'mobile-action-bar';

    this.columnEl = document.createElement('div');
    this.columnEl.className = 'board-column';

    this.topBarEl = document.createElement('div');
    this.boardFrameEl = document.createElement('div');
    this.boardFrameEl.className = 'board-frame';

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'board-grid';
    this.gridEl.setAttribute('role', 'grid');
    this.gridEl.setAttribute('aria-label', '8 by 8 chess board');

    this.animLayerEl = document.createElement('div');
    this.animLayerEl.className = 'anim-layer';
    this.animLayerEl.setAttribute('aria-hidden', 'true');

    this.curtainEl = document.createElement('div');
    this.curtainEl.className = 'privacy-curtain';
    this.curtainEl.hidden = true;

    this.boardFrameEl.append(this.gridEl, this.animLayerEl, this.curtainEl);

    this.bottomBarEl = document.createElement('div');

    this.botSpeechEl = document.createElement('div');
    this.botSpeechEl.className = 'bot-speech-popover is-top';
    this.botSpeechEl.setAttribute('role', 'status');
    this.botSpeechEl.setAttribute('aria-live', 'polite');
    this.botSpeechEl.hidden = true;
    this.botAvatarEl = document.createElement('div');
    this.botAvatarEl.className = 'bot-avatar';
    this.botAvatarEl.setAttribute('aria-hidden', 'true');
    const bubble = document.createElement('div');
    bubble.className = 'bot-bubble';
    this.botSpeechNameEl = document.createElement('span');
    this.botSpeechNameEl.className = 'bot-bubble-name';
    this.botSpeechTextEl = document.createElement('p');
    this.botSpeechTextEl.className = 'bot-bubble-text';
    bubble.append(this.botSpeechNameEl, this.botSpeechTextEl);
    this.botSpeechEl.append(this.botAvatarEl, bubble);
    this.botSpeechEl.addEventListener('click', () => this.hideBotSpeech());
    this.boardFrameEl.appendChild(this.botSpeechEl);

    this.columnEl.append(this.topBarEl, this.boardFrameEl, this.bottomBarEl);
    this.root.append(this.mobileTopBarEl, this.columnEl, this.mobileActionBarEl);

    this.gridEl.addEventListener('contextmenu', (e) => {
      if (!this.lastState || !this.lastState.setupMode) return;
      e.preventDefault();
      const sq = this.hitTestSquare(e.clientX, e.clientY);
      if (sq >= 0) this.cb.onLobbyRemove(sq);
    });
  }

  private hitTestSquare(clientX: number, clientY: number): number {
    if (!this.lastState) return -1;
    const r = this.gridEl.getBoundingClientRect();
    if (clientX < r.left || clientX >= r.right || clientY < r.top || clientY >= r.bottom) {
      return -1;
    }
    const col = Math.floor(((clientX - r.left) / r.width) * 8);
    const row = Math.floor(((clientY - r.top) / r.height) * 8);
    if (col < 0 || col > 7 || row < 0 || row > 7) return -1;
    const f = this.lastState.flipped ? 7 - col : col;
    const rk = this.lastState.flipped ? row : 7 - row;
    return makeSquare(f, rk);
  }

  private setHoverHighlight(sq: number): void {
    if (sq === this.lastHoverSq) return;
    if (this.lastHoverSq >= 0) {
      const prev = this.gridEl.querySelector<HTMLElement>(`[data-sq="${this.lastHoverSq}"]`);
      prev?.classList.remove('is-drag-over');
    }
    this.lastHoverSq = sq;
    if (sq >= 0) {
      const next = this.gridEl.querySelector<HTMLElement>(`[data-sq="${sq}"]`);
      next?.classList.add('is-drag-over');
    }
  }

  private createDragGhost(piece: Piece, clientX: number, clientY: number): void {
    this.removeDragGhost();
    const img = document.createElement('img');
    img.src = `./pieces/${pieceCode(piece)}.svg`;
    img.alt = '';
    img.className = 'drag-ghost';
    const sqSize = this.gridEl.getBoundingClientRect().width / 8 || 64;
    const size = Math.round(sqSize * 1.05);
    img.style.width = `${size}px`;
    img.style.height = `${size}px`;
    img.style.transform = `translate3d(${clientX - size / 2}px, ${clientY - size / 2}px, 0)`;
    document.body.appendChild(img);
    this.dragGhostEl = img;
  }

  private moveDragGhost(clientX: number, clientY: number): void {
    if (!this.dragGhostEl) return;
    const size = Number.parseFloat(this.dragGhostEl.style.width) || 64;
    this.dragGhostEl.style.transform = `translate3d(${clientX - size / 2}px, ${clientY - size / 2}px, 0)`;
  }

  private removeDragGhost(): void {
    this.dragGhostEl?.remove();
    this.dragGhostEl = null;
    this.setHoverHighlight(-1);
  }

  private bindGlobalPointer(): void {
    window.addEventListener('pointermove', (e) => {
      if (!this.dragSource) return;
      const dist = Math.hypot(e.clientX - this.dragStartX, e.clientY - this.dragStartY);
      if (!this.dragMoved && dist > 4) {
        this.dragMoved = true;
        this.createDragGhost(this.dragSource.piece, e.clientX, e.clientY);
        if (this.dragSource.kind === 'board') {
          const img = this.gridEl.querySelector<HTMLImageElement>(
            `[data-sq="${this.dragSource.fromSq}"] .piece-img`,
          );
          img?.classList.add('is-ghosted');
        }
      }
      if (this.dragMoved) {
        this.moveDragGhost(e.clientX, e.clientY);
        this.setHoverHighlight(this.hitTestSquare(e.clientX, e.clientY));
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (!this.dragSource) return;
      const src = this.dragSource;
      const moved = this.dragMoved;
      this.dragSource = null;
      this.dragMoved = false;
      this.removeDragGhost();

      if (!this.lastState) return;
      const dropSq = this.hitTestSquare(e.clientX, e.clientY);

      if (src.kind === 'tray') {
        if (moved && dropSq >= 0) {
          this.cb.onLobbyPlace(src.piece, dropSq);
        } else if (!moved) {
          this.cb.onLobbyBrushSelect(src.piece);
        }
        return;
      }

      if (src.kind === 'board') {
        const img = this.gridEl.querySelector<HTMLImageElement>(
          `[data-sq="${src.fromSq}"] .piece-img`,
        );
        img?.classList.remove('is-ghosted');

        if (moved) {
          if (this.lastState.setupMode) {
            if (dropSq < 0) this.cb.onLobbyRemove(src.fromSq);
            else if (dropSq !== src.fromSq) this.cb.onLobbyMove(src.fromSq, dropSq);
          } else if (dropSq >= 0 && dropSq !== src.fromSq) {
            this.cb.onPieceDrop(src.fromSq, dropSq);
          }
          // Dropped back on origin or off-board: keep selection so legal moves stay visible!
        } else {
          if (this.lastState.setupMode) {
            this.cb.onSquareClick(src.fromSq);
          } else if (src.wasAlreadySelected) {
            this.cb.onClearSelection();
          }
          // Fresh click already selected on pointerdown; keep legal moves visible!
        }
      }
    });

    window.addEventListener('pointercancel', () => {
      if (!this.dragSource) return;
      const src = this.dragSource;
      this.dragSource = null;
      this.dragMoved = false;
      this.removeDragGhost();
      if (src.kind === 'board') {
        const img = this.gridEl.querySelector<HTMLImageElement>(
          `[data-sq="${src.fromSq}"] .piece-img`,
        );
        img?.classList.remove('is-ghosted');
      }
    });
  }

  render(state: BoardViewState): void {
    this.lastState = state;
    this.currentPhase = state.phase;
    this.gridEl.setAttribute('aria-label', t(state.locale, 'boardAria'));

    if (state.phase === 'lobby') {
      this.mobileTopBarEl.hidden = true;
      this.mobileActionBarEl.hidden = true;
    } else {
      this.mobileTopBarEl.hidden = false;
      this.mobileActionBarEl.hidden = false;
      this.renderMobileBars(state);
    }

    if (state.setupMode) {
      this.hideBotSpeech();
      this.renderLobbyTrays(state);
    } else {
      this.renderPlayerBars(state);
    }

    this.renderSquares(state);
    this.renderCurtain(state);
  }

  private renderMobileBars(state: BoardViewState): void {
    const loc = state.locale;
    const ticker = document.createElement('button');
    ticker.type = 'button';
    ticker.className = 'mobile-ticker';
    ticker.setAttribute('aria-label', t(loc, 'openJournalAria'));
    const txt = state.mobileMovesSnippet || state.mobileStatusText || 'SyncChess';
    ticker.textContent = txt;
    ticker.addEventListener('click', this.cb.onToggleDrawer);

    const topMenu = document.createElement('button');
    topMenu.type = 'button';
    topMenu.className = 'mobile-bar-btn';
    topMenu.innerHTML = ICONS.menu;
    topMenu.setAttribute('aria-label', t(loc, 'menuAria'));
    topMenu.addEventListener('click', this.cb.onToggleDrawer);

    if (state.mode === 'sandbox' && this.cb.onToggleSandboxMode) {
      const isSetup = state.sandboxSubMode === 'setup';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = isSetup
        ? 'mobile-sandbox-toggle is-to-play'
        : 'mobile-sandbox-toggle is-to-setup';
      toggle.textContent = t(loc, isSetup ? 'switchToPlay' : 'switchToSetup');
      toggle.addEventListener('click', this.cb.onToggleSandboxMode);
      this.mobileTopBarEl.replaceChildren(ticker, toggle, topMenu);
    } else {
      this.mobileTopBarEl.replaceChildren(ticker, topMenu);
    }

    const mkAct = (
      iconHtml: string,
      label: string,
      onClick: () => void,
      disabled = false,
      danger = false,
    ): HTMLButtonElement => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = danger ? 'mobile-act-btn is-danger' : 'mobile-act-btn';
      b.innerHTML = `<span class="mobile-act-icon">${iconHtml}</span><span class="mobile-act-lbl">${label}</span>`;
      b.setAttribute('aria-label', label);
      b.disabled = disabled;
      b.addEventListener('click', onClick);
      return b;
    };

    const isLocalFree = state.mode !== 'online' && state.mode !== 'bot';
    const menuBtn = mkAct(ICONS.menu, t(loc, 'menuShort'), this.cb.onToggleDrawer);
    const backBtn =
      isLocalFree && state.replayRoundIdx === null && state.canUndo
        ? mkAct(ICONS.undo, t(loc, 'undo'), this.cb.onUndo)
        : mkAct(ICONS.prev, t(loc, 'backShort'), this.cb.onStepBack, !state.canStepBack);
    const fwdBtn = mkAct(ICONS.next, t(loc, 'fwdShort'), this.cb.onStepForward, !state.canStepForward);
    const flipBtn = mkAct(ICONS.flip, t(loc, 'flipShort'), this.cb.onFlip);
    const endBtn =
      !isLocalFree && !state.isGameOver
        ? mkAct(ICONS.flag, t(loc, 'resign'), this.cb.onResign, false, true)
        : mkAct(ICONS.back, t(loc, 'exit'), this.cb.onExitToLobby);

    this.mobileActionBarEl.replaceChildren(menuBtn, backBtn, fwdBtn, flipBtn, endBtn);
  }

  updateClocksOnly(
    whiteMs: number,
    blackMs: number,
    tickW: boolean,
    tickB: boolean,
    flipped: boolean,
  ): void {
    if (this.currentPhase !== 'ingame' || !this.lastState || this.lastState.setupMode) return;
    const topSide = flipped ? Side.White : Side.Black;
    const botSide = flipped ? Side.Black : Side.White;
    const updateBox = (el: HTMLElement, ms: number, ticking: boolean) => {
      const box = el.querySelector<HTMLElement>('.clock-box');
      if (!box) return;
      box.textContent = formatClock(ms);
      box.classList.toggle('is-ticking', ticking);
      box.classList.toggle('is-low', ms <= 20000 && ms > 0);
    };
    updateBox(this.topBarEl, topSide === Side.White ? whiteMs : blackMs, topSide === Side.White ? tickW : tickB);
    updateBox(this.bottomBarEl, botSide === Side.White ? whiteMs : blackMs, botSide === Side.White ? tickW : tickB);
  }

  private renderLobbyTrays(state: BoardViewState): void {
    const buildTray = (side: Side, withTools: boolean): HTMLElement => {
      const bar = document.createElement('div');
      bar.className = 'tray-bar';

      const piecesRow = document.createElement('div');
      piecesRow.className = 'tray-pieces';
      for (const pt of TRAY_TYPES) {
        const piece: Piece = { side, type: pt };
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'spare-btn';
        const isSel =
          state.lobbyBrush &&
          state.lobbyBrush.side === side &&
          state.lobbyBrush.type === pt;
        if (isSel) btn.classList.add('is-selected');
        btn.setAttribute(
          'aria-label',
          `${side === Side.White ? t(state.locale, 'white') : t(state.locale, 'black')} ${pt}`,
        );
        const img = document.createElement('img');
        img.src = `./pieces/${pieceCode(piece)}.svg`;
        img.alt = '';
        img.draggable = false;
        btn.appendChild(img);

        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          this.dragSource = { kind: 'tray', piece };
          this.dragStartX = e.clientX;
          this.dragStartY = e.clientY;
          this.dragMoved = false;
        });

        piecesRow.appendChild(btn);
      }
      bar.appendChild(piecesRow);

      if (withTools) {
        const tools = document.createElement('div');
        tools.className = 'tray-tools';

        const mkTool = (html: string, label: string, onClick: () => void) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'icon-btn';
          b.innerHTML = html;
          b.setAttribute('aria-label', label);
          b.title = label;
          b.addEventListener('click', onClick);
          return b;
        };

        tools.append(
          mkTool(ICONS.flip, t(state.locale, 'flip'), this.cb.onFlip),
          mkTool(ICONS.reset, t(state.locale, 'resetBoard'), this.cb.onLobbyReset),
        );
        if (this.cb.onLobby960) {
          tools.appendChild(mkTool(ICONS.chess960, t(state.locale, 'random960'), this.cb.onLobby960));
        }
        tools.appendChild(mkTool(ICONS.trash, t(state.locale, 'clearBoard'), this.cb.onLobbyClear));
        bar.appendChild(tools);
      }
      return bar;
    };

    const topSide = state.flipped ? Side.White : Side.Black;
    const botSide = state.flipped ? Side.Black : Side.White;
    this.topBarEl.className = '';
    this.topBarEl.replaceChildren(buildTray(topSide, false));
    this.bottomBarEl.className = '';
    this.bottomBarEl.replaceChildren(buildTray(botSide, true));
  }

  private renderPlayerBars(state: BoardViewState): void {
    const wMat = calcMaterial(state.board, Side.White);
    const bMat = calcMaterial(state.board, Side.Black);

    const buildBar = (side: Side): HTMLElement => {
      const bar = document.createElement('div');
      bar.className = 'player-bar';
      const isTurn = state.activeTurnSide === side && state.replayRoundIdx === null;
      if (isTurn) bar.classList.add('is-active');

      const meta = document.createElement('div');
      meta.className = 'player-meta';

      if (state.botSide === side) {
        const icon = document.createElement('span');
        icon.className = 'player-bot-icon';
        icon.innerHTML = BOT_ICON_SVG;
        icon.setAttribute('aria-hidden', 'true');
        meta.appendChild(icon);
      } else {
        const dot = document.createElement('span');
        dot.className = `player-dot ${side === Side.White ? 'white' : 'black'}`;
        meta.appendChild(dot);
      }

      const name = document.createElement('span');
      name.className = 'player-name';
      name.textContent =
        side === Side.White
          ? (state.whiteLabel ?? t(state.locale, 'white'))
          : (state.blackLabel ?? t(state.locale, 'black'));
      meta.appendChild(name);

      const locked =
        (side === Side.White && state.pendingWhite !== null && state.mode !== 'online' && state.mode !== 'bot') ||
        (state.tentativeMove !== null && state.tentativeSide === side) ||
        state.opponentLocked === side;
      if (locked) {
        const badge = document.createElement('span');
        badge.className = 'locked-badge';
        badge.innerHTML = `${ICONS.check}<span>${t(state.locale, 'ready')}</span>`;
        meta.appendChild(badge);
      }

      const hasTentativeHere =
        state.phase === 'ingame' &&
        state.replayRoundIdx === null &&
        state.tentativeMove !== null &&
        state.tentativeSide === side;
      const hasStagedHere =
        state.phase === 'ingame' &&
        state.replayRoundIdx === null &&
        state.stagedConfirmMove !== null &&
        state.stagedConfirmSide === side;

      const captured = sortCaptured(side === Side.White ? state.lostBlack : state.lostWhite);
      if (captured.length > 0 && !(hasTentativeHere && state.canCancelTentative) && !hasStagedHere) {
        const strip = document.createElement('div');
        strip.className = 'captured-strip';
        for (const p of captured.slice(0, 12)) {
          const img = document.createElement('img');
          img.src = `./pieces/${pieceCode(p)}.svg`;
          img.alt = '';
          strip.appendChild(img);
        }
        meta.appendChild(strip);
      }

      const diff = side === Side.White ? wMat - bMat : bMat - wMat;
      if (diff > 0 && !(hasTentativeHere && state.canCancelTentative) && !hasStagedHere) {
        const adv = document.createElement('span');
        adv.className = 'material-adv';
        adv.textContent = `+${diff}`;
        meta.appendChild(adv);
      }

      bar.appendChild(meta);

      // Inline contextual move controls inside fixed-height player bar (zero board jump!)
      if (hasTentativeHere && state.canCancelTentative) {
        const actions = document.createElement('div');
        actions.className = 'bar-actions';
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'bar-action-btn is-cancel';
        cancel.textContent = t(state.locale, 'cancel');
        cancel.addEventListener('click', this.cb.onCancelTentative);
        actions.appendChild(cancel);
        bar.appendChild(actions);
      } else if (hasStagedHere) {
        const actions = document.createElement('div');
        actions.className = 'bar-actions';
        const ok = document.createElement('button');
        ok.type = 'button';
        ok.className = 'bar-action-btn is-primary';
        ok.textContent = t(state.locale, 'ok');
        ok.setAttribute('aria-label', t(state.locale, 'confirmMove'));
        ok.addEventListener('click', this.cb.onConfirmStaged);
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'bar-action-btn is-cancel';
        cancel.textContent = t(state.locale, 'cancel');
        cancel.addEventListener('click', this.cb.onCancelStaged);
        actions.append(ok, cancel);
        bar.appendChild(actions);
      }

      if (state.hasTimer) {
        const ms = side === Side.White ? state.whiteTimeMs : state.blackTimeMs;
        const tick = side === Side.White ? state.clocksTickingWhite : state.clocksTickingBlack;
        const clock = document.createElement('div');
        clock.className = 'clock-box';
        if (tick) clock.classList.add('is-ticking');
        if (ms <= 20000 && ms > 0) clock.classList.add('is-low');
        clock.textContent = formatClock(ms);
        bar.appendChild(clock);
      }
      return bar;
    };

    const topSide = state.flipped ? Side.White : Side.Black;
    const botSide = state.flipped ? Side.Black : Side.White;
    this.topBarEl.className = '';
    this.topBarEl.replaceChildren(buildBar(topSide));
    this.bottomBarEl.className = '';
    this.bottomBarEl.replaceChildren(buildBar(botSide));
  }

  private renderSquares(state: BoardViewState): void {
    const legalMap = new Map<number, Move>();
    for (const m of state.legalMovesForSelected) {
      // Keep first representative per destination square
      if (!legalMap.has(m.to)) legalMap.set(m.to, m);
      // Chess960 castling: allow clicking/dragging either own rook OR g1/c1/g8/c8
      const isCastle = (m.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0;
      if (isCastle && state.activeTurnSide !== null) {
        const kDest = castleKingDest(state.activeTurnSide, m.flags);
        if (kDest >= 0 && kDest !== m.from && !legalMap.has(kDest)) {
          legalMap.set(kDest, m);
        }
      }
    }

    const wCheckSq = state.board.isInCheck(Side.White) ? state.board.findKing(Side.White) : -1;
    const bCheckSq = state.board.isInCheck(Side.Black) ? state.board.findKing(Side.Black) : -1;

    const last = state.lastRound;
    const lastWSq = new Set<number>();
    const lastBSq = new Set<number>();
    if (last && !state.setupMode) {
      lastWSq.add(last.whiteMove.from);
      lastWSq.add(moveLandingSquare(Side.White, last.whiteMove));
      lastBSq.add(last.blackMove.from);
      lastBSq.add(moveLandingSquare(Side.Black, last.blackMove));
    }

    const previewMove =
      !state.setupMode && state.replayRoundIdx === null
        ? (state.stagedConfirmMove ??
          state.tentativeMove ??
          (state.mode === 'sandbox' && state.revealWhitePending ? state.pendingWhite : null))
        : null;
    const previewSide =
      state.stagedConfirmMove
        ? state.stagedConfirmSide
        : state.tentativeMove
          ? state.tentativeSide
          : Side.White;
    const previewDestSq =
      previewMove && previewSide !== null
        ? moveLandingSquare(previewSide, previewMove)
        : previewMove
          ? previewMove.to
          : -1;
    const previewFromPiece = previewMove ? state.board.at(previewMove.from) : null;
    const previewPiece =
      previewMove && previewFromPiece && !isEmptyPiece(previewFromPiece)
        ? {
            side: previewSide ?? previewFromPiece.side,
            type:
              (previewMove.flags & MoveFlags.Promotion) && previewMove.promotion !== PieceType.None
                ? previewMove.promotion
                : previewFromPiece.type,
          }
        : null;

    const frag = document.createDocumentFragment();
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const f = state.flipped ? 7 - col : col;
        const r = state.flipped ? row : 7 - row;
        const sq = makeSquare(f, r);
        const isDark = (f + r) % 2 === 0;

        const cell = document.createElement('div');
        cell.className = 'sq';
        cell.dataset.sq = String(sq);
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-label', squareToString(sq));
        if (isDark) cell.classList.add('is-dark');
        if (sq === state.selectedSq) cell.classList.add('is-selected');
        const inW = lastWSq.has(sq);
        const inB = lastBSq.has(sq);
        if (inW && inB) cell.classList.add('is-last-both');
        else if (inW) cell.classList.add('is-last-w');
        else if (inB) cell.classList.add('is-last-b');
        if (sq === wCheckSq || sq === bCheckSq) cell.classList.add('is-check');
        if (
          !state.setupMode &&
          state.replayRoundIdx === null &&
          state.activeTurnSide !== null &&
          state.board.koBanSquare[state.activeTurnSide] === sq
        ) {
          cell.classList.add('is-ko-banned');
          const badge = document.createElement('span');
          badge.className = 'ko-badge';
          badge.setAttribute('aria-hidden', 'true');
          badge.innerHTML =
            '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10" cy="10" r="7"/><line x1="5.2" y1="14.8" x2="14.8" y2="5.2"/></svg>';
          cell.appendChild(badge);
        }

        if (col === 0) {
          const rkLabel = document.createElement('span');
          rkLabel.className = 'sq-coord rank';
          rkLabel.textContent = String(r + 1);
          rkLabel.setAttribute('aria-hidden', 'true');
          cell.appendChild(rkLabel);
        }
        if (row === 7) {
          const flLabel = document.createElement('span');
          flLabel.className = 'sq-coord file';
          flLabel.textContent = String.fromCharCode(97 + f);
          flLabel.setAttribute('aria-hidden', 'true');
          cell.appendChild(flLabel);
        }

        const p = state.board.at(sq);
        if (!isEmptyPiece(p)) {
          const img = document.createElement('img');
          img.src = `./pieces/${pieceCode(p)}.svg`;
          img.alt = '';
          img.draggable = false;
          if (previewMove && sq === previewMove.from) {
            img.className = 'piece-img is-tentative-origin';
          } else if (previewMove && sq === previewDestSq) {
            img.className = 'piece-img is-tentative-target';
          } else {
            img.className = 'piece-img';
          }
          cell.appendChild(img);
        }
        if (previewMove && sq === previewDestSq && previewPiece) {
          const ghost = document.createElement('img');
          ghost.src = `./pieces/${pieceCode(previewPiece)}.svg`;
          ghost.alt = '';
          ghost.draggable = false;
          ghost.className = 'piece-img is-tentative-preview';
          cell.appendChild(ghost);
        }

        const legal = legalMap.get(sq);
        if (legal && !state.setupMode) {
          const isSelf = (legal.flags & MoveFlags.SelfCapture) !== 0;
          const isCap = !isEmptyPiece(p) || (legal.flags & MoveFlags.EnPassant) !== 0;
          if (isCap) {
            const ring = document.createElement('span');
            ring.className = isSelf ? 'move-ring is-self-capture' : 'move-ring';
            cell.appendChild(ring);
          } else {
            const dot = document.createElement('span');
            dot.className = 'move-dot';
            cell.appendChild(dot);
          }
        }

        cell.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 || state.hotseatCurtain) return;
          e.preventDefault();
          const currentPiece = state.board.at(sq);
          if (state.setupMode) {
            if (!isEmptyPiece(currentPiece)) {
              this.dragSource = { kind: 'board', fromSq: sq, piece: currentPiece, wasAlreadySelected: false };
              this.dragStartX = e.clientX;
              this.dragStartY = e.clientY;
              this.dragMoved = false;
            } else {
              this.cb.onSquareClick(sq);
            }
          } else {
            if (state.replayRoundIdx !== null) return;
            if (!isEmptyPiece(currentPiece) && !legalMap.has(sq) && state.activeTurnSide === currentPiece.side) {
              const wasAlreadySelected = state.selectedSq === sq;
              this.dragSource = { kind: 'board', fromSq: sq, piece: currentPiece, wasAlreadySelected };
              this.dragStartX = e.clientX;
              this.dragStartY = e.clientY;
              this.dragMoved = false;
              if (!wasAlreadySelected) {
                this.cb.onPieceSelect(sq);
              }
            } else {
              this.cb.onSquareClick(sq);
            }
          }
        });

        frag.appendChild(cell);
      }
    }

    this.gridEl.replaceChildren(frag);
  }

  private renderCurtain(state: BoardViewState): void {
    if (!state.hotseatCurtain || state.setupMode) {
      this.curtainEl.hidden = true;
      return;
    }
    this.curtainEl.hidden = false;
    this.curtainEl.innerHTML = '';

    const shield = document.createElement('div');
    shield.style.color = 'var(--accent)';
    shield.innerHTML = ICONS.shield;

    const h = document.createElement('h2');
    h.textContent = `${t(state.locale, 'passTurn')} ${state.activeSideLabel}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-lg';
    btn.style.maxWidth = '240px';
    btn.textContent = t(state.locale, 'openBoard');
    btn.addEventListener('click', this.cb.onOpenCurtain);

    this.curtainEl.append(shield, h, btn);
  }

  playRoundAnimation(res: RoundResolution, flipped: boolean): void {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    this.animLayerEl.innerHTML = '';
    const layerRect = this.animLayerEl.getBoundingClientRect();
    const sqSize = layerRect.width / 8;
    if (!sqSize) return;

    const toPx = (sq: number) => {
      const { col, row } = sqToGridXY(sq, flipped);
      return { x: col * sqSize, y: row * sqSize };
    };

    const hasDelayed = res.animTracks.some((t) => t.delayedSecond);
    const totalMs = hasDelayed ? 620 : 380;

    // Temporarily dim destination squares during flight
    const hiddenImgs: HTMLImageElement[] = [];
    for (const tr of res.animTracks) {
      if (!tr.destroyed && !tr.bouncedHome) {
        const dstImg = this.gridEl.querySelector<HTMLImageElement>(
          `[data-sq="${tr.to}"] .piece-img`,
        );
        if (dstImg) {
          dstImg.style.visibility = 'hidden';
          hiddenImgs.push(dstImg);
        }
      }
    }

    for (const tr of res.animTracks) {
      const wrap = document.createElement('div');
      wrap.className = 'anim-piece';
      const img = document.createElement('img');
      img.src = `./pieces/${pieceCode(tr.piece)}.svg`;
      img.alt = '';
      wrap.appendChild(img);
      this.animLayerEl.appendChild(wrap);

      const p0 = toPx(tr.from);
      const p1 = toPx(tr.destroyed && tr.collideSq >= 0 ? tr.collideSq : tr.to);
      const delay = tr.delayedSecond ? 240 : 0;
      const dur = hasDelayed ? 340 : 340;

      if (tr.bouncedHome) {
        const midX = p0.x + (p1.x - p0.x) * 0.28;
        const midY = p0.y + (p1.y - p0.y) * 0.28;
        wrap.animate(
          [
            { transform: `translate3d(${p0.x}px, ${p0.y}px, 0)` },
            { transform: `translate3d(${midX}px, ${midY}px, 0)` },
            { transform: `translate3d(${p0.x}px, ${p0.y}px, 0)` },
          ],
          { duration: dur, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
      } else if (tr.destroyed) {
        wrap.animate(
          [
            { transform: `translate3d(${p0.x}px, ${p0.y}px, 0) scale(1)`, opacity: 1 },
            { transform: `translate3d(${p1.x}px, ${p1.y}px, 0) scale(1.08)`, opacity: 1, offset: 0.72 },
            { transform: `translate3d(${p1.x}px, ${p1.y}px, 0) scale(0.15)`, opacity: 0 },
          ],
          { duration: dur, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
      } else {
        wrap.animate(
          [
            { transform: `translate3d(${p0.x}px, ${p0.y}px, 0)` },
            { transform: `translate3d(${p1.x}px, ${p1.y}px, 0)` },
          ],
          { duration: dur, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
        );
      }
    }

    const spawnRing = (sq: number, isSwerve: boolean) => {
      if (sq < 0) return;
      const p = toPx(sq);
      const ring = document.createElement('div');
      ring.className = isSwerve ? 'fx-ring is-swerve' : 'fx-ring';
      ring.style.setProperty('--tx', `${p.x}px`);
      ring.style.setProperty('--ty', `${p.y}px`);
      this.animLayerEl.appendChild(ring);
    };

    if (res.events & (EventFlags.SameSquareCollision | EventFlags.HeadOnCollision | EventFlags.SelfCaptureCounter | EventFlags.SwapBounced)) {
      setTimeout(() => {
        spawnRing(res.collisionSq, false);
        spawnRing(res.collisionSq2, false);
      }, 170);
    }
    if (res.events & (EventFlags.WhiteSwerved | EventFlags.BlackSwerved)) {
      setTimeout(() => {
        spawnRing(res.swerveSq, true);
        spawnRing(res.swerveSq2, true);
      }, 180);
    }

    window.setTimeout(() => {
      for (const img of hiddenImgs) img.style.visibility = '';
      this.animLayerEl.innerHTML = '';
    }, totalMs + 80);
  }

  hideBotSpeech(): void {
    if (this.botTypeTimer !== null) {
      window.clearTimeout(this.botTypeTimer);
      this.botTypeTimer = null;
    }
    if (this.botHideTimer !== null) {
      window.clearTimeout(this.botHideTimer);
      this.botHideTimer = null;
    }
    this.botAvatarEl.classList.remove('is-talking');
    this.botSpeechTextEl.classList.remove('is-typing');
    this.botSpeechEl.hidden = true;
  }

  showBotSpeech(botName: string, text: string, anchor: 'top' | 'bottom'): void {
    this.hideBotSpeech();
    this.botSpeechEl.classList.toggle('is-top', anchor === 'top');
    this.botSpeechEl.classList.toggle('is-bottom', anchor === 'bottom');
    this.botAvatarEl.innerHTML = BOT_ICON_SVG;
    this.botSpeechNameEl.textContent = botName;
    this.botSpeechEl.hidden = false;

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reduceMotion) {
      this.botSpeechTextEl.textContent = text;
      this.botHideTimer = window.setTimeout(() => this.hideBotSpeech(), 4800);
      return;
    }

    this.botSpeechTextEl.textContent = '';
    this.botAvatarEl.classList.add('is-talking');
    this.botSpeechTextEl.classList.add('is-typing');
    let idx = 0;
    let syllable = 0;
    const step = () => {
      if (idx >= text.length) {
        this.botTypeTimer = null;
        this.botAvatarEl.classList.remove('is-talking');
        this.botSpeechTextEl.classList.remove('is-typing');
        this.botHideTimer = window.setTimeout(() => this.hideBotSpeech(), 4200);
        return;
      }
      const ch = text[idx++];
      this.botSpeechTextEl.textContent += ch;
      if (ch !== ' ' && ch !== '\n' && idx % 2 === 1) {
        this.cb.onBotSyllable?.(syllable++, ch);
      }
      const delay = ch === '.' || ch === '?' || ch === '!' || ch === ',' ? 100 : 34;
      this.botTypeTimer = window.setTimeout(step, delay);
    };
    this.botTypeTimer = window.setTimeout(step, 90);
  }
}
