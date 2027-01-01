import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_GAMES_FILTERS, filterGames } from '../chess/filters';
import type { ChessGameSummary, GamePgnEntry } from '../chess/games';
import { ANALYSIS_VERSION, type CachedGameAnalysisRecord } from '../chess/classification';
import {
  clearAllCache,
  clearPlayerCache,
  getAllCachedAnalyses,
  getCachedAnalysis,
  getCachedGamePgn,
  getMonthEndUtcMs,
  isMonthFinishedAtFetch,
  saveCachedAnalysis,
  saveCachedMonthAndPgns,
  streamCachedMonths,
  type CachedMonthRecord,
} from './db';

describe('48-hour UTC month finished rule', () => {
  it('computes exact UTC end of month', () => {
    expect(getMonthEndUtcMs('2026-12')).toBe(Date.UTC(2027, 0, 1, 0, 0, 0, 0));
    expect(getMonthEndUtcMs('2026-02')).toBe(Date.UTC(2026, 2, 1, 0, 0, 0, 0));
  });

  it('marks month finished only >= 48 hours after UTC month end', () => {
    const decEnd = Date.UTC(2027, 0, 1, 0, 0, 0, 0);
    const almost48h = decEnd + 48 * 3600 * 1000 - 1;
    const exact48h = decEnd + 48 * 3600 * 1000;

    expect(isMonthFinishedAtFetch('2026-12', almost48h)).toBe(false);
    expect(isMonthFinishedAtFetch('2026-12', exact48h)).toBe(true);
  });
});

describe('IndexedDB cache & 150-month / 25,000-game scale', () => {
  beforeEach(async () => {
    await clearAllCache();
  });

  it('stores lightweight summaries in months and PGNs separately by game URL', async () => {
    const archiveUrl = 'https://api.chess.com/pub/player/razkkkk/games/2026/11';
    const gameUrl = 'https://www.chess.com/game/live/777';
    const summary: ChessGameSummary = {
      id: gameUrl,
      url: gameUrl,
      archiveUrl,
      endTime: 1795000000,
      timeControl: '600',
      timeClass: 'rapid',
      rated: true,
      playerColor: 'white',
      playerUsername: 'razkkkk',
      playerRating: 1450,
      opponentUsername: 'challenger',
      opponentRating: 1440,
      whiteResult: 'win',
      blackResult: 'checkmated',
      playerResultCode: 'win',
      opponentResultCode: 'checkmated',
      outcome: 'win',
      resultDetail: 'Won (Checkmate)',
    };

    const saveRes = await saveCachedMonthAndPgns(
      {
        archiveUrl,
        username: 'razkkkk',
        yearMonth: '2026-11',
        isFinished: true,
        fetchedAt: Date.UTC(2026, 11, 5),
        games: [summary],
      },
      [{ url: gameUrl, pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0', archiveUrl }],
    );
    expect(saveRes.ok).toBe(true);

    const streamed: CachedMonthRecord[] = [];
    const streamRes = await streamCachedMonths('razkkkk', {
      onBatch: (b) => streamed.push(...b),
    });
    expect(streamRes.ok).toBe(true);
    expect(streamed).toHaveLength(1);
    // Month record holds lightweight game without pgn property
    expect('pgn' in (streamed[0]?.games[0] ?? {})).toBe(false);

    const pgnRes = await getCachedGamePgn(gameUrl);
    expect(pgnRes.ok).toBe(true);
    expect(pgnRes.value).toContain('Qxf7#');
  });

  it('degrades gracefully with a notice when IndexedDB is unavailable', async () => {
    const originalIdb = globalThis.indexedDB;
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
    });

    try {
      const res = await streamCachedMonths('razkkkk', { onBatch: () => undefined });
      expect(res.ok).toBe(false);
      expect(res.notice).toBeTruthy();

      const pgnRes = await getCachedGamePgn('https://www.chess.com/game/live/1');
      expect(pgnRes.ok).toBe(false);
      expect(pgnRes.notice).toBeTruthy();
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: originalIdb,
        configurable: true,
      });
    }
  });

  it('handles 150 months and 25,000 generated games smoothly', async () => {
    const totalMonths = 150;
    const totalGamesTarget = 25000;
    const basePerMonth = Math.floor(totalGamesTarget / totalMonths); // 166
    const remainder = totalGamesTarget % totalMonths; // 100

    let gameIdSeq = 0;
    const startYear = 2014;
    const startMonth = 6; // 150 months up to late 2026

    for (let m = 0; m < totalMonths; m += 1) {
      const absMonth = (startYear * 12 + (startMonth - 1)) + m;
      const year = Math.floor(absMonth / 12);
      const month = (absMonth % 12) + 1;
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      const archiveUrl = `https://api.chess.com/pub/player/large_user/games/${year}/${String(month).padStart(2, '0')}`;

      const count = basePerMonth + (m < remainder ? 1 : 0);
      const summaries: ChessGameSummary[] = [];
      const pgns: GamePgnEntry[] = [];
      const monthBaseSec = Math.floor(Date.UTC(year, month - 1, 15) / 1000);

      for (let k = count - 1; k >= 0; k -= 1) {
        gameIdSeq += 1;
        const url = `https://www.chess.com/game/live/${gameIdSeq}`;
        const outcome = k % 3 === 0 ? 'win' : k % 3 === 1 ? 'loss' : 'draw';
        const color = k % 2 === 0 ? 'white' : 'black';
        const timeClass = k % 4 === 0 ? 'bullet' : k % 4 === 1 ? 'blitz' : k % 4 === 2 ? 'rapid' : 'daily';

        summaries.push({
          id: url,
          url,
          archiveUrl,
          endTime: monthBaseSec + k,
          timeControl: '180+2',
          timeClass,
          rated: true,
          playerColor: color,
          playerUsername: 'large_user',
          playerRating: 1800,
          opponentUsername: `opp_${k}`,
          opponentRating: 1795,
          whiteResult: outcome === 'win' ? 'win' : 'resigned',
          blackResult: outcome === 'win' ? 'resigned' : 'win',
          playerResultCode: outcome === 'win' ? 'win' : 'resigned',
          opponentResultCode: outcome === 'win' ? 'resigned' : 'win',
          outcome,
          resultDetail: outcome === 'win' ? 'Won' : outcome === 'loss' ? 'Lost' : 'Draw',
        });

        pgns.push({
          url,
          pgn: '1. e4 e5 2. Nf3 Nc6 *',
          archiveUrl,
        });
      }

      const res = await saveCachedMonthAndPgns(
        {
          archiveUrl,
          username: 'large_user',
          yearMonth: ym,
          isFinished: true,
          fetchedAt: Date.now(),
          games: summaries,
        },
        pgns,
      );
      expect(res.ok).toBe(true);
    }

    expect(gameIdSeq).toBe(25000);

    const hydratedMonths: CachedMonthRecord[] = [];
    let batchCount = 0;
    const t0 = Date.now();
    const streamRes = await streamCachedMonths('large_user', {
      batchSize: 25,
      onBatch: (batch) => {
        batchCount += 1;
        hydratedMonths.push(...batch);
      },
    });
    const hydrateMs = Date.now() - t0;

    expect(streamRes.ok).toBe(true);
    expect(hydratedMonths).toHaveLength(150);
    expect(batchCount).toBe(6);
    // Verify newest month comes first
    expect(hydratedMonths[0]!.yearMonth > hydratedMonths[149]!.yearMonth).toBe(true);

    const allGames = hydratedMonths.flatMap((m) => m.games);
    expect(allGames).toHaveLength(25000);

    const tFilter0 = Date.now();
    const filtered = filterGames(allGames, {
      ...DEFAULT_GAMES_FILTERS,
      result: 'win',
      color: 'white',
      timeClass: 'bullet',
    });
    const filterMs = Date.now() - tFilter0;

    expect(filtered.length).toBeGreaterThan(0);
    expect(filterMs).toBeLessThan(1000);
    expect(hydrateMs).toBeLessThan(10000);
  }, 15000);

  it('upgrades from IndexedDB v1 to v2 without losing existing profiles, months, or PGNs', async () => {
    await new Promise<void>((resolve, reject) => {
      const del = indexedDB.deleteDatabase('chess-for-free-db');
      del.onsuccess = () => resolve();
      del.onerror = () => reject(del.error);
    });

    // Create and seed genuine v1 database
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('chess-for-free-db', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore('profiles', { keyPath: 'username' });
        const months = db.createObjectStore('months', { keyPath: 'archiveUrl' });
        months.createIndex('by_username', 'username', { unique: false });
        const pgns = db.createObjectStore('pgns', { keyPath: 'url' });
        pgns.createIndex('by_archive', 'archiveUrl', { unique: false });
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['profiles', 'months', 'pgns'], 'readwrite');
        tx.objectStore('profiles').put({
          username: 'razkkkk',
          url: 'https://www.chess.com/member/Razkkkk',
          updatedAt: 1000,
        });
        tx.objectStore('months').put({
          archiveUrl: 'https://api.chess.com/pub/player/razkkkk/games/2026/12',
          username: 'razkkkk',
          yearMonth: '2026-12',
          isFinished: true,
          fetchedAt: 1000,
          games: [
            {
              id: 'https://www.chess.com/game/live/legacy-1',
              url: 'https://www.chess.com/game/live/legacy-1',
              archiveUrl: 'https://api.chess.com/pub/player/razkkkk/games/2026/12',
              endTime: 1796000000,
              timeControl: '180',
              timeClass: 'blitz',
              rated: true,
              playerColor: 'white',
              playerUsername: 'Razkkkk',
              playerRating: 1500,
              opponentUsername: 'Opp',
              opponentRating: 1500,
              whiteResult: 'win',
              blackResult: 'resigned',
              playerResultCode: 'win',
              opponentResultCode: 'resigned',
              outcome: 'win',
              resultDetail: 'Won',
            },
          ],
        });
        tx.objectStore('pgns').put({
          url: 'https://www.chess.com/game/live/legacy-1',
          pgn: '1. e4 e5 1-0',
          archiveUrl: 'https://api.chess.com/pub/player/razkkkk/games/2026/12',
          savedAt: 1000,
        });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });

    // Now access via v2 helpers -> must upgrade non-destructively
    const monthsRes = await streamCachedMonths('razkkkk', { onBatch: () => undefined });
    expect(monthsRes.ok).toBe(true);
    expect(monthsRes.value).toHaveLength(1);
    expect(monthsRes.value![0]!.games[0]!.url).toBe('https://www.chess.com/game/live/legacy-1');

    const pgnRes = await getCachedGamePgn('https://www.chess.com/game/live/legacy-1');
    expect(pgnRes.ok).toBe(true);
    expect(pgnRes.value).toBe('1. e4 e5 1-0');

    const rec: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/legacy-1',
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 2,
      positions: {},
      pliesMeta: {},
      activeElapsedMs: 500,
      isComplete: true,
      completedAt: 2000,
      updatedAt: 2000,
    };
    const saveAnRes = await saveCachedAnalysis(rec);
    expect(saveAnRes.ok).toBe(true);
    const getAnRes = await getCachedAnalysis('https://www.chess.com/game/live/legacy-1');
    expect(getAnRes.ok).toBe(true);
    expect(getAnRes.value?.isComplete).toBe(true);
  });

  it('preserves shared PGN and analysis records when deleting one account if another saved account still uses that game URL', async () => {
    const sharedUrl = 'https://www.chess.com/game/live/shared-match';
    const aliceOnlyUrl = 'https://www.chess.com/game/live/alice-only';
    const aliceArchive = 'https://api.chess.com/pub/player/alice/games/2026/12';
    const bobArchive = 'https://api.chess.com/pub/player/bob/games/2026/12';

    const makeGame = (url: string, archiveUrl: string, playerUsername: string): ChessGameSummary => ({
      id: url,
      url,
      archiveUrl,
      endTime: 1796000000,
      timeControl: '180',
      timeClass: 'blitz',
      rated: true,
      playerColor: 'white',
      playerUsername,
      playerRating: 1500,
      opponentUsername: 'other',
      opponentRating: 1500,
      whiteResult: 'win',
      blackResult: 'resigned',
      playerResultCode: 'win',
      opponentResultCode: 'resigned',
      outcome: 'win',
      resultDetail: 'Won',
    });

    await saveCachedMonthAndPgns(
      {
        archiveUrl: aliceArchive,
        username: 'alice',
        yearMonth: '2026-12',
        isFinished: true,
        fetchedAt: 1000,
        games: [makeGame(sharedUrl, aliceArchive, 'Alice'), makeGame(aliceOnlyUrl, aliceArchive, 'Alice')],
      },
      [
        { url: sharedUrl, pgn: '1. e4 e5 *', archiveUrl: aliceArchive },
        { url: aliceOnlyUrl, pgn: '1. d4 d5 *', archiveUrl: aliceArchive },
      ],
    );

    await saveCachedMonthAndPgns(
      {
        archiveUrl: bobArchive,
        username: 'bob',
        yearMonth: '2026-12',
        isFinished: true,
        fetchedAt: 1000,
        games: [makeGame(sharedUrl, bobArchive, 'Bob')],
      },
      [{ url: sharedUrl, pgn: '1. e4 e5 *', archiveUrl: bobArchive }],
    );

    await saveCachedAnalysis({
      url: sharedUrl,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 2,
      positions: {},
      pliesMeta: {},
      activeElapsedMs: 900,
      isComplete: true,
      updatedAt: 1000,
    });
    await saveCachedAnalysis({
      url: aliceOnlyUrl,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 2,
      positions: {},
      pliesMeta: {},
      activeElapsedMs: 800,
      isComplete: true,
      updatedAt: 1000,
    });

    // Deleting Alice must keep sharedUrl's PGN and analysis (still used by Bob), while removing aliceOnlyUrl
    await clearPlayerCache('alice');

    expect((await getCachedGamePgn(sharedUrl)).value).toBe('1. e4 e5 *');
    expect((await getCachedAnalysis(sharedUrl)).value?.isComplete).toBe(true);
    expect((await getCachedGamePgn(aliceOnlyUrl)).value).toBeNull();
    expect((await getCachedAnalysis(aliceOnlyUrl)).value).toBeNull();
    expect((await getAllCachedAnalyses()).value).toHaveLength(1);
  });
});
