import type { AiDifficulty } from './sim';

const STORAGE_KEY = 'afterschool_bump_v1';

export interface SavedStats {
  bestScore: number;
  bestCombo: number;
  totalPranks: number;
  muted: boolean;
  aiDifficulty: AiDifficulty;
}

const DEFAULT_STATS: SavedStats = {
  bestScore: 0,
  bestCombo: 0,
  totalPranks: 0,
  muted: false,
  aiDifficulty: 'balanced',
};

export function loadStats(): SavedStats {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATS };
    const parsed = JSON.parse(raw) as Partial<SavedStats>;
    const aiDifficulty: AiDifficulty =
      parsed.aiDifficulty === 'dumb' || parsed.aiDifficulty === 'balanced' || parsed.aiDifficulty === 'pro'
        ? parsed.aiDifficulty
        : 'balanced';
    return {
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 0,
      bestCombo: typeof parsed.bestCombo === 'number' ? parsed.bestCombo : 0,
      totalPranks: typeof parsed.totalPranks === 'number' ? parsed.totalPranks : 0,
      muted: Boolean(parsed.muted),
      aiDifficulty,
    };
  } catch {
    return { ...DEFAULT_STATS };
  }
}

export function saveStats(next: SavedStats): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / private mode errors
  }
}
