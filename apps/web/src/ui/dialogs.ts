import { PieceType, type Side, pieceCode } from '@syncchess/core';
import { type Locale, t } from '../i18n';
import type { ServerProfile } from '../state/settings';
import { BOT_AVATAR_SVG } from './botTaunts';
import { ICONS } from './icons';

function installLightDismissFallback(dialog: HTMLDialogElement): void {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e: PointerEvent): boolean => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => {
    pressedOutside = outside(e);
  });
  dialog.addEventListener('pointerup', (e) => {
    if (pressedOutside && outside(e)) {
      dialog.close();
    }
    pressedOutside = false;
  });
}

export class DialogController {
  private readonly promoDialog: HTMLDialogElement;
  private readonly promoChoices: HTMLElement;
  private readonly gameOverDialog: HTMLDialogElement;
  private readonly gameOverTitle: HTMLElement;
  private readonly gameOverDetail: HTMLElement;
  private readonly gameOverBadge: HTMLElement;
  private readonly botTauntBox: HTMLElement;
  private readonly botAvatarEl: HTMLElement;
  private readonly botNameEl: HTMLElement;
  private readonly botTextEl: HTMLElement;
  private readonly rematchBtn: HTMLButtonElement;
  private readonly lobbyBtn: HTMLButtonElement;
  private readonly serversDialog: HTMLDialogElement;
  private readonly serversList: HTMLElement;
  private readonly serverAddForm: HTMLFormElement;
  private readonly serverNameInput: HTMLInputElement;
  private readonly serverUrlInput: HTMLInputElement;
  private readonly serverAddError: HTMLElement;
  private readonly onBotSyllable?: (step: number) => void;
  private tauntTimer: number | null = null;
  private locale: Locale = 'en';

  private promoResolver: ((pt: PieceType | null) => void) | null = null;
  private serversCb: {
    onSelect: (id: string) => void;
    onAdd: (name: string, url: string) => { ok: true } | { ok: false; error: string };
    onDelete: (id: string) => void;
    getState: () => { servers: ServerProfile[]; activeId: string };
  } | null = null;

  constructor(handlers: {
    onRematch: () => void;
    onLobby: () => void;
    onBotSyllable?: (step: number) => void;
  }) {
    this.onBotSyllable = handlers.onBotSyllable;
    this.promoDialog = document.getElementById('promo-dialog') as HTMLDialogElement;
    this.promoChoices = document.getElementById('promo-choices') as HTMLElement;
    this.gameOverDialog = document.getElementById('gameover-dialog') as HTMLDialogElement;
    this.gameOverTitle = document.getElementById('gameover-title') as HTMLElement;
    this.gameOverDetail = document.getElementById('gameover-detail') as HTMLElement;
    this.gameOverBadge = document.getElementById('gameover-badge') as HTMLElement;
    this.botTauntBox = document.getElementById('gameover-bot-taunt') as HTMLElement;
    this.botAvatarEl = document.getElementById('gameover-bot-avatar') as HTMLElement;
    this.botNameEl = document.getElementById('gameover-bot-name') as HTMLElement;
    this.botTextEl = document.getElementById('gameover-bot-text') as HTMLElement;
    this.rematchBtn = document.getElementById('gameover-rematch') as HTMLButtonElement;
    this.lobbyBtn = document.getElementById('gameover-lobby') as HTMLButtonElement;
    this.serversDialog = document.getElementById('servers-dialog') as HTMLDialogElement;
    this.serversList = document.getElementById('servers-list') as HTMLElement;
    this.serverAddForm = document.getElementById('server-add-form') as HTMLFormElement;
    this.serverNameInput = document.getElementById('server-name-input') as HTMLInputElement;
    this.serverUrlInput = document.getElementById('server-url-input') as HTMLInputElement;
    this.serverAddError = document.getElementById('server-add-error') as HTMLElement;

    installLightDismissFallback(this.promoDialog);
    installLightDismissFallback(this.gameOverDialog);
    installLightDismissFallback(this.serversDialog);

    this.serversDialog.addEventListener('close', () => {
      this.serversDialog.returnValue = '';
      this.serverAddError.hidden = true;
    });

    this.serverAddForm.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.serversCb) return;
      const res = this.serversCb.onAdd(this.serverNameInput.value, this.serverUrlInput.value);
      if (!res.ok) {
        this.serverAddError.textContent = res.error;
        this.serverAddError.hidden = false;
        return;
      }
      this.serverAddError.hidden = true;
      this.serverNameInput.value = '';
      this.serverUrlInput.value = '';
      this.renderServersList();
    });

    this.promoDialog.addEventListener('close', () => {
      const rv = this.promoDialog.returnValue;
      this.promoDialog.returnValue = '';
      if (!this.promoResolver) return;
      const fn = this.promoResolver;
      this.promoResolver = null;
      const map: Record<string, PieceType> = {
        q: PieceType.Queen,
        r: PieceType.Rook,
        b: PieceType.Bishop,
        n: PieceType.Knight,
      };
      fn(map[rv] ?? null);
    });

    this.gameOverDialog.addEventListener('close', () => {
      this.stopBotTaunt();
      this.gameOverDialog.returnValue = '';
    });

    this.rematchBtn.addEventListener('click', () => {
      this.stopBotTaunt();
      this.gameOverDialog.close();
      handlers.onRematch();
    });

    this.lobbyBtn.addEventListener('click', () => {
      this.stopBotTaunt();
      this.gameOverDialog.close();
      handlers.onLobby();
    });
  }

  setLocale(locale: Locale): void {
    this.locale = locale;
    const setText = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    };
    setText('promo-title', t(locale, 'promoTitle'));
    setText('promo-cancel', t(locale, 'cancel'));
    setText('gameover-title', t(locale, 'gameOverTitle'));
    setText('gameover-rematch', t(locale, 'newGame'));
    setText('gameover-lobby', t(locale, 'toMenu'));
    setText('gameover-close', t(locale, 'close'));
    setText('servers-title', t(locale, 'serversTitle'));
    setText('servers-close', t(locale, 'close'));
    setText('server-name-label', t(locale, 'addServerLabel'));
    this.serverNameInput.placeholder = t(locale, 'serverNamePh');
    this.serverUrlInput.setAttribute('aria-label', t(locale, 'serverUrlAria'));
    setText('server-add-btn', t(locale, 'add'));
    setText('server-hint-prefix', t(locale, 'serverHintPrefix'));
    if (this.serversDialog.open) this.renderServersList();
  }

  pickPromotion(side: Side): Promise<PieceType | null> {
    if (this.promoResolver) {
      this.promoResolver(null);
      this.promoResolver = null;
    }

    const opts: { type: PieceType; val: string; label: string }[] = [
      { type: PieceType.Queen, val: 'q', label: t(this.locale, 'queen') },
      { type: PieceType.Rook, val: 'r', label: t(this.locale, 'rook') },
      { type: PieceType.Bishop, val: 'b', label: t(this.locale, 'bishop') },
      { type: PieceType.Knight, val: 'n', label: t(this.locale, 'knight') },
    ];

    this.promoChoices.innerHTML = '';
    for (let i = 0; i < opts.length; i++) {
      const o = opts[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.setAttribute('aria-label', o.label);
      if (i === 0) btn.setAttribute('autofocus', '');
      const img = document.createElement('img');
      img.src = `./pieces/${pieceCode({ side, type: o.type })}.svg`;
      img.alt = '';
      img.draggable = false;
      btn.appendChild(img);
      btn.addEventListener('click', () => {
        this.promoDialog.close(o.val);
      });
      this.promoChoices.appendChild(btn);
    }

    return new Promise<PieceType | null>((resolve) => {
      this.promoResolver = resolve;
      if (!this.promoDialog.open) this.promoDialog.showModal();
    });
  }

  private stopBotTaunt(): void {
    if (this.tauntTimer !== null) {
      window.clearTimeout(this.tauntTimer);
      this.tauntTimer = null;
    }
    this.botAvatarEl.classList.remove('is-talking');
    this.botTextEl.classList.remove('is-typing');
  }

  showGameOver(
    title: string,
    detail: string,
    botTaunt?: { name: string; text: string },
  ): void {
    this.stopBotTaunt();
    this.gameOverBadge.innerHTML = ICONS.trophy;
    this.gameOverTitle.textContent = title;
    this.gameOverDetail.textContent = detail;

    if (botTaunt) {
      this.botTauntBox.hidden = false;
      this.botAvatarEl.innerHTML = BOT_AVATAR_SVG;
      this.botNameEl.textContent = botTaunt.name;
      const fullText = botTaunt.text;
      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      if (reduceMotion) {
        this.botTextEl.textContent = fullText;
      } else {
        this.botTextEl.textContent = '';
        this.botAvatarEl.classList.add('is-talking');
        this.botTextEl.classList.add('is-typing');
        let idx = 0;
        let syllable = 0;
        const step = () => {
          if (idx >= fullText.length) {
            this.stopBotTaunt();
            return;
          }
          const ch = fullText[idx++];
          this.botTextEl.textContent += ch;
          if (ch !== ' ' && ch !== '\n' && idx % 2 === 1) {
            this.onBotSyllable?.(syllable++);
          }
          const delay = ch === '.' || ch === '?' || ch === '!' || ch === ',' ? 105 : 32;
          this.tauntTimer = window.setTimeout(step, delay);
        };
        this.tauntTimer = window.setTimeout(step, 140);
      }
    } else {
      this.botTauntBox.hidden = true;
      this.botTextEl.textContent = '';
    }

    if (!this.gameOverDialog.open) this.gameOverDialog.showModal();
  }

  private renderServersList(): void {
    if (!this.serversCb) return;
    const { servers, activeId } = this.serversCb.getState();
    this.serversList.innerHTML = '';
    for (const s of servers) {
      const row = document.createElement('div');
      row.className = s.id === activeId ? 'server-item is-active' : 'server-item';

      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'server-pick-btn';
      const nameEl = document.createElement('span');
      nameEl.className = 'server-pick-name';
      nameEl.textContent = s.builtIn ? t(this.locale, 'officialServer') : s.name;
      const urlEl = document.createElement('span');
      urlEl.className = 'server-pick-url';
      urlEl.textContent = s.url;
      pick.append(nameEl, urlEl);
      pick.addEventListener('click', () => {
        this.serversCb?.onSelect(s.id);
        this.renderServersList();
      });
      row.appendChild(pick);

      if (s.id === activeId) {
        const badge = document.createElement('span');
        badge.className = 'server-active-check';
        badge.innerHTML = ICONS.check;
        badge.setAttribute('aria-label', t(this.locale, 'selected'));
        row.appendChild(badge);
      }

      if (!s.builtIn) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'icon-btn server-del-btn';
        del.innerHTML = ICONS.trash;
        del.setAttribute('aria-label', `${t(this.locale, 'deleteServer')} ${s.name}`);
        del.addEventListener('click', () => {
          this.serversCb?.onDelete(s.id);
          this.renderServersList();
        });
        row.appendChild(del);
      }
      this.serversList.appendChild(row);
    }
  }

  openServersModal(cb: {
    onSelect: (id: string) => void;
    onAdd: (name: string, url: string) => { ok: true } | { ok: false; error: string };
    onDelete: (id: string) => void;
    getState: () => { servers: ServerProfile[]; activeId: string };
  }): void {
    this.serversCb = cb;
    this.serverAddError.hidden = true;
    this.renderServersList();
    if (!this.serversDialog.open) this.serversDialog.showModal();
  }

  closeAll(): void {
    this.stopBotTaunt();
    if (this.promoDialog.open) this.promoDialog.close();
    if (this.gameOverDialog.open) this.gameOverDialog.close();
    if (this.serversDialog.open) this.serversDialog.close();
  }
}
