import {
  computeAllTimeEstimatedAccuracy,
  createEmptyPhaseCounts,
  type CachedGameAnalysisRecord,
  type GamePhase,
  type PhaseErrorCounts,
  type PlayerGameAnalysisSummary,
} from './classification';
import type { ChessGameSummary } from './games';

export interface AccuracyTimelinePoint {
  readonly gameId: string;
  readonly endTime: number;
  readonly accuracy: number;
  readonly outcome: ChessGameSummary['outcome'];
  readonly color: 'white' | 'black';
  readonly opponent: string;
}

export interface ColorInsightStats {
  readonly color: 'white' | 'black';
  readonly games: number;
  readonly wins: number;
  readonly draws: number;
  readonly losses: number;
  readonly winRate: number | null;
  readonly averageAccuracy: number | null;
}

export interface OpeningInsightItem {
  readonly eco: string;
  readonly name: string;
  readonly games: number;
  readonly wins: number;
  readonly draws: number;
  readonly losses: number;
}

export interface PhaseInsightStats extends PhaseErrorCounts {
  readonly phase: GamePhase;
  readonly blunderRatePer100Moves: number | null;
  readonly mistakeRatePer100Moves: number | null;
}

export interface PlayerInsightsData {
  readonly analysedCount: number;
  readonly totalGamesCount: number;
  readonly overallAccuracy: number | null;
  readonly accuracyTimeline: readonly AccuracyTimelinePoint[];
  readonly whiteStats: ColorInsightStats;
  readonly blackStats: ColorInsightStats;
  readonly topOpenings: readonly OpeningInsightItem[];
  readonly phaseBreakdown: Readonly<Record<GamePhase, PhaseInsightStats>>;
}

function buildColorStats(
  color: 'white' | 'black',
  entries: ReadonlyArray<{
    readonly game: ChessGameSummary;
    readonly summary: PlayerGameAnalysisSummary;
  }>,
): ColorInsightStats {
  let wins = 0;
  let draws = 0;
  let losses = 0;
  const accuracies: number[] = [];

  for (const { game, summary } of entries) {
    if (game.outcome === 'win') wins += 1;
    else if (game.outcome === 'draw') draws += 1;
    else if (game.outcome === 'loss') losses += 1;

    if (summary.estimatedAccuracy !== null) {
      accuracies.push(summary.estimatedAccuracy);
    }
  }

  const total = entries.length;
  return {
    color,
    games: total,
    wins,
    draws,
    losses,
    winRate: total > 0 ? Math.round((wins / total) * 100) : null,
    averageAccuracy: computeAllTimeEstimatedAccuracy(accuracies),
  };
}

function toPhaseInsightStats(
  phase: GamePhase,
  counts: PhaseErrorCounts,
): PhaseInsightStats {
  return {
    phase,
    moves: counts.moves,
    blunders: counts.blunders,
    mistakes: counts.mistakes,
    blunderRatePer100Moves:
      counts.moves > 0 ? (counts.blunders / counts.moves) * 100 : null,
    mistakeRatePer100Moves:
      counts.moves > 0 ? (counts.mistakes / counts.moves) * 100 : null,
  };
}

/**
 * Computes all Insights charts & tables strictly from completed analysed games
 * (`summary.isComplete === true`) and stored `insightsMeta` without loading any PGN.
 */
export function computePlayerInsights(
  games: readonly ChessGameSummary[],
  summariesByUrl: ReadonlyMap<string, PlayerGameAnalysisSummary>,
  analysesByUrl: ReadonlyMap<string, CachedGameAnalysisRecord>,
): PlayerInsightsData {
  const analysedEntries: Array<{
    readonly game: ChessGameSummary;
    readonly summary: PlayerGameAnalysisSummary;
    readonly record: CachedGameAnalysisRecord;
  }> = [];

  for (const game of games) {
    const summary = summariesByUrl.get(game.url);
    const record = analysesByUrl.get(game.url);
    if (!summary?.isComplete || !record?.isComplete) {
      continue;
    }
    analysedEntries.push({ game, summary, record });
  }

  const chronological = [...analysedEntries].sort(
    (a, b) => a.game.endTime - b.game.endTime,
  );

  const accuracyTimeline: AccuracyTimelinePoint[] = [];
  const allAccuracies: number[] = [];
  const whiteEntries: typeof analysedEntries = [];
  const blackEntries: typeof analysedEntries = [];
  const openingMap = new Map<
    string,
    { eco: string; name: string; games: number; wins: number; draws: number; losses: number }
  >();
  const phaseTotals = createEmptyPhaseCounts();

  for (const entry of chronological) {
    const { game, summary, record } = entry;
    if (summary.estimatedAccuracy !== null) {
      allAccuracies.push(summary.estimatedAccuracy);
      accuracyTimeline.push({
        gameId: game.id,
        endTime: game.endTime,
        accuracy: summary.estimatedAccuracy,
        outcome: game.outcome,
        color: game.playerColor,
        opponent: game.opponentUsername,
      });
    }

    if (game.playerColor === 'white') {
      whiteEntries.push(entry);
    } else {
      blackEntries.push(entry);
    }

    const meta = record.insightsMeta;
    if (meta?.opening) {
      const key = `${meta.opening.eco}|${meta.opening.name}`;
      const existing = openingMap.get(key) ?? {
        eco: meta.opening.eco,
        name: meta.opening.name,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
      };
      existing.games += 1;
      if (game.outcome === 'win') existing.wins += 1;
      else if (game.outcome === 'draw') existing.draws += 1;
      else if (game.outcome === 'loss') existing.losses += 1;
      openingMap.set(key, existing);
    }

    if (meta) {
      const playerPhases =
        game.playerColor === 'white' ? meta.whitePhases : meta.blackPhases;
      for (const phase of ['opening', 'middlegame', 'endgame'] as const) {
        const src = playerPhases[phase];
        if (!src) continue;
        phaseTotals[phase].moves += src.moves;
        phaseTotals[phase].blunders += src.blunders;
        phaseTotals[phase].mistakes += src.mistakes;
      }
    }
  }

  const topOpenings = Array.from(openingMap.values())
    .sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name))
    .slice(0, 8);

  return {
    analysedCount: analysedEntries.length,
    totalGamesCount: games.length,
    overallAccuracy: computeAllTimeEstimatedAccuracy(allAccuracies),
    accuracyTimeline,
    whiteStats: buildColorStats('white', whiteEntries),
    blackStats: buildColorStats('black', blackEntries),
    topOpenings,
    phaseBreakdown: {
      opening: toPhaseInsightStats('opening', phaseTotals.opening),
      middlegame: toPhaseInsightStats('middlegame', phaseTotals.middlegame),
      endgame: toPhaseInsightStats('endgame', phaseTotals.endgame),
    },
  };
}
