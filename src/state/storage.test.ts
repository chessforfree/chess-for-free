import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChessGameSummary } from '../chess/games';
import {
  clearAllCache,
  clearPlayerCache,
  getCachedGamePgn,
  getCachedProfile,
  saveCachedMonthAndPgns,
  saveCachedProfile,
  streamCachedMonths,
} from './db';
import {
  clearAllSavedData,
  loadActiveUsername,
  loadCommentaryPreference,
  loadDefaultMaxDepthPreference,
  loadPieceSetPreference,
  loadSavedAccounts,
  removeSavedAccount,
  resolveDisplayUsername,
  saveActiveUsername,
  saveCommentaryPreference,
  saveDefaultMaxDepthPreference,
  savePieceSetPreference,
  upsertSavedAccount,
} from './storage';

function createMemoryLocalStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeSummary(username: string, url: string, archiveUrl: string): ChessGameSummary {
  return {
    id: url,
    url,
    archiveUrl,
    endTime: 1790000000,
    timeControl: '180',
    timeClass: 'blitz',
    rated: true,
    playerColor: 'white',
    playerUsername: username,
    playerRating: 1500,
    opponentUsername: 'opp',
    opponentRating: 1500,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: 'win',
    resultDetail: 'Won (Resignation)',
  };
}

describe('per-account deletion vs Clear saved data', () => {
  beforeEach(async () => {
    const ls = createMemoryLocalStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: ls },
      configurable: true,
    });
    await clearAllCache();
  });

  it('deletes only the current account list entry and cache while keeping other accounts', async () => {
    upsertSavedAccount({ username: 'alice', url: 'https://chess.com/member/alice' });
    upsertSavedAccount({ username: 'bob', url: 'https://chess.com/member/bob' });
    saveActiveUsername('alice');

    await saveCachedProfile({ username: 'alice', playerId: 1, url: 'u1' });
    await saveCachedProfile({ username: 'bob', playerId: 2, url: 'u2' });

    const aliceArch = 'https://api.chess.com/pub/player/alice/games/2026/11';
    const bobArch = 'https://api.chess.com/pub/player/bob/games/2026/11';
    const aliceGameUrl = 'https://www.chess.com/game/live/101';
    const bobGameUrl = 'https://www.chess.com/game/live/202';

    await saveCachedMonthAndPgns(
      {
        archiveUrl: aliceArch,
        username: 'alice',
        yearMonth: '2026-11',
        isFinished: true,
        fetchedAt: Date.now(),
        games: [makeSummary('alice', aliceGameUrl, aliceArch)],
      },
      [{ url: aliceGameUrl, pgn: '1. e4 e5 *', archiveUrl: aliceArch }],
    );

    await saveCachedMonthAndPgns(
      {
        archiveUrl: bobArch,
        username: 'bob',
        yearMonth: '2026-11',
        isFinished: true,
        fetchedAt: Date.now(),
        games: [makeSummary('bob', bobGameUrl, bobArch)],
      },
      [{ url: bobGameUrl, pgn: '1. d4 d5 *', archiveUrl: bobArch }],
    );

    // Log out & delete saved data for current user "alice"
    const remaining = removeSavedAccount('alice');
    await clearPlayerCache('alice');

    expect(loadActiveUsername()).toBeNull();
    expect(remaining.map((a) => a.username)).toEqual(['bob']);
    expect(loadSavedAccounts().map((a) => a.username)).toEqual(['bob']);

    expect((await getCachedProfile('alice')).value).toBeNull();
    expect((await getCachedGamePgn(aliceGameUrl)).value).toBeNull();

    // Bob's profile, months, and PGNs remain intact
    expect((await getCachedProfile('bob')).value?.username).toBe('bob');
    expect((await getCachedGamePgn(bobGameUrl)).value).toBe('1. d4 d5 *');
    const bobMonths = await streamCachedMonths('bob', { onBatch: () => undefined });
    expect(bobMonths.value).toHaveLength(1);
  });

  it('clears all accounts and caches on Clear saved data', async () => {
    upsertSavedAccount({ username: 'alice', url: 'https://chess.com/member/alice' });
    upsertSavedAccount({ username: 'bob', url: 'https://chess.com/member/bob' });
    saveActiveUsername('bob');

    await saveCachedProfile({ username: 'alice', playerId: 1, url: 'u1' });
    await saveCachedProfile({ username: 'bob', playerId: 2, url: 'u2' });

    clearAllSavedData();
    await clearAllCache();

    expect(loadActiveUsername()).toBeNull();
    expect(loadSavedAccounts()).toEqual([]);
    expect((await getCachedProfile('alice')).value).toBeNull();
    expect((await getCachedProfile('bob')).value).toBeNull();
  });

  it('upgrades already-saved lowercase accounts using url while keeping lowercase active key', async () => {
    window.localStorage.setItem(
      'cff_saved_accounts',
      JSON.stringify([
        { username: 'razkkkk', url: 'https://www.chess.com/member/Razkkkk' },
      ]),
    );
    saveActiveUsername('Razkkkk');

    const accounts = loadSavedAccounts();
    expect(accounts[0]?.username).toBe('Razkkkk');
    expect(loadActiveUsername()).toBe('razkkkk');
    expect(resolveDisplayUsername('razkkkk', null, accounts)).toBe('Razkkkk');

    // IndexedDB profile cache stores lowercase key but returns capitalized display name
    await saveCachedProfile({
      username: 'razkkkk',
      playerId: 7,
      url: 'https://www.chess.com/member/Razkkkk',
    });
    const cached = await getCachedProfile('razkkkk');
    expect(cached.ok).toBe(true);
    expect(cached.value?.username).toBe('Razkkkk');
  });

  it('persists commentary, piece set, and max depth settings cleanly', () => {
    expect(loadCommentaryPreference()).toBe(true);
    expect(loadPieceSetPreference()).toBe('chessnut');
    expect(loadDefaultMaxDepthPreference()).toBe(18);

    saveCommentaryPreference(false);
    savePieceSetPreference('merida');
    saveDefaultMaxDepthPreference(20);

    expect(loadCommentaryPreference()).toBe(false);
    expect(loadPieceSetPreference()).toBe('merida');
    expect(loadDefaultMaxDepthPreference()).toBe(20);
  });
});
