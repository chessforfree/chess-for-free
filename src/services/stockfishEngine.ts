import type { Color } from 'chess.js';
import {
  parseUciBestMoveLine,
  parseUciInfoLine,
  parseUciMoveSquares,
  type EngineAnalysis,
  type EngineLine,
} from '../chess/uci';

export interface WorkerLike {
  postMessage(message: string): void;
  terminate(): void;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onerror: ((event: { readonly message?: string }) => void) | null;
}

export interface AnalyzePositionRequest {
  readonly positionCommand: string;
  readonly fen: string;
  readonly turn: Color;
  readonly depth: number;
  readonly movetimeMs: number;
  readonly multipv: number;
  readonly onUpdate: (analysis: EngineAnalysis) => void;
  readonly onComplete: (analysis: EngineAnalysis) => void;
  readonly onError: (message: string) => void;
}

export interface StockfishEngineOptions {
  readonly createWorker: () => WorkerLike;
  readonly stopTimeoutMs?: number;
  readonly readyTimeoutMs?: number;
}

export class StockfishEngineController {
  private readonly createWorker: () => WorkerLike;
  private readonly stopTimeoutMs: number;
  private readonly readyTimeoutMs: number;

  private worker: WorkerLike | null = null;
  private readyPromise: Promise<void> | null = null;
  private disposed = false;

  private currentSearchId = 0;
  private activeSearchId: number | null = null;
  private activeSearchContext: AnalyzePositionRequest | null = null;
  private activeLinesByMultiPv = new Map<number, EngineLine>();
  private activeMaxDepth = 0;

  private pendingStopResolvers: Array<() => void> = [];
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingStartQueue: Promise<void> = Promise.resolve();

  constructor(options: StockfishEngineOptions) {
    this.createWorker = options.createWorker;
    this.stopTimeoutMs = options.stopTimeoutMs ?? 1500;
    this.readyTimeoutMs = options.readyTimeoutMs ?? 15000;
  }

  private ensureReady(): Promise<void> {
    if (this.disposed) {
      return Promise.reject(new Error('Engine disposed'));
    }
    if (this.readyPromise) {
      return this.readyPromise;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      let worker: WorkerLike;
      try {
        worker = this.createWorker();
      } catch (err) {
        this.readyPromise = null;
        reject(
          err instanceof Error
            ? err
            : new Error('Unable to start Stockfish Web Worker.'),
        );
        return;
      }

      this.worker = worker;
      let sawUciOk = false;
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.recycleWorker();
          reject(new Error('Stockfish engine timed out while initializing.'));
        }
      }, this.readyTimeoutMs);

      const finishOk = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };

      const finishErr = (msg: string) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.recycleWorker();
          reject(new Error(msg));
        }
      };

      worker.onerror = (ev) => {
        const msg = ev?.message || 'Stockfish Web Worker failed to load.';
        if (!settled) {
          finishErr(msg);
        } else if (this.activeSearchId === this.currentSearchId && this.activeSearchContext) {
          const ctx = this.activeSearchContext;
          this.clearActiveSearch();
          ctx.onError(msg);
        }
      };

      worker.onmessage = (ev) => {
        const line = typeof ev.data === 'string' ? ev.data.trim() : '';
        if (!line) return;

        if (!settled) {
          if (line === 'uciok') {
            sawUciOk = true;
            worker.postMessage('setoption name MultiPV value 3');
            worker.postMessage('isready');
            return;
          }
          if (line === 'readyok' && sawUciOk) {
            finishOk();
            return;
          }
          return;
        }

        this.handleEngineLine(line);
      };

      worker.postMessage('uci');
    });

    return this.readyPromise;
  }

  private handleEngineLine(line: string): void {
    const activeId = this.activeSearchId;
    const ctx = this.activeSearchContext;

    const bestMoveParsed = parseUciBestMoveLine(line);
    if (bestMoveParsed) {
      if (this.stopTimer !== null) {
        clearTimeout(this.stopTimer);
        this.stopTimer = null;
      }

      if (activeId !== null && activeId === this.currentSearchId && ctx) {
        const snapshot = this.buildAnalysisSnapshot(bestMoveParsed.bestMoveUci, true);
        this.clearActiveSearch();
        ctx.onComplete(snapshot);
      } else {
        this.clearActiveSearch();
      }

      this.flushStopWaiters();
      return;
    }

    if (activeId === null || activeId !== this.currentSearchId || !ctx) {
      return;
    }

    const info = parseUciInfoLine(line, ctx.turn, ctx.fen);
    if (!info || info.multipv > ctx.multipv) {
      return;
    }

    // When a deeper iteration begins on multipv 1, reset shallower lines if needed or keep latest per multipv
    this.activeLinesByMultiPv.set(info.multipv, info);
    if (info.depth > this.activeMaxDepth) {
      this.activeMaxDepth = info.depth;
    }

    const topLine = this.activeLinesByMultiPv.get(1);
    const snapshot = this.buildAnalysisSnapshot(topLine?.bestMoveUci ?? null, false);
    ctx.onUpdate(snapshot);
  }

  private buildAnalysisSnapshot(
    bestMoveUci: string | null,
    isFinal: boolean,
  ): EngineAnalysis {
    const lines = Array.from(this.activeLinesByMultiPv.values()).sort(
      (a, b) => a.multipv - b.multipv,
    );
    const topUci = bestMoveUci ?? lines[0]?.bestMoveUci ?? null;
    const { from, to } = parseUciMoveSquares(topUci);
    return {
      depth: this.activeMaxDepth,
      lines,
      bestMoveUci: topUci,
      bestMoveFrom: from,
      bestMoveTo: to,
      isFinal,
    };
  }

  private clearActiveSearch(): void {
    this.activeSearchId = null;
    this.activeSearchContext = null;
    this.activeLinesByMultiPv = new Map();
    this.activeMaxDepth = 0;
  }

  private flushStopWaiters(): void {
    const waiters = this.pendingStopResolvers;
    this.pendingStopResolvers = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  private stopActiveSearchAndWait(): Promise<void> {
    if (this.activeSearchId === null || !this.worker) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.pendingStopResolvers.push(resolve);
      try {
        this.worker?.postMessage('stop');
      } catch {
        this.recycleWorker();
        this.flushStopWaiters();
        return;
      }

      if (this.stopTimer === null) {
        this.stopTimer = setTimeout(() => {
          this.stopTimer = null;
          // Worker hung on stop; terminate and recycle cleanly
          this.recycleWorker();
          this.flushStopWaiters();
        }, this.stopTimeoutMs);
      }
    });
  }

  private recycleWorker(): void {
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    try {
      this.worker?.terminate();
    } catch {
      // Ignore terminate errors
    }
    this.worker = null;
    this.readyPromise = null;
    this.clearActiveSearch();
  }

  /**
   * Immediately invalidates any running search and requests `stop`.
   */
  stop(): void {
    this.currentSearchId += 1;
    if (this.activeSearchId !== null && this.worker) {
      try {
        this.worker.postMessage('stop');
      } catch {
        this.recycleWorker();
        this.flushStopWaiters();
      }
    }
  }

  /**
   * Stops any older analysis first, then starts analyzing the new position.
   * Returns the assigned `searchId` (or call `stop()` to cancel).
   */
  analyzePosition(request: AnalyzePositionRequest): number {
    this.currentSearchId += 1;
    const searchId = this.currentSearchId;

    // Serialize start transitions so `stop -> bestmove -> position -> go` never overlaps
    this.pendingStartQueue = this.pendingStartQueue.then(async () => {
      if (this.disposed || searchId !== this.currentSearchId) {
        return;
      }

      try {
        await this.ensureReady();
        if (this.disposed || searchId !== this.currentSearchId) {
          return;
        }

        await this.stopActiveSearchAndWait();
        if (this.disposed || searchId !== this.currentSearchId) {
          return;
        }

        if (!this.worker) {
          await this.ensureReady();
        }
        if (this.disposed || searchId !== this.currentSearchId || !this.worker) {
          return;
        }

        this.activeSearchId = searchId;
        this.activeSearchContext = request;
        this.activeLinesByMultiPv = new Map();
        this.activeMaxDepth = 0;

        this.worker.postMessage(`setoption name MultiPV value ${request.multipv}`);
        this.worker.postMessage(request.positionCommand);
        this.worker.postMessage(
          `go depth ${request.depth} movetime ${request.movetimeMs}`,
        );
      } catch (err) {
        if (!this.disposed && searchId === this.currentSearchId) {
          request.onError(
            err instanceof Error ? err.message : 'Stockfish analysis failed.',
          );
        }
      }
    });

    return searchId;
  }

  dispose(): void {
    this.disposed = true;
    this.currentSearchId += 1;
    this.recycleWorker();
    this.flushStopWaiters();
  }
}
