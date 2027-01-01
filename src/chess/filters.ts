import type { ChessGameSummary } from './games';

export type ResultFilter = 'all' | 'win' | 'loss' | 'draw';
export type ColorFilter = 'all' | 'white' | 'black';
export type TimeClassFilter = 'all' | 'bullet' | 'blitz' | 'rapid' | 'daily';
export type DatePreset = 'all' | '7d' | '30d' | '90d' | '365d' | 'custom';

export interface GamesFilterState {
  readonly result: ResultFilter;
  readonly color: ColorFilter;
  readonly timeClass: TimeClassFilter;
  readonly datePreset: DatePreset;
  readonly dateFrom: string; // YYYY-MM-DD in local time
  readonly dateTo: string; // YYYY-MM-DD in local time
}

export const DEFAULT_GAMES_FILTERS: GamesFilterState = {
  result: 'all',
  color: 'all',
  timeClass: 'all',
  datePreset: 'all',
  dateFrom: '',
  dateTo: '',
};

export const DATE_PRESET_LABELS: Readonly<Record<DatePreset, string>> = {
  all: 'All time',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  '365d': 'Last 365 days',
  custom: 'Custom range',
};

export function hasActiveFilters(filters: GamesFilterState): boolean {
  return (
    filters.result !== 'all' ||
    filters.color !== 'all' ||
    filters.timeClass !== 'all' ||
    filters.datePreset !== 'all'
  );
}

/**
 * Parses a YYYY-MM-DD string in the user's local timezone and returns
 * start-of-day or end-of-day Unix seconds.
 */
export function parseLocalDateBoundSeconds(
  dateStr: string,
  bound: 'start' | 'end',
): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d =
    bound === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999);

  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day
  ) {
    return null;
  }

  return Math.floor(d.getTime() / 1000);
}

export function resolveDateBoundsSeconds(
  filters: Pick<GamesFilterState, 'datePreset' | 'dateFrom' | 'dateTo'>,
  now: Date = new Date(),
): { readonly minEndTime: number | null; readonly maxEndTime: number | null } {
  const preset = filters.datePreset;
  if (preset === 'all') {
    return { minEndTime: null, maxEndTime: null };
  }

  if (preset === 'custom') {
    return {
      minEndTime: filters.dateFrom
        ? parseLocalDateBoundSeconds(filters.dateFrom, 'start')
        : null,
      maxEndTime: filters.dateTo
        ? parseLocalDateBoundSeconds(filters.dateTo, 'end')
        : null,
    };
  }

  const days =
    preset === '7d' ? 7 : preset === '30d' ? 30 : preset === '90d' ? 90 : 365;

  // Local midnight (days) ago so the window uses the user's local calendar timezone.
  const localStart = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - days,
    0,
    0,
    0,
    0,
  );

  return {
    minEndTime: Math.floor(localStart.getTime() / 1000),
    maxEndTime: null,
  };
}

export function filterGames(
  games: readonly ChessGameSummary[],
  filters: GamesFilterState,
  now: Date = new Date(),
): ChessGameSummary[] {
  if (!hasActiveFilters(filters)) {
    return [...games];
  }

  const { minEndTime, maxEndTime } = resolveDateBoundsSeconds(filters, now);
  const out: ChessGameSummary[] = [];

  for (let i = 0; i < games.length; i += 1) {
    const g = games[i];
    if (!g) {
      continue;
    }

    if (filters.result !== 'all' && g.outcome !== filters.result) {
      continue;
    }
    if (filters.color !== 'all' && g.playerColor !== filters.color) {
      continue;
    }
    if (
      filters.timeClass !== 'all' &&
      g.timeClass.toLowerCase() !== filters.timeClass
    ) {
      continue;
    }
    if (minEndTime !== null && g.endTime < minEndTime) {
      continue;
    }
    if (maxEndTime !== null && g.endTime > maxEndTime) {
      continue;
    }

    out.push(g);
  }

  return out;
}
