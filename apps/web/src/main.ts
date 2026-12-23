import './styles/tokens.css';
import './styles/base.css';
import './styles/layout.css';
import './styles/board.css';
import './styles/panel.css';
import './styles/dialogs.css';

import {
  BoardState,
  CastleRights,
  EMPTY_PIECE,
  EventFlags,
  GameResult,
  type Move,
  MoveFlags,
  type Piece,
  PieceType,
  type RoundResolution,
  type RuleConfig,
  Side,
  castleKingDest,
  chess960Fen,
  defaultRuleConfig,
  formatGameResult,
  formatGameResultDetail,
  formatRoundSummary,
  generateLegalMovesFrom,
  isEmptyPiece,
  isGameOver,
  makeSquare,
  opponent,
  randomChess960Id,
  rankOf,
  validateMove,
} from '@syncchess/core';
import {
  type BotDifficulty,
  BrowserWorkerBotEngine,
} from '@syncchess/engine';
import {
  type ConnectionState,
  LocalIntegratedTransport,
  type ServerPacket,
  WebSocketTransport,
} from '@syncchess/proto';
import { SoundManager } from './audio/soundManager';
import { difficultyLabel, localizeServerError, t } from './i18n';
import {
  type AppSettings,
  type GameMode,
  TIMER_PRESETS,
  addCustomServer,
  applyThemeAttributes,
  getActiveServer,
  loadSettings,
  removeCustomServer,
  saveSettings,
} from './state/settings';
import { BoardView } from './ui/boardView';
import { pickInGameBotTaunt } from './ui/botTaunts';
import { DialogController } from './ui/dialogs';
import { type InGameTab, type LobbyScreen, type OnlineSubView, PanelView } from './ui/panelView';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const SESSION_TOKEN_KEY = 'syncchess_player_token';
const SESSION_ROOM_KEY = 'syncchess_online_session';

interface SavedOnlineSession {
  serverUrl: string;
  roomId: string;
  isPrivate: boolean;
}

function getOrCreatePlayerToken(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (existing && existing.length >= 8) return existing;
    const token =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `tok-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
    return token;
  } catch {
    return `tok-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

function loadSavedOnlineSession(): SavedOnlineSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_ROOM_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedOnlineSession>;
    if (!parsed.serverUrl || !parsed.roomId) return null;
    return {
      serverUrl: String(parsed.serverUrl),
      roomId: String(parsed.roomId).toUpperCase(),
      isPrivate: Boolean(parsed.isPrivate),
    };
  } catch {
    return null;
  }
}

function saveOnlineSession(data: SavedOnlineSession | null): void {
  try {
    if (!data) sessionStorage.removeItem(SESSION_ROOM_KEY);
    else sessionStorage.setItem(SESSION_ROOM_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

class SyncChessApp {
  private readonly settings: AppSettings;
  private readonly sound = new SoundManager();
  private readonly announcer = document.getElementById('live-announcer') as HTMLElement;
  private readonly playerToken = getOrCreatePlayerToken();

  private phase: 'lobby' | 'ingame' = 'lobby';
  private lobbyScreen: LobbyScreen = 'select';
  private helpReturnScreen: LobbyScreen = 'select';
  private selectedMode: GameMode;
  private matchMode: GameMode = 'sandbox';
  private matchRules: RuleConfig = defaultRuleConfig();
  private inGameTab: InGameTab = 'journal';

  private lobbyBoard = BoardState.initial();
  private lobbyBrush: Piece | null = null;
  private flipped = false;

  private localTransport = new LocalIntegratedTransport();
  private wsTransport: WebSocketTransport | null = null;
  private readonly botEngine = new BrowserWorkerBotEngine();
  private unsubscribeTransport: (() => void) | null = null;
  private unsubscribeWsState: (() => void) | null = null;

  private botAssignedSide: Side = Side.White;
  private botOpponentSide: Side = Side.Black;
  private botRoundId = 0;
  private botMySubmittedMove: Move | null = null;
  private botLocked: Side | null = null;
  private lastBotTauntRound = -10;
  private prevBotLead = 0;
  private onlineBotDifficulty: BotDifficulty | null = null;
  private onlineBotSide: Side | null = null;
  private deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
  private pwaInstalled =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true);
  private readonly pwaIsIos =
    typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !('MSStream' in window);

  private onlineConnState: ConnectionState = 'offline';
  private onlineRoomId = '';
  private onlineAssignedSide: Side | null = null;
  private onlineError: string | null = null;
  private onlineConnecting = false;
  private onlineWhiteConnected = false;
  private onlineBlackConnected = false;
  private onlineBoard = BoardState.initial();
  private onlineHistory: RoundResolution[] = [];
  private onlineLostWhite: Piece[] = [];
  private onlineLostBlack: Piece[] = [];
  private onlineResult: GameResult = GameResult.Ongoing;
  private onlineLocked: Side | null = null;
  private onlineMySubmittedMove: Move | null = null;
  private onlineSubView: OnlineSubView = 'hub';
  private waitingRoomCode: string | null = null;
  private waitingIsPrivate = false;
  private waitingStartedAt: number | null = null;
  private waitingRules: RuleConfig | null = null;
  private waitingTimerIdx = 0;
  private waitingSidePref: 'auto' | 'white' | 'black' = 'auto';
  private copiedNotice = false;
  private pendingInviteCode: string | null = null;
  private pendingRejoin: SavedOnlineSession | null = null;

  private offlineMenuOpen = false;
  private sandboxSubMode: 'setup' | 'play' = 'play';
  private sandboxError: string | null = null;

  private selectedSq = -1;
  private legalMovesForSelected: Move[] = [];
  private stagedConfirmMove: Move | null = null;
  private stagedConfirmSide: Side | null = null;
  private hotseatCurtain = false;
  private hotseatTurnSide: Side = Side.White;
  private replayRoundIdx: number | null = null;

  private whiteTimeMs = 0;
  private blackTimeMs = 0;
  private hasTimer = false;
  private lastClockTs = performance.now();
  private lowTimeWarnedW = false;
  private lowTimeWarnedB = false;

  private readonly boardView: BoardView;
  private readonly panelView: PanelView;
  private readonly dialogs: DialogController;
  private readonly appEl = document.getElementById('app') as HTMLElement;
  private mobileDrawerOpen = false;

  constructor() {
    this.settings = loadSettings();
    this.selectedMode = this.settings.lastMode;
    this.sound.setEnabled(this.settings.soundEnabled);
    applyThemeAttributes(this.settings);

    const boardStage = document.getElementById('board-stage') as HTMLElement;
    const controlPanel = document.getElementById('control-panel') as HTMLElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'mobile-drawer-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.addEventListener('click', () => this.setMobileDrawerOpen(false));
    this.appEl.appendChild(backdrop);

    this.dialogs = new DialogController({
      onRematch: () => this.handleRematch(),
      onLobby: () => this.exitToLobby(),
    });
    this.dialogs.setLocale(this.settings.locale);

    this.boardView = new BoardView(boardStage, {
      onSquareClick: (sq) => this.handleSquareClick(sq),
      onPieceSelect: (sq) => this.handlePieceSelect(sq),
      onClearSelection: () => {
        this.clearSelection();
        this.renderBoard();
      },
      onPieceDrop: (from, to) => void this.handleMoveAttempt(from, to, true),
      onLobbyPlace: (piece, to) => {
        this.lobbyBoard.set(to, piece);
        this.lobbyBrush = piece;
        this.sound.play('move');
        this.renderBoard();
      },
      onLobbyMove: (from, to) => {
        const p = this.lobbyBoard.at(from);
        if (!isEmptyPiece(p)) {
          this.lobbyBoard.set(from, EMPTY_PIECE);
          this.lobbyBoard.set(to, p);
          this.sound.play('move');
        }
        this.renderBoard();
      },
      onLobbyRemove: (sq) => {
        if (!isEmptyPiece(this.lobbyBoard.at(sq))) {
          this.lobbyBoard.set(sq, EMPTY_PIECE);
          this.sound.play('capture');
          this.renderBoard();
        }
      },
      onLobbyBrushSelect: (piece) => {
        this.lobbyBrush =
          this.lobbyBrush &&
          piece &&
          this.lobbyBrush.side === piece.side &&
          this.lobbyBrush.type === piece.type
            ? null
            : piece;
        this.renderBoard();
      },
      onFlip: () => {
        this.flipped = !this.flipped;
        this.renderBoard();
      },
      onLobbyReset: () => {
        this.lobbyBoard = BoardState.initial();
        this.sandboxError = null;
        this.sound.play('notify');
        this.renderBoard();
        if (this.phase === 'ingame') this.renderPanel();
      },
      onLobby960: () => {
        this.lobbyBoard = BoardState.fromFen(chess960Fen(randomChess960Id()));
        this.sandboxError = null;
        this.sound.play('notify');
        this.renderBoard();
        if (this.phase === 'ingame') this.renderPanel();
      },
      onLobbyClear: () => {
        this.lobbyBoard = BoardState.empty();
        this.sandboxError = null;
        this.sound.play('capture');
        this.renderBoard();
        if (this.phase === 'ingame') this.renderPanel();
      },
      onToggleSandboxMode: () => void this.toggleSandboxSubMode(),
      onBotSyllable: (step, ch) => this.sound.playBotSyllable(step, ch),
      onConfirmStaged: () => this.confirmStagedMove(),
      onCancelStaged: () => {
        this.stagedConfirmMove = null;
        this.stagedConfirmSide = null;
        this.renderBoard();
      },
      onCancelTentative: () => this.handleCancelTentative(),
      onOpenCurtain: () => {
        this.hotseatCurtain = false;
        this.renderBoard();
      },
      onToggleDrawer: () => this.setMobileDrawerOpen(!this.mobileDrawerOpen),
      onStepBack: () => {
        const h = this.activeHistory();
        if (h.length === 0) return;
        const cur = this.replayRoundIdx ?? h.length;
        this.replayRoundIdx = Math.max(0, cur - 1);
        this.clearSelection();
        this.renderAll();
      },
      onStepForward: () => {
        const h = this.activeHistory();
        if (this.replayRoundIdx === null) return;
        const nxt = this.replayRoundIdx + 1;
        this.replayRoundIdx = nxt >= h.length ? null : nxt;
        this.clearSelection();
        this.renderAll();
      },
      onUndo: () => this.handleUndo(),
      onResign: () => {
        if (this.matchMode === 'online' && this.wsTransport && this.onlineAssignedSide !== null) {
          this.wsTransport.resign(this.onlineAssignedSide);
        } else if (this.matchMode === 'bot') {
          this.botRoundId += 1;
          this.localTransport.resign(this.botAssignedSide);
        }
      },
      onExitToLobby: () => this.exitToLobby(),
    });

    this.panelView = new PanelView(controlPanel, {
      onSelectMode: (mode) => {
        this.selectedMode = mode;
        this.settings.lastMode = mode;
        this.onlineError = null;
        this.waitingRoomCode = null;
        this.waitingStartedAt = null;
        this.onlineSubView = 'hub';
        this.copiedNotice = false;
        saveSettings(this.settings);
        if (mode === 'sandbox') {
          void this.enterSandbox();
          return;
        }
        this.lobbyScreen = 'configure';
        if (mode === 'online') {
          void this.ensureOnlineLobbyConnection();
        }
        this.renderPanel();
      },
      onToggleOfflineMenu: () => {
        this.offlineMenuOpen = !this.offlineMenuOpen;
        this.renderPanel();
      },
      onLobbyNav: (screen) => {
        if (screen === 'help') this.helpReturnScreen = this.lobbyScreen;
        if (screen === 'select') {
          this.cancelWaitingInternal();
          this.disconnectWsOnly();
          this.onlineSubView = 'hub';
        }
        this.lobbyScreen = screen;
        this.renderPanel();
      },
      onBackFromHelp: () => {
        this.lobbyScreen = this.helpReturnScreen;
        this.renderPanel();
      },
      onSettingsChanged: () => {
        this.sound.setEnabled(this.settings.soundEnabled);
        this.dialogs.setLocale(this.settings.locale);
        applyThemeAttributes(this.settings);
        saveSettings(this.settings);
        this.renderAll();
      },
      onSandboxRulesChanged: () => {
        this.matchRules = { ...this.settings.rules };
        this.localTransport.session.rules = { ...this.matchRules };
        if (this.selectedSq >= 0 && this.sandboxSubMode === 'play') {
          const side = this.activeTurnSide();
          if (side !== null) {
            this.legalMovesForSelected = generateLegalMovesFrom(
              this.activeSessionBoard(),
              side,
              this.selectedSq,
              this.matchRules,
            );
          }
        }
        saveSettings(this.settings);
        this.renderAll();
      },
      onToggleSandboxSubMode: () => void this.toggleSandboxSubMode(),
      onStartMatch: () => void this.startLocalMatch(),
      onOpenServers: () => this.openServersDialog(),
      onInstallPwa: () => void this.handleInstallPwa(),
      onRetryLobbyConnect: () => void this.ensureOnlineLobbyConnection(true),
      onQuickMatch: () => void this.handleQuickMatch(),
      onCreateFriendGame: () => void this.handleCreateFriendGame(),
      onSetOnlineSubView: (sub) => {
        this.onlineSubView = sub;
        this.onlineError = null;
        this.renderPanel();
      },
      onStartServerBot: () => void this.handleStartServerBot(),
      onAcceptChallenge: (roomId) => void this.handleAcceptChallenge(roomId),
      onCancelWaiting: () => {
        this.cancelWaitingInternal();
        this.renderPanel();
      },
      onCopyInvite: () => void this.handleCopyInvite(),
      onTabChange: (tab) => {
        this.inGameTab = tab;
      },
      onJumpRound: (idx) => {
        this.replayRoundIdx = idx;
        this.mobileDrawerOpen = false;
        this.clearSelection();
        this.renderAll();
      },
      onUndo: () => this.handleUndo(),
      onRedo: () => this.handleRedo(),
      onFlip: () => {
        this.flipped = !this.flipped;
        this.renderBoard();
      },
      onResign: () => {
        if (this.matchMode === 'online' && this.wsTransport && this.onlineAssignedSide !== null) {
          this.wsTransport.resign(this.onlineAssignedSide);
        } else if (this.matchMode === 'bot') {
          this.botRoundId += 1;
          this.localTransport.resign(this.botAssignedSide);
        }
      },
      onExitToLobby: () => this.exitToLobby(),
      onCloseDrawer: () => this.setMobileDrawerOpen(false),
    });

    window.addEventListener('pointerdown', () => this.sound.unlock(), { once: true });
    window.addEventListener('keydown', (e) => this.handleKeyDown(e));

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e as BeforeInstallPromptEvent;
      this.renderPanel();
    });
    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      this.pwaInstalled = true;
      this.renderPanel();
    });
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        void navigator.serviceWorker.register('./sw.js').catch(() => {
          // Ignore SW registration failures on unsupported contexts
        });
      });
    }

    // Deep-link ?room=CODE support for friend invites, else restore saved session after F5 reload
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam && roomParam.trim()) {
      this.pendingInviteCode = roomParam.trim().toUpperCase();
      this.selectedMode = 'online';
      this.lobbyScreen = 'configure';
      this.onlineSubView = 'join';
      window.history.replaceState({}, '', window.location.pathname);
      void this.ensureOnlineLobbyConnection(true);
    } else {
      const saved = loadSavedOnlineSession();
      if (saved) {
        this.pendingRejoin = saved;
        this.selectedMode = 'online';
        this.matchMode = 'online';
        this.lobbyScreen = 'configure';
        this.waitingRoomCode = saved.roomId;
        this.waitingIsPrivate = saved.isPrivate;
        void this.ensureOnlineLobbyConnection(true, saved.serverUrl);
      }
    }

    this.renderAll();
    window.setInterval(() => this.tickClocks(), 100);
  }

  private async handleInstallPwa(): Promise<void> {
    const prompt = this.deferredInstallPrompt;
    if (!prompt) return;
    await prompt.prompt();
    try {
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') {
        this.pwaInstalled = true;
      }
    } finally {
      this.deferredInstallPrompt = null;
      this.renderPanel();
    }
  }

  private openServersDialog(): void {
    this.dialogs.openServersModal({
      getState: () => ({ servers: this.settings.servers, activeId: this.settings.activeServerId }),
      onSelect: (id) => {
        this.settings.activeServerId = id;
        saveSettings(this.settings);
        this.waitingRoomCode = null;
        this.onlineError = null;
        if (this.phase === 'lobby' && this.lobbyScreen === 'configure' && this.selectedMode === 'online') {
          void this.ensureOnlineLobbyConnection(true);
        }
        this.renderPanel();
      },
      onAdd: (name, url) => {
        const res = addCustomServer(this.settings, name, url);
        if (!res.ok) return res;
        this.waitingRoomCode = null;
        this.onlineError = null;
        if (this.phase === 'lobby' && this.lobbyScreen === 'configure' && this.selectedMode === 'online') {
          void this.ensureOnlineLobbyConnection(true);
        }
        this.renderPanel();
        return { ok: true };
      },
      onDelete: (id) => {
        if (removeCustomServer(this.settings, id)) {
          if (this.phase === 'lobby' && this.lobbyScreen === 'configure' && this.selectedMode === 'online') {
            void this.ensureOnlineLobbyConnection(true);
          }
          this.renderPanel();
        }
      },
    });
  }

  private async ensureOnlineLobbyConnection(forceReconnect = false, overrideUrl?: string): Promise<boolean> {
    const srvUrl = overrideUrl || getActiveServer(this.settings).url;
    if (!forceReconnect && this.wsTransport && this.wsTransport.url === srvUrl && this.onlineConnState === 'online') {
      this.wsTransport.listLobby();
      return true;
    }

    this.disconnectWsOnly();
    this.onlineError = null;
    const ws = new WebSocketTransport(srvUrl);
    this.wsTransport = ws;
    this.unsubscribeWsState = ws.onStateChange((st) => {
      if (this.wsTransport !== ws) return;
      this.onlineConnState = st;
      if (st === 'offline' && this.phase === 'lobby' && this.lobbyScreen === 'configure' && this.selectedMode === 'online') {
        this.onlineConnecting = false;
      }
      this.renderPanel();
    });
    this.unsubscribeTransport = ws.onPacket((p) => {
      if (this.wsTransport === ws) this.bindTransportPacket(p);
    });

    try {
      await ws.connectLobby();
      if (this.pendingRejoin) {
        const rej = this.pendingRejoin;
        this.pendingRejoin = null;
        this.matchMode = 'online';
        ws.rejoinRoom(rej.roomId, this.playerToken);
      } else if (this.pendingInviteCode) {
        const code = this.pendingInviteCode;
        this.pendingInviteCode = null;
        this.matchMode = 'online';
        ws.acceptChallenge(code, this.playerToken);
      }
      return true;
    } catch (err) {
      const loc = this.settings.locale;
      this.onlineError =
        err instanceof Error ? localizeServerError(err.message, loc) : t(loc, 'errBotUnavailable');
      this.renderPanel();
      return false;
    }
  }

  private cancelWaitingInternal(): void {
    if (this.waitingRoomCode && this.wsTransport) {
      this.wsTransport.cancelChallenge();
    }
    this.waitingRoomCode = null;
    this.waitingStartedAt = null;
    this.waitingRules = null;
    this.copiedNotice = false;
    this.onlineConnecting = false;
    saveOnlineSession(null);
  }

  private effectiveRulesForStart(): RuleConfig {
    return { ...this.settings.rules };
  }

  private isSetupMode(): boolean {
    return this.phase === 'lobby' || (this.matchMode === 'sandbox' && this.sandboxSubMode === 'setup');
  }

  private sanitizeBoardForPlay(src: BoardState): BoardState {
    const b = src.clone();
    const wk = b.findKing(Side.White);
    const bk = b.findKing(Side.Black);
    let cr = b.castlingRights;
    if (wk < 0 || rankOf(wk) !== 0) {
      cr &= ~(CastleRights.WK | CastleRights.WQ);
    } else {
      const wrK = b.at(makeSquare(b.castleRookFile[0], 0));
      if (wrK.side !== Side.White || wrK.type !== PieceType.Rook) cr &= ~CastleRights.WK;
      const wrQ = b.at(makeSquare(b.castleRookFile[1], 0));
      if (wrQ.side !== Side.White || wrQ.type !== PieceType.Rook) cr &= ~CastleRights.WQ;
    }
    if (bk < 0 || rankOf(bk) !== 7) {
      cr &= ~(CastleRights.BK | CastleRights.BQ);
    } else {
      const brK = b.at(makeSquare(b.castleRookFile[2], 7));
      if (brK.side !== Side.Black || brK.type !== PieceType.Rook) cr &= ~CastleRights.BK;
      const brQ = b.at(makeSquare(b.castleRookFile[3], 7));
      if (brQ.side !== Side.Black || brQ.type !== PieceType.Rook) cr &= ~CastleRights.BQ;
    }
    b.castlingRights = cr;
    b.epSquare = [-1, -1];
    b.koBanSquare = [-1, -1];
    b.halfmoveClock = 0;
    b.fullmoveNumber = 1;
    b.updateHash();
    return b;
  }

  private async enterSandbox(): Promise<void> {
    this.sound.unlock();
    this.disconnectWsOnly();
    this.unsubscribeTransport?.();
    this.onlineError = null;
    this.sandboxError = null;
    this.matchMode = 'sandbox';
    this.matchRules = { ...this.settings.rules, chess960: false };
    this.flipped = false;
    this.hasTimer = false;
    this.replayRoundIdx = null;
    this.stagedConfirmMove = null;
    this.stagedConfirmSide = null;
    this.hotseatCurtain = false;
    this.clearSelection();

    const hasBothKings =
      this.lobbyBoard.findKing(Side.White) >= 0 && this.lobbyBoard.findKing(Side.Black) >= 0;

    if (hasBothKings) {
      this.sandboxSubMode = 'play';
      const clean = this.sanitizeBoardForPlay(this.lobbyBoard);
      this.unsubscribeTransport = this.localTransport.onPacket((p) => this.bindTransportPacket(p));
      await this.localTransport.connect({
        roomId: 'local',
        sidePreference: 'auto',
        rules: this.matchRules,
        timeControlSec: 0,
        incrementSec: 0,
        startFen: clean.toFen(),
      });
    } else {
      this.sandboxSubMode = 'setup';
      this.phase = 'ingame';
      this.inGameTab = 'journal';
      this.mobileDrawerOpen = false;
      this.renderAll();
    }
  }

  private async toggleSandboxSubMode(): Promise<void> {
    if (this.matchMode !== 'sandbox') return;
    if (this.sandboxSubMode === 'play') {
      this.lobbyBoard = this.activeSessionBoard().clone();
      this.sandboxSubMode = 'setup';
      this.sandboxError = null;
      this.replayRoundIdx = null;
      this.stagedConfirmMove = null;
      this.stagedConfirmSide = null;
      this.clearSelection();
      this.renderAll();
      return;
    }

    // setup -> play
    if (this.lobbyBoard.findKing(Side.White) < 0 || this.lobbyBoard.findKing(Side.Black) < 0) {
      this.sandboxError = t(this.settings.locale, 'errNeedBothKings');
      this.sound.play('error');
      this.renderPanel();
      return;
    }

    this.sandboxError = null;
    this.sandboxSubMode = 'play';
    this.matchRules = { ...this.settings.rules };
    const clean = this.sanitizeBoardForPlay(this.lobbyBoard);
    this.unsubscribeTransport?.();
    this.unsubscribeTransport = this.localTransport.onPacket((p) => this.bindTransportPacket(p));
    await this.localTransport.connect({
      roomId: 'local',
      sidePreference: 'auto',
      rules: this.matchRules,
      timeControlSec: 0,
      incrementSec: 0,
      startFen: clean.toFen(),
    });
  }

  private async handleQuickMatch(): Promise<void> {
    this.sound.unlock();
    this.onlineError = null;
    const ok = await this.ensureOnlineLobbyConnection();
    if (!ok || !this.wsTransport) return;
    const preset = TIMER_PRESETS[this.settings.timerOptionIdx] ?? TIMER_PRESETS[0];
    const rules = this.effectiveRulesForStart();
    this.waitingRules = rules;
    this.waitingTimerIdx = this.settings.timerOptionIdx;
    this.waitingSidePref = this.settings.onlineSidePref;
    this.waitingStartedAt = Date.now();
    this.onlineSubView = 'hub';
    this.matchMode = 'online';
    this.copiedNotice = false;
    this.wsTransport.quickMatch({
      sidePreference: this.settings.onlineSidePref,
      rules,
      timeControlSec: preset.baseSec,
      incrementSec: preset.incSec,
      playerToken: this.playerToken,
    });
  }

  private async handleCreateFriendGame(): Promise<void> {
    this.sound.unlock();
    this.onlineError = null;
    const ok = await this.ensureOnlineLobbyConnection();
    if (!ok || !this.wsTransport) return;
    const preset = TIMER_PRESETS[this.settings.timerOptionIdx] ?? TIMER_PRESETS[0];
    const rules = this.effectiveRulesForStart();
    this.waitingRules = rules;
    this.waitingTimerIdx = this.settings.timerOptionIdx;
    this.waitingSidePref = this.settings.onlineSidePref;
    this.waitingStartedAt = Date.now();
    this.onlineSubView = 'hub';
    this.matchMode = 'online';
    this.copiedNotice = false;
    this.wsTransport.createChallenge({
      isPrivate: true,
      sidePreference: this.settings.onlineSidePref,
      rules,
      timeControlSec: preset.baseSec,
      incrementSec: preset.incSec,
      playerToken: this.playerToken,
    });
  }

  private async handleStartServerBot(): Promise<void> {
    this.sound.unlock();
    this.onlineError = null;
    const ok = await this.ensureOnlineLobbyConnection();
    if (!ok || !this.wsTransport) return;
    const preset = TIMER_PRESETS[this.settings.timerOptionIdx] ?? TIMER_PRESETS[0];
    this.matchMode = 'online';
    this.copiedNotice = false;
    this.wsTransport.createBotGame({
      sidePreference: this.settings.onlineSidePref,
      difficulty: this.settings.botDifficulty,
      rules: this.effectiveRulesForStart(),
      timeControlSec: preset.baseSec,
      incrementSec: preset.incSec,
      playerToken: this.playerToken,
    });
  }

  private scheduleOfflineBotMove(): void {
    if (this.matchMode !== 'bot') return;
    if (isGameOver(this.localTransport.session.result)) return;
    if (this.localTransport.getPendingMove(this.botOpponentSide) !== null) return;

    const roundId = ++this.botRoundId;
    // Snapshot start-of-round position only — bot never sees the human's staged move!
    const fen = this.localTransport.session.board.toFen();
    const rules = { ...this.matchRules };
    const side = this.botOpponentSide;
    const difficulty = this.settings.botDifficulty;

    void this.botEngine
      .think({ fen, side, rules, difficulty })
      .then((res) => {
        if (this.phase !== 'ingame' || this.matchMode !== 'bot') return;
        if (this.botRoundId !== roundId) return;
        if (isGameOver(this.localTransport.session.result)) return;
        if (this.localTransport.getPendingMove(side) !== null) return;
        this.localTransport.submitMove(side, {
          from: res.move.from,
          to: res.move.to,
          promotion: res.move.promotion,
        });
      })
      .catch(() => {
        // Ignore disposed worker or transient cancellation
      });
  }

  private async handleAcceptChallenge(roomId: string): Promise<void> {
    this.sound.unlock();
    this.onlineError = null;
    const ok = await this.ensureOnlineLobbyConnection();
    if (!ok || !this.wsTransport) return;
    this.matchMode = 'online';
    this.wsTransport.acceptChallenge(roomId, this.playerToken);
  }

  private handleCancelTentative(): void {
    if (!this.matchRules.allowCancelPending) return;
    if (this.matchMode === 'online' && this.wsTransport && this.onlineMySubmittedMove) {
      this.wsTransport.cancelMove();
    } else if (this.matchMode === 'bot' && this.botMySubmittedMove) {
      this.localTransport.clearPending(this.botAssignedSide);
      this.botMySubmittedMove = null;
      this.sound.play('notify');
      this.renderAll();
    }
  }

  private async handleCopyInvite(): Promise<void> {
    if (!this.waitingRoomCode) return;
    const link = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(this.waitingRoomCode)}`;
    try {
      await navigator.clipboard.writeText(link);
      this.copiedNotice = true;
      this.sound.play('confirm');
      this.renderPanel();
      window.setTimeout(() => {
        this.copiedNotice = false;
        this.renderPanel();
      }, 2200);
    } catch {
      this.announce(link);
    }
  }

  private announce(msg: string): void {
    this.announcer.textContent = '';
    window.setTimeout(() => {
      this.announcer.textContent = msg;
    }, 20);
  }

  private activeSessionBoard(): BoardState {
    if (this.matchMode === 'online') {
      if (this.replayRoundIdx !== null) {
        if (this.replayRoundIdx <= 0) return BoardState.initial();
        const r = this.onlineHistory[this.replayRoundIdx - 1];
        return r ? BoardState.fromFen(r.nextFen) : this.onlineBoard;
      }
      return this.onlineBoard;
    }
    if (this.replayRoundIdx !== null) {
      return this.localTransport.session.boardAtRound(this.replayRoundIdx);
    }
    return this.localTransport.session.board;
  }

  private activeHistory(): RoundResolution[] {
    return this.matchMode === 'online' ? this.onlineHistory : this.localTransport.session.history;
  }

  private activeResult(): GameResult {
    return this.matchMode === 'online' ? this.onlineResult : this.localTransport.session.result;
  }

  private activeTurnSide(): Side | null {
    if (this.phase !== 'ingame' || isGameOver(this.activeResult())) return null;
    if (this.matchMode === 'online') {
      return this.onlineMySubmittedMove ? null : this.onlineAssignedSide;
    }
    if (this.matchMode === 'bot') {
      return this.botMySubmittedMove ? null : this.botAssignedSide;
    }
    if (this.matchMode === 'hotseat') {
      return this.hotseatCurtain ? null : this.hotseatTurnSide;
    }
    return this.localTransport.getPendingMove(Side.White) === null ? Side.White : Side.Black;
  }

  private clearSelection(): void {
    this.selectedSq = -1;
    this.legalMovesForSelected = [];
  }

  private bindTransportPacket(packet: ServerPacket): void {
    switch (packet.type) {
      case 'lobby_list': {
        break;
      }
      case 'challenge_created': {
        this.waitingRoomCode = packet.roomId;
        this.waitingIsPrivate = packet.isPrivate;
        this.waitingStartedAt = this.waitingStartedAt ?? Date.now();
        this.onlineSubView = 'hub';
        this.onlineConnecting = false;
        this.copiedNotice = false;
        if (this.wsTransport) {
          saveOnlineSession({
            serverUrl: this.wsTransport.url,
            roomId: packet.roomId,
            isPrivate: packet.isPrivate,
          });
        }
        this.sound.play('notify');
        this.renderPanel();
        break;
      }
      case 'room_joined': {
        this.onlineConnecting = false;
        this.onlineError = null;
        this.matchRules = { ...packet.rules };
        this.hasTimer = packet.timeControlSec > 0;
        this.whiteTimeMs = packet.whiteTimeMs;
        this.blackTimeMs = packet.blackTimeMs;
        this.lowTimeWarnedW = false;
        this.lowTimeWarnedB = false;

        if (this.matchMode === 'online') {
          this.onlineRoomId = packet.roomId;
          this.onlineAssignedSide = packet.assignedSide;
          this.onlineBoard = BoardState.fromFen(packet.fen);
          this.onlineHistory = [...packet.history];
          this.onlineLostWhite = [...packet.lostWhite];
          this.onlineLostBlack = [...packet.lostBlack];
          this.onlineResult = packet.result;
          this.onlineWhiteConnected = packet.whiteConnected;
          this.onlineBlackConnected = packet.blackConnected;
          this.onlineLocked = packet.opponentLocked;
          this.onlineMySubmittedMove = packet.myPendingMove;
          this.onlineBotDifficulty = packet.botDifficulty ?? null;
          this.onlineBotSide = packet.botSide ?? null;
          this.flipped = packet.assignedSide === Side.Black;

          if (this.wsTransport) {
            saveOnlineSession({
              serverUrl: this.wsTransport.url,
              roomId: packet.roomId,
              isPrivate: packet.isPrivate,
            });
          }

          // Stay in the Online waiting card until the 2nd player joins (or match has started)
          if (packet.playersConnected < 2) {
            this.waitingRoomCode = packet.roomId;
            this.waitingIsPrivate = packet.isPrivate;
            this.waitingStartedAt = this.waitingStartedAt ?? Date.now();
            this.waitingRules = { ...packet.rules };
            this.onlineSubView = 'hub';
            this.renderPanel();
            return;
          }
          this.waitingRoomCode = null;
          this.waitingStartedAt = null;
          this.waitingRules = null;
        } else {
          this.onlineBotDifficulty = null;
          this.onlineBotSide = null;
        }

        this.phase = 'ingame';
        this.inGameTab = 'journal';
        this.mobileDrawerOpen = false;
        this.replayRoundIdx = null;
        this.clearSelection();
        this.stagedConfirmMove = null;
        this.stagedConfirmSide = null;
        this.hotseatCurtain = false;
        this.hotseatTurnSide = Side.White;
        this.botMySubmittedMove = null;
        this.botLocked = null;
        this.botRoundId += 1;
        this.lastBotTauntRound = -10;
        this.prevBotLead = 0;
        this.boardView.hideBotSpeech();
        this.lastClockTs = performance.now();
        this.sound.play('notify');
        this.renderAll();
        if (this.matchMode === 'bot') {
          this.scheduleOfflineBotMove();
        }
        break;
      }
      case 'move_accepted': {
        if (this.matchMode === 'online') {
          this.onlineMySubmittedMove = packet.move;
          this.renderAll();
        }
        break;
      }
      case 'move_cancelled': {
        if (this.matchMode === 'online') {
          if (packet.side === this.onlineAssignedSide) {
            this.onlineMySubmittedMove = null;
            this.sound.play('notify');
          } else if (this.onlineLocked === packet.side) {
            this.onlineLocked = null;
          }
          this.renderAll();
        }
        break;
      }
      case 'player_status': {
        this.onlineWhiteConnected = packet.whiteConnected;
        this.onlineBlackConnected = packet.blackConnected;
        if (this.matchMode === 'online' && this.phase === 'lobby' && this.waitingRoomCode && packet.whiteConnected && packet.blackConnected) {
          this.waitingRoomCode = null;
          this.phase = 'ingame';
          this.inGameTab = 'journal';
          this.mobileDrawerOpen = false;
          this.replayRoundIdx = null;
          this.clearSelection();
          this.lastClockTs = performance.now();
          this.sound.play('notify');
          this.renderAll();
          return;
        }
        this.renderPanel();
        break;
      }
      case 'opponent_locked': {
        const loc = this.settings.locale;
        if (this.matchMode === 'online') {
          this.onlineLocked = packet.side;
          this.sound.play('confirm');
          this.announce(t(loc, packet.side === Side.White ? 'whiteLockedMsg' : 'blackLockedMsg'));
        } else if (this.matchMode === 'bot') {
          if (packet.side === this.botOpponentSide) {
            this.botLocked = packet.side;
            this.sound.play('confirm');
            this.announce(t(loc, 'botLockedMsg'));
          } else {
            this.sound.play('confirm');
          }
        } else if (this.matchMode === 'hotseat') {
          this.hotseatTurnSide = opponent(packet.side);
          this.hotseatCurtain = true;
          if (this.settings.autoFlipHotseat) {
            this.flipped = this.hotseatTurnSide === Side.Black;
          }
          this.sound.play('confirm');
        } else {
          this.sound.play('confirm');
        }
        this.renderAll();
        break;
      }
      case 'round_resolved': {
        const res = packet.resolution;
        this.whiteTimeMs = packet.whiteTimeMs;
        this.blackTimeMs = packet.blackTimeMs;
        this.onlineLocked = null;
        this.onlineMySubmittedMove = null;
        this.botLocked = null;
        this.botMySubmittedMove = null;
        this.botRoundId += 1;
        this.stagedConfirmMove = null;
        this.stagedConfirmSide = null;
        this.clearSelection();
        this.replayRoundIdx = null;

        if (this.matchMode === 'online') {
          this.onlineBoard = BoardState.fromFen(res.nextFen);
          this.onlineHistory.push(res);
          this.onlineLostWhite.push(...res.lostWhitePieces);
          this.onlineLostBlack.push(...res.lostBlackPieces);
          this.onlineResult = res.result;
        } else if (this.matchMode === 'hotseat') {
          this.hotseatTurnSide = Side.White;
          this.hotseatCurtain = true;
          if (this.settings.autoFlipHotseat) this.flipped = false;
        }

        const isClash =
          (res.events &
            (EventFlags.WhiteCapture |
              EventFlags.BlackCapture |
              EventFlags.WhiteSelfCapture |
              EventFlags.BlackSelfCapture |
              EventFlags.SameSquareCollision |
              EventFlags.HeadOnCollision |
              EventFlags.SelfCaptureCounter)) !==
          0;
        this.sound.play(isClash ? 'capture' : 'move');
        this.announce(formatRoundSummary(res, this.settings.locale));
        this.lastClockTs = performance.now();
        this.renderAll();
        this.boardView.playRoundAnimation(res, this.flipped);
        if (this.matchMode === 'bot' && !isGameOver(res.result)) {
          this.scheduleOfflineBotMove();
        }
        if (!isGameOver(res.result)) {
          this.maybeTriggerBotTaunt(res);
        } else {
          this.boardView.hideBotSpeech();
        }
        break;
      }
      case 'match_ended': {
        const loc = this.settings.locale;
        this.botRoundId += 1;
        if (this.matchMode === 'online') {
          this.onlineResult = packet.result;
        }
        this.sound.play('notify');
        this.renderAll();
        const title = formatGameResult(packet.result, loc);
        const detail = formatGameResultDetail(packet.result, loc);
        this.announce(`${title} ${detail}`);
        this.dialogs.showGameOver(title, detail);
        break;
      }
      case 'error': {
        this.onlineConnecting = false;
        this.onlineError = localizeServerError(packet.message, this.settings.locale);
        if (
          this.phase === 'lobby' &&
          this.waitingRoomCode &&
          (packet.message.includes('не найдена') || packet.message.includes('Сессия не найдена'))
        ) {
          this.waitingRoomCode = null;
          saveOnlineSession(null);
        }
        this.sound.play('error');
        this.renderPanel();
        break;
      }
      default:
        break;
    }
  }

  private async startLocalMatch(): Promise<void> {
    this.sound.unlock();
    this.onlineError = null;
    this.matchMode = this.selectedMode === 'online' ? 'hotseat' : this.selectedMode;
    this.matchRules = this.effectiveRulesForStart();
    const preset = TIMER_PRESETS[this.settings.timerOptionIdx] ?? TIMER_PRESETS[0];

    this.disconnectWsOnly();
    this.unsubscribeTransport?.();
    if (this.matchMode === 'bot') {
      const humanSide: Side =
        this.settings.botSidePref === 'white'
          ? Side.White
          : this.settings.botSidePref === 'black'
            ? Side.Black
            : Math.random() < 0.5
              ? Side.White
              : Side.Black;
      this.botAssignedSide = humanSide;
      this.botOpponentSide = opponent(humanSide);
      this.botMySubmittedMove = null;
      this.botLocked = null;
      this.botRoundId += 1;
      this.flipped = humanSide === Side.Black;
    } else {
      this.flipped = false;
    }
    this.unsubscribeTransport = this.localTransport.onPacket((p) => this.bindTransportPacket(p));
    await this.localTransport.connect({
      roomId: 'local',
      sidePreference: 'auto',
      rules: this.matchRules,
      timeControlSec: preset.baseSec,
      incrementSec: preset.incSec,
      startFen: this.matchRules.chess960
        ? chess960Fen(randomChess960Id())
        : BoardState.initial().toFen(),
    });
  }

  private disconnectWsOnly(): void {
    this.unsubscribeWsState?.();
    this.unsubscribeWsState = null;
    if (this.wsTransport) {
      this.unsubscribeTransport?.();
      this.unsubscribeTransport = null;
      this.wsTransport.disconnect();
      this.wsTransport = null;
    }
    this.onlineConnState = 'offline';
    this.onlineConnecting = false;
  }

  private exitToLobby(): void {
    this.dialogs.closeAll();
    if (this.matchMode === 'online' && this.wsTransport) {
      this.wsTransport.leaveRoom();
    }
    this.cancelWaitingInternal();
    saveOnlineSession(null);
    this.disconnectWsOnly();
    this.unsubscribeTransport?.();
    this.unsubscribeTransport = null;
    this.phase = 'lobby';
    this.lobbyScreen = 'select';
    this.replayRoundIdx = null;
    this.stagedConfirmMove = null;
    this.stagedConfirmSide = null;
    this.hotseatCurtain = false;
    this.onlineLocked = null;
    this.onlineMySubmittedMove = null;
    this.onlineBotDifficulty = null;
    this.onlineBotSide = null;
    this.onlineSubView = 'hub';
    this.sandboxSubMode = 'play';
    this.sandboxError = null;
    this.botRoundId += 1;
    this.botMySubmittedMove = null;
    this.botLocked = null;
    this.lastBotTauntRound = -10;
    this.prevBotLead = 0;
    this.boardView.hideBotSpeech();
    this.mobileDrawerOpen = false;
    this.clearSelection();
    this.renderAll();
  }

  private setMobileDrawerOpen(open: boolean): void {
    this.mobileDrawerOpen = open && this.phase === 'ingame';
    this.syncMobileShell();
  }

  private syncMobileShell(): void {
    this.appEl.dataset.phase = this.phase;
    this.appEl.classList.toggle('is-drawer-open', this.mobileDrawerOpen && this.phase === 'ingame');
    document.documentElement.classList.toggle('is-mobile-locked', this.phase === 'ingame');
  }

  private maybeTriggerBotTaunt(res: RoundResolution): void {
    const botSide =
      this.matchMode === 'bot'
        ? this.botOpponentSide
        : this.matchMode === 'online'
          ? this.onlineBotSide
          : null;
    const botDiff =
      this.matchMode === 'bot'
        ? this.settings.botDifficulty
        : this.matchMode === 'online'
          ? this.onlineBotDifficulty
          : null;
    if (botSide === null || !botDiff) return;

    const board = this.activeSessionBoard();
    const vals: Record<PieceType, number> = {
      [PieceType.None]: 0,
      [PieceType.Pawn]: 1,
      [PieceType.Knight]: 3,
      [PieceType.Bishop]: 3,
      [PieceType.Rook]: 5,
      [PieceType.Queen]: 9,
      [PieceType.King]: 0,
    };
    let botMat = 0;
    let humanMat = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = board.at(sq);
      if (isEmptyPiece(p)) continue;
      if (p.side === botSide) botMat += vals[p.type];
      else humanMat += vals[p.type];
    }

    const botLead = botMat - humanMat;
    const gained = botLead - this.prevBotLead;
    this.prevBotLead = botLead;

    const isWinning =
      botLead >= 2 ||
      (botLead >= 1 &&
        gained > 0 &&
        (res.events & (EventFlags.WhiteInCheck | EventFlags.BlackInCheck)) !== 0);
    if (!isWinning || res.roundNumber < 2) return;

    const isFirstTaunt = this.lastBotTauntRound < 0;
    if (!isFirstTaunt && res.roundNumber - this.lastBotTauntRound < 4) return;

    const chance = isFirstTaunt && botLead >= 2 ? 0.85 : gained >= 2 ? 0.55 : 0.35;
    if (Math.random() > chance) return;

    this.lastBotTauntRound = res.roundNumber;
    const loc = this.settings.locale;
    const name = `${t(loc, 'bot')} · ${difficultyLabel(loc, botDiff)}`;
    const text = pickInGameBotTaunt(loc);
    const anchor: 'top' | 'bottom' =
      (botSide === Side.Black) !== this.flipped ? 'top' : 'bottom';
    this.boardView.showBotSpeech(name, text, anchor);
  }

  private handleRematch(): void {
    this.dialogs.closeAll();
    this.lastBotTauntRound = -10;
    this.prevBotLead = 0;
    this.boardView.hideBotSpeech();
    if (this.matchMode === 'online' && this.wsTransport) {
      this.wsTransport.requestRematch();
    } else {
      this.localTransport.requestRematch(
        this.matchRules.chess960 ? chess960Fen(randomChess960Id()) : undefined,
      );
    }
  }

  private handleSquareClick(sq: number): void {
    if (this.isSetupMode()) {
      if (this.lobbyBrush) {
        this.lobbyBoard.set(sq, this.lobbyBrush);
        this.sandboxError = null;
        this.sound.play('move');
        this.renderBoard();
      }
      return;
    }

    if (this.replayRoundIdx !== null || this.hotseatCurtain || isGameOver(this.activeResult())) {
      return;
    }

    const side = this.activeTurnSide();
    if (side === null) return;
    const board = this.activeSessionBoard();

    if (this.selectedSq >= 0) {
      const targetMatch = this.legalMovesForSelected.find(
        (m) =>
          m.to === sq ||
          ((m.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0 &&
            castleKingDest(side, m.flags) === sq),
      );
      if (targetMatch) {
        void this.handleMoveAttempt(this.selectedSq, sq);
        return;
      }
    }

    const clickedPiece = board.at(sq);
    if (!isEmptyPiece(clickedPiece) && clickedPiece.side === side) {
      this.selectedSq = sq;
      this.legalMovesForSelected = generateLegalMovesFrom(board, side, sq, this.matchRules);
      this.renderBoard();
    } else {
      this.clearSelection();
      this.renderBoard();
    }
  }

  private handlePieceSelect(sq: number): void {
    if (this.isSetupMode() || this.replayRoundIdx !== null || this.hotseatCurtain || isGameOver(this.activeResult())) {
      return;
    }
    const side = this.activeTurnSide();
    if (side === null) return;
    const board = this.activeSessionBoard();
    const p = board.at(sq);
    if (!isEmptyPiece(p) && p.side === side) {
      this.selectedSq = sq;
      this.legalMovesForSelected = generateLegalMovesFrom(board, side, sq, this.matchRules);
      this.renderBoard();
    }
  }

  private async handleMoveAttempt(
    fromSq: number,
    toSq: number,
    keepSelectionOnInvalid = false,
  ): Promise<void> {
    const side = this.activeTurnSide();
    if (side === null || this.replayRoundIdx !== null || isGameOver(this.activeResult())) return;
    const board = this.activeSessionBoard();
    const candidates = generateLegalMovesFrom(board, side, fromSq, this.matchRules).filter(
      (m) =>
        m.to === toSq ||
        ((m.flags & (MoveFlags.CastleKing | MoveFlags.CastleQueen)) !== 0 &&
          castleKingDest(side, m.flags) === toSq),
    );
    if (candidates.length === 0) {
      if (keepSelectionOnInvalid) {
        this.selectedSq = fromSq;
        this.legalMovesForSelected = generateLegalMovesFrom(board, side, fromSq, this.matchRules);
      } else {
        this.clearSelection();
      }
      this.renderBoard();
      return;
    }

    let chosen: Move | null = candidates[0];
    if (candidates.some((m) => (m.flags & MoveFlags.Promotion) !== 0)) {
      const promoType = await this.dialogs.pickPromotion(side);
      if (!promoType) {
        this.clearSelection();
        this.renderBoard();
        return;
      }
      chosen = validateMove(board, side, { from: fromSq, to: toSq, promotion: promoType }, this.matchRules);
    }

    if (!chosen) return;
    this.clearSelection();

    if (!this.settings.autoConfirm) {
      this.stagedConfirmMove = chosen;
      this.stagedConfirmSide = side;
      this.renderBoard();
      return;
    }

    this.dispatchMove(side, chosen);
  }

  private confirmStagedMove(): void {
    if (!this.stagedConfirmMove || this.stagedConfirmSide === null) return;
    const m = this.stagedConfirmMove;
    const s = this.stagedConfirmSide;
    this.stagedConfirmMove = null;
    this.stagedConfirmSide = null;
    this.dispatchMove(s, m);
  }

  private dispatchMove(side: Side, move: Move): void {
    if (this.matchMode === 'online' && this.wsTransport) {
      this.onlineMySubmittedMove = move;
      this.wsTransport.submitMove(side, {
        from: move.from,
        to: move.to,
        promotion: move.promotion,
      });
      this.sound.play('confirm');
      this.renderAll();
      return;
    }
    if (this.matchMode === 'bot') {
      this.botMySubmittedMove = move;
      this.renderAll();
    }
    this.localTransport.submitMove(side, {
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    });
  }

  private handleUndo(): void {
    if (this.matchMode === 'online' || this.matchMode === 'bot') return;
    if (this.localTransport.getPendingMove(Side.White) !== null) {
      this.localTransport.clearPending(Side.White);
      this.hotseatTurnSide = Side.White;
      this.hotseatCurtain = false;
      this.clearSelection();
      this.renderAll();
      return;
    }
    if (this.localTransport.session.undoRound()) {
      this.localTransport.clearPending();
      this.hotseatTurnSide = Side.White;
      this.hotseatCurtain = false;
      this.replayRoundIdx = null;
      this.clearSelection();
      this.renderAll();
    }
  }

  private handleRedo(): void {
    if (this.matchMode === 'online' || this.matchMode === 'bot') return;
    const r = this.localTransport.session.redoRound();
    if (r) {
      this.replayRoundIdx = null;
      this.clearSelection();
      this.renderAll();
      this.boardView.playRoundAnimation(r, this.flipped);
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === 'Escape') {
      if (this.mobileDrawerOpen) {
        this.setMobileDrawerOpen(false);
        return;
      }
      if (this.phase === 'lobby' && this.lobbyScreen !== 'select') {
        if (this.lobbyScreen === 'help') {
          this.lobbyScreen = this.helpReturnScreen;
        } else {
          this.cancelWaitingInternal();
          this.disconnectWsOnly();
          this.lobbyScreen = 'select';
        }
        this.renderPanel();
      } else if (this.stagedConfirmMove) {
        this.stagedConfirmMove = null;
        this.stagedConfirmSide = null;
        this.renderBoard();
      } else if (
        (this.onlineMySubmittedMove || this.botMySubmittedMove) &&
        this.matchRules.allowCancelPending
      ) {
        this.handleCancelTentative();
      } else if (this.selectedSq >= 0) {
        this.clearSelection();
        this.renderBoard();
      }
      return;
    }

    if (this.phase !== 'ingame') return;

    if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') {
      this.flipped = !this.flipped;
      this.renderBoard();
    } else if (e.key === ' ') {
      if (this.hotseatCurtain) {
        e.preventDefault();
        this.hotseatCurtain = false;
        this.renderBoard();
      } else if (this.stagedConfirmMove) {
        e.preventDefault();
        this.confirmStagedMove();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.handleUndo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      this.handleRedo();
    } else if (e.key === 'ArrowLeft') {
      const h = this.activeHistory();
      if (h.length > 0) {
        const cur = this.replayRoundIdx ?? h.length;
        this.replayRoundIdx = Math.max(0, cur - 1);
        this.renderAll();
      }
    } else if (e.key === 'ArrowRight') {
      const h = this.activeHistory();
      if (this.replayRoundIdx !== null) {
        const nxt = this.replayRoundIdx + 1;
        this.replayRoundIdx = nxt >= h.length ? null : nxt;
        this.renderAll();
      }
    }
  }

  private tickClocks(): void {
    const now = performance.now();
    const dt = now - this.lastClockTs;
    this.lastClockTs = now;

    if (
      this.phase === 'lobby' &&
      this.waitingRoomCode &&
      !this.waitingIsPrivate &&
      this.waitingStartedAt !== null
    ) {
      this.panelView.updateSearchTimer(Date.now() - this.waitingStartedAt);
      return;
    }

    if (this.isSetupMode() || !this.hasTimer || isGameOver(this.activeResult())) return;
    if (this.replayRoundIdx !== null) return;

    const roundNumber = this.activeHistory().length + 1;
    if (roundNumber < 2) return;

    let tickW = false;
    let tickB = false;

    if (this.matchMode === 'online') {
      if (this.onlineWhiteConnected && this.onlineBlackConnected) {
        tickW = this.onlineLocked !== Side.White && !(this.onlineAssignedSide === Side.White && this.onlineMySubmittedMove !== null);
        tickB = this.onlineLocked !== Side.Black && !(this.onlineAssignedSide === Side.Black && this.onlineMySubmittedMove !== null);
      }
    } else if (this.matchMode === 'bot') {
      tickW =
        this.botLocked !== Side.White &&
        !(this.botAssignedSide === Side.White && this.botMySubmittedMove !== null);
      tickB =
        this.botLocked !== Side.Black &&
        !(this.botAssignedSide === Side.Black && this.botMySubmittedMove !== null);
    } else {
      if (this.hotseatCurtain) return;
      const side = this.activeTurnSide();
      tickW = side === Side.White;
      tickB = side === Side.Black;
    }

    if (tickW) this.whiteTimeMs = Math.max(0, this.whiteTimeMs - dt);
    if (tickB) this.blackTimeMs = Math.max(0, this.blackTimeMs - dt);

    if (this.whiteTimeMs <= 15000 && this.whiteTimeMs > 0 && !this.lowTimeWarnedW) {
      this.lowTimeWarnedW = true;
      this.sound.play('lowTime');
    }
    if (this.blackTimeMs <= 15000 && this.blackTimeMs > 0 && !this.lowTimeWarnedB) {
      this.lowTimeWarnedB = true;
      this.sound.play('lowTime');
    }

    if (this.matchMode !== 'online') {
      this.localTransport.syncClocks(this.whiteTimeMs, this.blackTimeMs);
      if (this.whiteTimeMs === 0) {
        this.localTransport.session.setResult(GameResult.BlackWinsTimeout);
        this.bindTransportPacket({
          type: 'match_ended',
          result: GameResult.BlackWinsTimeout,
          reason: formatGameResultDetail(GameResult.BlackWinsTimeout, this.settings.locale),
        });
        return;
      }
      if (this.blackTimeMs === 0) {
        this.localTransport.session.setResult(GameResult.WhiteWinsTimeout);
        this.bindTransportPacket({
          type: 'match_ended',
          result: GameResult.WhiteWinsTimeout,
          reason: formatGameResultDetail(GameResult.WhiteWinsTimeout, this.settings.locale),
        });
        return;
      }
    }

    this.boardView.updateClocksOnly(this.whiteTimeMs, this.blackTimeMs, tickW, tickB, this.flipped);
  }

  private renderBoard(): void {
    const history = this.activeHistory();
    const roundNumber = history.length + 1;
    const isTickingActive =
      this.phase === 'ingame' &&
      this.hasTimer &&
      !isGameOver(this.activeResult()) &&
      this.replayRoundIdx === null &&
      roundNumber >= 2;
    const turnSide = this.activeTurnSide();

    const lastRound =
      this.phase === 'ingame' && history.length > 0
        ? this.replayRoundIdx === null
          ? history[history.length - 1]
          : this.replayRoundIdx > 0
            ? history[this.replayRoundIdx - 1]
            : null
        : null;

    const loc = this.settings.locale;
    const isOnline = this.matchMode === 'online';
    const isBot = this.matchMode === 'bot';
    const botLabel = isBot
      ? `${t(loc, 'bot')} · ${difficultyLabel(loc, this.settings.botDifficulty)}`
      : isOnline && this.onlineBotDifficulty && this.onlineBotSide !== null
        ? `${t(loc, 'bot')} · ${difficultyLabel(loc, this.onlineBotDifficulty)}`
        : null;
    const whiteLabel =
      botLabel && ((isBot && this.botOpponentSide === Side.White) || (isOnline && this.onlineBotSide === Side.White))
        ? botLabel
        : t(loc, 'white');
    const blackLabel =
      botLabel && ((isBot && this.botOpponentSide === Side.Black) || (isOnline && this.onlineBotSide === Side.Black))
        ? botLabel
        : t(loc, 'black');

    const mobileMovesSnippet =
      history.length > 0
        ? history
            .slice(-2)
            .map((r) => `${r.roundNumber}. ${r.whiteSan} ${r.blackSan}`)
            .join(' · ')
        : '';
    const mobileStatusText =
      this.matchMode === 'bot'
        ? `${t(loc, 'bot')} · ${difficultyLabel(loc, this.settings.botDifficulty)}${this.matchRules.chess960 ? ' · 960' : ''}`
        : this.matchMode === 'online'
          ? this.onlineBotDifficulty && this.onlineBotSide !== null
            ? `${t(loc, 'bot')} · ${difficultyLabel(loc, this.onlineBotDifficulty)}${this.matchRules.chess960 ? ' · 960' : ''}`
            : `${t(loc, 'roomLabel')} ${this.onlineRoomId}`
          : this.matchRules.chess960
            ? t(loc, 'mode960')
            : this.matchMode === 'hotseat'
              ? t(loc, 'modeHotseat')
              : t(loc, 'modeSandbox');
    const curRoundIdx = this.replayRoundIdx ?? history.length;

    this.boardView.render({
      locale: loc,
      phase: this.phase,
      mode: this.matchMode,
      setupMode: this.isSetupMode(),
      sandboxSubMode: this.sandboxSubMode,
      board: this.isSetupMode() ? this.lobbyBoard : this.activeSessionBoard(),
      flipped: this.flipped,
      selectedSq: this.selectedSq,
      legalMovesForSelected: this.legalMovesForSelected,
      lastRound,
      pendingWhite: isOnline || isBot ? null : this.localTransport.getPendingMove(Side.White),
      pendingBlack: isOnline || isBot ? null : this.localTransport.getPendingMove(Side.Black),
      revealWhitePending: this.settings.revealP1InSandbox,
      opponentLocked: isOnline ? this.onlineLocked : isBot ? this.botLocked : null,
      hotseatCurtain: this.hotseatCurtain,
      activeSideLabel: t(loc, this.hotseatTurnSide === Side.White ? 'white' : 'black'),
      activeTurnSide: turnSide,
      whiteTimeMs: this.whiteTimeMs,
      blackTimeMs: this.blackTimeMs,
      hasTimer: this.hasTimer,
      roundNumber,
      clocksTickingWhite:
        isTickingActive &&
        (isOnline
          ? this.onlineLocked !== Side.White && !(this.onlineAssignedSide === Side.White && this.onlineMySubmittedMove !== null)
          : isBot
            ? this.botLocked !== Side.White && !(this.botAssignedSide === Side.White && this.botMySubmittedMove !== null)
            : turnSide === Side.White && !this.hotseatCurtain),
      clocksTickingBlack:
        isTickingActive &&
        (isOnline
          ? this.onlineLocked !== Side.Black && !(this.onlineAssignedSide === Side.Black && this.onlineMySubmittedMove !== null)
          : isBot
            ? this.botLocked !== Side.Black && !(this.botAssignedSide === Side.Black && this.botMySubmittedMove !== null)
            : turnSide === Side.Black && !this.hotseatCurtain),
      lostWhite: isOnline ? this.onlineLostWhite : this.localTransport.session.lostWhite,
      lostBlack: isOnline ? this.onlineLostBlack : this.localTransport.session.lostBlack,
      replayRoundIdx: this.replayRoundIdx,
      lobbyBrush: this.lobbyBrush,
      stagedConfirmMove: this.stagedConfirmMove,
      stagedConfirmSide: this.stagedConfirmSide,
      tentativeMove: isOnline ? this.onlineMySubmittedMove : isBot ? this.botMySubmittedMove : null,
      tentativeSide: isOnline ? this.onlineAssignedSide : isBot ? this.botAssignedSide : null,
      canCancelTentative:
        ((isOnline && this.onlineMySubmittedMove !== null) ||
          (isBot && this.botMySubmittedMove !== null)) &&
        this.matchRules.allowCancelPending &&
        !isGameOver(this.activeResult()),
      whiteLabel,
      blackLabel,
      botSide: isBot ? this.botOpponentSide : isOnline ? this.onlineBotSide : null,
      mobileStatusText,
      mobileMovesSnippet,
      canUndo:
        this.matchMode !== 'online' &&
        this.matchMode !== 'bot' &&
        (this.localTransport.session.history.length > 0 ||
          this.localTransport.getPendingMove(Side.White) !== null),
      canStepBack: history.length > 0 && curRoundIdx > 0,
      canStepForward: this.replayRoundIdx !== null,
      isGameOver: isGameOver(this.activeResult()),
    });
  }

  private renderPanel(): void {
    const loc = this.settings.locale;
    const onlineStatusText =
      this.matchMode === 'online' && this.phase === 'ingame'
        ? this.onlineBotDifficulty && this.onlineBotSide !== null
          ? `${t(loc, 'serverBotLabel')} (${difficultyLabel(loc, this.onlineBotDifficulty)})`
          : this.onlineWhiteConnected && this.onlineBlackConnected
            ? `${t(loc, 'roomLabel')} ${this.onlineRoomId} · 2/2`
            : `${t(loc, 'roomLabel')} ${this.onlineRoomId} · ${t(loc, 'waitingOppShort')}`
        : this.matchMode === 'bot' && this.phase === 'ingame'
          ? `${t(loc, 'localBotLabel')} (${difficultyLabel(loc, this.settings.botDifficulty)})`
          : null;

    this.panelView.render({
      phase: this.phase,
      lobbyScreen: this.lobbyScreen,
      selectedMode: this.selectedMode,
      offlineMenuOpen: this.offlineMenuOpen,
      settings: this.settings,
      matchRules: this.matchRules,
      matchMode: this.matchMode,
      inGameTab: this.inGameTab,
      history: this.activeHistory(),
      replayRoundIdx: this.replayRoundIdx,
      canUndo:
        this.matchMode !== 'online' &&
        this.matchMode !== 'bot' &&
        (this.localTransport.session.history.length > 0 ||
          this.localTransport.getPendingMove(Side.White) !== null),
      canRedo:
        this.matchMode !== 'online' &&
        this.matchMode !== 'bot' &&
        this.localTransport.session.redoStack.length > 0,
      isGameOver: isGameOver(this.activeResult()),
      onlineError: this.onlineError,
      onlineConnecting: this.onlineConnecting,
      onlineStatusText,
      onlineConnState: this.onlineConnState,
      onlineSubView: this.onlineSubView,
      waitingRoomCode: this.waitingRoomCode,
      waitingIsPrivate: this.waitingIsPrivate,
      waitingStartedAt: this.waitingStartedAt,
      waitingRules: this.waitingRules,
      waitingTimerIdx: this.waitingTimerIdx,
      waitingSidePref: this.waitingSidePref,
      copiedNotice: this.copiedNotice,
      sandboxSubMode: this.sandboxSubMode,
      sandboxError: this.sandboxError,
      pwaCanInstall: this.deferredInstallPrompt !== null,
      pwaInstalled: this.pwaInstalled,
      pwaIsIos: this.pwaIsIos,
    });
  }

  private renderAll(): void {
    this.syncMobileShell();
    this.renderBoard();
    this.renderPanel();
  }
}

new SyncChessApp();
