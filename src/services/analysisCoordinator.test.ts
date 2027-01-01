import { describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_VERSION,
  SAVED_LABEL_DEPTH,
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
} from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import {
  GameAnalysisCoordinator,
  upgradeRecordAnalysisVersion,
  type AnalysisCoordinatorStatus,
  type EnginePort,
} from './analysisCoordinator';
import type { AnalyzePositionRequest } from './stockfishEngine';

function makeGame(url: string, endTime: number, opponent = 'Opp'): ChessGameSummary {
  return {
    id: url,
    url,
    endTime,
    timeControl: '180',
    timeClass: 'blitz',
    rated: true,
    playerColor: 'white',
    playerUsername: 'Razkkkk',
    playerRating: 1500,
    opponentUsername: opponent,
    opponentRating: 1500,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: 'win',
    resultDetail: 'Won',
  };
}

class MockCoordinatorEngine implements EnginePort {
  requests: AnalyzePositionRequest[] = [];
  stoppedCount = 0;
  disposed = false;
  autoResponder?: (req: AnalyzePositionRequest, index: number) => void;

  analyzePosition(request: AnalyzePositionRequest): number {
    this.requests.push(request);
    const idx = this.requests.length - 1;
    if (this.autoResponder) {
      queueMicrotask(() => this.autoResponder?.(request, idx));
    }
    return idx + 1;
  }

  stop(): void {
    this.stoppedCount += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

describe('GameAnalysisCoordinator', () => {
  it('saves progress after each position, sends ucinewgame per game, never analyses twice, and skips stalemate/draw engine calls', async () => {
    const stalematePgn = `[Event "Test"]
[White "Razkkkk"]
[Black "Opp"]
[Result "1/2-1/2"]

1. e4 e5 2. Qh5 1/2-1/2
`;
    // Construct real stalemate game (3 plies -> ply 3 is stalemate? Let's use fastest real stalemate PGN or check draw FEN; actually let's use real 10-move Sam Loyd stalemate OR short FEN game!)
    const stalemateFenPgn = `[Event "Test"]
[FEN "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"]
[SetUp "1"]

1. Qg7# 1-0
`;
    const realStalematePgn = `[Event "Test"]
[FEN "7k/5Q2/5K2/8/8/8/8/8 w - - 0 1"]
[SetUp "1"]

1. Qg6 1/2-1/2
`;
    void stalematePgn;
    void stalemateFenPgn;

    const gOld = makeGame('https://www.chess.com/game/live/old', 1000, 'OldOpp');
    const gNew = makeGame('https://www.chess.com/game/live/new', 2000, 'NewOpp');

    let fakeNow = 10000;
    const engine = new MockCoordinatorEngine();
    engine.autoResponder = (req) => {
      fakeNow += 250;
      req.onComplete({
        depth: req.depth,
        lines: [
          {
            multipv: 1,
            depth: req.depth,
            score: { type: 'cp', value: 120 },
            uciMoves: ['f7g6'],
            sanMoves: ['1. Qg6'],
            bestMoveUci: 'f7g6',
            bestMoveFrom: 'f7',
            bestMoveTo: 'g6',
          },
        ],
        bestMoveUci: 'f7g6',
        bestMoveFrom: 'f7',
        bestMoveTo: 'g6',
        isFinal: true,
        timedOut: false,
      });
    };

    const savedSnapshots: CachedGameAnalysisRecord[] = [];
    const store = new Map<string, CachedGameAnalysisRecord>();
    const statuses: AnalysisCoordinatorStatus[] = [];

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => realStalematePgn,
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
        savedSnapshots.push(rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: (s) => statuses.push(s),
      now: () => fakeNow,
    });

    // Only gNew and gOld loaded; newest first means gNew starts first
    coord.setGamesAndAnalyses([gOld, gNew], store);

    await vi.waitFor(() => {
      expect(store.get(gNew.url)?.isComplete).toBe(true);
      expect(store.get(gOld.url)?.isComplete).toBe(true);
    });

    // Only 1 engine call per game! (Ply 0 evaluated by Stockfish; Ply 1 is stalemate -> scored 50 without calling engine)
    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[0]!.newGame).toBe(true);
    expect(engine.requests[0]!.depth).toBe(SAVED_LABEL_DEPTH);
    expect(engine.requests[1]!.newGame).toBe(true);

    const newRec = store.get(gNew.url)!;
    expect(newRec.positions[1]?.terminalOutcome).toBe('draw');
    expect(newRec.activeElapsedMs).toBe(250);

    const summary = derivePlayerGameSummary(newRec, 'white');
    expect(summary.plies[0]?.winPctAfter).toBe(50);

    // Reloading coordinator with same saved store MUST NEVER analyse completed games again
    const countBeforeReload = engine.requests.length;
    const coord2 = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => realStalematePgn,
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: () => undefined,
    });
    coord2.setGamesAndAnalyses([gOld, gNew], store);
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.requests.length).toBe(countBeforeReload);

    expect(savedSnapshots.length).toBeGreaterThanOrEqual(2);
    coord.dispose();
    coord2.dispose();
  });

  it('gives priority 1 to live viewed position, priority 2 to opened game, priority 3 to queue, and resumes mid-game after pause/reload', async () => {
    const twoMovePgn = `[Event "Test"]
[White "Razkkkk"]
[Black "Opp"]

1. e4 e5 2. Nf3 1-0
`;
    const gQueue = makeGame('https://www.chess.com/game/live/q1', 1000, 'QueueOpp');
    const gOpened = makeGame('https://www.chess.com/game/live/open1', 500, 'OpenOpp');

    const engine = new MockCoordinatorEngine();
    const store = new Map<string, CachedGameAnalysisRecord>();
    let fakeNow = 1000;

    // Seed gOpened with ply 0 already saved (as if interrupted before ply 1)
    store.set(gOpened.url, {
      url: gOpened.url,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 3,
      positions: {
        0: {
          ply: 0,
          depth: 12,
          score: { type: 'cp', value: 20 },
          bestMoveUci: 'e2e4',
          topMoves: [{ uci: 'e2e4', score: { type: 'cp', value: 20 } }],
          timedOut: false,
          terminalOutcome: null,
        },
      },
      pliesMeta: {
        1: { ply: 1, mover: 'w', uci: 'e2e4', san: 'e4', legalMovesBefore: 20, isRealSacrifice: false },
        2: { ply: 2, mover: 'b', uci: 'e7e5', san: 'e5', legalMovesBefore: 20, isRealSacrifice: false },
        3: { ply: 3, mover: 'w', uci: 'g1f3', san: 'Nf3', legalMovesBefore: 29, isRealSacrifice: false },
      },
      activeElapsedMs: 300,
      isComplete: false,
      updatedAt: 1000,
    });

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => twoMovePgn,
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: () => undefined,
      now: () => fakeNow,
    });

    // Respond manually to test preemption cleanly
    coord.setGamesAndAnalyses([gQueue, gOpened], store);
    coord.setContext({
      isAnalyseActive: true,
      openedGame: gOpened,
      openedGamePgn: twoMovePgn,
      isTabHidden: false,
      queuePaused: false,
    });

    // Should pick Priority 2 (openedGame gOpened, resuming from ply 1 — skipping saved ply 0!)
    await vi.waitFor(() => {
      expect(engine.requests).toHaveLength(1);
    });
    expect(engine.requests[0]!.positionCommand).toBe('position startpos moves e2e4');
    expect(engine.requests[0]!.newGame).toBe(true);

    // Before Priority 2 finishes ply 1, user requests Priority 1 live position at depth 18!
    const liveCompleted = vi.fn();
    coord.requestLivePosition({
      gameUrl: gOpened.url,
      positionCommand: 'position startpos moves e2e4 e7e5',
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: liveCompleted,
      onError: vi.fn(),
    });

    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[1]!.depth).toBe(18);
    expect(coord.getStatus().mode).toBe('live');

    // Time jumps while paused/live; live completes at depth 18
    fakeNow += 5000;
    engine.requests[1]!.onComplete({
      depth: 18,
      lines: [
        {
          multipv: 1,
          depth: 18,
          score: { type: 'cp', value: 35 },
          uciMoves: ['g1f3'],
          sanMoves: ['2. Nf3'],
          bestMoveUci: 'g1f3',
          bestMoveFrom: 'g1',
          bestMoveTo: 'f3',
        },
      ],
      bestMoveUci: 'g1f3',
      bestMoveFrom: 'g1',
      bestMoveTo: 'f3',
      isFinal: true,
      timedOut: false,
    });
    expect(liveCompleted).toHaveBeenCalledTimes(1);

    // Now Priority 2 resumes automatically on gOpened at depth 12 (never writing depth 18 into store!)
    await vi.waitFor(() => {
      expect(engine.requests).toHaveLength(3);
    });
    expect(engine.requests[2]!.depth).toBe(12);
    expect(engine.requests[2]!.positionCommand).toBe('position startpos moves e2e4');

    // Finish remaining 3 plies of gOpened; mark one as timedOut to verify no label is saved for timed-out search
    for (let i = 2; i <= 4; i += 1) {
      await vi.waitFor(() => expect(engine.requests.length).toBeGreaterThanOrEqual(i + 1));
      const req = engine.requests[i]!;
      fakeNow += 100;
      const timedOut = i === 3; // simulate 25s timeout on ply 2
      req.onComplete({
        depth: timedOut ? 8 : 12,
        lines: [
          {
            multipv: 1,
            depth: timedOut ? 8 : 12,
            score: { type: 'cp', value: 40 },
            uciMoves: ['g1f3'],
            sanMoves: ['2. Nf3'],
            bestMoveUci: 'g1f3',
            bestMoveFrom: 'g1',
            bestMoveTo: 'f3',
          },
        ],
        bestMoveUci: 'g1f3',
        bestMoveFrom: 'g1',
        bestMoveTo: 'f3',
        isFinal: true,
        timedOut,
      });
    }

    await vi.waitFor(() => {
      expect(store.get(gOpened.url)?.isComplete).toBe(true);
    });

    const openedRecord = store.get(gOpened.url)!;
    // Prior 300ms + 3 * 100ms = 600ms (excludes the 5000ms spent in Priority 1!)
    expect(openedRecord.activeElapsedMs).toBe(600);
    expect(openedRecord.depth).toBe(12);
    // Moves touching timedOut ply 2 must have null classification
    const openedSummary = derivePlayerGameSummary(openedRecord, 'white');
    expect(openedSummary.plies[1]?.classification).toBeNull();
    expect(openedSummary.plies[2]?.classification).toBeNull();
    expect(openedSummary.plies[0]?.classification).not.toBeNull();

    // Priority 3 (queue) stayed paused while in Analyse; leaving Analyse starts gQueue!
    expect(store.get(gQueue.url)).toBeUndefined();
    coord.setContext({
      isAnalyseActive: false,
      openedGame: gOpened,
      openedGamePgn: twoMovePgn,
      isTabHidden: false,
      queuePaused: false,
    });

    await vi.waitFor(() => {
      expect(engine.requests.length).toBeGreaterThanOrEqual(6);
    });
    expect(engine.requests[5]!.newGame).toBe(true);

    // Also test upgradeRecordAnalysisVersion recalculates stale version without re-running engine
    const stale = { ...openedRecord, analysisVersion: 0 };
    const upgraded = upgradeRecordAnalysisVersion(stale, 99999);
    expect(upgraded.upgraded).toBe(true);
    expect(upgraded.record.analysisVersion).toBe(ANALYSIS_VERSION);

    coord.dispose();
  });
});
