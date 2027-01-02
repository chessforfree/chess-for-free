import type { ChessGameSummary } from './games';

export type RatingPeriod = 'week' | 'month';
export type RatingTimeClass = 'rapid' | 'blitz' | 'bullet' | 'daily';

export interface RatingChartPoint {
  readonly gameId: string;
  readonly endTime: number;
  readonly rating: number;
  readonly opponent: string;
  readonly outcome: ChessGameSummary['outcome'];
}

export interface PeriodRatingStats {
  readonly period: RatingPeriod;
  readonly timeClass: RatingTimeClass;
  readonly gamesPlayed: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  readonly latestRating: number | null;
  readonly baselineRating: number | null;
  readonly ratingChange: number | null;
  readonly points: readonly RatingChartPoint[];
}

export const RATING_TIME_CLASSES: readonly RatingTimeClass[] = [
  'rapid',
  'blitz',
  'bullet',
  'daily',
];

/**
 * Computes rating change for a single game compared with the player's latest
 * earlier game of the same time control and rated status.
 */
export function computeGameRatingChange(
  targetGame: ChessGameSummary,
  allGames: readonly ChessGameSummary[],
): number | null {
  let prevGame: ChessGameSummary | null = null;
  for (const candidate of allGames) {
    if (
      candidate.id === targetGame.id ||
      candidate.url === targetGame.url ||
      candidate.rated !== targetGame.rated ||
      candidate.timeClass !== targetGame.timeClass ||
      candidate.endTime >= targetGame.endTime
    ) {
      continue;
    }
    if (!prevGame || candidate.endTime > prevGame.endTime) {
      prevGame = candidate;
    }
  }
  if (!prevGame) {
    return null;
  }
  return targetGame.playerRating - prevGame.playerRating;
}

/**
 * Computes rated-only, single-timeClass rating change and chart points
 * over the selected window (Week = 7 days, Month = 30 days), always comparing
 * against the last rated game BEFORE the period cutoff.
 */
export function computePeriodRatingStats(params: {
  readonly games: readonly ChessGameSummary[];
  readonly period: RatingPeriod;
  readonly timeClass: RatingTimeClass;
  readonly nowMs?: number;
}): PeriodRatingStats {
  const { games, period, timeClass } = params;
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const windowDays = period === 'week' ? 7 : 30;
  const cutoffSec = nowSec - windowDays * 86400;

  const matchingRated = games
    .filter((g) => g.rated && g.timeClass === timeClass)
    .sort((a, b) => a.endTime - b.endTime);

  let baselineGame: ChessGameSummary | null = null;
  const inPeriod: ChessGameSummary[] = [];

  for (const game of matchingRated) {
    if (game.endTime < cutoffSec) {
      baselineGame = game;
    } else {
      inPeriod.push(game);
    }
  }

  let wins = 0;
  let losses = 0;
  let draws = 0;
  const points: RatingChartPoint[] = [];

  for (const g of inPeriod) {
    if (g.outcome === 'win') wins += 1;
    else if (g.outcome === 'loss') losses += 1;
    else draws += 1;

    points.push({
      gameId: g.id,
      endTime: g.endTime,
      rating: g.playerRating,
      opponent: g.opponentUsername,
      outcome: g.outcome,
    });
  }

  const latestInPeriod =
    inPeriod.length > 0 ? inPeriod[inPeriod.length - 1]!.playerRating : null;
  const baselineRating = baselineGame ? baselineGame.playerRating : null;
  const latestRating = latestInPeriod ?? baselineRating;

  const ratingChange =
    latestInPeriod !== null && baselineRating !== null
      ? latestInPeriod - baselineRating
      : null;

  return {
    period,
    timeClass,
    gamesPlayed: inPeriod.length,
    wins,
    losses,
    draws,
    latestRating,
    baselineRating,
    ratingChange,
    points,
  };
}

/**
 * Picks the most recently played rated time class (defaulting to 'rapid').
 */
export function pickDefaultRatingTimeClass(
  games: readonly ChessGameSummary[],
): RatingTimeClass {
  let latestRated: ChessGameSummary | null = null;
  for (const g of games) {
    if (!g.rated) continue;
    if (
      g.timeClass !== 'rapid' &&
      g.timeClass !== 'blitz' &&
      g.timeClass !== 'bullet' &&
      g.timeClass !== 'daily'
    ) {
      continue;
    }
    if (!latestRated || g.endTime > latestRated.endTime) {
      latestRated = g;
    }
  }
  return (latestRated?.timeClass as RatingTimeClass | undefined) ?? 'rapid';
}
