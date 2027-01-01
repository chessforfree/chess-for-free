import { describe, expect, it } from 'vitest';
import {
  DATE_PRESET_LABELS,
  DEFAULT_GAMES_FILTERS,
  filterGames,
  hasActiveFilters,
  parseLocalDateBoundSeconds,
} from './filters';
import type { ChessGameSummary } from './games';

function makeSummary(overrides: Partial<ChessGameSummary> = {}): ChessGameSummary {
  return {
    id: 'https://www.chess.com/game/live/1',
    url: 'https://www.chess.com/game/live/1',
    endTime: 1798800000,
    timeControl: '180+2',
    timeClass: 'blitz',
    rated: true,
    playerColor: 'white',
    playerUsername: 'razkkkk',
    playerRating: 1500,
    opponentUsername: 'opp',
    opponentRating: 1490,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: 'win',
    resultDetail: 'Won (Resignation)',
    ...overrides,
  };
}

describe('filterGames', () => {
  const now = new Date(2027, 0, 15, 14, 30, 0, 0); // Jan 15, 2027 local time
  const ts = (y: number, m: number, d: number, h = 12) =>
    Math.floor(new Date(y, m - 1, d, h, 0, 0, 0).getTime() / 1000);

  const sample: ChessGameSummary[] = [
    makeSummary({
      id: 'g1',
      outcome: 'win',
      playerColor: 'white',
      timeClass: 'blitz',
      endTime: ts(2027, 1, 14),
    }),
    makeSummary({
      id: 'g2',
      outcome: 'loss',
      playerColor: 'black',
      timeClass: 'rapid',
      endTime: ts(2026, 12, 20),
    }),
    makeSummary({
      id: 'g3',
      outcome: 'draw',
      playerColor: 'white',
      timeClass: 'bullet',
      endTime: ts(2026, 2, 1),
    }),
    makeSummary({
      id: 'g4',
      outcome: 'win',
      playerColor: 'black',
      timeClass: 'daily',
      endTime: ts(2025, 12, 1),
    }),
  ];

  it('uses "Last 365 days" label for 365d preset', () => {
    expect(DATE_PRESET_LABELS['365d']).toBe('Last 365 days');
  });

  it('filters by result, color, and time control', () => {
    expect(
      filterGames(sample, { ...DEFAULT_GAMES_FILTERS, result: 'win' }, now).map((g) => g.id),
    ).toEqual(['g1', 'g4']);

    expect(
      filterGames(sample, { ...DEFAULT_GAMES_FILTERS, color: 'black' }, now).map((g) => g.id),
    ).toEqual(['g2', 'g4']);

    expect(
      filterGames(sample, { ...DEFAULT_GAMES_FILTERS, timeClass: 'rapid' }, now).map((g) => g.id),
    ).toEqual(['g2']);
  });

  it('filters by local-time 7d and 365d presets', () => {
    expect(
      filterGames(sample, { ...DEFAULT_GAMES_FILTERS, datePreset: '7d' }, now).map((g) => g.id),
    ).toEqual(['g1']);

    // Jan 15, 2027 minus 365 days is Jan 15, 2026 -> includes g1, g2, g3 but excludes Dec 1, 2025 (g4)
    expect(
      filterGames(sample, { ...DEFAULT_GAMES_FILTERS, datePreset: '365d' }, now).map((g) => g.id),
    ).toEqual(['g1', 'g2', 'g3']);
  });

  it('filters by custom local-time date range inclusively', () => {
    const startBound = parseLocalDateBoundSeconds('2026-12-20', 'start');
    const endBound = parseLocalDateBoundSeconds('2026-12-20', 'end');
    expect(startBound).not.toBeNull();
    expect(endBound).not.toBeNull();
    expect(endBound! - startBound!).toBe(86399);

    const res = filterGames(
      sample,
      {
        ...DEFAULT_GAMES_FILTERS,
        datePreset: 'custom',
        dateFrom: '2026-02-01',
        dateTo: '2026-12-20',
      },
      now,
    );
    expect(res.map((g) => g.id)).toEqual(['g2', 'g3']);
  });

  it('combines all filters and detects active filter state', () => {
    const combined = {
      ...DEFAULT_GAMES_FILTERS,
      result: 'win' as const,
      color: 'white' as const,
      timeClass: 'blitz' as const,
      datePreset: '30d' as const,
    };
    expect(hasActiveFilters(DEFAULT_GAMES_FILTERS)).toBe(false);
    expect(hasActiveFilters(combined)).toBe(true);
    expect(filterGames(sample, combined, now).map((g) => g.id)).toEqual(['g1']);
  });
});
