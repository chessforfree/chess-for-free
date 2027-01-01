import { Chess, type Color } from 'chess.js';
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
  readonly newGame?: boolean;
  readonly onUpdate: (analysis: EngineAnalysis) => void;
  readonly onComplete: (analysis: EngineAnalysis) => void;
  readonly onError: (message: string) => void;
}

export interface StockfishEngineOptions {
  readonly createWorker: () => WorkerLike;
  readonly stopTimeoutMs?: number;
  readonly readyTimeoutMs?: number;
}

function computeExpectedMultiPvCount(fen: string, requestedMultiPv: number): number {
  try {
    const legalMoves = new Chess(fen).moves().length;
    return legalMoves === 0 ? 0 : Math.min(requestedMultiPv, legalMoves);
  } catch {
    return requestedMultiPv;
  }
}

function isDepthSetComplete(
  bucket: ReadonlyMap<number, EngineLine>,
  expectedLines: number,
): boolean {
  if (expectedLines <= 0) {
    return false;
  }
  for (let pv = 1; pv <= expectedLines; pv += 1) {
    if (!bucket.has(pv)) {
      return false;
    }
  }
  return true;
}

function collectOrderedLines(
  bucket: ReadonlyMap<number, EngineLine>,
  expectedLines: number,
): EngineLine[] {
  const ordered: EngineLine[] = [];
  for (let pv = 1; pv <= expectedLines; pv += 1) {
    const line = bucket.get(pv);
    if (line) {
      ordered.push(line);
    }
  }
  return ordered;
}

function buildAnalysisSnapshot(
  lines: readonly EngineLine[],
  depth: number,
  isFinal: boolean,
  timedOut = false,
): EngineAnalysis {
  const topUci = lines[0]?.bestMoveUci ?? null;
  const { from, to } = parseUciMoveSquares(topUci);
  return {
    depth,
    lines,
    bestMoveUci: topUci,
    bestMoveFrom: from,
    bestMoveTo: to,
    isFinal,
    timedOut,
  };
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
  private activeExpectedLines = 0;
  private stagedLinesByDepth = new Map<number, Map<number, EngineLine>>();
  private lastCompleteDepth = 0;
  private lastCompleteLines: readonly EngineLine[] = [];

  private pendingStopResolvers: Array<() => void> = [];
  private pendingReadyResolvers: Array<() => void> = [];
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  private readySyncTimer: ReturnType<typeof setTimeout> | null = null;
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
        if (this.worker !== worker) {
          return;
        }
        const msg = ev?.message || 'Stockfish Web Worker failed to load.';
        if (!settled) {
          finishErr(msg);
          return;
        }

        const ctx =
          this.activeSearchId !== null && this.activeSearchId === this.currentSearchId
            ? this.activeSearchContext
            : null;
        this.recycleWorker();
        this.flushStopWaiters();
        ctx?.onError(msg);
      };

      worker.onmessage = (ev) => {
        if (this.worker !== worker) {
          return;
        }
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
    if (line === 'readyok') {
      if (this.readySyncTimer !== null) {
        clearTimeout(this.readySyncTimer);
        this.readySyncTimer = null;
      }
      this.flushReadyWaiters();
      return;
    }

    const activeId = this.activeSearchId;
    const ctx = this.activeSearchContext;

    const bestMoveParsed = parseUciBestMoveLine(line);
    if (bestMoveParsed) {
      if (this.stopTimer !== null) {
        clearTimeout(this.stopTimer);
        this.stopTimer = null;
      }

      if (activeId !== null && activeId === this.currentSearchId && ctx) {
        const topScore = this.lastCompleteLines[0]?.score ?? null;
        const timedOut =
          ctx.depth > 0 &&
          this.lastCompleteDepth < ctx.depth &&
          topScore?.type !== 'mate';
        const snapshot = buildAnalysisSnapshot(
          this.lastCompleteLines,
          this.lastCompleteDepth,
          true,
          timedOut,
        );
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
    if (
      !info ||
      info.multipv < 1 ||
      info.multipv > this.activeExpectedLines ||
      this.activeExpectedLines === 0
    ) {
      return;
    }

    let bucket = this.stagedLinesByDepth.get(info.depth);
    if (!bucket) {
      bucket = new Map<number, EngineLine>();
      this.stagedLinesByDepth.set(info.depth, bucket);
    }
    bucket.set(info.multipv, info);

    if (
      info.depth >= this.lastCompleteDepth &&
      isDepthSetComplete(bucket, this.activeExpectedLines)
    ) {
      const completeLines = collectOrderedLines(bucket, this.activeExpectedLines);
      this.lastCompleteDepth = info.depth;
      this.lastCompleteLines = completeLines;
      for (const stagedDepth of this.stagedLinesByDepth.keys()) {
        if (stagedDepth < info.depth) {
          this.stagedLinesByDepth.delete(stagedDepth);
        }
      }
      ctx.onUpdate(buildAnalysisSnapshot(completeLines, info.depth, false));
    }
  }

  private clearActiveSearch(): void {
    this.activeSearchId = null;
    this.activeSearchContext = null;
    this.activeExpectedLines = 0;
    this.stagedLinesByDepth = new Map();
    this.lastCompleteDepth = 0;
    this.lastCompleteLines = [];
  }

  private flushStopWaiters(): void {
    const waiters = this.pendingStopResolvers;
    this.pendingStopResolvers = [];
    for (const resolve of waiters) {
      resolve();
    }
  }

  private flushReadyWaiters(): void {
    const waiters = this.pendingReadyResolvers;
    this.pendingReadyResolvers = [];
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

  private sendNewGameAndWait(): Promise<void> {
    if (!this.worker) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.pendingReadyResolvers.push(resolve);
      try {
        this.worker?.postMessage('ucinewgame');
        this.worker?.postMessage('isready');
      } catch {
        this.recycleWorker();
        this.flushReadyWaiters();
        return;
      }

      if (this.readySyncTimer === null) {
        this.readySyncTimer = setTimeout(() => {
          this.readySyncTimer = null;
          this.recycleWorker();
          this.flushReadyWaiters();
        }, this.stopTimeoutMs);
      }
    });
  }

  private recycleWorker(): void {
    if (this.stopTimer !== null) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    if (this.readySyncTimer !== null) {
      clearTimeout(this.readySyncTimer);
      this.readySyncTimer = null;
    }
    try {
      this.worker?.terminate();
    } catch {
      // Ignore terminate errors
    }
    this.worker = null;
    this.readyPromise = null;
    this.clearActiveSearch();
    this.flushReadyWaiters();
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

    // Serialize start transitions so `stop -> bestmove -> (ucinewgame -> isready -> readyok) -> position -> go` never overlaps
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

        if (request.newGame) {
          await this.sendNewGameAndWait();
          if (this.disposed || searchId !== this.currentSearchId) {
            return;
          }
          if (!this.worker) {
            await this.ensureReady();
          }
          if (this.disposed || searchId !== this.currentSearchId || !this.worker) {
            return;
          }
        }

        this.activeSearchId = searchId;
        this.activeSearchContext = request;
        this.activeExpectedLines = computeExpectedMultiPvCount(
          request.fen,
          request.multipv,
        );
        this.stagedLinesByDepth = new Map();
        this.lastCompleteDepth = 0;
        this.lastCompleteLines = [];

        this.worker.postMessage(
          `setoption name MultiPV value ${Math.max(1, this.activeExpectedLines)}`,
        );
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
    this.flushReadyWaiters();
  }
}
