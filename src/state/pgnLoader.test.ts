import { describe, expect, it } from 'vitest';
import type { ChessGameSummary } from '../chess/games';
import { createLatestPgnLoader } from './pgnLoader';

function makeGame(id: string): ChessGameSummary {
  return {
    id,
    url: `https://www.chess.com/game/live/${id}`,
    archiveUrl: 'https://api.chess.com/pub/player/razkkkk/games/2026/12',
    endTime: 1790000000,
    timeControl: '180',
    timeClass: 'blitz',
    rated: true,
    playerColor: 'white',
    playerUsername: 'razkkkk',
    playerRating: 1200,
    opponentUsername: 'opp',
    opponentRating: 1200,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: 'win',
    resultDetail: 'Won',
  };
}

describe('createLatestPgnLoader', () => {
  it('ignores slow result and error from an earlier selection when a newer game is selected', async () => {
    const gameA = makeGame('A');
    const gameB = makeGame('B');

    let resolveGameA!: (val: { ok: true; value: string }) => void;
    const gameAPromise = new Promise<{ ok: true; value: string }>((resolve) => {
      resolveGameA = resolve;
    });

    const loader = createLatestPgnLoader({
      getCachedPgn: async (url) => {
        if (url === gameA.url) {
          return gameAPromise;
        }
        return { ok: true, value: '1. d4 d5 *' };
      },
      fetchMonth: async () => [],
    });

    const events: string[] = [];
    let selectedId: string | null = null;
    let selectedPgn: string | null = null;
    let loading = false;

    const p1 = loader.load(gameA, 'razkkkk', new Map(), undefined, {
      onStart: (g) => {
        selectedId = g.id;
        selectedPgn = null;
        loading = true;
        events.push(`start:${g.id}`);
      },
      onSuccess: (pgn) => {
        selectedPgn = pgn;
        events.push(`success:A:${pgn}`);
      },
      onError: (msg) => {
        events.push(`error:A:${msg}`);
      },
      onCacheNotice: () => undefined,
      onFinally: () => {
        loading = false;
        events.push('finally:A');
      },
    });

    // User immediately selects game B before game A resolves
    const p2 = loader.load(gameB, 'razkkkk', new Map(), undefined, {
      onStart: (g) => {
        selectedId = g.id;
        selectedPgn = null;
        loading = true;
        events.push(`start:${g.id}`);
      },
      onSuccess: (pgn) => {
        selectedPgn = pgn;
        events.push(`success:B:${pgn}`);
      },
      onError: (msg) => {
        events.push(`error:B:${msg}`);
      },
      onCacheNotice: () => undefined,
      onFinally: () => {
        loading = false;
        events.push('finally:B');
      },
    });

    await p2;
    expect(selectedId).toBe('B');
    expect(selectedPgn).toBe('1. d4 d5 *');
    expect(loading).toBe(false);

    // Now stale Game A resolves with its old PGN — must be completely ignored!
    resolveGameA({ ok: true, value: '1. e4 e5 *' });
    await p1;

    expect(selectedId).toBe('B');
    expect(selectedPgn).toBe('1. d4 d5 *');
    expect(events).toEqual([
      'start:A',
      'start:B',
      'success:B:1. d4 d5 *',
      'finally:B',
    ]);
  });

  it('ignores errors from a cancelled or superseded selection', async () => {
    const gameA = makeGame('A');
    const gameB = makeGame('B');

    let rejectGameA!: (err: Error) => void;
    const gameAPromise = new Promise<never>((_resolve, reject) => {
      rejectGameA = reject;
    });

    const loader = createLatestPgnLoader({
      getCachedPgn: async (url) => {
        if (url === gameA.url) {
          return gameAPromise;
        }
        return { ok: true, value: '1. c4 e5 *' };
      },
      fetchMonth: async () => [],
    });

    let errorMsg: string | null = null;
    let selectedPgn: string | null = null;

    const p1 = loader.load(gameA, 'razkkkk', new Map(), undefined, {
      onStart: () => {
        errorMsg = null;
      },
      onSuccess: (pgn) => {
        selectedPgn = pgn;
      },
      onError: (msg) => {
        errorMsg = msg;
      },
      onCacheNotice: () => undefined,
      onFinally: () => undefined,
    });

    const p2 = loader.load(gameB, 'razkkkk', new Map(), undefined, {
      onStart: () => {
        errorMsg = null;
      },
      onSuccess: (pgn) => {
        selectedPgn = pgn;
      },
      onError: (msg) => {
        errorMsg = msg;
      },
      onCacheNotice: () => undefined,
      onFinally: () => undefined,
    });

    await p2;
    rejectGameA(new Error('Network failed for A'));
    await p1;

    expect(errorMsg).toBeNull();
    expect(selectedPgn).toBe('1. c4 e5 *');
  });
});
