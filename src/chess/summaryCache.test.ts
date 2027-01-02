import { describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_VERSION,
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
} from './classification';
import type { ChessGameSummary } from './games';
import { reconcileSummaryCache, type SummaryCacheEntry } from './summaryCache';

function makeGame(id: string, playerColor: 'white' | 'black' = 'white'): ChessGameSummary {
  return {
    id,
    url: `https://www.chess.com/game/live/${id}`,
    endTime: 1700000000,
    timeControl: '600',
    timeClass: 'rapid',
    rated: true,
    playerColor,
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
  };
}

function makeRecord(url: string, scoreVal = 20): CachedGameAnalysisRecord {
  return {
    url,
    analysisVersion: ANALYSIS_VERSION,
    depth: 12,
    totalPlies: 2,
    isStandardStart: true,
    positions: {
      0: { ply: 0, depth: 12, score: { type: 'cp', value: scoreVal }, bestMoveUci: 'e2e4', topMoves: [], timedOut: false, terminalOutcome: null },
      1: { ply: 1, depth: 12, score: { type: 'cp', value: scoreVal }, bestMoveUci: 'e7e5', topMoves: [], timedOut: false, terminalOutcome: null },
      2: { ply: 2, depth: 12, score: { type: 'cp', value: scoreVal }, bestMoveUci: null, topMoves: [], timedOut: false, terminalOutcome: null },
    },
    pliesMeta: {
      1: { ply: 1, mover: 'w', uci: 'e2e4', san: 'e4', legalMovesBefore: 20, isRealSacrifice: false, isBookPosition: false },
      2: { ply: 2, mover: 'b', uci: 'e7e5', san: 'e5', legalMovesBefore: 20, isRealSacrifice: false, isBookPosition: false },
    },
    activeElapsedMs: 100,
    isComplete: true,
    completedAt: 1000,
    updatedAt: 1000,
  };
}

describe('reconcileSummaryCache', () => {
  it('only recalculates the single changed game across 300 analysed games', () => {
    const games: ChessGameSummary[] = [];
    const analyses = new Map<string, CachedGameAnalysisRecord>();
    for (let i = 0; i < 300; i += 1) {
      const g = makeGame(`g_${i}`, i % 2 === 0 ? 'white' : 'black');
      games.push(g);
      analyses.set(g.url, makeRecord(g.url, 20));
    }

    const deriveSpy = vi.fn(derivePlayerGameSummary);
    const first = reconcileSummaryCache(
      new Map<string, SummaryCacheEntry>(),
      games,
      analyses,
      deriveSpy,
    );
    expect(first.recomputedCount).toBe(300);
    expect(deriveSpy).toHaveBeenCalledTimes(300);

    // Update ONE record only -> only 1 game is reclassified!
    deriveSpy.mockClear();
    const updatedAnalyses = new Map(analyses);
    const changedUrl = games[42]!.url;
    updatedAnalyses.set(changedUrl, makeRecord(changedUrl, 50));

    const second = reconcileSummaryCache(first.cache, games, updatedAnalyses, deriveSpy);
    expect(second.recomputedCount).toBe(1);
    expect(deriveSpy).toHaveBeenCalledTimes(1);
    expect(second.summariesByUrl.get(games[0]!.url)).toBe(first.summariesByUrl.get(games[0]!.url));
    expect(second.summariesByUrl.get(changedUrl)).not.toBe(first.summariesByUrl.get(changedUrl));

    // Also recalculates if playerColor switches for an account viewing the same cached game record
    deriveSpy.mockClear();
    const flippedGames = games.map((g, idx) =>
      idx === 10 ? { ...g, playerColor: (g.playerColor === 'white' ? 'black' : 'white') as 'white' | 'black' } : g,
    );
    const third = reconcileSummaryCache(second.cache, flippedGames, updatedAnalyses, deriveSpy);
    expect(third.recomputedCount).toBe(1);
    expect(deriveSpy).toHaveBeenCalledTimes(1);
  });
});
