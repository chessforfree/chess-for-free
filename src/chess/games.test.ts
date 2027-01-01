import { describe, expect, it } from 'vitest';
import {
  CHESSCOM_RESULT_OUTCOMES,
  extractArchiveLabel,
  extractDisplayUsername,
  formatTimeControl,
  mapResultCodeToOutcome,
  mergeAndSortGames,
  normalizeArchiveGames,
  normalizeUsername,
  validateUsername,
  type ChessComRawGame,
  type GameOutcome,
} from './games';

function makeRawGame(overrides: Partial<ChessComRawGame> = {}): ChessComRawGame {
  return {
    url: 'https://www.chess.com/game/live/123456',
    pgn: '[Event "Live Chess"]\n1. e4 e5 1-0',
    time_control: '180+2',
    end_time: 1700000000,
    rated: true,
    rules: 'chess',
    time_class: 'blitz',
    white: {
      username: 'Hikaru',
      rating: 3200,
      result: 'win',
    },
    black: {
      username: 'OpponentOne',
      rating: 3100,
      result: 'resigned',
    },
    ...overrides,
  };
}

describe('validateUsername & normalizeUsername', () => {
  it('trims and lowercases usernames', () => {
    expect(normalizeUsername('  Hikaru  ')).toBe('hikaru');
    expect(validateUsername('  MagnusCarlsen ')).toEqual({
      valid: true,
      username: 'magnuscarlsen',
    });
  });

  it('rejects empty usernames', () => {
    expect(validateUsername('   ')).toEqual({
      valid: false,
      error: 'Please enter a Chess.com username.',
    });
  });

  it('rejects invalid characters', () => {
    const res = validateUsername('bad user!');
    expect(res.valid).toBe(false);
  });

  it('accepts hyphens and underscores', () => {
    expect(validateUsername('Player_1-Test')).toEqual({
      valid: true,
      username: 'player_1-test',
    });
  });

  it('extracts original username capitalization from Chess.com member URL', () => {
    expect(
      extractDisplayUsername('https://www.chess.com/member/Razkkkk', 'razkkkk'),
    ).toBe('Razkkkk');
    expect(
      extractDisplayUsername('https://chess.com/member/Hikaru/', 'hikaru'),
    ).toBe('Hikaru');
    expect(extractDisplayUsername(undefined, 'razkkkk')).toBe('razkkkk');
  });
});

describe('mapResultCodeToOutcome', () => {
  const expectedMappings: ReadonlyArray<readonly [string, GameOutcome]> = [
    ['win', 'win'],
    ['checkmated', 'loss'],
    ['timeout', 'loss'],
    ['resigned', 'loss'],
    ['lose', 'loss'],
    ['abandoned', 'loss'],
    ['kingofthehill', 'loss'],
    ['threecheck', 'loss'],
    ['bughousepartnerlose', 'loss'],
    ['agreed', 'draw'],
    ['repetition', 'draw'],
    ['stalemate', 'draw'],
    ['insufficient', 'draw'],
    ['50move', 'draw'],
    ['timevsinsufficient', 'draw'],
  ];

  it('covers all 15 Chess.com result codes in CHESSCOM_RESULT_OUTCOMES', () => {
    expect(Object.keys(CHESSCOM_RESULT_OUTCOMES).sort()).toEqual(
      expectedMappings.map(([code]) => code).sort(),
    );
  });

  it.each(expectedMappings)('maps "%s" to "%s"', (code, expected) => {
    expect(mapResultCodeToOutcome(code)).toBe(expected);
  });

  it('normalizes case and whitespace for result codes', () => {
    expect(mapResultCodeToOutcome('  WIN ')).toBe('win');
    expect(mapResultCodeToOutcome('Checkmated')).toBe('loss');
    expect(mapResultCodeToOutcome('50Move')).toBe('draw');
  });

  it('returns "unknown" for unrecognised codes without guessing', () => {
    expect(mapResultCodeToOutcome('unexpected_code')).toBe('unknown');
  });
});

describe('normalizeArchiveGames', () => {
  it('filters out non-standard chess variants', () => {
    const games = [
      makeRawGame({ url: 'https://www.chess.com/game/live/1', rules: 'chess', end_time: 100 }),
      makeRawGame({ url: 'https://www.chess.com/game/live/2', rules: 'chess960', end_time: 200 }),
      makeRawGame({ url: 'https://www.chess.com/game/live/3', rules: 'bughouse', end_time: 300 }),
    ];

    const result = normalizeArchiveGames(games, 'hikaru');
    expect(result).toHaveLength(1);
    expect(result[0]?.url).toBe('https://www.chess.com/game/live/1');
  });

  it('preserves PGN, URL, and both raw result codes', () => {
    const raw = makeRawGame({
      url: 'https://www.chess.com/game/live/999',
      pgn: '[Event "Live"]\n1. d4 d5 0-1',
      white: { username: 'SomeoneElse', rating: 2500, result: 'checkmated' },
      black: { username: 'Hikaru', rating: 3200, result: 'win' },
    });

    const [game] = normalizeArchiveGames([raw], 'HIKARU');
    expect(game).toBeDefined();
    expect(game?.url).toBe('https://www.chess.com/game/live/999');
    expect(game?.pgn).toBe('[Event "Live"]\n1. d4 d5 0-1');
    expect(game?.whiteResult).toBe('checkmated');
    expect(game?.blackResult).toBe('win');
    expect(game?.playerColor).toBe('black');
    expect(game?.playerResultCode).toBe('win');
    expect(game?.opponentResultCode).toBe('checkmated');
    expect(game?.outcome).toBe('win');
    expect(game?.resultDetail).toBe('Won (Checkmate)');
  });

  it('sorts games newest first by endTime', () => {
    const older = makeRawGame({ url: 'https://www.chess.com/game/live/1', end_time: 1000 });
    const newer = makeRawGame({ url: 'https://www.chess.com/game/live/2', end_time: 2000 });
    const newest = makeRawGame({ url: 'https://www.chess.com/game/live/3', end_time: 3000 });

    const result = normalizeArchiveGames([older, newest, newer], 'hikaru');
    expect(result.map((g) => g.endTime)).toEqual([3000, 2000, 1000]);
  });

  it('deduplicates and merges across months newest first', () => {
    const g1 = normalizeArchiveGames([makeRawGame({ url: 'u1', end_time: 100 })], 'hikaru');
    const g2 = normalizeArchiveGames(
      [
        makeRawGame({ url: 'u1', end_time: 100 }),
        makeRawGame({ url: 'u2', end_time: 200 }),
      ],
      'hikaru',
    );
    const merged = mergeAndSortGames(g1, g2);
    expect(merged.map((g) => g.url)).toEqual(['u2', 'u1']);
  });
});

describe('formatTimeControl & extractArchiveLabel', () => {
  it('formats common time controls', () => {
    expect(formatTimeControl('180+2', 'blitz')).toBe('3+2');
    expect(formatTimeControl('600', 'rapid')).toBe('10 min');
    expect(formatTimeControl('60', 'bullet')).toBe('1 min');
    expect(formatTimeControl('1/86400', 'daily')).toBe('1 day');
    expect(formatTimeControl('1/259200', 'daily')).toBe('3 days');
  });

  it('extracts YYYY-MM from archive URLs', () => {
    expect(
      extractArchiveLabel('https://api.chess.com/pub/player/hikaru/games/2026/12'),
    ).toBe('2026-12');
  });
});
