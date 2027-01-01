import { describe, expect, it, vi } from 'vitest';
import {
  ChessComApiError,
  SequentialRequestQueue,
  fetchArchiveMonth,
  fetchPlayerArchives,
  fetchPlayerProfile,
} from './chesscom';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('SequentialRequestQueue', () => {
  it('runs queued requests one at a time, never in parallel', async () => {
    const queue = new SequentialRequestQueue();
    let inFlight = 0;
    let maxInFlight = 0;
    const order: number[] = [];

    const makeTask = (id: number, delayMs: number) =>
      queue.enqueue(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        order.push(id);
        await new Promise((r) => setTimeout(r, delayMs));
        inFlight -= 1;
        return id;
      });

    const results = await Promise.all([makeTask(1, 20), makeTask(2, 10), makeTask(3, 5)]);

    expect(results).toEqual([1, 2, 3]);
    expect(order).toEqual([1, 2, 3]);
    expect(maxInFlight).toBe(1);
  });

  it('continues processing subsequent tasks after an error', async () => {
    const queue = new SequentialRequestQueue();
    await expect(
      queue.enqueue(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const ok = await queue.enqueue(async () => 'recovered');
    expect(ok).toBe('recovered');
  });
});

describe('Chess.com API client', () => {
  it('fetches profile and reverses archives newest first', async () => {
    const queue = new SequentialRequestQueue();
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith('/player/hikaru')) {
        return jsonResponse({
          username: 'Hikaru',
          player_id: 15448422,
          avatar: 'https://images.chesscomfiles.com/avatar.jpg',
          url: 'https://www.chess.com/member/Hikaru',
        });
      }
      if (url.endsWith('/player/hikaru/games/archives')) {
        return jsonResponse({
          archives: [
            'https://api.chess.com/pub/player/hikaru/games/2025/01',
            'https://api.chess.com/pub/player/hikaru/games/2025/02',
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    const profile = await fetchPlayerProfile('Hikaru', { fetchImpl }, queue);
    expect(profile.username).toBe('Hikaru');
    expect(profile.avatar).toBe('https://images.chesscomfiles.com/avatar.jpg');

    const archives = await fetchPlayerArchives('Hikaru', { fetchImpl }, queue);
    expect(archives).toEqual([
      'https://api.chess.com/pub/player/hikaru/games/2025/02',
      'https://api.chess.com/pub/player/hikaru/games/2025/01',
    ]);
  });

  it('recovers capitalized display username from profile url when API username is lowercase', async () => {
    const queue = new SequentialRequestQueue();
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      jsonResponse({
        username: 'razkkkk',
        player_id: 42,
        url: 'https://www.chess.com/member/Razkkkk',
      }),
    );

    const profile = await fetchPlayerProfile('Razkkkk', { fetchImpl }, queue);
    expect(profile.username).toBe('Razkkkk');
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('https://api.chess.com/pub/player/razkkkk');
  });

  it('maps 404 to NOT_FOUND error', async () => {
    const queue = new SequentialRequestQueue();
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({}, 404));

    await expect(
      fetchPlayerProfile('no_such_user_xyz', { fetchImpl }, queue),
    ).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

  it('detects offline state before fetching', async () => {
    const queue = new SequentialRequestQueue();
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      fetchPlayerProfile('hikaru', { fetchImpl, isOnline: () => false }, queue),
    ).rejects.toMatchObject({
      code: 'OFFLINE',
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('waits and retries on HTTP 429', async () => {
    const queue = new SequentialRequestQueue();
    let calls = 0;
    const sleepCalls: number[] = [];
    const statuses: string[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse({}, 429, { 'Retry-After': '2' });
      }
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/1',
            pgn: '1. e4 e5 1-0',
            time_control: '180',
            end_time: 1700000000,
            rated: true,
            rules: 'chess',
            time_class: 'blitz',
            white: { username: 'hikaru', rating: 3200, result: 'win' },
            black: { username: 'opp', rating: 3000, result: 'resigned' },
          },
        ],
      });
    });

    const games = await fetchArchiveMonth(
      'https://api.chess.com/pub/player/hikaru/games/2026/01',
      'hikaru',
      {
        fetchImpl,
        sleepImpl: async (ms) => {
          sleepCalls.push(ms);
        },
        onStatus: (ev) => {
          statuses.push(`${ev.type}:${ev.attempt}:${ev.waitMs}`);
        },
      },
      queue,
    );

    expect(calls).toBe(2);
    expect(sleepCalls).toEqual([2000]);
    expect(statuses).toEqual(['rate_limit_wait:1:2000']);
    expect(games).toHaveLength(1);
  });

  it('throws RATE_LIMITED after exhausting retries on 429', async () => {
    const queue = new SequentialRequestQueue();
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({}, 429));

    await expect(
      fetchPlayerProfile(
        'hikaru',
        {
          fetchImpl,
          maxRetries: 2,
          baseRetryDelayMs: 10,
          sleepImpl: async () => undefined,
        },
        queue,
      ),
    ).rejects.toBeInstanceOf(ChessComApiError);
  });
});
