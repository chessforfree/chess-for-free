import type { Color } from 'chess.js';
import {
  ANALYSIS_VERSION,
  SAVED_LABEL_DEPTH,
  buildPliesMetaFromReplay,
  buildSavedGameInsightsMeta,
  type CachedGameAnalysisRecord,
  type StoredPlyMeta,
  type StoredPositionEval,
} from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import type { OpeningsBook } from '../chess/openings';
import { buildUciPositionCommand, parseGameReplay } from '../chess/replay';
import type { EngineAnalysis } from '../chess/uci';
import type { AnalyzePositionRequest } from './stockfishEngine';

export const BACKGROUND_MOVETIME_MS = 25000;

export interface EnginePort {
  analyzePosition(request: AnalyzePositionRequest): number;
  stop(): void;
  dispose(): void;
}

export type AnalyserMode = 'idle' | 'live' | 'opened_game' | 'queue' | 'paused';

export interface AnalysisCoordinatorStatus {
  readonly mode: AnalyserMode;
  readonly activeGameUrl: string | null;
  readonly activeOpponent: string | null;
  readonly currentDonePositions: number;
  readonly currentTotalPositions: number;
  readonly queuePaused: boolean;
  readonly isAnalyseActive: boolean;
  readonly isTabHidden: boolean;
  readonly lastGameDurationMs: number | null;
  readonly averageGameDurationMs: number | null;
  readonly error: string | null;
  readonly notice: string | null;
}

export interface LivePositionRequest {
  readonly gameUrl: string;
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

export interface CoordinatorDependencies {
  readonly engine: EnginePort;
  readonly loadPgn: (game: ChessGameSummary) => Promise<string | null>;
  readonly loadOpenings: () => Promise<OpeningsBook | null>;
  readonly saveAnalysis: (record: CachedGameAnalysisRecord) => Promise<void>;
  readonly onRecordUpdated: (record: CachedGameAnalysisRecord) => void;
  readonly onStatusChanged: (status: AnalysisCoordinatorStatus) => void;
  readonly now?: () => number;
  readonly positionMovetimeMs?: number;
}

export interface CoordinatorContext {
  readonly isAnalyseActive: boolean;
  readonly openedGame: ChessGameSummary | null;
  readonly openedGamePgn: string | null;
  readonly isTabHidden: boolean;
  readonly queuePaused: boolean;
}

/**
 * Upgrades any cached analysis records whose stored analysisVersion is older than
 * `ANALYSIS_VERSION` by recalculating sacrifice, Book, opening, and phase metadata
 * directly from their PGN without re-running Stockfish.
 * If a stale record's PGN cannot be loaded or parsed, deletes the stale record so
 * the game can be analysed cleanly later.
 */
export async function recalculateStaleAnalysisRecords(params: {
  readonly records: readonly CachedGameAnalysisRecord[];
  readonly loadPgn: (url: string) => Promise<string | null>;
  readonly loadOpenings: () => Promise<OpeningsBook | null>;
  readonly saveAnalysis: (record: CachedGameAnalysisRecord) => Promise<void>;
  readonly deleteAnalysis: (url: string) => Promise<void>;
  readonly nowMs?: number;
}): Promise<Map<string, CachedGameAnalysisRecord>> {
  const result = new Map<string, CachedGameAnalysisRecord>();
  const stale = params.records.filter(
    (rec) => rec.analysisVersion < ANALYSIS_VERSION,
  );
  const fresh = params.records.filter(
    (rec) => rec.analysisVersion >= ANALYSIS_VERSION,
  );

  for (const rec of fresh) {
    result.set(rec.url, rec);
  }

  if (stale.length === 0) {
    return result;
  }

  const openingsBook = await params.loadOpenings();
  if (!openingsBook) {
    // Keep stale records untouched if openings book isn't available yet
    for (const rec of stale) {
      result.set(rec.url, rec);
    }
    return result;
  }

  const nowMs = params.nowMs ?? Date.now();
  for (const rec of stale) {
    const pgn = await params.loadPgn(rec.url);
    if (!pgn) {
      await params.deleteAnalysis(rec.url);
      continue;
    }

    const replay = parseGameReplay(pgn);
    if (replay.error) {
      await params.deleteAnalysis(rec.url);
      continue;
    }

    const updatedPliesMeta = buildPliesMetaFromReplay(replay, openingsBook);
    const baseUpgraded: CachedGameAnalysisRecord = {
      ...rec,
      analysisVersion: ANALYSIS_VERSION,
      totalPlies: replay.totalPlies,
      isStandardStart: replay.initialFen === null,
      pliesMeta: updatedPliesMeta,
      updatedAt: nowMs,
    };
    const insightsMeta = buildSavedGameInsightsMeta(replay, baseUpgraded, openingsBook);
    const upgraded: CachedGameAnalysisRecord = {
      ...baseUpgraded,
      insightsMeta,
    };

    await params.saveAnalysis(upgraded);
    result.set(upgraded.url, upgraded);
  }

  return result;
}

type EvaluateOutcome = 'done' | 'preempted' | 'skipped';

/**
 * Coordinates a single shared Stockfish engine with 3 strict priority tiers:
 * 1. Live viewed position in Analyse (interactive depth, movetimeMs)
 * 2. Opened unanalysed game in Analyse (depth 12, saved incrementally)
 * 3. Background queue across loaded games newest-first (depth 12, saved incrementally)
 */
export class GameAnalysisCoordinator {
  private readonly deps: CoordinatorDependencies;
  private readonly now: () => number;
  private readonly positionMovetimeMs: number;

  private gamesNewestFirst: readonly ChessGameSummary[] = [];
  private analysesByUrl = new Map<string, CachedGameAnalysisRecord>();
  private skippedUrlsThisSession = new Set<string>();
  private context: CoordinatorContext = {
    isAnalyseActive: false,
    openedGame: null,
    openedGamePgn: null,
    isTabHidden: false,
    queuePaused: false,
  };

  private liveActive = false;
  private lastEngineGameUrl: string | null = null;

  private loopRunning = false;
  private loopGeneration = 0;
  private activeStepCanceller: (() => void) | null = null;
  private activeSavePromise: Promise<void> | null = null;
  private schedulePending = false;
  private disposed = false;

  private status: AnalysisCoordinatorStatus = {
    mode: 'idle',
    activeGameUrl: null,
    activeOpponent: null,
    currentDonePositions: 0,
    currentTotalPositions: 0,
    queuePaused: false,
    isAnalyseActive: false,
    isTabHidden: false,
    lastGameDurationMs: null,
    averageGameDurationMs: null,
    error: null,
    notice: null,
  };

  constructor(deps: CoordinatorDependencies) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
    this.positionMovetimeMs = deps.positionMovetimeMs ?? BACKGROUND_MOVETIME_MS;
  }

  getStatus(): AnalysisCoordinatorStatus {
    return this.status;
  }

  setGamesAndAnalyses(
    games: readonly ChessGameSummary[],
    analyses: ReadonlyMap<string, CachedGameAnalysisRecord>,
  ): void {
    this.gamesNewestFirst = [...games].sort((a, b) => b.endTime - a.endTime);
    this.analysesByUrl = new Map(analyses);
    this.recomputeDurationStats();
    this.cancelBackgroundRun();
    this.requestSchedule();
  }

  setContext(next: CoordinatorContext): void {
    const prev = this.context;
    this.context = next;

    const contextPreemptsBackground =
      prev.isTabHidden !== next.isTabHidden ||
      prev.queuePaused !== next.queuePaused ||
      prev.isAnalyseActive !== next.isAnalyseActive ||
      prev.openedGame?.url !== next.openedGame?.url ||
      (prev.openedGamePgn === null && next.openedGamePgn !== null);

    if (contextPreemptsBackground) {
      this.cancelBackgroundRun();
      if (!this.liveActive) {
        this.deps.engine.stop();
      }
    }

    this.updateModeStatus();
    this.requestSchedule();
  }

  requestLivePosition(req: LivePositionRequest): void {
    if (this.disposed) return;

    this.cancelBackgroundRun();
    this.liveActive = true;
    const isNewGame = this.lastEngineGameUrl !== req.gameUrl;
    this.lastEngineGameUrl = req.gameUrl;

    this.emitStatus({
      mode: 'live',
      activeGameUrl: req.gameUrl,
      error: null,
    });

    this.deps.engine.analyzePosition({
      positionCommand: req.positionCommand,
      fen: req.fen,
      turn: req.turn,
      depth: req.depth,
      movetimeMs: req.movetimeMs,
      multipv: req.multipv,
      newGame: isNewGame,
      onUpdate: req.onUpdate,
      onComplete: (result) => {
        this.liveActive = false;
        req.onComplete(result);
        this.updateModeStatus();
        this.requestSchedule();
      },
      onError: (msg) => {
        this.liveActive = false;
        req.onError(msg);
        this.updateModeStatus();
        this.requestSchedule();
      },
    });
  }

  clearLivePosition(stopEngine = true): void {
    const wasLive = this.liveActive;
    this.liveActive = false;
    if (stopEngine && wasLive) {
      this.deps.engine.stop();
    }
    this.updateModeStatus();
    this.requestSchedule();
  }

  /**
   * Stops both the analysis queue and the Stockfish engine, clears queued games/analyses,
   * and waits for any in-flight IndexedDB save to settle so nothing writes back after clearing.
   */
  async stopAndClearAll(): Promise<void> {
    this.liveActive = false;
    this.gamesNewestFirst = [];
    this.analysesByUrl = new Map();
    this.skippedUrlsThisSession.clear();
    this.context = {
      ...this.context,
      openedGame: null,
      openedGamePgn: null,
    };
    this.cancelBackgroundRun();
    this.deps.engine.stop();

    if (this.activeSavePromise) {
      try {
        await this.activeSavePromise;
      } catch {
        // Ignore save errors while shutting down
      }
    }

    this.emitStatus({
      mode: 'idle',
      activeGameUrl: null,
      activeOpponent: null,
      currentDonePositions: 0,
      currentTotalPositions: 0,
      lastGameDurationMs: null,
      averageGameDurationMs: null,
      error: null,
      notice: null,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.liveActive = false;
    this.cancelBackgroundRun();
    this.deps.engine.dispose();
  }

  private cancelBackgroundRun(): void {
    this.loopGeneration += 1;
    if (this.activeStepCanceller) {
      const cancel = this.activeStepCanceller;
      this.activeStepCanceller = null;
      cancel();
    }
  }

  private recomputeDurationStats(): void {
    const completed = Array.from(this.analysesByUrl.values())
      .filter((r) => r.isComplete && r.activeElapsedMs > 0)
      .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));

    if (completed.length === 0) {
      this.status = {
        ...this.status,
        lastGameDurationMs: null,
        averageGameDurationMs: null,
      };
      return;
    }

    const totalMs = completed.reduce((acc, r) => acc + r.activeElapsedMs, 0);
    this.status = {
      ...this.status,
      lastGameDurationMs: completed[0]!.activeElapsedMs,
      averageGameDurationMs: totalMs / completed.length,
    };
  }

  private updateModeStatus(): void {
    let mode: AnalyserMode = this.status.mode;
    if (this.liveActive) {
      mode = 'live';
    } else if (this.context.isTabHidden) {
      mode = 'paused';
    } else if (!this.context.isAnalyseActive && this.context.queuePaused) {
      mode = 'paused';
    } else if (!this.loopRunning) {
      mode = 'idle';
    }

    this.emitStatus({
      mode,
      queuePaused: this.context.queuePaused,
      isAnalyseActive: this.context.isAnalyseActive,
      isTabHidden: this.context.isTabHidden,
    });
  }

  private emitStatus(patch: Partial<AnalysisCoordinatorStatus>): void {
    const next: AnalysisCoordinatorStatus = {
      ...this.status,
      ...patch,
    };
    this.status = next;
    this.deps.onStatusChanged(next);
  }

  private requestSchedule(): void {
    if (this.disposed || this.schedulePending) {
      return;
    }
    this.schedulePending = true;
    queueMicrotask(() => {
      this.schedulePending = false;
      if (!this.disposed && !this.loopRunning) {
        void this.runLoop();
      }
    });
  }

  private pickNextTarget():
    | {
        readonly priority: 'opened_game' | 'queue';
        readonly game: ChessGameSummary;
        readonly inlinePgn: string | null;
      }
    | null {
    if (this.disposed || this.liveActive || this.context.isTabHidden) {
      return null;
    }

    // Priority 2: Opened unanalysed game in Analyse
    if (this.context.isAnalyseActive) {
      const opened = this.context.openedGame;
      if (!opened || !this.context.openedGamePgn) {
        return null;
      }
      if (this.skippedUrlsThisSession.has(opened.url)) {
        return null;
      }
      const existing = this.analysesByUrl.get(opened.url);
      if (existing?.isComplete && existing.analysisVersion >= ANALYSIS_VERSION) {
        return null;
      }
      return {
        priority: 'opened_game',
        game: opened,
        inlinePgn: this.context.openedGamePgn,
      };
    }

    // Priority 3: Background queue (only when not in Analyse and not paused)
    if (this.context.queuePaused) {
      return null;
    }

    for (const game of this.gamesNewestFirst) {
      if (this.skippedUrlsThisSession.has(game.url)) {
        continue;
      }
      const existing = this.analysesByUrl.get(game.url);
      if (!existing?.isComplete || existing.analysisVersion < ANALYSIS_VERSION) {
        return {
          priority: 'queue',
          game,
          inlinePgn: null,
        };
      }
    }

    return null;
  }

  private async runLoop(): Promise<void> {
    if (this.loopRunning || this.disposed) {
      return;
    }
    this.loopRunning = true;
    let shouldReschedule = false;

    try {
      while (!this.disposed) {
        const target = this.pickNextTarget();
        if (!target) {
          break;
        }

        const runGen = this.loopGeneration;
        const outcome = await this.evaluateGame(
          target.game,
          target.inlinePgn,
          target.priority,
          runGen,
        );
        if (outcome === 'skipped') {
          // Continue with the next game cleanly; never stop the entire queue
          continue;
        }
        if (outcome === 'preempted' || runGen !== this.loopGeneration) {
          shouldReschedule = true;
          break;
        }
      }
    } finally {
      this.loopRunning = false;
      if (!this.liveActive) {
        this.emitStatus({
          mode:
            this.context.queuePaused && !this.context.isAnalyseActive
              ? 'paused'
              : this.context.isTabHidden
                ? 'paused'
                : 'idle',
          activeGameUrl: null,
          activeOpponent: null,
          currentDonePositions: 0,
          currentTotalPositions: 0,
        });
      }
      if (shouldReschedule && !this.disposed && this.pickNextTarget() !== null) {
        this.requestSchedule();
      }
    }
  }

  private skipGameWithNotice(url: string, notice: string): 'skipped' {
    this.skippedUrlsThisSession.add(url);
    this.emitStatus({ notice });
    return 'skipped';
  }

  private async evaluateGame(
    game: ChessGameSummary,
    inlinePgn: string | null,
    priority: 'opened_game' | 'queue',
    runGen: number,
  ): Promise<EvaluateOutcome> {
    const isStale = () =>
      this.disposed || runGen !== this.loopGeneration || this.liveActive;

    let pgn: string | null = null;
    try {
      pgn = inlinePgn ?? (await this.deps.loadPgn(game));
    } catch {
      pgn = null;
    }
    if (isStale()) return 'preempted';

    if (!pgn) {
      return this.skipGameWithNotice(
        game.url,
        `Skipped game vs ${game.opponentUsername} (moves unavailable).`,
      );
    }

    const replay = parseGameReplay(pgn);
    if (replay.error) {
      return this.skipGameWithNotice(
        game.url,
        `Skipped game vs ${game.opponentUsername} (could not parse PGN).`,
      );
    }

    let openingsBook: OpeningsBook | null = null;
    try {
      openingsBook = await this.deps.loadOpenings();
    } catch {
      openingsBook = null;
    }
    if (isStale()) return 'preempted';

    const existing = this.analysesByUrl.get(game.url);
    const canResume =
      existing &&
      existing.depth === SAVED_LABEL_DEPTH &&
      existing.analysisVersion === ANALYSIS_VERSION &&
      existing.totalPlies === replay.totalPlies;

    const positions: Record<number, StoredPositionEval> = canResume
      ? { ...existing.positions }
      : {};
    let activeElapsedMs = canResume ? existing.activeElapsedMs : 0;

    const pliesMeta: Record<number, StoredPlyMeta> = canResume
      ? { ...existing.pliesMeta }
      : buildPliesMetaFromReplay(replay, openingsBook);

    // Score terminal positions (including stalemate/draws as 50) without calling engine
    for (let ply = 0; ply <= replay.totalPlies; ply += 1) {
      const plyObj = replay.plies[ply];
      if (!plyObj) continue;
      if (plyObj.isGameOver && !positions[ply]) {
        positions[ply] = {
          ply,
          depth: 0,
          score: null,
          bestMoveUci: null,
          topMoves: [],
          timedOut: false,
          terminalOutcome: plyObj.terminalOutcome,
        };
      }
    }

    const totalPositions = replay.totalPlies + 1;
    const countDone = () => Object.keys(positions).length;

    const buildRecord = (isComplete: boolean): CachedGameAnalysisRecord => {
      const nowMs = Date.now();
      const base: CachedGameAnalysisRecord = {
        url: game.url,
        analysisVersion: ANALYSIS_VERSION,
        depth: SAVED_LABEL_DEPTH,
        totalPlies: replay.totalPlies,
        isStandardStart: replay.initialFen === null,
        positions: { ...positions },
        pliesMeta: { ...pliesMeta },
        activeElapsedMs,
        isComplete,
        completedAt: isComplete ? nowMs : undefined,
        updatedAt: nowMs,
      };
      if (!isComplete) {
        return base;
      }
      return {
        ...base,
        insightsMeta: buildSavedGameInsightsMeta(replay, base, openingsBook),
      };
    };

    const persistSafely = async (rec: CachedGameAnalysisRecord): Promise<boolean> => {
      if (isStale()) {
        return false;
      }
      this.analysesByUrl.set(game.url, rec);
      const saveOp = this.deps.saveAnalysis(rec);
      this.activeSavePromise = saveOp.then(
        () => undefined,
        () => undefined,
      );
      try {
        await saveOp;
      } finally {
        this.activeSavePromise = null;
      }
      return !isStale();
    };

    if (countDone() >= totalPositions) {
      const doneRecord = buildRecord(true);
      const stillValid = await persistSafely(doneRecord);
      if (!stillValid) return 'preempted';
      this.deps.onRecordUpdated(doneRecord);
      this.recomputeDurationStats();
      return 'done';
    }

    this.emitStatus({
      mode: priority,
      activeGameUrl: game.url,
      activeOpponent: game.opponentUsername,
      currentDonePositions: countDone(),
      currentTotalPositions: totalPositions,
      error: null,
    });

    for (let ply = 0; ply <= replay.totalPlies; ply += 1) {
      if (positions[ply]) {
        continue;
      }
      if (isStale()) {
        return 'preempted';
      }

      const plyObj = replay.plies[ply];
      if (!plyObj) continue;

      const sendNewGame = this.lastEngineGameUrl !== game.url;
      this.lastEngineGameUrl = game.url;

      const t0 = this.now();
      const stepRes = await this.runSingleEnginePosition({
        positionCommand: buildUciPositionCommand(replay, ply),
        fen: plyObj.fen,
        turn: plyObj.turn,
        depth: SAVED_LABEL_DEPTH,
        movetimeMs: this.positionMovetimeMs,
        multipv: 3,
        newGame: sendNewGame,
        runGen,
      });

      if (stepRes.cancelled || isStale()) {
        return 'preempted';
      }
      if (stepRes.error !== null) {
        return this.skipGameWithNotice(
          game.url,
          `Skipped game vs ${game.opponentUsername} (engine error).`,
        );
      }

      const elapsed = Math.max(0, this.now() - t0);
      activeElapsedMs += elapsed;

      const evalResult = stepRes.analysis!;
      const timedOut = Boolean(evalResult.timedOut);
      positions[ply] = {
        ply,
        depth: evalResult.depth,
        score: timedOut ? null : (evalResult.lines[0]?.score ?? null),
        bestMoveUci: timedOut ? null : evalResult.bestMoveUci,
        topMoves: timedOut
          ? []
          : evalResult.lines
              .filter((line) => line.bestMoveUci !== null)
              .map((line) => ({
                uci: line.bestMoveUci!,
                score: line.score,
                pvUcis: line.uciMoves.slice(0, 6),
              })),
        timedOut,
        terminalOutcome: null,
      };

      const isComplete = countDone() >= totalPositions;
      const partialOrDoneRecord = buildRecord(isComplete);
      const stillValid = await persistSafely(partialOrDoneRecord);
      if (!stillValid) {
        return 'preempted';
      }

      this.deps.onRecordUpdated(partialOrDoneRecord);
      if (isComplete) {
        this.recomputeDurationStats();
      }
      this.emitStatus({
        mode: priority,
        activeGameUrl: game.url,
        activeOpponent: game.opponentUsername,
        currentDonePositions: countDone(),
        currentTotalPositions: totalPositions,
      });
    }

    return 'done';
  }

  private runSingleEnginePosition(params: {
    readonly positionCommand: string;
    readonly fen: string;
    readonly turn: Color;
    readonly depth: number;
    readonly movetimeMs: number;
    readonly multipv: number;
    readonly newGame: boolean;
    readonly runGen: number;
  }): Promise<
    | { readonly cancelled: true; readonly analysis?: undefined; readonly error?: undefined }
    | { readonly cancelled: false; readonly analysis: EngineAnalysis; readonly error: null }
    | { readonly cancelled: false; readonly analysis?: undefined; readonly error: string }
  > {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (
        payload:
          | { readonly cancelled: true }
          | { readonly cancelled: false; readonly analysis: EngineAnalysis; readonly error: null }
          | { readonly cancelled: false; readonly error: string },
      ) => {
        if (settled) return;
        settled = true;
        if (this.activeStepCanceller === cancelFn) {
          this.activeStepCanceller = null;
        }
        resolve(payload);
      };

      const cancelFn = () => {
        finish({ cancelled: true });
      };
      this.activeStepCanceller = cancelFn;

      this.deps.engine.analyzePosition({
        positionCommand: params.positionCommand,
        fen: params.fen,
        turn: params.turn,
        depth: params.depth,
        movetimeMs: params.movetimeMs,
        multipv: params.multipv,
        newGame: params.newGame,
        onUpdate: () => undefined,
        onComplete: (analysis) => {
          if (this.disposed || params.runGen !== this.loopGeneration) {
            finish({ cancelled: true });
            return;
          }
          finish({ cancelled: false, analysis, error: null });
        },
        onError: (msg) => {
          if (this.disposed || params.runGen !== this.loopGeneration) {
            finish({ cancelled: true });
            return;
          }
          finish({ cancelled: false, error: msg });
        },
      });
    });
  }
}
