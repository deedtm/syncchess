import {
  DirectSwapRule,
  EventFlags,
  type RoundResolution,
  type RuleConfig,
  SelfCaptureClashRule,
  formatRoundEventShort,
} from '@syncchess/core';
import { BOT_DIFFICULTIES, type BotDifficulty } from '@syncchess/engine/types';
import type { ConnectionState, SidePreference } from '@syncchess/proto';
import { type Locale, difficultyLabel, t } from '../i18n';
import {
  type AppSettings,
  type BoardPalette,
  type FlexStyle,
  type GameMode,
  TIMER_PRESETS,
  type ThemeMode,
  getActiveServer,
} from '../state/settings';
import { ICONS } from './icons';

export type LobbyScreen = 'select' | 'configure' | 'help' | 'settings';
export type InGameTab = 'journal' | 'rules' | 'settings';
export type OnlineSubView = 'hub' | 'join' | 'bot';

const REPO_URL = 'https://github.com/deedtm/syncchess';

export interface PanelViewState {
  phase: 'lobby' | 'ingame';
  lobbyScreen: LobbyScreen;
  selectedMode: GameMode;
  offlineMenuOpen: boolean;
  settings: AppSettings;
  matchRules: RuleConfig;
  matchMode: GameMode;
  inGameTab: InGameTab;
  history: RoundResolution[];
  replayRoundIdx: number | null;
  canUndo: boolean;
  canRedo: boolean;
  isGameOver: boolean;
  onlineError: string | null;
  onlineConnecting: boolean;
  onlineStatusText: string | null;
  onlineConnState: ConnectionState;
  onlineSubView: OnlineSubView;
  waitingRoomCode: string | null;
  waitingIsPrivate: boolean;
  waitingStartedAt: number | null;
  waitingRules: RuleConfig | null;
  waitingTimerIdx: number;
  waitingSidePref: SidePreference;
  copiedNotice: boolean;
  sandboxSubMode: 'setup' | 'play';
  sandboxError: string | null;
  pwaCanInstall: boolean;
  pwaInstalled: boolean;
  pwaIsIos: boolean;
}

export interface PanelCallbacks {
  onSelectMode: (mode: GameMode) => void;
  onToggleOfflineMenu: () => void;
  onLobbyNav: (screen: LobbyScreen) => void;
  onBackFromHelp: () => void;
  onSettingsChanged: () => void;
  onSandboxRulesChanged: () => void;
  onToggleSandboxSubMode: () => void;
  onStartMatch: () => void;
  onOpenServers: () => void;
  onInstallPwa: () => void;
  onRetryLobbyConnect: () => void;
  onQuickMatch: () => void;
  onCreateFriendGame: () => void;
  onSetOnlineSubView: (view: OnlineSubView) => void;
  onStartServerBot: () => void;
  onAcceptChallenge: (roomId: string) => void;
  onCancelWaiting: () => void;
  onCopyInvite: () => void;
  onTabChange: (tab: InGameTab) => void;
  onJumpRound: (roundIdx: number | null) => void;
  onUndo: () => void;
  onRedo: () => void;
  onFlip: () => void;
  onResign: () => void;
  onExitToLobby: () => void;
  onCloseDrawer: () => void;
}

let idCounter = 0;
function uid(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

function makeSwitchRow(
  labelText: string,
  checked: boolean,
  onChange: (val: boolean) => void,
): HTMLElement {
  const id = uid('sw');
  const row = document.createElement('label');
  row.className = 'switch-row';
  row.htmlFor = id;

  const span = document.createElement('span');
  span.textContent = labelText;

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = id;
  input.setAttribute('switch', '');
  input.setAttribute('role', 'switch');
  input.checked = checked;
  input.addEventListener('change', () => onChange(input.checked));

  row.append(span, input);
  return row;
}

function makeSegmented<T extends string | number>(
  options: { value: T; label: string }[],
  activeValue: T,
  ariaLabel: string,
  onPick: (v: T) => void,
): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'segmented';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', ariaLabel);

  for (const opt of options) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'seg-btn';
    if (opt.value === activeValue) btn.classList.add('is-active');
    btn.setAttribute('aria-pressed', String(opt.value === activeValue));
    btn.textContent = opt.label;
    btn.addEventListener('click', () => onPick(opt.value));
    wrap.appendChild(btn);
  }
  return wrap;
}

function makeIconButton(html: string, label: string, onClick: () => void, disabled = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'icon-btn';
  b.innerHTML = html;
  b.setAttribute('aria-label', label);
  b.title = label;
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

function eventClass(events: number): string {
  if (events & (EventFlags.WhiteSwerved | EventFlags.BlackSwerved)) return 'journal-event is-dodge';
  if (events & EventFlags.SwapBounced) return 'journal-event is-bounce';
  if (events & (EventFlags.WhiteInCheck | EventFlags.BlackInCheck)) return 'journal-event is-check';
  return 'journal-event';
}

function modeTitle(mode: GameMode, loc: Locale): string {
  switch (mode) {
    case 'sandbox': return t(loc, 'modeSandbox');
    case 'hotseat': return t(loc, 'modeHotseat');
    case 'bot': return t(loc, 'modeBot');
    case 'online': return t(loc, 'modeOnline');
  }
}

function formatSearchElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function timerPresetLabel(idx: number, loc: Locale): string {
  const p = TIMER_PRESETS[idx] ?? TIMER_PRESETS[0];
  return p.baseSec === 0 ? t(loc, 'timerNone') : p.label;
}

function sidePrefLabel(pref: SidePreference, loc: Locale): string {
  if (pref === 'white') return t(loc, 'sideWhite');
  if (pref === 'black') return t(loc, 'sideBlack');
  return t(loc, 'sideAuto');
}

function swapLabel(rules: RuleConfig, loc: Locale): string {
  if (rules.directSwap === DirectSwapRule.StayInPlace) return t(loc, 'swapBounce');
  if (rules.directSwap === DirectSwapRule.SwapPlaces) return t(loc, 'swapPlaces');
  return t(loc, 'swapDestroy');
}

function timerPresetsFor(loc: Locale): { value: number; label: string }[] {
  return TIMER_PRESETS.map((p, idx) => ({
    value: idx,
    label: p.baseSec === 0 ? t(loc, 'timerNone') : p.label,
  }));
}

export class PanelView {
  private readonly root: HTMLElement;
  private readonly cb: PanelCallbacks;

  constructor(container: HTMLElement, callbacks: PanelCallbacks) {
    this.root = container;
    this.cb = callbacks;
  }

  updateSearchTimer(elapsedMs: number): void {
    const el = this.root.querySelector<HTMLElement>('#search-elapsed-timer');
    if (el) el.textContent = formatSearchElapsed(elapsedMs);
  }

  render(state: PanelViewState): void {
    if (state.phase === 'lobby') {
      if (state.lobbyScreen === 'select') this.renderLobbySelect(state);
      else if (state.lobbyScreen === 'configure') {
        if (state.selectedMode === 'online') this.renderOnlineHub(state);
        else this.renderLobbyConfigure(state, state.selectedMode);
      } else if (state.lobbyScreen === 'help') this.renderLobbyHelp(state);
      else this.renderLobbySettings(state);
    } else {
      this.renderInGame(state);
    }
  }

  private buildVariantGroup(state: PanelViewState): HTMLElement {
    const loc = state.settings.locale;
    const grp = document.createElement('div');
    grp.className = 'field-group';
    const lbl = document.createElement('span');
    lbl.className = 'caption-label';
    lbl.textContent = t(loc, 'variant');
    grp.append(
      lbl,
      makeSegmented<'classic' | '960'>(
        [
          { value: 'classic', label: t(loc, 'variantClassic') },
          { value: '960', label: t(loc, 'variant960') },
        ],
        state.settings.rules.chess960 ? '960' : 'classic',
        t(loc, 'variant'),
        (v) => {
          state.settings.rules.chess960 = v === '960';
          this.cb.onSettingsChanged();
        },
      ),
    );
    return grp;
  }

  private buildMatchSummaryCard(
    rules: RuleConfig,
    timerIdx: number,
    loc: Locale,
    sidePref?: SidePreference,
    includeCancelRule = true,
  ): HTMLElement {
    const card = document.createElement('div');
    card.className = 'card';
    const addKV = (k: string, v: string, cls = '') => {
      const row = document.createElement('div');
      row.className = 'kv-row';
      row.innerHTML = `<span class="kv-key">${k}</span><span class="kv-val ${cls}">${v}</span>`;
      card.appendChild(row);
    };

    const selfCapStr = !rules.selfCaptureThreatened
      ? t(loc, 'disabled')
      : rules.selfCaptureClash === SelfCaptureClashRule.SelfCapturerSurvives
        ? t(loc, 'selfCapTwoShort')
        : t(loc, 'selfCapThreeShort');

    addKV(
      t(loc, 'variant'),
      rules.chess960 ? t(loc, 'variant960') : t(loc, 'variantClassic'),
      rules.chess960 ? 'is-gold' : '',
    );
    addKV(t(loc, 'timer'), timerPresetLabel(timerIdx, loc));
    if (sidePref !== undefined) {
      addKV(t(loc, 'side'), sidePrefLabel(sidePref, loc));
    }
    addKV(
      t(loc, 'delayedKing'),
      rules.delayedKingAttack ? t(loc, 'enabled') : t(loc, 'disabled'),
      rules.delayedKingAttack ? 'is-gold' : '',
    );
    addKV(
      t(loc, 'directSwap'),
      swapLabel(rules, loc),
      rules.directSwap === DirectSwapRule.DestroyBoth ? '' : 'is-gold',
    );
    addKV(
      t(loc, 'selfCapture'),
      selfCapStr,
      rules.selfCaptureThreatened ? 'is-accent' : '',
    );
    if (includeCancelRule) {
      addKV(
        t(loc, 'allowCancelPending'),
        rules.allowCancelPending ? t(loc, 'allowed') : t(loc, 'forbidden'),
        rules.allowCancelPending ? 'is-mint' : '',
      );
    }
    return card;
  }

  private buildRulesCard(
    state: PanelViewState,
    includeCancelPending: boolean,
    onChange: () => void = this.cb.onSettingsChanged,
  ): HTMLElement {
    const loc = state.settings.locale;
    const rulesCard = document.createElement('div');
    rulesCard.className = 'card';
    rulesCard.appendChild(
      makeSwitchRow(t(loc, 'delayedKing'), state.settings.rules.delayedKingAttack, (val) => {
        state.settings.rules.delayedKingAttack = val;
        onChange();
      }),
    );

    const swapGrp = document.createElement('div');
    swapGrp.className = 'field-group';
    const swapLbl = document.createElement('span');
    swapLbl.className = 'field-label';
    swapLbl.textContent = t(loc, 'directSwap');
    swapGrp.append(
      swapLbl,
      makeSegmented<DirectSwapRule>(
        [
          { value: DirectSwapRule.DestroyBoth, label: t(loc, 'swapDestroy') },
          { value: DirectSwapRule.StayInPlace, label: t(loc, 'swapBounce') },
          { value: DirectSwapRule.SwapPlaces, label: t(loc, 'swapPlaces') },
        ],
        state.settings.rules.directSwap,
        t(loc, 'directSwap'),
        (v) => {
          state.settings.rules.directSwap = v;
          onChange();
        },
      ),
    );
    rulesCard.appendChild(swapGrp);

    rulesCard.appendChild(
      makeSwitchRow(t(loc, 'selfCapture'), state.settings.rules.selfCaptureThreatened, (val) => {
        state.settings.rules.selfCaptureThreatened = val;
        onChange();
      }),
    );

    if (state.settings.rules.selfCaptureThreatened) {
      const clashGrp = document.createElement('div');
      clashGrp.className = 'field-group';
      const clashLbl = document.createElement('span');
      clashLbl.className = 'field-label';
      clashLbl.textContent = t(loc, 'selfCaptureClash');
      clashGrp.append(
        clashLbl,
        makeSegmented<SelfCaptureClashRule>(
          [
            { value: SelfCaptureClashRule.DestroyAllThree, label: t(loc, 'clashAllThree') },
            { value: SelfCaptureClashRule.SelfCapturerSurvives, label: t(loc, 'clashTwo') },
          ],
          state.settings.rules.selfCaptureClash,
          t(loc, 'selfCaptureClash'),
          (v) => {
            state.settings.rules.selfCaptureClash = v;
            onChange();
          },
        ),
      );
      rulesCard.appendChild(clashGrp);
    }

    if (includeCancelPending) {
      rulesCard.appendChild(
        makeSwitchRow(t(loc, 'allowCancelPending'), state.settings.rules.allowCancelPending, (val) => {
          state.settings.rules.allowCancelPending = val;
          onChange();
        }),
      );
    }
    return rulesCard;
  }

  private renderLobbySelect(state: PanelViewState): void {
    const loc = state.settings.locale;
    const view = document.createElement('div');
    view.className = 'panel-view';

    const hdr = document.createElement('div');
    hdr.className = 'panel-header';
    const title = document.createElement('h1');
    title.className = 'brand-title';
    title.textContent = 'SyncChess';
    const icons = document.createElement('div');
    icons.className = 'icon-row';
    if (state.pwaCanInstall && !state.pwaInstalled) {
      icons.appendChild(
        makeIconButton(ICONS.install, t(loc, 'installApp'), this.cb.onInstallPwa),
      );
    }
    icons.append(
      makeIconButton(ICONS.help, t(loc, 'help'), () => this.cb.onLobbyNav('help')),
      makeIconButton(ICONS.settings, t(loc, 'settings'), () => this.cb.onLobbyNav('settings')),
    );
    hdr.append(title, icons);

    const scroll = document.createElement('div');
    scroll.className = 'panel-scroll scroller';

    // Prominent hero Online button
    const onlineBtn = document.createElement('button');
    onlineBtn.type = 'button';
    onlineBtn.className = 'mode-card is-hero';
    onlineBtn.innerHTML = `
      <span class="mode-icon">${ICONS.online}</span>
      <span class="mode-card-body">
        <span class="mode-card-title" style="display:block">${t(loc, 'modeOnline')}</span>
        <span class="mode-card-desc" style="display:block">${t(loc, 'modeOnlineDesc')}</span>
      </span>
      <span class="mode-chevron">${ICONS.chevronRight}</span>
    `;
    onlineBtn.addEventListener('click', () => this.cb.onSelectMode('online'));
    scroll.appendChild(onlineBtn);

    // Collapsible Offline modes section at bottom
    const offlineSec = document.createElement('div');
    offlineSec.className = 'offline-section';

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'offline-toggle';
    toggle.setAttribute('aria-expanded', String(state.offlineMenuOpen));
    toggle.innerHTML = `<span>${t(loc, 'offlineModes')}</span><span class="offline-toggle-chevron">${ICONS.chevronRight}</span>`;
    toggle.addEventListener('click', this.cb.onToggleOfflineMenu);

    const offlineList = document.createElement('div');
    offlineList.className = 'offline-list';
    if (!state.offlineMenuOpen) offlineList.hidden = true;

    const offlineModes: { id: GameMode; title: string; desc: string; icon: string; accent: string }[] = [
      { id: 'bot', title: t(loc, 'modeBot'), desc: t(loc, 'modeBotDesc'), icon: ICONS.bot, accent: 'var(--accent-gold)' },
      { id: 'hotseat', title: t(loc, 'modeHotseat'), desc: t(loc, 'modeHotseatDesc'), icon: ICONS.hotseat, accent: 'var(--accent-mint)' },
      { id: 'sandbox', title: t(loc, 'modeSandbox'), desc: t(loc, 'modeSandboxDesc'), icon: ICONS.sandbox, accent: 'var(--accent)' },
    ];

    for (const m of offlineModes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mode-card';
      btn.style.setProperty('--mode-accent', m.accent);
      btn.innerHTML = `
        <span class="mode-icon">${m.icon}</span>
        <span class="mode-card-body">
          <span class="mode-card-title" style="display:block">${m.title}</span>
          <span class="mode-card-desc" style="display:block">${m.desc}</span>
        </span>
        <span class="mode-chevron">${ICONS.chevronRight}</span>
      `;
      btn.addEventListener('click', () => this.cb.onSelectMode(m.id));
      offlineList.appendChild(btn);
    }

    offlineSec.append(toggle, offlineList);
    scroll.appendChild(offlineSec);

    view.append(hdr, scroll);
    this.root.replaceChildren(view);
  }

  private renderLobbyConfigure(state: PanelViewState, effMode: GameMode): void {
    const loc = state.settings.locale;
    const view = document.createElement('div');
    view.className = 'panel-view';

    const hdr = document.createElement('div');
    hdr.className = 'panel-header';
    const left = document.createElement('div');
    left.className = 'panel-header-left';
    const back = makeIconButton(ICONS.back, t(loc, 'back'), () => this.cb.onLobbyNav('select'));
    const title = document.createElement('h1');
    title.className = 'section-title';
    title.textContent = modeTitle(effMode, loc);
    left.append(back, title);
    hdr.append(left, makeIconButton(ICONS.help, t(loc, 'help'), () => this.cb.onLobbyNav('help')));

    const scroll = document.createElement('div');
    scroll.className = 'panel-scroll scroller';

    // Top: Classic / Chess960 variant selector (same style as Timer)
    scroll.appendChild(this.buildVariantGroup(state));

    if (effMode === 'bot') {
      const diffGrp = document.createElement('div');
      diffGrp.className = 'field-group';
      const diffLbl = document.createElement('span');
      diffLbl.className = 'caption-label';
      diffLbl.textContent = t(loc, 'botDifficulty');
      diffGrp.append(
        diffLbl,
        makeSegmented<BotDifficulty>(
          BOT_DIFFICULTIES.map((d) => ({ value: d, label: difficultyLabel(loc, d) })),
          state.settings.botDifficulty,
          t(loc, 'botDifficulty'),
          (v) => {
            state.settings.botDifficulty = v;
            this.cb.onSettingsChanged();
          },
        ),
      );
      scroll.appendChild(diffGrp);
    }

    const timerGroup = document.createElement('div');
    timerGroup.className = 'field-group';
    const timerLbl = document.createElement('span');
    timerLbl.className = 'caption-label';
    timerLbl.textContent = t(loc, 'timer');
    timerGroup.append(
      timerLbl,
      makeSegmented(
        timerPresetsFor(loc),
        state.settings.timerOptionIdx,
        t(loc, 'timerAria'),
        (idx) => {
          state.settings.timerOptionIdx = idx;
          this.cb.onSettingsChanged();
        },
      ),
    );
    scroll.appendChild(timerGroup);

    const rulesCap = document.createElement('span');
    rulesCap.className = 'caption-label';
    rulesCap.textContent = t(loc, 'rules');
    scroll.append(rulesCap, this.buildRulesCard(state, false));

    if (effMode === 'bot') {
      const sideGrp = document.createElement('div');
      sideGrp.className = 'field-group';
      const sideLbl = document.createElement('span');
      sideLbl.className = 'caption-label';
      sideLbl.textContent = t(loc, 'side');
      sideGrp.append(
        sideLbl,
        makeSegmented<SidePreference>(
          [
            { value: 'auto', label: t(loc, 'sideAuto') },
            { value: 'white', label: t(loc, 'sideWhite') },
            { value: 'black', label: t(loc, 'sideBlack') },
          ],
          state.settings.botSidePref,
          t(loc, 'sidePickAria'),
          (v) => {
            state.settings.botSidePref = v;
            this.cb.onSettingsChanged();
          },
        ),
      );
      scroll.appendChild(sideGrp);
    }

    const modeCap = document.createElement('span');
    modeCap.className = 'caption-label';
    modeCap.textContent = t(loc, 'mode');
    scroll.appendChild(modeCap);

    const modeCard = document.createElement('div');
    modeCard.className = 'card';
    modeCard.appendChild(
      makeSwitchRow(t(loc, 'autoConfirm'), state.settings.autoConfirm, (val) => {
        state.settings.autoConfirm = val;
        this.cb.onSettingsChanged();
      }),
    );
    if (effMode === 'hotseat') {
      modeCard.appendChild(
        makeSwitchRow(t(loc, 'autoFlip'), state.settings.autoFlipHotseat, (val) => {
          state.settings.autoFlipHotseat = val;
          this.cb.onSettingsChanged();
        }),
      );
    }
    scroll.appendChild(modeCard);

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn btn-primary btn-lg';
    startBtn.textContent = t(loc, 'play');
    startBtn.addEventListener('click', this.cb.onStartMatch);

    view.append(hdr, scroll, startBtn);
    this.root.replaceChildren(view);
  }

  private renderOnlineHub(state: PanelViewState): void {
    const loc = state.settings.locale;
    const view = document.createElement('div');
    view.className = 'panel-view';

    const hdr = document.createElement('div');
    hdr.className = 'panel-header';
    const left = document.createElement('div');
    left.className = 'panel-header-left';
    const backAction =
      !state.waitingRoomCode && state.onlineSubView !== 'hub'
        ? () => this.cb.onSetOnlineSubView('hub')
        : () => this.cb.onLobbyNav('select');
    const back = makeIconButton(ICONS.back, t(loc, 'back'), backAction);
    const title = document.createElement('h1');
    title.className = 'section-title';
    title.textContent =
      state.waitingRoomCode
        ? t(loc, 'modeOnline')
        : state.onlineSubView === 'join'
          ? t(loc, 'joinRoom')
          : state.onlineSubView === 'bot'
            ? t(loc, 'modeBot')
            : t(loc, 'modeOnline');
    left.append(back, title);
    hdr.append(left, makeIconButton(ICONS.help, t(loc, 'help'), () => this.cb.onLobbyNav('help')));

    const scroll = document.createElement('div');
    scroll.className = 'panel-scroll scroller';

    // Waiting view (private room created OR random matchmaking search)
    if (state.waitingRoomCode) {
      const waitCard = document.createElement('div');
      waitCard.className = 'waiting-card';

      const wTitle = document.createElement('div');
      wTitle.className = 'waiting-title';
      wTitle.textContent = state.waitingIsPrivate
        ? t(loc, 'roomCreated')
        : t(loc, 'searchingOpponent');

      const actions = document.createElement('div');
      actions.className = 'waiting-actions';

      if (state.waitingIsPrivate) {
        waitCard.appendChild(wTitle);
        const codeBox = document.createElement('div');
        codeBox.className = 'room-code-box';
        codeBox.textContent = state.waitingRoomCode;
        waitCard.appendChild(codeBox);

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'btn btn-secondary';
        copyBtn.textContent = t(loc, 'copyLink');
        copyBtn.addEventListener('click', this.cb.onCopyInvite);
        actions.appendChild(copyBtn);

        if (state.copiedNotice) {
          const ok = document.createElement('div');
          ok.className = 'inline-ok';
          ok.textContent = t(loc, 'linkCopied');
          actions.appendChild(ok);
        }
      } else {
        const spinner = document.createElement('div');
        spinner.className = 'search-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        const elapsed = document.createElement('div');
        elapsed.className = 'search-elapsed';
        elapsed.id = 'search-elapsed-timer';
        const elapsedMs = state.waitingStartedAt ? Date.now() - state.waitingStartedAt : 0;
        elapsed.textContent = formatSearchElapsed(elapsedMs);
        waitCard.append(spinner, wTitle, elapsed);
      }

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-danger';
      cancelBtn.textContent = t(loc, 'cancel');
      cancelBtn.addEventListener('click', this.cb.onCancelWaiting);
      actions.appendChild(cancelBtn);

      waitCard.appendChild(actions);
      scroll.appendChild(waitCard);

      const summaryCap = document.createElement('span');
      summaryCap.className = 'caption-label';
      summaryCap.textContent = t(loc, 'matchSettings');
      scroll.append(
        summaryCap,
        this.buildMatchSummaryCard(
          state.waitingRules ?? state.settings.rules,
          state.waitingTimerIdx,
          loc,
          state.waitingSidePref,
          true,
        ),
      );

      view.append(hdr, scroll);
      this.root.replaceChildren(view);
      return;
    }

    // Full-panel Join-by-code view (replaces entire hub cleanly)
    if (state.onlineSubView === 'join') {
      const formCard = document.createElement('form');
      formCard.className = 'waiting-card';

      const heading = document.createElement('div');
      heading.className = 'waiting-title';
      heading.textContent = t(loc, 'enterRoomCode');

      const codeInput = document.createElement('input');
      codeInput.type = 'text';
      codeInput.className = 'room-code-input';
      codeInput.placeholder = 'ABCD12';
      codeInput.setAttribute('aria-label', t(loc, 'roomCode'));
      codeInput.maxLength = 12;
      codeInput.autocomplete = 'off';
      codeInput.spellcheck = false;

      formCard.append(heading, codeInput);

      if (state.onlineError) {
        const err = document.createElement('div');
        err.className = 'inline-error';
        err.style.inlineSize = '100%';
        err.setAttribute('role', 'alert');
        err.textContent = state.onlineError;
        formCard.appendChild(err);
      }

      const actions = document.createElement('div');
      actions.className = 'waiting-actions';

      const joinBtn = document.createElement('button');
      joinBtn.type = 'submit';
      joinBtn.className = 'btn btn-primary btn-lg';
      joinBtn.textContent = t(loc, 'join');
      joinBtn.disabled = state.onlineConnState !== 'online' || state.onlineConnecting;

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost';
      cancelBtn.textContent = t(loc, 'cancel');
      cancelBtn.addEventListener('click', () => this.cb.onSetOnlineSubView('hub'));

      actions.append(joinBtn, cancelBtn);
      formCard.appendChild(actions);

      formCard.addEventListener('submit', (e) => {
        e.preventDefault();
        const code = codeInput.value.trim().toUpperCase();
        if (code) this.cb.onAcceptChallenge(code);
      });

      scroll.appendChild(formCard);
      view.append(hdr, scroll);
      this.root.replaceChildren(view);
      queueMicrotask(() => codeInput.focus());
      return;
    }

    // Server Bot sub-view (clean full-panel view)
    if (state.onlineSubView === 'bot') {
      if (state.onlineError) {
        const err = document.createElement('div');
        err.className = 'inline-error';
        err.setAttribute('role', 'alert');
        err.textContent = state.onlineError;
        scroll.appendChild(err);
      }

      const diffGrp = document.createElement('div');
      diffGrp.className = 'field-group';
      const diffLbl = document.createElement('span');
      diffLbl.className = 'caption-label';
      diffLbl.textContent = t(loc, 'botDifficulty');
      diffGrp.append(
        diffLbl,
        makeSegmented<BotDifficulty>(
          BOT_DIFFICULTIES.map((d) => ({ value: d, label: difficultyLabel(loc, d) })),
          state.settings.botDifficulty,
          t(loc, 'botDifficulty'),
          (v) => {
            state.settings.botDifficulty = v;
            this.cb.onSettingsChanged();
          },
        ),
      );
      scroll.appendChild(diffGrp);

      const summaryCap = document.createElement('span');
      summaryCap.className = 'caption-label';
      summaryCap.textContent = t(loc, 'matchSettings');
      scroll.append(
        summaryCap,
        this.buildMatchSummaryCard(
          state.settings.rules,
          state.settings.timerOptionIdx,
          loc,
          state.settings.onlineSidePref,
          true,
        ),
      );

      const playBotBtn = document.createElement('button');
      playBotBtn.type = 'button';
      playBotBtn.className = 'btn btn-primary btn-lg';
      playBotBtn.disabled = state.onlineConnecting || state.onlineConnState !== 'online';
      playBotBtn.textContent = t(loc, 'playVsBot');
      playBotBtn.addEventListener('click', this.cb.onStartServerBot);

      view.append(hdr, scroll, playBotBtn);
      this.root.replaceChildren(view);
      return;
    }

    // Main Online Hub
    const activeSrv = getActiveServer(state.settings);
    const pill = document.createElement('div');
    pill.className = 'server-pill';

    const pillInfo = document.createElement('div');
    pillInfo.className = 'server-pill-info';
    const dot = document.createElement('span');
    dot.className = `status-dot is-${state.onlineConnState}`;
    const dotTitle =
      state.onlineConnState === 'online'
        ? t(loc, 'statusOnline')
        : state.onlineConnState === 'connecting'
          ? t(loc, 'statusConnecting')
          : t(loc, 'statusOffline');
    dot.title = dotTitle;
    dot.setAttribute('aria-label', dotTitle);
    const sName = document.createElement('span');
    sName.className = 'server-pill-name';
    sName.textContent = activeSrv.builtIn ? t(loc, 'officialServer') : activeSrv.name;
    pillInfo.append(dot, sName);

    const pillActions = document.createElement('div');
    pillActions.className = 'server-pill-actions';
    if (state.onlineConnState === 'offline') {
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-ghost btn-sm';
      retry.textContent = t(loc, 'retry');
      retry.addEventListener('click', this.cb.onRetryLobbyConnect);
      pillActions.appendChild(retry);
    }
    const srvBtn = document.createElement('button');
    srvBtn.type = 'button';
    srvBtn.className = 'btn btn-secondary btn-sm';
    srvBtn.textContent = t(loc, 'change');
    srvBtn.addEventListener('click', this.cb.onOpenServers);
    pillActions.appendChild(srvBtn);
    pill.append(pillInfo, pillActions);

    // Top: Classic / Chess960 variant selector (matching Timer style)
    scroll.appendChild(this.buildVariantGroup(state));

    if (state.onlineError) {
      const err = document.createElement('div');
      err.className = 'inline-error';
      err.setAttribute('role', 'alert');
      err.textContent = state.onlineError;
      scroll.appendChild(err);
    }

    const timerGroup = document.createElement('div');
    timerGroup.className = 'field-group';
    const timerLbl = document.createElement('span');
    timerLbl.className = 'caption-label';
    timerLbl.textContent = t(loc, 'timer');
    timerGroup.append(
      timerLbl,
      makeSegmented(
        timerPresetsFor(loc),
        state.settings.timerOptionIdx,
        t(loc, 'timerAria'),
        (idx) => {
          state.settings.timerOptionIdx = idx;
          this.cb.onSettingsChanged();
        },
      ),
    );
    scroll.appendChild(timerGroup);

    const rulesCap = document.createElement('span');
    rulesCap.className = 'caption-label';
    rulesCap.textContent = t(loc, 'rules');
    scroll.append(rulesCap, this.buildRulesCard(state, true));

    const sideGrp = document.createElement('div');
    sideGrp.className = 'field-group';
    const sideLbl = document.createElement('span');
    sideLbl.className = 'caption-label';
    sideLbl.textContent = t(loc, 'side');
    sideGrp.append(
      sideLbl,
      makeSegmented<SidePreference>(
        [
          { value: 'auto', label: t(loc, 'sideAuto') },
          { value: 'white', label: t(loc, 'sideWhite') },
          { value: 'black', label: t(loc, 'sideBlack') },
        ],
        state.settings.onlineSidePref,
        t(loc, 'sidePickAria'),
        (v) => {
          state.settings.onlineSidePref = v;
          this.cb.onSettingsChanged();
        },
      ),
    );
    scroll.appendChild(sideGrp);

    const srvCap = document.createElement('span');
    srvCap.className = 'caption-label';
    srvCap.textContent = t(loc, 'server');
    scroll.append(srvCap, pill);

    const cta = document.createElement('div');
    cta.className = 'online-cta-stack';

    const findBtn = document.createElement('button');
    findBtn.type = 'button';
    findBtn.className = 'btn btn-primary btn-lg';
    findBtn.disabled = state.onlineConnecting || state.onlineConnState === 'offline';
    findBtn.textContent = state.onlineConnState === 'connecting' ? t(loc, 'connecting') : t(loc, 'findOpponent');
    findBtn.addEventListener('click', this.cb.onQuickMatch);

    const subRow = document.createElement('div');
    subRow.className = 'online-cta-row';

    const friendBtn = document.createElement('button');
    friendBtn.type = 'button';
    friendBtn.className = 'btn btn-secondary btn-sm';
    friendBtn.disabled = state.onlineConnecting || state.onlineConnState === 'offline';
    friendBtn.textContent = t(loc, 'createRoom');
    friendBtn.addEventListener('click', this.cb.onCreateFriendGame);

    const codeBtn = document.createElement('button');
    codeBtn.type = 'button';
    codeBtn.className = 'btn btn-secondary btn-sm';
    codeBtn.textContent = t(loc, 'joinRoom');
    codeBtn.addEventListener('click', () => this.cb.onSetOnlineSubView('join'));

    const botBtn = document.createElement('button');
    botBtn.type = 'button';
    botBtn.className = 'btn btn-secondary btn-sm';
    botBtn.textContent = t(loc, 'vsBotBtn');
    botBtn.addEventListener('click', () => this.cb.onSetOnlineSubView('bot'));

    subRow.append(friendBtn, codeBtn, botBtn);
    cta.append(findBtn, subRow);
    view.append(hdr, scroll, cta);

    this.root.replaceChildren(view);
  }

  private renderLobbyHelp(state: PanelViewState): void {
    const loc = state.settings.locale;
    const view = document.createElement('div');
    view.className = 'panel-view';

    const hdr = document.createElement('div');
    hdr.className = 'panel-header';
    const left = document.createElement('div');
    left.className = 'panel-header-left';
    const title = document.createElement('h1');
    title.className = 'section-title';
    title.textContent = t(loc, 'helpTitle');
    left.append(makeIconButton(ICONS.back, t(loc, 'back'), this.cb.onBackFromHelp), title);
    hdr.append(left);

    const scroll = document.createElement('div');
    scroll.className = 'panel-scroll scroller';

    const cards = [
      { title: t(loc, 'help1Title'), body: t(loc, 'help1Body'), accent: 'var(--accent)' },
      { title: t(loc, 'help2Title'), body: t(loc, 'help2Body'), accent: 'var(--accent-coral)' },
      { title: t(loc, 'help3Title'), body: t(loc, 'help3Body'), accent: 'var(--accent-mint)' },
      { title: t(loc, 'help4Title'), body: t(loc, 'help4Body'), accent: 'var(--accent-violet)' },
    ];

    for (const c of cards) {
      const el = document.createElement('article');
      el.className = 'help-card';
      el.style.setProperty('--help-accent', c.accent);
      const h = document.createElement('h2');
      h.textContent = c.title;
      const p = document.createElement('p');
      p.textContent = c.body;
      el.append(h, p);
      scroll.appendChild(el);
    }

    scroll.appendChild(this.buildSourceRow(loc));
    view.append(hdr, scroll);
    this.root.replaceChildren(view);
  }

  private buildSourceRow(loc: Locale): HTMLElement {
    const row = document.createElement('div');
    row.className = 'card';
    const inner = document.createElement('div');
    inner.className = 'kv-row';
    const k = document.createElement('span');
    k.className = 'kv-key';
    k.textContent = 'GNU AGPLv3';
    const a = document.createElement('a');
    a.href = REPO_URL;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'btn btn-ghost btn-sm';
    a.textContent = `${t(loc, 'sourceLink')} ↗`;
    inner.append(k, a);
    row.appendChild(inner);
    return row;
  }

  private renderLobbySettings(state: PanelViewState): void {
    const loc = state.settings.locale;
    const view = document.createElement('div');
    view.className = 'panel-view';

    const hdr = document.createElement('div');
    hdr.className = 'panel-header';
    const left = document.createElement('div');
    left.className = 'panel-header-left';
    const title = document.createElement('h1');
    title.className = 'section-title';
    title.textContent = t(loc, 'settings');
    left.append(makeIconButton(ICONS.back, t(loc, 'back'), () => this.cb.onLobbyNav('select')), title);
    hdr.append(left);

    const scroll = document.createElement('div');
    scroll.className = 'panel-scroll scroller';
    scroll.appendChild(this.buildGeneralSettingsCard(state, false));

    const srvCard = document.createElement('div');
    srvCard.className = 'card';
    const srvRow = document.createElement('div');
    srvRow.className = 'kv-row';
    const activeSrv = getActiveServer(state.settings);
    const key = document.createElement('span');
    key.className = 'kv-key';
    key.textContent = t(loc, 'gameServer');
    const valBtn = document.createElement('button');
    valBtn.type = 'button';
    valBtn.className = 'btn btn-secondary btn-sm';
    valBtn.textContent = activeSrv.builtIn ? t(loc, 'officialServer') : activeSrv.name;
    valBtn.addEventListener('click', this.cb.onOpenServers);
    srvRow.append(key, valBtn);
    srvCard.appendChild(srvRow);
    scroll.appendChild(srvCard);

    if (state.pwaCanInstall || state.pwaInstalled || state.pwaIsIos) {
      const pwaCard = document.createElement('div');
      pwaCard.className = 'card';
      const pwaRow = document.createElement('div');
      pwaRow.className = 'kv-row';
      const pwaKey = document.createElement('span');
      pwaKey.className = 'kv-key';
      pwaKey.textContent = t(loc, 'app');
      pwaRow.appendChild(pwaKey);

      if (state.pwaInstalled) {
        const badge = document.createElement('span');
        badge.className = 'kv-val is-mint';
        badge.textContent = t(loc, 'installed');
        pwaRow.appendChild(badge);
      } else if (state.pwaCanInstall) {
        const instBtn = document.createElement('button');
        instBtn.type = 'button';
        instBtn.className = 'btn btn-primary btn-sm';
        instBtn.textContent = t(loc, 'install');
        instBtn.addEventListener('click', this.cb.onInstallPwa);
        pwaRow.appendChild(instBtn);
      } else {
        const hint = document.createElement('span');
        hint.className = 'kv-val';
        hint.style.fontSize = '0.78rem';
        hint.textContent = t(loc, 'iosInstallHint');
        pwaRow.appendChild(hint);
      }
      pwaCard.appendChild(pwaRow);
      scroll.appendChild(pwaCard);
    }

    scroll.appendChild(this.buildSourceRow(loc));

    view.append(hdr, scroll);
    this.root.replaceChildren(view);
  }

  private buildGeneralSettingsCard(state: PanelViewState, includeMatchToggles: boolean): HTMLElement {
    const loc = state.settings.locale;
    const card = document.createElement('div');
    card.className = 'card';

    const langGrp = document.createElement('div');
    langGrp.className = 'field-group';
    const langLbl = document.createElement('span');
    langLbl.className = 'field-label';
    langLbl.textContent = t(loc, 'language');
    langGrp.append(
      langLbl,
      makeSegmented<Locale>(
        [
          { value: 'en', label: 'English' },
          { value: 'ru', label: 'Русский' },
        ],
        loc,
        t(loc, 'language'),
        (v) => {
          state.settings.locale = v;
          this.cb.onSettingsChanged();
        },
      ),
    );

    const palGrp = document.createElement('div');
    palGrp.className = 'field-group';
    const palLbl = document.createElement('span');
    palLbl.className = 'field-label';
    palLbl.textContent = t(loc, 'boardPalette');
    palGrp.append(
      palLbl,
      makeSegmented<BoardPalette>(
        [
          { value: 'wood', label: t(loc, 'palWood') },
          { value: 'emerald', label: t(loc, 'palEmerald') },
          { value: 'ocean', label: t(loc, 'palOcean') },
        ],
        state.settings.boardPalette,
        t(loc, 'boardPalette'),
        (v) => {
          state.settings.boardPalette = v;
          this.cb.onSettingsChanged();
        },
      ),
    );

    const themeGrp = document.createElement('div');
    themeGrp.className = 'field-group';
    const themeLbl = document.createElement('span');
    themeLbl.className = 'field-label';
    themeLbl.textContent = t(loc, 'theme');
    themeGrp.append(
      themeLbl,
      makeSegmented<ThemeMode>(
        [
          { value: 'dark', label: t(loc, 'themeDark') },
          { value: 'light', label: t(loc, 'themeLight') },
          { value: 'system', label: t(loc, 'themeSystem') },
        ],
        state.settings.themeMode,
        t(loc, 'theme'),
        (v) => {
          state.settings.themeMode = v;
          this.cb.onSettingsChanged();
        },
      ),
    );

    const flexGrp = document.createElement('div');
    flexGrp.className = 'field-group';
    const flexLbl = document.createElement('span');
    flexLbl.className = 'field-label';
    flexLbl.textContent = t(loc, 'fontStyle');
    flexGrp.append(
      flexLbl,
      makeSegmented<FlexStyle>(
        [
          { value: 'soft', label: t(loc, 'fontSoft') },
          { value: 'balanced', label: t(loc, 'fontBalanced') },
          { value: 'sharp', label: t(loc, 'fontSharp') },
        ],
        state.settings.flexStyle,
        t(loc, 'fontStyle'),
        (v) => {
          state.settings.flexStyle = v;
          this.cb.onSettingsChanged();
        },
      ),
    );

    card.append(
      langGrp,
      palGrp,
      themeGrp,
      flexGrp,
      makeSwitchRow(t(loc, 'sounds'), state.settings.soundEnabled, (val) => {
        state.settings.soundEnabled = val;
        this.cb.onSettingsChanged();
      }),
    );

    if (includeMatchToggles) {
      const div = document.createElement('div');
      div.className = 'divider';
      card.appendChild(div);
      card.appendChild(
        makeSwitchRow(t(loc, 'autoConfirm'), state.settings.autoConfirm, (val) => {
          state.settings.autoConfirm = val;
          this.cb.onSettingsChanged();
        }),
      );
      if (state.matchMode === 'sandbox') {
        card.appendChild(
          makeSwitchRow(t(loc, 'revealWhite'), state.settings.revealP1InSandbox, (val) => {
            state.settings.revealP1InSandbox = val;
            this.cb.onSettingsChanged();
          }),
        );
      } else if (state.matchMode === 'hotseat') {
        card.appendChild(
          makeSwitchRow(t(loc, 'autoFlip'), state.settings.autoFlipHotseat, (val) => {
            state.settings.autoFlipHotseat = val;
            this.cb.onSettingsChanged();
          }),
        );
      }
    }

    return card;
  }

  private renderInGame(state: PanelViewState): void {
    const loc = state.settings.locale;
    const shell = document.createElement('div');
    shell.className = 'tabs-shell';

    const tablist = document.createElement('div');
    tablist.className = 'tablist';
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('focusgroup', 'tablist nomemory');
    tablist.setAttribute('aria-label', t(loc, 'tabsAria'));

    const tabs: { id: InGameTab; label: string }[] = [
      { id: 'journal', label: t(loc, 'tabJournal') },
      { id: 'rules', label: t(loc, 'tabRules') },
      { id: 'settings', label: t(loc, 'tabSettings') },
    ];

    const panelsWrap = document.createElement('div');
    panelsWrap.className = 'tab-panels';

    const tabButtons: HTMLButtonElement[] = [];
    const tabPanels: HTMLElement[] = [];

    const activateTab = (target: InGameTab, focusTab = false) => {
      for (let i = 0; i < tabs.length; i++) {
        const isSel = tabs[i].id === target;
        tabButtons[i].setAttribute('aria-selected', String(isSel));
        tabButtons[i].toggleAttribute('focusgroupstart', isSel);
        tabButtons[i].tabIndex = isSel ? 0 : -1;
        if (isSel) {
          tabPanels[i].removeAttribute('hidden');
          if (focusTab) tabButtons[i].focus();
        } else {
          tabPanels[i].setAttribute('hidden', 'until-found');
        }
      }
      if (state.inGameTab !== target) this.cb.onTabChange(target);
    };

    for (const tab of tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `tab-${tab.id}`;
      btn.className = 'tab-btn';
      btn.setAttribute('role', 'tab');
      const isSel = state.inGameTab === tab.id;
      btn.setAttribute('aria-selected', String(isSel));
      btn.toggleAttribute('focusgroupstart', isSel);
      btn.tabIndex = isSel ? 0 : -1;
      btn.textContent = tab.label;
      btn.addEventListener('click', () => activateTab(tab.id, false));
      btn.addEventListener('keydown', (e) => {
        if ('focusGroup' in HTMLElement.prototype) return;
        const idx = tabs.findIndex((x) => x.id === tab.id);
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          activateTab(tabs[(idx + 1) % tabs.length].id, true);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          activateTab(tabs[(idx - 1 + tabs.length) % tabs.length].id, true);
        } else if (e.key === 'Home') {
          e.preventDefault();
          activateTab(tabs[0].id, true);
        } else if (e.key === 'End') {
          e.preventDefault();
          activateTab(tabs[tabs.length - 1].id, true);
        }
      });
      tablist.appendChild(btn);
      tabButtons.push(btn);

      const panel = document.createElement('div');
      panel.className = 'tab-panel';
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', btn.id);
      if (!isSel) panel.setAttribute('hidden', 'until-found');
      panel.addEventListener('beforematch', () => activateTab(tab.id, false));

      const inner = document.createElement('div');
      inner.className = 'tab-panel-inner scroller';
      if (tab.id === 'journal') this.fillJournalTab(inner, state);
      else if (tab.id === 'rules') this.fillRulesTab(inner, state);
      else this.fillSettingsTab(inner, state);

      panel.appendChild(inner);
      panelsWrap.appendChild(panel);
      tabPanels.push(panel);
    }

    const closeDrawerBtn = makeIconButton(ICONS.close, t(loc, 'closeMenu'), this.cb.onCloseDrawer);
    closeDrawerBtn.classList.add('drawer-close-btn');
    tablist.appendChild(closeDrawerBtn);

    if (state.matchMode === 'sandbox') {
      const bar = document.createElement('div');
      bar.className = 'sandbox-mode-bar';
      const isSetup = state.sandboxSubMode === 'setup';

      const meta = document.createElement('div');
      meta.className = 'sandbox-mode-meta';
      const mName = document.createElement('span');
      mName.textContent = t(loc, 'modeSandbox');
      const pill = document.createElement('span');
      pill.className = 'sandbox-mode-pill';
      pill.textContent = t(loc, isSetup ? 'sandboxModeSetup' : 'sandboxModePlay');
      meta.append(mName, pill);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSetup
        ? 'sandbox-mode-btn is-to-play'
        : 'sandbox-mode-btn is-to-setup';
      btn.innerHTML = `${isSetup ? ICONS.check : ICONS.sandbox}<span>${t(loc, isSetup ? 'switchToPlay' : 'switchToSetup')}</span>`;
      btn.addEventListener('click', this.cb.onToggleSandboxSubMode);

      bar.append(meta, btn);
      if (state.sandboxError) {
        const err = document.createElement('div');
        err.className = 'inline-error';
        err.setAttribute('role', 'alert');
        err.textContent = state.sandboxError;
        bar.appendChild(err);
      }
      shell.append(bar, tablist, panelsWrap);
    } else {
      shell.append(tablist, panelsWrap);
    }
    this.root.replaceChildren(shell);
  }

  private fillJournalTab(inner: HTMLElement, state: PanelViewState): void {
    const loc = state.settings.locale;
    if (state.onlineStatusText) {
      const status = document.createElement('div');
      status.className = 'kv-row';
      const label = state.matchMode === 'bot' ? t(loc, 'mode') : t(loc, 'network');
      status.innerHTML = `<span class="kv-key">${label}</span><span class="kv-val is-mint"></span>`;
      (status.querySelector('.kv-val') as HTMLElement).textContent = state.onlineStatusText;
      inner.appendChild(status);
    }

    if (state.onlineError) {
      const err = document.createElement('div');
      err.className = 'inline-error';
      err.setAttribute('role', 'alert');
      err.textContent = state.onlineError;
      inner.appendChild(err);
    }

    const wrap = document.createElement('div');
    wrap.className = 'journal-wrap scroller';

    if (state.history.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'journal-empty';
      empty.textContent = t(loc, 'noMovesYet');
      wrap.appendChild(empty);
    } else {
      const table = document.createElement('table');
      table.className = 'journal-table';
      table.innerHTML = `
        <caption class="visually-hidden">${t(loc, 'journalCaption')}</caption>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">${t(loc, 'colWhite')}</th>
            <th scope="col">${t(loc, 'colBlack')}</th>
            <th scope="col">${t(loc, 'colEvent')}</th>
          </tr>
        </thead>
      `;
      const tbody = document.createElement('tbody');
      const activeIdx = state.replayRoundIdx ?? state.history.length;
      for (const r of state.history) {
        const tr = document.createElement('tr');
        if (r.roundNumber === activeIdx && state.replayRoundIdx !== null) {
          tr.classList.add('is-active');
        }
        const th = document.createElement('th');
        th.scope = 'row';
        th.textContent = String(r.roundNumber);
        const tdW = document.createElement('td');
        tdW.textContent = r.whiteSan;
        const tdB = document.createElement('td');
        tdB.textContent = r.blackSan;
        const tdE = document.createElement('td');
        const evtText = formatRoundEventShort(r.events, loc);
        if (evtText) {
          const sp = document.createElement('span');
          sp.className = eventClass(r.events);
          sp.textContent = evtText;
          tdE.appendChild(sp);
        }
        tr.append(th, tdW, tdB, tdE);
        tr.addEventListener('click', () => {
          this.cb.onJumpRound(r.roundNumber === state.history.length ? null : r.roundNumber);
        });
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      wrap.appendChild(table);
    }
    inner.appendChild(wrap);

    const footer = document.createElement('div');
    footer.className = 'ingame-footer';

    if (state.replayRoundIdx !== null) {
      const banner = document.createElement('div');
      banner.className = 'replay-banner';
      const lbl = document.createElement('span');
      lbl.textContent = `${t(loc, 'roundPrefix')} ${state.replayRoundIdx}`;
      const backLive = document.createElement('button');
      backLive.type = 'button';
      backLive.className = 'btn btn-primary btn-sm';
      backLive.textContent = t(loc, 'toLive');
      backLive.addEventListener('click', () => this.cb.onJumpRound(null));
      banner.append(lbl, backLive);
      footer.appendChild(banner);
    }

    const nav = document.createElement('div');
    nav.className = 'nav-controls';
    const cur = state.replayRoundIdx ?? state.history.length;
    nav.append(
      makeIconButton(ICONS.first, t(loc, 'firstMove'), () => this.cb.onJumpRound(0), state.history.length === 0 || cur === 0),
      makeIconButton(ICONS.prev, t(loc, 'prevMove'), () => this.cb.onJumpRound(Math.max(0, cur - 1)), state.history.length === 0 || cur === 0),
      makeIconButton(ICONS.next, t(loc, 'nextMove'), () => {
        const nxt = cur + 1;
        this.cb.onJumpRound(nxt >= state.history.length ? null : nxt);
      }, state.replayRoundIdx === null),
      makeIconButton(ICONS.last, t(loc, 'lastMove'), () => this.cb.onJumpRound(null), state.replayRoundIdx === null),
      makeIconButton(ICONS.flip, t(loc, 'flip'), this.cb.onFlip),
    );
    footer.appendChild(nav);

    const actRow = document.createElement('div');
    actRow.style.display = 'flex';
    actRow.style.gap = '0.45rem';
    if (state.matchMode !== 'online' && state.matchMode !== 'bot') {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'btn btn-secondary btn-sm';
      undoBtn.style.flex = '1';
      undoBtn.innerHTML = `${ICONS.undo}<span>${t(loc, 'undo')}</span>`;
      undoBtn.disabled = !state.canUndo;
      undoBtn.addEventListener('click', this.cb.onUndo);

      const redoBtn = document.createElement('button');
      redoBtn.type = 'button';
      redoBtn.className = 'btn btn-secondary btn-sm';
      redoBtn.style.flex = '1';
      redoBtn.innerHTML = `${ICONS.redo}<span>${t(loc, 'redo')}</span>`;
      redoBtn.disabled = !state.canRedo;
      redoBtn.addEventListener('click', this.cb.onRedo);
      actRow.append(undoBtn, redoBtn);
    } else if (!state.isGameOver) {
      const resignBtn = document.createElement('button');
      resignBtn.type = 'button';
      resignBtn.className = 'btn btn-danger btn-sm';
      resignBtn.style.flex = '1';
      resignBtn.textContent = t(loc, 'resign');
      resignBtn.addEventListener('click', this.cb.onResign);
      actRow.appendChild(resignBtn);
    }
    const exitBtn = document.createElement('button');
    exitBtn.type = 'button';
    exitBtn.className = 'btn btn-ghost btn-sm';
    exitBtn.textContent = t(loc, 'toMenu');
    exitBtn.addEventListener('click', this.cb.onExitToLobby);
    actRow.appendChild(exitBtn);

    footer.appendChild(actRow);
    inner.appendChild(footer);
  }

  private fillRulesTab(inner: HTMLElement, state: PanelViewState): void {
    const loc = state.settings.locale;
    if (state.matchMode === 'sandbox') {
      const cap = document.createElement('span');
      cap.className = 'caption-label';
      cap.textContent = t(loc, 'activeRules');
      inner.append(cap, this.buildRulesCard(state, false, this.cb.onSandboxRulesChanged));

      const modeCap = document.createElement('span');
      modeCap.className = 'caption-label';
      modeCap.textContent = t(loc, 'mode');
      const modeCard = document.createElement('div');
      modeCard.className = 'card';
      modeCard.append(
        makeSwitchRow(t(loc, 'autoConfirm'), state.settings.autoConfirm, (val) => {
          state.settings.autoConfirm = val;
          this.cb.onSettingsChanged();
        }),
        makeSwitchRow(t(loc, 'revealWhite'), state.settings.revealP1InSandbox, (val) => {
          state.settings.revealP1InSandbox = val;
          this.cb.onSettingsChanged();
        }),
      );
      inner.append(modeCap, modeCard);
      return;
    }
    const r = state.matchRules;
    const cap = document.createElement('span');
    cap.className = 'caption-label';
    cap.textContent = t(loc, 'activeRules');
    inner.appendChild(cap);

    const card = document.createElement('div');
    card.className = 'card';
    const addKV = (k: string, v: string, cls = '') => {
      const row = document.createElement('div');
      row.className = 'kv-row';
      row.innerHTML = `<span class="kv-key">${k}</span><span class="kv-val ${cls}">${v}</span>`;
      card.appendChild(row);
    };

    const selfCapStr = !r.selfCaptureThreatened
      ? t(loc, 'disabled')
      : r.selfCaptureClash === SelfCaptureClashRule.SelfCapturerSurvives
        ? t(loc, 'selfCapTwoShort')
        : t(loc, 'selfCapThreeShort');

    if (r.chess960) {
      addKV(t(loc, 'mode'), t(loc, 'mode960'), 'is-gold');
    }
    addKV(t(loc, 'delayedKing'), r.delayedKingAttack ? t(loc, 'enabled') : t(loc, 'disabled'), r.delayedKingAttack ? 'is-gold' : '');
    addKV(t(loc, 'directSwap'), swapLabel(r, loc), r.directSwap === DirectSwapRule.DestroyBoth ? '' : 'is-gold');
    addKV(t(loc, 'selfCapture'), selfCapStr, r.selfCaptureThreatened ? 'is-accent' : '');
    addKV(t(loc, 'allowCancelPending'), r.allowCancelPending ? t(loc, 'allowed') : t(loc, 'forbidden'), r.allowCancelPending ? 'is-mint' : '');
    inner.appendChild(card);

    const noteCap = document.createElement('span');
    noteCap.className = 'caption-label';
    noteCap.textContent = t(loc, 'matchNotes');
    inner.appendChild(noteCap);

    const noteCard = document.createElement('div');
    noteCard.className = 'card';
    let note = t(loc, 'ruleNoteBase');
    if (r.chess960) note += `\n${t(loc, 'ruleNote960')}`;
    if (r.delayedKingAttack) note += `\n${t(loc, 'ruleNoteDelayed')}`;
    if (r.directSwap === DirectSwapRule.StayInPlace) note += `\n${t(loc, 'ruleNoteBounce')}`;
    else if (r.directSwap === DirectSwapRule.SwapPlaces) note += `\n${t(loc, 'ruleNoteSwap')}`;
    if (r.selfCaptureThreatened) {
      note += `\n${t(loc, r.selfCaptureClash === SelfCaptureClashRule.SelfCapturerSurvives ? 'ruleNoteSelf2' : 'ruleNoteSelf3')}`;
    }
    note += `\n${t(loc, r.allowCancelPending ? 'ruleNoteCancelYes' : 'ruleNoteCancelNo')}`;
    const p = document.createElement('p');
    p.className = 'rules-note';
    p.textContent = note;
    noteCard.appendChild(p);
    inner.appendChild(noteCard);
  }

  private fillSettingsTab(inner: HTMLElement, state: PanelViewState): void {
    const loc = state.settings.locale;
    const cap = document.createElement('span');
    cap.className = 'caption-label';
    cap.textContent = t(loc, 'appearanceAudio');
    inner.appendChild(cap);
    inner.appendChild(this.buildGeneralSettingsCard(state, true));
  }
}
