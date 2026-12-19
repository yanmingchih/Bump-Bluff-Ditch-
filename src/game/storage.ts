const STORAGE_KEY = 'afterschool_bump_v1';

export interface SavedStats {
  bestScore: number;
  bestCombo: number;
  totalPranks: number;
  muted: boolean;
}

const DEFAULT_STATS: SavedStats = {
  bestScore: 0,
  bestCombo: 0,
  totalPranks: 0,
  muted: false,
};

export function loadStats(): SavedStats {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATS };
    const parsed = JSON.parse(raw) as Partial<SavedStats>;
    return {
      bestScore: typeof parsed.bestScore === 'number' ? parsed.bestScore : 0,
      bestCombo: typeof parsed.bestCombo === 'number' ? parsed.bestCombo : 0,
      totalPranks: typeof parsed.totalPranks === 'number' ? parsed.totalPranks : 0,
      muted: Boolean(parsed.muted),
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
