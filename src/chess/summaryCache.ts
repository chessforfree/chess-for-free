import {
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
  type PlayerGameAnalysisSummary,
} from './classification';
import type { ChessGameSummary } from './games';

export interface SummaryCacheEntry {
  readonly record: CachedGameAnalysisRecord;
  readonly playerColor: 'white' | 'black';
  readonly summary: PlayerGameAnalysisSummary;
}

export interface ReconcileSummaryResult {
  readonly summariesByUrl: Map<string, PlayerGameAnalysisSummary>;
  readonly cache: Map<string, SummaryCacheEntry>;
  readonly recomputedCount: number;
}

/**
 * Incrementally reconciles per-game player summaries, reusing cached summaries
 * whenever `(record reference, playerColor)` is unchanged so updating one
 * game never reclassifies hundreds of other analysed games.
 */
export function reconcileSummaryCache(
  prevCache: ReadonlyMap<string, SummaryCacheEntry>,
  games: readonly ChessGameSummary[],
  analysesByUrl: ReadonlyMap<string, CachedGameAnalysisRecord>,
  deriveFn: (
    record: CachedGameAnalysisRecord,
    playerColor: 'white' | 'black',
  ) => PlayerGameAnalysisSummary = derivePlayerGameSummary,
): ReconcileSummaryResult {
  const nextCache = new Map<string, SummaryCacheEntry>();
  const summariesByUrl = new Map<string, PlayerGameAnalysisSummary>();
  let recomputedCount = 0;

  for (let i = 0; i < games.length; i += 1) {
    const g = games[i]!;
    const rec = analysesByUrl.get(g.url);
    if (!rec) {
      continue;
    }

    const existing = prevCache.get(g.url);
    if (
      existing &&
      existing.record === rec &&
      existing.playerColor === g.playerColor
    ) {
      nextCache.set(g.url, existing);
      summariesByUrl.set(g.url, existing.summary);
      continue;
    }

    const summary = deriveFn(rec, g.playerColor);
    const entry: SummaryCacheEntry = {
      record: rec,
      playerColor: g.playerColor,
      summary,
    };
    nextCache.set(g.url, entry);
    summariesByUrl.set(g.url, summary);
    recomputedCount += 1;
  }

  return {
    summariesByUrl,
    cache: nextCache,
    recomputedCount,
  };
}
