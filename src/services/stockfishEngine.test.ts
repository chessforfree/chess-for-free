import { describe, expect, it, vi } from 'vitest';
import { StockfishEngineController, type WorkerLike } from './stockfishEngine';

class FakeStockfishWorker implements WorkerLike {
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: { readonly message?: string }) => void) | null = null;
  sent: string[] = [];
  terminated = false;

  postMessage(message: string): void {
    this.sent.push(message);
    if (message === 'uci') {
      queueMicrotask(() => this.emit('uciok'));
    } else if (message === 'isready') {
      queueMicrotask(() => this.emit('readyok'));
    }
  }

  emit(data: string): void {
    this.onmessage?.({ data });
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe('StockfishEngineController', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const e4Fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

  it('stops old search and waits for bestmove before starting new position search', async () => {
    const worker = new FakeStockfishWorker();
    const engine = new StockfishEngineController({
      createWorker: () => worker,
    });

    const updates1: number[] = [];
    const updates2: number[] = [];
    let completed2 = false;

    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: (a) => updates1.push(a.depth),
      onComplete: () => updates1.push(999),
      onError: vi.fn(),
    });

    // Wait for first search to start
    await vi.waitFor(() => {
      expect(worker.sent).toContain('go depth 18 movetime 5000');
    });

    // Emit complete MultiPV=3 set at depth 10 for search 1
    worker.emit('info depth 10 multipv 1 score cp 20 pv e2e4');
    worker.emit('info depth 10 multipv 2 score cp 15 pv d2d4');
    worker.emit('info depth 10 multipv 3 score cp 10 pv g1f3');
    expect(updates1).toEqual([10]);

    // User changes position -> starts search 2 while search 1 is still active
    engine.analyzePosition({
      positionCommand: 'position startpos moves e2e4',
      fen: e4Fen,
      turn: 'b',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: (a) => updates2.push(a.depth),
      onComplete: () => {
        completed2 = true;
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain('stop');
    });

    // Late info from search 1 after stop must be ignored
    worker.emit('info depth 11 multipv 1 score cp 30 pv d2d4');
    expect(updates1).toEqual([10]);
    expect(updates2).toEqual([]);

    // Now search 1 emits bestmove -> search 2 begins
    worker.emit('bestmove e2e4');
    await vi.waitFor(() => {
      expect(worker.sent).toContain('position startpos moves e2e4');
    });

    // Verify exact UCI sequence and movetime limit
    const goIndices = worker.sent
      .map((cmd, idx) => (cmd.startsWith('go ') ? idx : -1))
      .filter((idx) => idx >= 0);
    expect(goIndices).toHaveLength(2);
    const stopIdx = worker.sent.indexOf('stop');
    expect(stopIdx).toBeGreaterThan(goIndices[0]!);
    expect(goIndices[1]!).toBeGreaterThan(stopIdx);

    // Search 2 emits complete MultiPV=3 set at depth 12 and completes
    worker.emit('info depth 12 multipv 2 score cp 15 pv c7c5');
    worker.emit('info depth 12 multipv 1 score cp -10 pv e7e5');
    worker.emit('info depth 12 multipv 3 score cp 20 pv e7e6');
    worker.emit('bestmove e7e5');

    expect(completed2).toBe(true);
    expect(updates2).toEqual([12]);

    engine.dispose();
    expect(worker.terminated).toBe(true);
  });

  it('ignores search outputs after stop() is called on leaving Analyse or hiding tab', async () => {
    const worker = new FakeStockfishWorker();
    const engine = new StockfishEngineController({
      createWorker: () => worker,
    });

    const onUpdate = vi.fn();
    const onComplete = vi.fn();

    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate,
      onComplete,
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain('go depth 18 movetime 5000');
    });

    engine.stop();
    expect(worker.sent).toContain('stop');

    worker.emit('info depth 14 multipv 1 score cp 40 pv e2e4');
    worker.emit('info depth 14 multipv 2 score cp 30 pv d2d4');
    worker.emit('info depth 14 multipv 3 score cp 20 pv g1f3');
    worker.emit('bestmove e2e4');

    expect(onUpdate).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    engine.dispose();
  });

  it('terminates the worker when it errors after ready and spawns a new worker on the next search', async () => {
    const workers: FakeStockfishWorker[] = [];
    const engine = new StockfishEngineController({
      createWorker: () => {
        const w = new FakeStockfishWorker();
        workers.push(w);
        return w;
      },
    });

    const onError1 = vi.fn();
    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: vi.fn(),
      onError: onError1,
    });

    await vi.waitFor(() => {
      expect(workers[0]?.sent).toContain('go depth 18 movetime 5000');
    });

    // Worker crashes after initialization completed
    workers[0]!.onerror?.({ message: 'Worker crashed mid-search' });
    expect(onError1).toHaveBeenCalledWith('Worker crashed mid-search');
    expect(workers[0]!.terminated).toBe(true);

    // Next search must create and initialize a brand-new worker
    let completed = false;
    engine.analyzePosition({
      positionCommand: 'position startpos moves e2e4',
      fen: e4Fen,
      turn: 'b',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: () => {
        completed = true;
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(workers).toHaveLength(2);
      expect(workers[1]!.sent).toContain('go depth 18 movetime 5000');
    });

    // Also test post-ready error when idle between searches
    workers[1]!.emit('info depth 5 multipv 1 score cp 0 pv e7e5');
    workers[1]!.emit('info depth 5 multipv 2 score cp 10 pv c7c5');
    workers[1]!.emit('info depth 5 multipv 3 score cp 20 pv d7d5');
    workers[1]!.emit('bestmove e7e5');
    expect(completed).toBe(true);

    workers[1]!.onerror?.({ message: 'Idle crash' });
    expect(workers[1]!.terminated).toBe(true);

    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: vi.fn(),
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(workers).toHaveLength(3);
      expect(workers[2]!.sent).toContain('go depth 18 movetime 5000');
    });

    engine.dispose();
    expect(workers[2]!.terminated).toBe(true);
  });

  it('publishes top 3 lines only as a complete same-depth set, keeps last complete set on mid-depth timeout, and matches bestMove to line 1', async () => {
    const worker = new FakeStockfishWorker();
    const engine = new StockfishEngineController({
      createWorker: () => worker,
    });

    const updates: Array<ReturnType<typeof snapshotSummary>> = [];
    let finalResult: ReturnType<typeof snapshotSummary> | null = null;

    function snapshotSummary(a: {
      depth: number;
      bestMoveUci: string | null;
      lines: readonly { depth: number; multipv: number; bestMoveUci: string | null }[];
    }) {
      return {
        depth: a.depth,
        bestMoveUci: a.bestMoveUci,
        lines: a.lines.map((l) => ({
          depth: l.depth,
          multipv: l.multipv,
          bestMoveUci: l.bestMoveUci,
        })),
      };
    }

    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: (a) => updates.push(snapshotSummary(a)),
      onComplete: (a) => {
        finalResult = snapshotSummary(a);
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain('go depth 18 movetime 5000');
    });

    // Incomplete depth 10 must NOT publish yet
    worker.emit('info depth 10 multipv 1 score cp 25 pv e2e4 e7e5');
    worker.emit('info depth 10 multipv 2 score cp 18 pv d2d4 d7d5');
    expect(updates).toHaveLength(0);

    // 3rd line completes depth 10 -> publishes atomic set from depth 10
    worker.emit('info depth 10 multipv 3 score cp 12 pv g1f3 d7d5');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toEqual({
      depth: 10,
      bestMoveUci: 'e2e4',
      lines: [
        { depth: 10, multipv: 1, bestMoveUci: 'e2e4' },
        { depth: 10, multipv: 2, bestMoveUci: 'd2d4' },
        { depth: 10, multipv: 3, bestMoveUci: 'g1f3' },
      ],
    });

    // Depth 11 changes line 1 to c2c4, emits line 2, then time expires mid-depth!
    worker.emit('info depth 11 multipv 1 score cp 35 pv c2c4 e7e5');
    worker.emit('info depth 11 multipv 2 score cp 22 pv e2e4 c7c5');
    // Still only 1 update; must NOT mix depth 11 lines 1-2 with depth 10 line 3
    expect(updates).toHaveLength(1);

    // Stockfish emits bestmove from interrupted depth 11 (c2c4)
    worker.emit('bestmove c2c4');

    // Final result must keep the last complete depth (10) AND match bestMove to depth 10 line 1 (e2e4)
    expect(finalResult).toEqual({
      depth: 10,
      bestMoveUci: 'e2e4',
      lines: [
        { depth: 10, multipv: 1, bestMoveUci: 'e2e4' },
        { depth: 10, multipv: 2, bestMoveUci: 'd2d4' },
        { depth: 10, multipv: 3, bestMoveUci: 'g1f3' },
      ],
    });

    engine.dispose();
  });

  it('publishes complete depth set when a position has fewer than 3 legal moves', async () => {
    const worker = new FakeStockfishWorker();
    const engine = new StockfishEngineController({
      createWorker: () => worker,
    });

    // White Kh1, a2; Black Kf2, Rg8, pg3 -> legal moves: a3, a4 (2 legal moves)
    const twoMoveFen = '6r1/8/8/8/8/6p1/P4k2/7K w - - 0 1';
    let completedLines = 0;
    let bestMove: string | null = null;

    engine.analyzePosition({
      positionCommand: `position fen ${twoMoveFen}`,
      fen: twoMoveFen,
      turn: 'w',
      depth: 18,
      movetimeMs: 5000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: (a) => {
        completedLines = a.lines.length;
        bestMove = a.bestMoveUci;
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain(`position fen ${twoMoveFen}`);
    });

    worker.emit('info depth 8 multipv 1 score cp -500 pv a2a4');
    worker.emit('info depth 8 multipv 2 score cp -520 pv a2a3');
    worker.emit('bestmove a2a4');

    expect(completedLines).toBe(2);
    expect(bestMove).toBe('a2a4');
    engine.dispose();
  });

  it('sends ucinewgame and waits for readyok before position when newGame is true, and marks timedOut when depth is cut short without mate', async () => {
    const worker = new FakeStockfishWorker();
    const engine = new StockfishEngineController({
      createWorker: () => worker,
    });

    let timedOutResult: boolean | undefined;
    let mateTimedOutResult: boolean | undefined;

    engine.analyzePosition({
      positionCommand: 'position startpos',
      fen: startFen,
      turn: 'w',
      depth: 12,
      movetimeMs: 25000,
      multipv: 3,
      newGame: true,
      onUpdate: vi.fn(),
      onComplete: (a) => {
        timedOutResult = a.timedOut;
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain('go depth 12 movetime 25000');
    });

    const newGameIdx = worker.sent.indexOf('ucinewgame');
    const posIdx = worker.sent.indexOf('position startpos');
    expect(newGameIdx).toBeGreaterThan(-1);
    expect(posIdx).toBeGreaterThan(newGameIdx);

    // Search finishes at depth 9 (< 12) without mate -> timedOut: true
    worker.emit('info depth 9 multipv 1 score cp 20 pv e2e4');
    worker.emit('info depth 9 multipv 2 score cp 15 pv d2d4');
    worker.emit('info depth 9 multipv 3 score cp 10 pv g1f3');
    worker.emit('bestmove e2e4');
    expect(timedOutResult).toBe(true);

    // Search finishes early with mate at depth 6 -> timedOut: false
    engine.analyzePosition({
      positionCommand: 'position startpos moves e2e4',
      fen: e4Fen,
      turn: 'b',
      depth: 12,
      movetimeMs: 25000,
      multipv: 3,
      onUpdate: vi.fn(),
      onComplete: (a) => {
        mateTimedOutResult = a.timedOut;
      },
      onError: vi.fn(),
    });

    await vi.waitFor(() => {
      expect(worker.sent).toContain('position startpos moves e2e4');
    });

    worker.emit('info depth 6 multipv 1 score mate -2 pv e7e5');
    worker.emit('info depth 6 multipv 2 score cp -200 pv c7c5');
    worker.emit('info depth 6 multipv 3 score cp -250 pv d7d5');
    worker.emit('bestmove e7e5');
    expect(mateTimedOutResult).toBe(false);

    engine.dispose();
  });
});
