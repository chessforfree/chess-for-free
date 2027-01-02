import { describe, expect, it } from 'vitest';
import type { ChessGameSummary } from './games';
import {
  computeGameRatingChange,
  computePeriodRatingStats,
  pickDefaultRatingTimeClass,
} from './ratings';

function makeRatedGame(opts: {
  id: string;
  endTime: number;
  rating: number;
  timeClass: ChessGameSummary['timeClass'];
  rated?: boolean;
  outcome?: ChessGameSummary['outcome'];
}): ChessGameSummary {
  return {
    id: opts.id,
    url: `https://www.chess.com/game/live/${opts.id}`,
    endTime: opts.endTime,
    timeControl: '600',
    timeClass: opts.timeClass,
    rated: opts.rated ?? true,
    playerColor: 'white',
    playerUsername: 'Razkkkk',
    playerRating: opts.rating,
    opponentUsername: 'Opponent',
    opponentRating: 1500,
    whiteResult: opts.outcome === 'loss' ? 'resigned' : 'win',
    blackResult: opts.outcome === 'loss' ? 'win' : 'resigned',
    playerResultCode: opts.outcome === 'loss' ? 'resigned' : 'win',
    opponentResultCode: opts.outcome === 'loss' ? 'win' : 'resigned',
    outcome: opts.outcome ?? 'win',
    resultDetail: 'Won',
  };
}

describe('Rating change and progress helpers', () => {
  const NOW_MS = 1_800_000_000_000;
  const NOW_SEC = Math.floor(NOW_MS / 1000);

  it('uses rated games only, separates time controls strictly, and compares to the last rating before the period', () => {
    const games: ChessGameSummary[] = [
      // Last rated rapid game BEFORE 7-day window -> baseline 1420
      makeRatedGame({ id: 'r0', endTime: NOW_SEC - 10 * 86400, rating: 1420, timeClass: 'rapid' }),
      // Earlier rated rapid game (ignored as baseline because r0 is newer before cutoff)
      makeRatedGame({ id: 'r_old', endTime: NOW_SEC - 20 * 86400, rating: 1300, timeClass: 'rapid' }),
      // Different timeClass (blitz) -> must NEVER mix into rapid!
      makeRatedGame({ id: 'b1', endTime: NOW_SEC - 2 * 86400, rating: 1999, timeClass: 'blitz', outcome: 'loss' }),
      // Unrated rapid inside window -> must NEVER count!
      makeRatedGame({ id: 'u1', endTime: NOW_SEC - 2 * 86400, rating: 2200, timeClass: 'rapid', rated: false }),
      // Rated rapid games inside 7-day window
      makeRatedGame({ id: 'r1', endTime: NOW_SEC - 3 * 86400, rating: 1435, timeClass: 'rapid', outcome: 'win' }),
      makeRatedGame({ id: 'r2', endTime: NOW_SEC - 2 * 86400, rating: 1428, timeClass: 'rapid', outcome: 'loss' }),
      makeRatedGame({ id: 'r3', endTime: NOW_SEC - 1 * 86400, rating: 1445, timeClass: 'rapid', outcome: 'draw' }),
    ];

    const weekRapid = computePeriodRatingStats({
      games,
      period: 'week',
      timeClass: 'rapid',
      nowMs: NOW_MS,
    });

    expect(weekRapid.gamesPlayed).toBe(3);
    expect(weekRapid.wins).toBe(1);
    expect(weekRapid.losses).toBe(1);
    expect(weekRapid.draws).toBe(1);
    expect(weekRapid.baselineRating).toBe(1420);
    expect(weekRapid.latestRating).toBe(1445);
    expect(weekRapid.ratingChange).toBe(25);
    expect(weekRapid.points.map((p) => p.rating)).toEqual([1435, 1428, 1445]);

    // 30-day window sees r_old/r0/r1/r2/r3 inside 30 days, with NO prior game before 30d
    const monthRapid = computePeriodRatingStats({
      games,
      period: 'month',
      timeClass: 'rapid',
      nowMs: NOW_MS,
    });
    expect(monthRapid.gamesPlayed).toBe(5);
    expect(monthRapid.baselineRating).toBeNull();
    expect(monthRapid.ratingChange).toBeNull();

    // Blitz shows only b1 inside 7-day window
    const weekBlitz = computePeriodRatingStats({
      games,
      period: 'week',
      timeClass: 'blitz',
      nowMs: NOW_MS,
    });
    expect(weekBlitz.gamesPlayed).toBe(1);
    expect(weekBlitz.losses).toBe(1);
    expect(weekBlitz.ratingChange).toBeNull();
  });

  it('computes single-game rating delta within same rated status and time class', () => {
    const r0 = makeRatedGame({ id: 'g1', endTime: 1000, rating: 1500, timeClass: 'blitz' });
    const bInterleaved = makeRatedGame({ id: 'b1', endTime: 1500, rating: 1200, timeClass: 'bullet' });
    const r1 = makeRatedGame({ id: 'g2', endTime: 2000, rating: 1512, timeClass: 'blitz' });

    expect(computeGameRatingChange(r1, [r0, bInterleaved, r1])).toBe(12);
    expect(computeGameRatingChange(r0, [r0, bInterleaved, r1])).toBeNull();
    expect(pickDefaultRatingTimeClass([r0, r1])).toBe('blitz');
  });
});
