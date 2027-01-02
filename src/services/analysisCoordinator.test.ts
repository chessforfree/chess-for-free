import { describe, expect, it, vi } from 'vitest';
import {
  ANALYSIS_VERSION,
  SAVED_LABEL_DEPTH,
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
} from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import { createOpeningsBook } from '../chess/openings';
import {
  GameAnalysisCoordinator,
  recalculateStaleAnalysisRecords,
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
    const realStalematePgn = `[Event "Test"]
[FEN "7k/5Q2/5K2/8/8/8/8/8 w - - 0 1"]
[SetUp "1"]

1. Qg6 1/2-1/2
`;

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
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
        savedSnapshots.push(rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: (s) => statuses.push(s),
      now: () => fakeNow,
    });

    coord.setGamesAndAnalyses([gOld, gNew], store);

    await vi.waitFor(() => {
      expect(store.get(gNew.url)?.isComplete).toBe(true);
      expect(store.get(gOld.url)?.isComplete).toBe(true);
    });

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
      loadOpenings: async () => createOpeningsBook({}),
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

    store.set(gOpened.url, {
      url: gOpened.url,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 3,
      isStandardStart: true,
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
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: () => undefined,
      now: () => fakeNow,
    });

    coord.setGamesAndAnalyses([gQueue, gOpened], store);
    coord.setContext({
      isAnalyseActive: true,
      openedGame: gOpened,
      openedGamePgn: twoMovePgn,
      isTabHidden: false,
      queuePaused: false,
    });

    await vi.waitFor(() => {
      expect(engine.requests).toHaveLength(1);
    });
    expect(engine.requests[0]!.positionCommand).toBe('position startpos moves e2e4');
    expect(engine.requests[0]!.newGame).toBe(true);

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

    await vi.waitFor(() => {
      expect(engine.requests).toHaveLength(3);
    });
    expect(engine.requests[2]!.depth).toBe(12);
    expect(engine.requests[2]!.positionCommand).toBe('position startpos moves e2e4');

    for (let i = 2; i <= 4; i += 1) {
      await vi.waitFor(() => expect(engine.requests.length).toBeGreaterThanOrEqual(i + 1));
      const req = engine.requests[i]!;
      fakeNow += 100;
      const timedOut = i === 3;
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
    expect(openedRecord.activeElapsedMs).toBe(600);
    expect(openedRecord.depth).toBe(12);

    const openedSummary = derivePlayerGameSummary(openedRecord, 'white');
    expect(openedSummary.plies[1]?.classification).toBeNull();
    expect(openedSummary.plies[2]?.classification).toBeNull();
    expect(openedSummary.plies[0]?.classification).not.toBeNull();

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

    coord.dispose();
  });

  it('skips unloadable PGN, unparseable PGN, and engine errors with a short notice, never marks them analysed, and continues to the next game', async () => {
    const gMissing = makeGame('https://www.chess.com/game/live/missing', 4000, 'MissingPgn');
    const gBroken = makeGame('https://www.chess.com/game/live/broken', 3000, 'BrokenPgn');
    const gErr = makeGame('https://www.chess.com/game/live/engerr', 2000, 'EngineFail');
    const gGood = makeGame('https://www.chess.com/game/live/good', 1000, 'GoodOpp');

    const stalematePgn = `[Event "Test"]
[FEN "7k/5Q2/5K2/8/8/8/8/8 w - - 0 1"]
[SetUp "1"]

1. Qg6 1/2-1/2
`;

    const engine = new MockCoordinatorEngine();
    engine.autoResponder = (req) => {
      if (req.positionCommand.includes('moves')) {
        // Trigger engine error on ply 1 of gErr? No, gErr has 2 plies (`1. e4`), fail on ply 0 for gErr
        req.onError('Engine error');
        return;
      }
      if (req.fen.startsWith('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP')) {
        // Standard startpos -> gErr
        req.onError('Engine crash on startpos');
        return;
      }
      req.onComplete({
        depth: 12,
        lines: [
          {
            multipv: 1,
            depth: 12,
            score: { type: 'cp', value: 80 },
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

    const store = new Map<string, CachedGameAnalysisRecord>();
    const notices: string[] = [];

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async (game) => {
        if (game.url === gMissing.url) return null;
        if (game.url === gBroken.url) return '1. invalidmove99';
        if (game.url === gErr.url) return '1. e4 e5 1-0';
        return stalematePgn;
      },
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async (rec) => {
        store.set(rec.url, rec);
      },
      onRecordUpdated: () => undefined,
      onStatusChanged: (s) => {
        if (s.notice) notices.push(s.notice);
      },
    });

    coord.setGamesAndAnalyses([gGood, gErr, gBroken, gMissing], store);

    await vi.waitFor(() => {
      expect(store.get(gGood.url)?.isComplete).toBe(true);
    });

    // Missing, Broken, and Errored games were NEVER marked analysed/complete, each raised a notice, and gGood still ran!
    expect(store.get(gMissing.url)).toBeUndefined();
    expect(store.get(gBroken.url)).toBeUndefined();
    expect(store.get(gErr.url)?.isComplete).not.toBe(true);
    expect(notices.length).toBeGreaterThanOrEqual(3);
    coord.dispose();
  });

  it('recalculates sacrifice and Book flags on stale records without re-running Stockfish, and deletes stale records missing their PGN', async () => {
    const book = createOpeningsBook({
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -': 'B00|King\'s Pawn Game',
    });

    const staleWithPgn: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/stale-pgn',
      analysisVersion: 1,
      depth: 12,
      totalPlies: 1,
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
        1: {
          ply: 1,
          depth: 12,
          score: { type: 'cp', value: 20 },
          bestMoveUci: 'e7e5',
          topMoves: [{ uci: 'e7e5', score: { type: 'cp', value: 20 } }],
          timedOut: false,
          terminalOutcome: null,
        },
      },
      pliesMeta: {
        // Pretend v1 had wrong sacrifice/no book flags
        1: {
          ply: 1,
          mover: 'w',
          uci: 'e2e4',
          san: 'e4',
          legalMovesBefore: 20,
          isRealSacrifice: true,
          isBookPosition: false,
        },
      },
      activeElapsedMs: 500,
      isComplete: true,
      updatedAt: 1000,
    };

    const staleMissingPgn: CachedGameAnalysisRecord = {
      ...staleWithPgn,
      url: 'https://www.chess.com/game/live/stale-missing-pgn',
    };

    const saved = vi.fn(async () => undefined);
    const deleted = vi.fn(async () => undefined);

    const hydrated = await recalculateStaleAnalysisRecords({
      records: [staleWithPgn, staleMissingPgn],
      loadPgn: async (url) =>
        url === staleWithPgn.url ? '1. e4 *' : null,
      loadOpenings: async () => book,
      saveAnalysis: saved,
      deleteAnalysis: deleted,
      nowMs: 5000,
    });

    // Stale with PGN upgraded in-place cleanly without running Stockfish
    const upgraded = hydrated.get(staleWithPgn.url)!;
    expect(upgraded.analysisVersion).toBe(ANALYSIS_VERSION);
    expect(upgraded.positions).toEqual(staleWithPgn.positions);
    expect(upgraded.pliesMeta[1]?.isRealSacrifice).toBe(false);
    expect(upgraded.pliesMeta[1]?.isBookPosition).toBe(true);
    expect(saved).toHaveBeenCalledTimes(1);

    // Derive labels on upgraded record -> Book!
    const summary = derivePlayerGameSummary(upgraded, 'white');
    expect(summary.plies[0]?.classification).toBe('book');

    // Stale without PGN was deleted so it will be analysed again later
    expect(hydrated.has(staleMissingPgn.url)).toBe(false);
    expect(deleted).toHaveBeenCalledWith(staleMissingPgn.url);
  });

  it('gives Priority 1 live What-if requests priority over the background queue without mutating saved analyses', async () => {
    const gSaved = makeGame('https://www.chess.com/game/live/saved', 2000, 'SavedOpp');
    const gQueued = makeGame('https://www.chess.com/game/live/queued', 1000, 'QueuedOpp');

    const engine = new MockCoordinatorEngine();
    const saveAnalysis = vi.fn(async () => undefined);
    const onRecordUpdated = vi.fn();

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => '1. e4 e5 *',
      loadOpenings: async () => null,
      saveAnalysis,
      onRecordUpdated,
      onStatusChanged: () => undefined,
      positionMovetimeMs: 25000,
    });

    const existingRecord: CachedGameAnalysisRecord = {
      url: gSaved.url,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 2,
      isStandardStart: true,
      positions: {},
      pliesMeta: {},
      activeElapsedMs: 200,
      isComplete: true,
      updatedAt: 100,
    };

    coord.setGamesAndAnalyses([gSaved, gQueued], new Map([[gSaved.url, existingRecord]]));
    coord.setContext({
      isAnalyseActive: false,
      openedGame: null,
      openedGamePgn: null,
      isTabHidden: false,
      queuePaused: false,
    });

    // Background queue starts on gQueued
    await vi.waitFor(() => expect(engine.requests).toHaveLength(1));
    expect(coord.getStatus().mode).toBe('queue');

    // Now Priority 1 live What-if request fires -> must cancel queue & stay isolated from saveAnalysis
    const saveCallsBefore = saveAnalysis.mock.calls.length;
    const updateCallsBefore = onRecordUpdated.mock.calls.length;
    const onLiveComplete = vi.fn();

    coord.requestLivePosition({
      gameUrl: `${gSaved.url}#what-if`,
      positionCommand: 'position startpos moves e2e4 c7c5',
      fen: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
      turn: 'w',
      depth: 12,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: onLiveComplete,
      onError: vi.fn(),
    });

    expect(coord.getStatus().mode).toBe('live');
    // Stale completion from preempted background queue request must NOT save or update records
    engine.requests[0]!.onComplete({
      depth: 12,
      lines: [],
      bestMoveUci: null,
      bestMoveFrom: null,
      bestMoveTo: null,
      isFinal: true,
    });
    expect(saveAnalysis.mock.calls.length).toBe(saveCallsBefore);
    expect(onRecordUpdated.mock.calls.length).toBe(updateCallsBefore);
    expect(engine.requests).toHaveLength(2);
    expect(engine.requests[1]!.positionCommand).toBe('position startpos moves e2e4 c7c5');

    engine.requests[1]!.onComplete({
      depth: 12,
      lines: [
        {
          multipv: 1,
          depth: 12,
          score: { type: 'cp', value: 30 },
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

    expect(onLiveComplete).toHaveBeenCalledTimes(1);
    expect(saveAnalysis.mock.calls.length).toBe(saveCallsBefore);
    expect(onRecordUpdated.mock.calls.length).toBe(updateCallsBefore);

    coord.dispose();
  });

  it('backfills opening and phase counts on older cached records without re-running Stockfish and stops cleanly on Clear saved data', async () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 *';
    const staleRec: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/old-v2',
      analysisVersion: 2,
      depth: 12,
      totalPlies: 4,
      isStandardStart: true,
      positions: {
        0: { ply: 0, depth: 12, score: { type: 'cp', value: 20 }, bestMoveUci: 'e2e4', topMoves: [], timedOut: false, terminalOutcome: null },
        1: { ply: 1, depth: 12, score: { type: 'cp', value: 15 }, bestMoveUci: 'e7e5', topMoves: [], timedOut: false, terminalOutcome: null },
        2: { ply: 2, depth: 12, score: { type: 'cp', value: 25 }, bestMoveUci: 'g1f3', topMoves: [], timedOut: false, terminalOutcome: null },
        3: { ply: 3, depth: 12, score: { type: 'cp', value: 20 }, bestMoveUci: 'b8c6', topMoves: [], timedOut: false, terminalOutcome: null },
        4: { ply: 4, depth: 12, score: { type: 'cp', value: 30 }, bestMoveUci: null, topMoves: [], timedOut: false, terminalOutcome: null },
      },
      pliesMeta: {},
      activeElapsedMs: 500,
      isComplete: true,
      completedAt: 1000,
      updatedAt: 1000,
    };

    const e4Fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    const book = createOpeningsBook({ [e4Fen]: "B00|King's Pawn" });
    const upgradedMap = await recalculateStaleAnalysisRecords({
      records: [staleRec],
      loadPgn: async () => pgn,
      loadOpenings: async () => book,
      saveAnalysis: async () => undefined,
      deleteAnalysis: async () => undefined,
      nowMs: 2000,
    });

    const upgraded = upgradedMap.get(staleRec.url)!;
    expect(upgraded.analysisVersion).toBe(ANALYSIS_VERSION);
    expect(upgraded.insightsMeta?.opening).toEqual({ eco: 'B00', name: "King's Pawn" });
    expect(upgraded.insightsMeta?.whitePhases.opening.moves).toBe(2);
    expect(upgraded.insightsMeta?.blackPhases.opening.moves).toBe(2);

    // Stop & clear test: clearing while engine is mid-search prevents any subsequent writeback
    const engine = new MockCoordinatorEngine();
    const saveAnalysis = vi.fn(async () => undefined);
    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => pgn,
      loadOpenings: async () => book,
      saveAnalysis,
      onRecordUpdated: () => undefined,
      onStatusChanged: () => undefined,
    });

    const g1 = makeGame('https://www.chess.com/game/live/c1', 1000);
    coord.setGamesAndAnalyses([g1], new Map());
    await vi.waitFor(() => expect(engine.requests).toHaveLength(1));

    await coord.stopAndClearAll();
    const savesAfterClear = saveAnalysis.mock.calls.length;
    expect(engine.stoppedCount).toBeGreaterThanOrEqual(1);

    // Simulate late engine completion firing after stopAndClearAll
    engine.requests[0]!.onComplete({
      depth: 12,
      lines: [],
      bestMoveUci: null,
      bestMoveFrom: null,
      bestMoveTo: null,
      isFinal: true,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(saveAnalysis.mock.calls.length).toBe(savesAfterClear);

    coord.dispose();
  });

  it('saves partial queued games to IDB without calling onRecordUpdated until complete, while opened_game updates live', async () => {
    const pgn = '1. e4 e5 2. Nf3 *'; // 4 positions: ply 0, 1, 2, 3
    const gQueue = makeGame('https://www.chess.com/game/live/q1', 1000, 'QueueOpp');
    const gOpened = makeGame('https://www.chess.com/game/live/o1', 2000, 'OpenOpp');

    const engine = new MockCoordinatorEngine();
    engine.autoResponder = (req) => {
      req.onComplete({
        depth: req.depth,
        lines: [],
        bestMoveUci: null,
        bestMoveFrom: null,
        bestMoveTo: null,
        isFinal: true,
        timedOut: false,
      });
    };

    const savedUrls: Array<{ url: string; isComplete: boolean }> = [];
    const uiUpdated: Array<{ url: string; isComplete: boolean }> = [];

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => pgn,
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async (rec) => {
        savedUrls.push({ url: rec.url, isComplete: rec.isComplete });
      },
      onRecordUpdated: (rec) => {
        uiUpdated.push({ url: rec.url, isComplete: rec.isComplete });
      },
      onStatusChanged: () => undefined,
    });

    // 1. Run as background queue -> 4 saves to IDB, ONLY 1 onRecordUpdated (when isComplete === true)
    coord.setGamesAndAnalyses([gQueue], new Map());
    await vi.waitFor(() => {
      expect(uiUpdated.some((u) => u.url === gQueue.url && u.isComplete)).toBe(true);
    });
    const queueSaves = savedUrls.filter((s) => s.url === gQueue.url);
    const queueUiUpdates = uiUpdated.filter((u) => u.url === gQueue.url);
    expect(queueSaves).toHaveLength(4);
    expect(queueUiUpdates).toHaveLength(1);
    expect(queueUiUpdates[0]?.isComplete).toBe(true);

    // 2. Run as opened_game -> updates UI live on every ply (4 updates)
    coord.setGamesAndAnalyses([gQueue, gOpened], new Map([[gQueue.url, {
      url: gQueue.url,
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 3,
      isStandardStart: true,
      positions: {},
      pliesMeta: {},
      activeElapsedMs: 1,
      isComplete: true,
      updatedAt: 1,
    }]]));
    coord.setContext({
      isAnalyseActive: true,
      openedGame: gOpened,
      openedGamePgn: pgn,
      isTabHidden: false,
      queuePaused: false,
    });
    await vi.waitFor(() => {
      expect(uiUpdated.filter((u) => u.url === gOpened.url && u.isComplete)).toHaveLength(1);
    });
    expect(uiUpdated.filter((u) => u.url === gOpened.url)).toHaveLength(4);

    coord.dispose();
  });

  it('throttles status progress updates to at most twice per second (500ms) and notifies subscribers', async () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 *'; // 6 positions
    const g = makeGame('https://www.chess.com/game/live/throttle', 1000, 'ThrottleOpp');

    let fakeNow = 1000;
    const engine = new MockCoordinatorEngine();
    engine.autoResponder = (req) => {
      // Advance clock by only 100ms per position -> plies 1,2,3,4 fall within 500ms window
      fakeNow += 100;
      req.onComplete({
        depth: req.depth,
        lines: [],
        bestMoveUci: null,
        bestMoveFrom: null,
        bestMoveTo: null,
        isFinal: true,
        timedOut: false,
      });
    };

    const statuses: AnalysisCoordinatorStatus[] = [];
    const listenerCalls = vi.fn();

    const coord = new GameAnalysisCoordinator({
      engine,
      loadPgn: async () => pgn,
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async () => undefined,
      onRecordUpdated: () => undefined,
      onStatusChanged: (s) => statuses.push(s),
      now: () => fakeNow,
    });
    const unsubscribe = coord.subscribeStatus(listenerCalls);

    coord.setGamesAndAnalyses([g], new Map());
    await vi.waitFor(() => {
      expect(statuses.some((s) => s.mode === 'idle' && s.activeGameUrl === null && statuses.length > 1)).toBe(true);
    });

    // Progress updates during active game (mode === 'queue', same url) should skip intermediate 100ms ticks
    const queueProgressTicks = statuses.filter(
      (s) => s.mode === 'queue' && s.activeGameUrl === g.url,
    );
    // Initial 0/6 + maybe 1 tick after >= 500ms + final 6/6 completion flush -> strictly fewer than 7 ticks (0..6)
    expect(queueProgressTicks.length).toBeLessThanOrEqual(3);
    expect(listenerCalls.mock.calls.length).toBe(statuses.length);

    unsubscribe();
    coord.dispose();
  });

  it('pauses queue during interaction and resumes after idle without clearing manual initialQueuePaused', async () => {
    const pgn = '1. e4 e5 *';
    const g = makeGame('https://www.chess.com/game/live/pause-check', 1000, 'PauseOpp');

    const engine = new MockCoordinatorEngine();
    const coord = new GameAnalysisCoordinator({
      engine,
      initialQueuePaused: true,
      loadPgn: async () => pgn,
      loadOpenings: async () => createOpeningsBook({}),
      saveAnalysis: async () => undefined,
      onRecordUpdated: () => undefined,
      onStatusChanged: () => undefined,
    });

    expect(coord.getStatus().queuePaused).toBe(true);
    expect(coord.getStatus().mode).toBe('paused');

    coord.setGamesAndAnalyses([g], new Map());
    await new Promise((r) => setTimeout(r, 20));
    expect(engine.requests).toHaveLength(0);

    // Interaction pause + release must NOT unpause manual pause
    coord.setInteractionPaused(true);
    coord.setInteractionPaused(false);
    await new Promise((r) => setTimeout(r, 20));
    expect(coord.getStatus().queuePaused).toBe(true);
    expect(engine.requests).toHaveLength(0);

    // Unpause manually -> queue starts, then interaction pause stops active queue step
    coord.setContext({
      isAnalyseActive: false,
      openedGame: null,
      openedGamePgn: null,
      isTabHidden: false,
      queuePaused: false,
    });
    await vi.waitFor(() => expect(engine.requests).toHaveLength(1));

    coord.setInteractionPaused(true);
    expect(coord.getStatus().mode).toBe('paused');
    expect(coord.getStatus().interactionPaused).toBe(true);
    expect(coord.getStatus().queuePaused).toBe(false);
    expect(engine.stoppedCount).toBeGreaterThanOrEqual(1);

    // Releasing interaction pause resumes the queue
    coord.setInteractionPaused(false);
    await vi.waitFor(() => expect(engine.requests.length).toBeGreaterThanOrEqual(2));

    coord.dispose();
  });
});

