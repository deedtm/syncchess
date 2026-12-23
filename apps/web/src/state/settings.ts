import {
  DirectSwapRule,
  type RuleConfig,
  SelfCaptureClashRule,
  defaultRuleConfig,
} from '@syncchess/core';
import type { BotDifficulty } from '@syncchess/engine/types';
import type { SidePreference } from '@syncchess/proto';
import { type Locale, t } from '../i18n';

export type Chess960SubMode = 'bot' | 'hotseat' | 'sandbox' | 'online';
export type GameMode = 'sandbox' | 'hotseat' | 'bot' | 'online' | 'chess960';
export type BoardPalette = 'wood' | 'emerald' | 'ocean';
export type ThemeMode = 'dark' | 'light' | 'system';
export type FlexStyle = 'soft' | 'balanced' | 'sharp';

export interface ServerProfile {
  id: string;
  name: string;
  url: string;
  builtIn?: boolean;
}

export interface TimerPreset {
  readonly label: string;
  readonly baseSec: number;
  readonly incSec: number;
}

export const TIMER_PRESETS: readonly TimerPreset[] = [
  { label: 'Без', baseSec: 0, incSec: 0 },
  { label: '3+2', baseSec: 180, incSec: 2 },
  { label: '5+0', baseSec: 300, incSec: 0 },
  { label: '10+0', baseSec: 600, incSec: 0 },
  { label: '15+10', baseSec: 900, incSec: 10 },
];

const DEFAULT_OFFICIAL_URL: string =
  (typeof import.meta !== 'undefined' &&
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_DEFAULT_SERVER_URL) ||
  (typeof window !== 'undefined' && window.location.hostname
    ? `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname}:8080`
    : 'ws://localhost:8080');

export function officialServer(locale: Locale = 'en'): ServerProfile {
  return {
    id: 'official',
    name: t(locale, 'officialServer'),
    url: DEFAULT_OFFICIAL_URL,
    builtIn: true,
  };
}

export interface AppSettings {
  locale: Locale;
  rules: RuleConfig;
  boardPalette: BoardPalette;
  themeMode: ThemeMode;
  flexStyle: FlexStyle;
  timerOptionIdx: number;
  soundEnabled: boolean;
  autoConfirm: boolean;
  autoFlipHotseat: boolean;
  revealP1InSandbox: boolean;
  lastMode: GameMode;
  servers: ServerProfile[];
  activeServerId: string;
  onlineSidePref: SidePreference;
  botDifficulty: BotDifficulty;
  botSidePref: SidePreference;
  chess960SubMode: Chess960SubMode;
}

const STORAGE_KEY = 'syncchess_settings_v1';

export function defaultSettings(): AppSettings {
  const official = officialServer('en');
  return {
    locale: 'en',
    rules: defaultRuleConfig(),
    boardPalette: 'wood',
    themeMode: 'dark',
    flexStyle: 'balanced',
    timerOptionIdx: 0,
    soundEnabled: true,
    autoConfirm: true,
    autoFlipHotseat: true,
    revealP1InSandbox: false,
    lastMode: 'sandbox',
    servers: [official],
    activeServerId: official.id,
    onlineSidePref: 'auto',
    botDifficulty: 'medium',
    botSidePref: 'white',
    chess960SubMode: 'bot',
  };
}

function normalizeServerList(raw: unknown, locale: Locale): ServerProfile[] {
  const official = officialServer(locale);
  const out: ServerProfile[] = [official];
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<ServerProfile>;
    if (!s.id || s.id === official.id || !s.name || !s.url) continue;
    const cleanUrl = String(s.url).trim();
    if (!cleanUrl.startsWith('ws://') && !cleanUrl.startsWith('wss://')) continue;
    out.push({
      id: String(s.id),
      name: String(s.name).trim(),
      url: cleanUrl,
      builtIn: false,
    });
  }
  return out;
}

export function loadSettings(): AppSettings {
  const def = defaultSettings();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<AppSettings>;
    const rules = p.rules;
    const safeRules: RuleConfig = {
      delayedKingAttack: Boolean(rules?.delayedKingAttack),
      directSwap:
        rules?.directSwap === DirectSwapRule.StayInPlace ||
        rules?.directSwap === DirectSwapRule.SwapPlaces
          ? rules.directSwap
          : DirectSwapRule.DestroyBoth,
      selfCaptureThreatened: Boolean(rules?.selfCaptureThreatened),
      selfCaptureClash:
        rules?.selfCaptureClash === SelfCaptureClashRule.SelfCapturerSurvives
          ? SelfCaptureClashRule.SelfCapturerSurvives
          : SelfCaptureClashRule.DestroyAllThree,
      allowCancelPending:
        typeof rules?.allowCancelPending === 'boolean' ? rules.allowCancelPending : true,
      // Chess960 is selected as its own top-level game mode, not a rule toggle
      chess960: false,
    };

    const locale: Locale = p.locale === 'ru' ? 'ru' : 'en';
    const servers = normalizeServerList(p.servers, locale);
    const activeServerId =
      typeof p.activeServerId === 'string' && servers.some((s) => s.id === p.activeServerId)
        ? p.activeServerId
        : servers[0].id;

    return {
      locale,
      rules: safeRules,
      boardPalette:
        p.boardPalette === 'emerald' || p.boardPalette === 'ocean' ? p.boardPalette : 'wood',
      themeMode:
        p.themeMode === 'light' || p.themeMode === 'system' ? p.themeMode : 'dark',
      flexStyle:
        p.flexStyle === 'soft' || p.flexStyle === 'sharp' ? p.flexStyle : 'balanced',
      timerOptionIdx:
        typeof p.timerOptionIdx === 'number' &&
        p.timerOptionIdx >= 0 &&
        p.timerOptionIdx < TIMER_PRESETS.length
          ? p.timerOptionIdx
          : 0,
      soundEnabled: typeof p.soundEnabled === 'boolean' ? p.soundEnabled : true,
      autoConfirm: typeof p.autoConfirm === 'boolean' ? p.autoConfirm : true,
      autoFlipHotseat: typeof p.autoFlipHotseat === 'boolean' ? p.autoFlipHotseat : true,
      revealP1InSandbox: typeof p.revealP1InSandbox === 'boolean' ? p.revealP1InSandbox : false,
      lastMode:
        p.lastMode === 'hotseat' ||
        p.lastMode === 'bot' ||
        p.lastMode === 'online' ||
        p.lastMode === 'chess960'
          ? p.lastMode
          : 'sandbox',
      servers,
      activeServerId,
      onlineSidePref:
        p.onlineSidePref === 'white' || p.onlineSidePref === 'black'
          ? p.onlineSidePref
          : 'auto',
      botDifficulty:
        p.botDifficulty === 'easy' ||
        p.botDifficulty === 'hard' ||
        p.botDifficulty === 'master'
          ? p.botDifficulty
          : 'medium',
      botSidePref:
        p.botSidePref === 'auto' || p.botSidePref === 'black'
          ? p.botSidePref
          : 'white',
      chess960SubMode:
        p.chess960SubMode === 'hotseat' ||
        p.chess960SubMode === 'sandbox' ||
        p.chess960SubMode === 'online'
          ? p.chess960SubMode
          : 'bot',
    };
  } catch {
    return def;
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

export function getActiveServer(settings: AppSettings): ServerProfile {
  return settings.servers.find((s) => s.id === settings.activeServerId) ?? settings.servers[0];
}

export function addCustomServer(
  settings: AppSettings,
  name: string,
  url: string,
): { ok: true; server: ServerProfile } | { ok: false; error: string } {
  const cleanName = name.trim();
  const cleanUrl = url.trim();
  if (!cleanName) return { ok: false, error: t(settings.locale, 'errServerName') };
  if (!cleanUrl.startsWith('ws://') && !cleanUrl.startsWith('wss://')) {
    return { ok: false, error: t(settings.locale, 'errServerUrl') };
  }
  const server: ServerProfile = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName.slice(0, 40),
    url: cleanUrl,
    builtIn: false,
  };
  settings.servers.push(server);
  settings.activeServerId = server.id;
  saveSettings(settings);
  return { ok: true, server };
}

export function removeCustomServer(settings: AppSettings, id: string): boolean {
  const idx = settings.servers.findIndex((s) => s.id === id && !s.builtIn);
  if (idx < 0) return false;
  settings.servers.splice(idx, 1);
  if (settings.activeServerId === id) {
    settings.activeServerId = settings.servers[0].id;
  }
  saveSettings(settings);
  return true;
}

export function applyThemeAttributes(settings: AppSettings): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', settings.themeMode);
  root.setAttribute('data-board', settings.boardPalette);
  root.setAttribute('data-flex', settings.flexStyle);
  root.lang = settings.locale;
  document.title = t(settings.locale, 'appTitle');
}
