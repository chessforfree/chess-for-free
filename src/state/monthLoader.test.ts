import { describe, expect, it, vi } from 'vitest';
import type { ChessComRawGame, ChessGameSummary } from '../chess/games';
import { ChessComApiError } from '../services/chesscom';
import type { CachedMonthRecord } from './db';
import { retryFailedMonth, type FailedMonthItem } from './monthLoader';

function makeRawGame(url: string, endTime: number): ChessComRawGame {
  return {
    url,
    pgn: '1. e4 e5 *',
    time_control: '180',
    end_time: endTime,
    rated: true,
    rules: 'chess',
    time_class: 'blitz',
    white: { username: 'razkkkk', rating: 1200, result: 'win' },
    black: { username: 'opp', rating: 1200, result: 'resigned' },
  };
}

function makeCachedRecord(
  archiveUrl: string,
  yearMonth: string,
  isFinished: boolean,
): CachedMonthRecord {
  return {
    archiveUrl,
    username: 'razkkkk',
    yearMonth,
    isFinished,
    fetchedAt: Date.UTC(2026, 11, 10),
    games: [],
  };
}

describe('retryFailedMonth', () => {
  it('only fetches the failed month plus unattempted months and never re-fetches finished cached months', async () => {
    const u1 = 'https://api.chess.com/pub/player/razkkkk/games/2026/12';
    const u2 = 'https://api.chess.com/pub/player/razkkkk/games/2026/11'; // failed & stopped here
    const u3 = 'https://api.chess.com/pub/player/razkkkk/games/2026/10'; // already finished cached
    const u4 = 'https://api.chess.com/pub/player/razkkkk/games/2026/09'; // unattempted & uncached

    const cachedByUrl = new Map<string, CachedMonthRecord>([
      [u1, makeCachedRecord(u1, '2026-12', false)],
      [u3, makeCachedRecord(u3, '2026-10', true)],
    ]);

    const fetchedUrls: string[] = [];
    const fetchMonth = vi.fn(async (url: string) => {
      fetchedUrls.push(url);
      return [
        {
          id: `${url}/g1`,
          url: `${url}/g1`,
          archiveUrl: url,
          endTime: 1790000000,
          timeControl: '180',
          timeClass: 'blitz',
          rated: true,
          playerColor: 'white' as const,
          playerUsername: 'razkkkk',
          playerRating: 1200,
          opponentUsername: 'opp',
          opponentRating: 1200,
          whiteResult: 'win',
          blackResult: 'resigned',
          playerResultCode: 'win',
          opponentResultCode: 'resigned',
          outcome: 'win' as const,
          resultDetail: 'Won (Resignation)',
          pgn: makeRawGame(`${url}/g1`, 1790000000).pgn!,
        },
      ];
    });

    const saveMonthAndPgns = vi.fn(async () => ({ ok: true }));
    const failed: FailedMonthItem = {
      url: u2,
      label: '2026-11',
      message: 'Rate limited',
      index: 1,
    };

    const controller = new AbortController();
    const res = await retryFailedMonth(
      {
        failed,
        urls: [u1, u2, u3, u4],
        username: 'razkkkk',
        stoppedAtIndex: 1,
        cachedByUrl,
        monthGames: new Map<string, readonly ChessGameSummary[]>(),
        memoryPgns: new Map<string, string>(),
        signal: controller.signal,
        currentLoadedCount: 1,
        onStatusMessage: () => undefined,
        onStatusEvent: () => undefined,
        onMonthRecovered: () => undefined,
        onMonthFailed: () => undefined,
        onCacheNotice: () => undefined,
      },
      { fetchMonth, saveMonthAndPgns, now: () => Date.UTC(2027, 0, 1, 12) },
    );

    // Must NOT fetch u1 (already loaded before failure) or u3 (finished cached),
    // and MUST fetch u2 (failed) and u4 (never attempted).
    expect(fetchedUrls).toEqual([u2, u4]);
    expect(res.stoppedAtIndex).toBeNull();
  });

  it('fetches ONLY the failed month and keeps stoppedAtIndex when retrying a different month', async () => {
    const u1 = 'https://api.chess.com/pub/player/razkkkk/games/2026/12';
    const u2 = 'https://api.chess.com/pub/player/razkkkk/games/2026/11'; // failed earlier with HTTP 500
    const u3 = 'https://api.chess.com/pub/player/razkkkk/games/2026/10'; // later stopped here with rate limit
    const u4 = 'https://api.chess.com/pub/player/razkkkk/games/2026/09'; // unattempted

    const fetchedUrls: string[] = [];
    const fetchMonth = vi.fn(async (url: string) => {
      fetchedUrls.push(url);
      return [];
    });

    const controller = new AbortController();
    const res = await retryFailedMonth(
      {
        failed: { url: u2, label: '2026-11', message: 'HTTP 500', index: 1 },
        urls: [u1, u2, u3, u4],
        username: 'razkkkk',
        stoppedAtIndex: 2, // stopped at u3, NOT u2
        cachedByUrl: new Map(),
        monthGames: new Map(),
        memoryPgns: new Map(),
        signal: controller.signal,
        currentLoadedCount: 1,
        onStatusMessage: () => undefined,
        onStatusEvent: () => undefined,
        onMonthRecovered: () => undefined,
        onMonthFailed: () => undefined,
        onCacheNotice: () => undefined,
      },
      {
        fetchMonth,
        saveMonthAndPgns: async () => ({ ok: true }),
      },
    );

    expect(fetchedUrls).toEqual([u2]);
    expect(res.stoppedAtIndex).toBe(2);
  });

  it('respects abort signal from an earlier retry superseded by a newer retry', async () => {
    const u1 = 'https://api.chess.com/pub/player/razkkkk/games/2026/11';
    const controller1 = new AbortController();
    const controller2 = new AbortController();

    const recovered: string[] = [];
    const fetchMonth = vi.fn(async (_url: string, _user: string, opts) => {
      if (opts?.signal === controller1.signal) {
        // Simulate abort during slow first retry
        controller1.abort();
        throw new ChessComApiError('ABORTED', 'Aborted');
      }
      return [];
    });

    const first = retryFailedMonth(
      {
        failed: { url: u1, label: '2026-11', message: 'err', index: 0 },
        urls: [u1],
        username: 'razkkkk',
        stoppedAtIndex: 0,
        cachedByUrl: new Map(),
        monthGames: new Map(),
        memoryPgns: new Map(),
        signal: controller1.signal,
        currentLoadedCount: 0,
        onStatusMessage: () => undefined,
        onStatusEvent: () => undefined,
        onMonthRecovered: (url) => recovered.push(`1:${url}`),
        onMonthFailed: (item) => recovered.push(`1:fail:${item.url}`),
        onCacheNotice: () => undefined,
      },
      { fetchMonth, saveMonthAndPgns: async () => ({ ok: true }) },
    );

    const second = retryFailedMonth(
      {
        failed: { url: u1, label: '2026-11', message: 'err', index: 0 },
        urls: [u1],
        username: 'razkkkk',
        stoppedAtIndex: 0,
        cachedByUrl: new Map(),
        monthGames: new Map(),
        memoryPgns: new Map(),
        signal: controller2.signal,
        currentLoadedCount: 0,
        onStatusMessage: () => undefined,
        onStatusEvent: () => undefined,
        onMonthRecovered: (url) => recovered.push(`2:${url}`),
        onMonthFailed: (item) => recovered.push(`2:fail:${item.url}`),
        onCacheNotice: () => undefined,
      },
      { fetchMonth, saveMonthAndPgns: async () => ({ ok: true }) },
    );

    await Promise.all([first, second]);
    expect(recovered).toEqual([`2:${u1}`]);
  });
});
