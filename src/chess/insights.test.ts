import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import {
  ANALYSIS_VERSION,
  buildPliesMetaFromReplay,
  buildSavedGameInsightsMeta,
  classifyPositionPhase,
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
  type PlayerGameAnalysisSummary,
  type StoredPositionEval,
} from './classification';
import type { ChessGameSummary } from './games';
import { computePlayerInsights } from './insights';
import { createOpeningsBook } from './openings';
import { parseGameReplay } from './replay';

function makeSummaryGame(overrides: Partial<ChessGameSummary> = {}): ChessGameSummary {
  return {
    id: overrides.id ?? 'g1',
    url: overrides.url ?? 'https://www.chess.com/game/live/1',
    endTime: overrides.endTime ?? 1700000000,
    timeControl: '600',
    timeClass: 'rapid',
    rated: true,
    playerColor: overrides.playerColor ?? 'white',
    playerUsername: 'Razkkkk',
    playerRating: 1500,
    opponentUsername: 'Opp',
    opponentRating: 1500,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: overrides.outcome ?? 'win',
    resultDetail: 'Won',
  };
}

describe('Phase rules & Insights aggregation from analysed games only', () => {
  it('classifies Opening, Middlegame, and Endgame deterministically per SPEC rules', () => {
    // Full board at ply 1 (material = 62, has queens) -> Opening
    const startReplay = parseGameReplay('1. e4 e5 2. Nf3 Nc6 *');
    expect(classifyPositionPhase(startReplay.plies[0]!.pieces, 1, true)).toBe('opening');
    expect(classifyPositionPhase(startReplay.plies[2]!.pieces, 3, false)).toBe('opening');

    // Past ply 16 with queens still on (material = 40 > 20) -> Middlegame
    expect(classifyPositionPhase(startReplay.plies[0]!.pieces, 17, false)).toBe('middlegame');

    // Even past ply 16, a named Book move counts as Opening
    expect(classifyPositionPhase(startReplay.plies[0]!.pieces, 20, true)).toBe('opening');

    // Queenless with <= 26 non-pawn points (2R+2R+B+N = 26) -> Endgame
    const qLessEndgame = new Chess('r3k2r/8/8/8/8/8/8/R2BKN1R w KQkq - 0 1');
    const qLessReplay = parseGameReplay(`[SetUp "1"]\n[FEN "${qLessEndgame.fen()}"]\n\n1. Be2 *`);
    expect(qLessReplay.error).toBeNull();
    expect(classifyPositionPhase(qLessReplay.plies[0]!.pieces, 18, false)).toBe('endgame');

    // With one Queen + Rook + Bishop (9+5+3 = 17 <= 20) -> Endgame
    const qEndgame = new Chess('4k3/8/8/8/8/8/8/Q3K1BR w - - 0 1');
    const qEndgameReplay = parseGameReplay(`[SetUp "1"]\n[FEN "${qEndgame.fen()}"]\n\n1. Rh8 *`);
    expect(qEndgameReplay.error).toBeNull();
    expect(classifyPositionPhase(qEndgameReplay.plies[0]!.pieces, 12, false)).toBe('endgame');
  });

  it('builds insightsMeta without PGN reload at Insights time and ignores incomplete games', () => {
    const pgn1 = '[White "Razkkkk"]\n[Black "Opp1"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 1-0';
    const replay1 = parseGameReplay(pgn1);
    const e4After = replay1.plies[1]!.fen;
    const e5After = replay1.plies[2]!.fen;
    const book = createOpeningsBook({
      [e4After]: "B00|King's Pawn Opening",
      [e5After]: "C20|King's Pawn Game",
    });

    const positions: Record<number, StoredPositionEval> = {};
    for (let p = 0; p <= replay1.totalPlies; p += 1) {
      positions[p] = {
        ply: p,
        depth: 12,
        // Make ply 3 (White 2. Qh5) a blunder relative to best move 2. Nf3
        score: { type: 'cp', value: p >= 3 ? -600 : 20 },
        bestMoveUci: p === 2 ? 'g1f3' : (replay1.plies[p + 1]?.uci ?? null),
        topMoves: [],
        timedOut: false,
        terminalOutcome: null,
      };
    }

    const baseRec1: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/1',
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: replay1.totalPlies,
      isStandardStart: true,
      positions,
      pliesMeta: buildPliesMetaFromReplay(replay1, book),
      activeElapsedMs: 1200,
      isComplete: true,
      completedAt: 1700000100,
      updatedAt: 1700000100,
    };
    const rec1: CachedGameAnalysisRecord = {
      ...baseRec1,
      insightsMeta: buildSavedGameInsightsMeta(replay1, baseRec1, book),
    };

    const g1 = makeSummaryGame({
      id: '1',
      url: rec1.url,
      endTime: 1000,
      playerColor: 'white',
      outcome: 'win',
    });
    // Incomplete game (must NEVER be counted in Insights!)
    const g2 = makeSummaryGame({
      id: '2',
      url: 'https://www.chess.com/game/live/2',
      endTime: 2000,
      playerColor: 'black',
      outcome: 'loss',
    });
    const rec2Incomplete: CachedGameAnalysisRecord = {
      ...rec1,
      url: g2.url,
      isComplete: false,
    };

    const summaries = new Map<string, PlayerGameAnalysisSummary>([
      [g1.url, derivePlayerGameSummary(rec1, 'white')],
      [g2.url, derivePlayerGameSummary(rec2Incomplete, 'black')],
    ]);
    const analyses = new Map<string, CachedGameAnalysisRecord>([
      [g1.url, rec1],
      [g2.url, rec2Incomplete],
    ]);

    const insights = computePlayerInsights([g1, g2], summaries, analyses);

    expect(insights.analysedCount).toBe(1);
    expect(insights.totalGamesCount).toBe(2);
    expect(insights.accuracyTimeline).toHaveLength(1);
    expect(insights.whiteStats.games).toBe(1);
    expect(insights.whiteStats.wins).toBe(1);
    expect(insights.blackStats.games).toBe(0);
    expect(insights.topOpenings).toEqual([
      {
        eco: 'C20',
        name: "King's Pawn Game",
        games: 1,
        wins: 1,
        draws: 0,
        losses: 0,
      },
    ]);
    expect(insights.phaseBreakdown.opening.blunders).toBe(1);
  });
});
