import type { Move, RuleConfig, Side } from '@syncchess/core';

export type BotDifficulty = 'easy' | 'medium' | 'hard' | 'master';

export const BOT_DIFFICULTIES: readonly BotDifficulty[] = [
  'easy',
  'medium',
  'hard',
  'master',
];

export const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
  easy: 'Новичок',
  medium: 'Любитель',
  hard: 'Сильный',
  master: 'Мастер',
};

export interface BotThinkRequest {
  fen: string;
  side: Side;
  rules: RuleConfig;
  difficulty: BotDifficulty;
  timeBudgetMs?: number;
  seed?: number;
}

export interface BotThinkResult {
  move: Move;
  score: number;
  iterations: number;
  elapsedMs: number;
}

export interface BotEngine {
  think(req: BotThinkRequest): Promise<BotThinkResult>;
}
