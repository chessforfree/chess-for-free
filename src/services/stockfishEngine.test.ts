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

    // Emit depth 10 for search 1
    worker.emit('info depth 10 multipv 1 score cp 20 pv e2e4');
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

    // Search 2 emits MultiPV lines (Black to move -> negated to White) and completes
    worker.emit('info depth 12 multipv 2 score cp 15 pv c7c5');
    worker.emit('info depth 12 multipv 1 score cp -10 pv e7e5');
    worker.emit('bestmove e7e5');

    expect(completed2).toBe(true);
    expect(updates2).toEqual([12, 12]);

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
    worker.emit('bestmove e2e4');

    expect(onUpdate).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    engine.dispose();
  });
});
