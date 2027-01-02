import type { Color } from 'chess.js';
import {
  ANALYSIS_VERSION,
  SAVED_LABEL_DEPTH,
  type CachedGameAnalysisRecord,
  type StoredPlyMeta,
  type StoredPositionEval,
} from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import type { OpeningsBook } from '../chess/openings';
import type { EngineAnalysis } from '../chess/uci';
import {
  buildUciCommandFromSteps,
  createClassificationProcessor,
  yieldToMainThread,
  type ClassificationProcessor,
} from './classificationWorkerClient';
import type { AnalyzePositionRequest } from './stockfishEngine';

export const BACKGROUND_MOVETIME_MS = 25000;
export const STATUS_THROTTLE_MS = 500;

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
  readonly interactionPaused: boolean;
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
  readonly initialQueuePaused?: boolean;
  readonly processor?: ClassificationProcessor;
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
 * directly from their PGN without re-running Stockfish, one game at a time in the
 * classification worker (or yielded fallback) so UI taps remain responsive.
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
  readonly processor?: ClassificationProcessor;
  readonly onRecordUpgraded?: (record: CachedGameAnalysisRecord) => void;
  readonly isCancelled?: () => boolean;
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

  const ownsProcessor = !params.processor;
  const processor = params.processor ?? createClassificationProcessor();

  try {
    const openingsReady = await processor.initOpenings(params.loadOpenings);
    if (!openingsReady) {
      // Keep stale records untouched if openings book isn't available yet
      for (const rec of stale) {
        result.set(rec.url, rec);
      }
      return result;
    }

    const nowMs = params.nowMs ?? Date.now();
    for (const rec of stale) {
      if (params.isCancelled?.()) {
        break;
      }

      const pgn = await params.loadPgn(rec.url);
      if (params.isCancelled?.()) {
        break;
      }
      if (!pgn) {
        await params.deleteAnalysis(rec.url);
        await yieldToMainThread();
        continue;
      }

      const outcome = await processor.upgradeRecord({
        record: rec,
        pgn,
        nowMs,
        loadOpenings: params.loadOpenings,
      });
      if (params.isCancelled?.()) {
        break;
      }

      if (!outcome.ok) {
        if (outcome.reason === 'invalid_pgn') {
          await params.deleteAnalysis(rec.url);
        } else {
          result.set(rec.url, rec);
        }
        await yieldToMainThread();
        continue;
      }

      await params.saveAnalysis(outcome.upgraded);
      result.set(outcome.upgraded.url, outcome.upgraded);
      params.onRecordUpgraded?.(outcome.upgraded);
      await yieldToMainThread();
    }

    return result;
  } finally {
    if (ownsProcessor) {
      processor.dispose();
    }
  }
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
  private readonly processor: ClassificationProcessor;
  private readonly ownsProcessor: boolean;

  private gamesNewestFirst: readonly ChessGameSummary[] = [];
  private analysesByUrl = new Map<string, CachedGameAnalysisRecord>();
  private skippedUrlsThisSession = new Set<string>();
  private pendingUpgradeUrls = new Set<string>();
  private context: CoordinatorContext;

  private liveActive = false;
  private interactionPaused = false;
  private activePriority: 'opened_game' | 'queue' | null = null;
  private lastEngineGameUrl: string | null = null;

  private loopRunning = false;
  private loopGeneration = 0;
  private activeStepCanceller: (() => void) | null = null;
  private activeSavePromise: Promise<void> | null = null;
  private schedulePending = false;
  private disposed = false;

  private statusListeners = new Set<() => void>();
  private lastStatusNotifyAt: number | null = null;
  private statusFlushTimer: ReturnType<typeof setTimeout> | null = null;

  private status: AnalysisCoordinatorStatus;

  constructor(deps: CoordinatorDependencies) {
    this.deps = deps;
    this.now = deps.now ?? (() => performance.now());
    this.positionMovetimeMs = deps.positionMovetimeMs ?? BACKGROUND_MOVETIME_MS;
    this.ownsProcessor = !deps.processor;
    this.processor = deps.processor ?? createClassificationProcessor();

    const initialQueuePaused = Boolean(deps.initialQueuePaused);
    this.context = {
      isAnalyseActive: false,
      openedGame: null,
      openedGamePgn: null,
      isTabHidden: false,
      queuePaused: initialQueuePaused,
    };
    this.status = {
      mode: initialQueuePaused ? 'paused' : 'idle',
      activeGameUrl: null,
      activeOpponent: null,
      currentDonePositions: 0,
      currentTotalPositions: 0,
      queuePaused: initialQueuePaused,
      interactionPaused: false,
      isAnalyseActive: false,
      isTabHidden: false,
      lastGameDurationMs: null,
      averageGameDurationMs: null,
      error: null,
      notice: null,
    };
  }

  getStatus(): AnalysisCoordinatorStatus {
    return this.status;
  }

  subscribeStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  setPendingUpgradeUrls(urls: Iterable<string>): void {
    this.pendingUpgradeUrls = new Set(urls);
  }

  applyUpgradedRecords(records: readonly CachedGameAnalysisRecord[]): void {
    if (this.disposed || records.length === 0) return;
    for (const rec of records) {
      this.pendingUpgradeUrls.delete(rec.url);
      this.analysesByUrl.set(rec.url, rec);
    }
    this.recomputeDurationStats();
    this.requestSchedule();
  }

  setInteractionPaused(paused: boolean): void {
    if (this.disposed || this.interactionPaused === paused) {
      return;
    }
    this.interactionPaused = paused;
    if (paused && this.activePriority === 'queue') {
      this.cancelBackgroundRun();
      if (!this.liveActive) {
        this.deps.engine.stop();
      }
    }
    this.updateModeStatus();
    if (!paused) {
      this.requestSchedule();
    }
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

    this.emitStatus(
      {
        mode: 'live',
        activeGameUrl: req.gameUrl,
        error: null,
      },
      true,
    );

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
    this.pendingUpgradeUrls.clear();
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

    this.emitStatus(
      {
        mode: this.context.queuePaused ? 'paused' : 'idle',
        activeGameUrl: null,
        activeOpponent: null,
        currentDonePositions: 0,
        currentTotalPositions: 0,
        lastGameDurationMs: null,
        averageGameDurationMs: null,
        error: null,
        notice: null,
      },
      true,
    );
  }

  dispose(): void {
    this.disposed = true;
    this.liveActive = false;
    if (this.statusFlushTimer !== null) {
      clearTimeout(this.statusFlushTimer);
      this.statusFlushTimer = null;
    }
    this.statusListeners.clear();
    this.cancelBackgroundRun();
    this.deps.engine.dispose();
    if (this.ownsProcessor) {
      this.processor.dispose();
    }
  }

  private cancelBackgroundRun(): void {
    this.loopGeneration += 1;
    if (this.activeStepCanceller) {
      const cancel = this.activeStepCanceller;
      this.activeStepCanceller = null;
      cancel();
    }
  }

  private recomputeDurationStats(emit = true): Partial<AnalysisCoordinatorStatus> {
    const completed = Array.from(this.analysesByUrl.values())
      .filter((r) => r.isComplete && r.activeElapsedMs > 0)
      .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));

    if (completed.length === 0) {
      const patch: Partial<AnalysisCoordinatorStatus> = {
        lastGameDurationMs: null,
        averageGameDurationMs: null,
      };
      if (
        emit &&
        (this.status.lastGameDurationMs !== null ||
          this.status.averageGameDurationMs !== null)
      ) {
        this.emitStatus(patch, true);
      }
      return patch;
    }

    const totalMs = completed.reduce((acc, r) => acc + r.activeElapsedMs, 0);
    const lastMs = completed[0]!.activeElapsedMs;
    const avgMs = totalMs / completed.length;
    const patch: Partial<AnalysisCoordinatorStatus> = {
      lastGameDurationMs: lastMs,
      averageGameDurationMs: avgMs,
    };
    if (
      emit &&
      (this.status.lastGameDurationMs !== lastMs ||
        this.status.averageGameDurationMs !== avgMs)
    ) {
      this.emitStatus(patch, true);
    }
    return patch;
  }

  private updateModeStatus(): void {
    let mode: AnalyserMode = this.status.mode;
    if (this.liveActive) {
      mode = 'live';
    } else if (this.context.isTabHidden) {
      mode = 'paused';
    } else if (
      !this.context.isAnalyseActive &&
      (this.context.queuePaused || this.interactionPaused)
    ) {
      mode = 'paused';
    } else if (!this.loopRunning) {
      mode = 'idle';
    }

    this.emitStatus(
      {
        mode,
        queuePaused: this.context.queuePaused,
        interactionPaused: this.interactionPaused,
        isAnalyseActive: this.context.isAnalyseActive,
        isTabHidden: this.context.isTabHidden,
      },
      true,
    );
  }

  private dispatchStatusNotifications(): void {
    this.lastStatusNotifyAt = this.now();
    this.deps.onStatusChanged(this.status);
    for (const listener of this.statusListeners) {
      listener();
    }
  }

  private emitStatus(patch: Partial<AnalysisCoordinatorStatus>, immediate = false): void {
    const prev = this.status;
    const next: AnalysisCoordinatorStatus = {
      ...prev,
      ...patch,
    };

    const changed =
      prev.mode !== next.mode ||
      prev.activeGameUrl !== next.activeGameUrl ||
      prev.activeOpponent !== next.activeOpponent ||
      prev.currentDonePositions !== next.currentDonePositions ||
      prev.currentTotalPositions !== next.currentTotalPositions ||
      prev.queuePaused !== next.queuePaused ||
      prev.interactionPaused !== next.interactionPaused ||
      prev.isAnalyseActive !== next.isAnalyseActive ||
      prev.isTabHidden !== next.isTabHidden ||
      prev.lastGameDurationMs !== next.lastGameDurationMs ||
      prev.averageGameDurationMs !== next.averageGameDurationMs ||
      prev.error !== next.error ||
      prev.notice !== next.notice;

    if (!changed) {
      return;
    }

    const structuralChange =
      prev.mode !== next.mode ||
      prev.activeGameUrl !== next.activeGameUrl ||
      prev.queuePaused !== next.queuePaused ||
      prev.interactionPaused !== next.interactionPaused ||
      prev.isAnalyseActive !== next.isAnalyseActive ||
      prev.isTabHidden !== next.isTabHidden ||
      prev.lastGameDurationMs !== next.lastGameDurationMs ||
      prev.averageGameDurationMs !== next.averageGameDurationMs ||
      prev.error !== next.error ||
      prev.notice !== next.notice;

    this.status = next;

    if (immediate || structuralChange) {
      if (this.statusFlushTimer !== null) {
        clearTimeout(this.statusFlushTimer);
        this.statusFlushTimer = null;
      }
      this.dispatchStatusNotifications();
      return;
    }

    const elapsed =
      this.lastStatusNotifyAt === null ? Infinity : this.now() - this.lastStatusNotifyAt;

    if (elapsed >= STATUS_THROTTLE_MS) {
      if (this.statusFlushTimer !== null) {
        clearTimeout(this.statusFlushTimer);
        this.statusFlushTimer = null;
      }
      this.dispatchStatusNotifications();
      return;
    }

    if (this.statusFlushTimer === null && !this.disposed) {
      const waitMs = Math.max(16, Math.ceil(STATUS_THROTTLE_MS - elapsed));
      this.statusFlushTimer = setTimeout(() => {
        this.statusFlushTimer = null;
        if (!this.disposed) {
          this.dispatchStatusNotifications();
        }
      }, waitMs);
    }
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
    if (this.context.queuePaused || this.interactionPaused) {
      return null;
    }

    for (const game of this.gamesNewestFirst) {
      if (this.skippedUrlsThisSession.has(game.url)) {
        continue;
      }
      if (this.pendingUpgradeUrls.has(game.url)) {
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
        this.activePriority = target.priority;
        let outcome: EvaluateOutcome;
        try {
          outcome = await this.evaluateGame(
            target.game,
            target.inlinePgn,
            target.priority,
            runGen,
          );
        } finally {
          if (this.activePriority === target.priority) {
            this.activePriority = null;
          }
        }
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
      this.activePriority = null;
      if (!this.liveActive) {
        const pausedMode =
          this.context.isTabHidden ||
          (!this.context.isAnalyseActive &&
            (this.context.queuePaused || this.interactionPaused));
        this.emitStatus(
          {
            mode: pausedMode ? 'paused' : 'idle',
            activeGameUrl: null,
            activeOpponent: null,
            currentDonePositions: 0,
            currentTotalPositions: 0,
            interactionPaused: this.interactionPaused,
          },
          true,
        );
      }
      if (shouldReschedule && !this.disposed && this.pickNextTarget() !== null) {
        this.requestSchedule();
      }
    }
  }

  private skipGameWithNotice(url: string, notice: string): 'skipped' {
    this.skippedUrlsThisSession.add(url);
    this.emitStatus({ notice }, true);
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

    const prepared = await this.processor.prepareGame({
      pgn,
      loadOpenings: this.deps.loadOpenings,
    });
    if (isStale()) return 'preempted';

    if (prepared.error) {
      return this.skipGameWithNotice(
        game.url,
        `Skipped game vs ${game.opponentUsername} (could not parse PGN).`,
      );
    }

    const existing = this.analysesByUrl.get(game.url);
    const canResume =
      existing &&
      existing.depth === SAVED_LABEL_DEPTH &&
      existing.analysisVersion === ANALYSIS_VERSION &&
      existing.totalPlies === prepared.totalPlies;

    const positions: Record<number, StoredPositionEval> = canResume
      ? { ...existing.positions }
      : {};
    let activeElapsedMs = canResume ? existing.activeElapsedMs : 0;

    const pliesMeta: Record<number, StoredPlyMeta> = canResume
      ? { ...existing.pliesMeta }
      : { ...prepared.pliesMeta };

    // Score terminal positions (including stalemate/draws as 50) without calling engine
    for (let ply = 0; ply <= prepared.totalPlies; ply += 1) {
      const plyObj = prepared.plySteps[ply];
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

    const totalPositions = prepared.totalPlies + 1;
    const countDone = () => Object.keys(positions).length;

    const buildBaseRecord = (isComplete: boolean): CachedGameAnalysisRecord => {
      const nowMs = Date.now();
      return {
        url: game.url,
        analysisVersion: ANALYSIS_VERSION,
        depth: SAVED_LABEL_DEPTH,
        totalPlies: prepared.totalPlies,
        isStandardStart: prepared.isStandardStart,
        positions: { ...positions },
        pliesMeta: { ...pliesMeta },
        activeElapsedMs,
        isComplete,
        completedAt: isComplete ? nowMs : undefined,
        updatedAt: nowMs,
      };
    };

    const buildCompleteRecord = async (): Promise<CachedGameAnalysisRecord | null> => {
      const base = buildBaseRecord(true);
      const insightsMeta =
        existing?.insightsMeta ??
        (await this.processor.finalizeInsights({
          pgn,
          record: base,
          loadOpenings: this.deps.loadOpenings,
        }));
      if (isStale()) {
        return null;
      }
      return insightsMeta ? { ...base, insightsMeta } : base;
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
      const doneRecord = await buildCompleteRecord();
      if (!doneRecord) return 'preempted';
      const stillValid = await persistSafely(doneRecord);
      if (!stillValid) return 'preempted';
      this.deps.onRecordUpdated(doneRecord);
      this.recomputeDurationStats();
      return 'done';
    }

    this.emitStatus(
      {
        mode: priority,
        activeGameUrl: game.url,
        activeOpponent: game.opponentUsername,
        currentDonePositions: countDone(),
        currentTotalPositions: totalPositions,
        error: null,
      },
      true,
    );

    for (let ply = 0; ply <= prepared.totalPlies; ply += 1) {
      if (positions[ply]) {
        continue;
      }
      if (isStale()) {
        return 'preempted';
      }

      const plyObj = prepared.plySteps[ply];
      if (!plyObj) continue;

      const sendNewGame = this.lastEngineGameUrl !== game.url;
      this.lastEngineGameUrl = game.url;

      const t0 = this.now();
      const stepRes = await this.runSingleEnginePosition({
        positionCommand: buildUciCommandFromSteps(
          prepared.initialFen,
          prepared.plySteps,
          ply,
        ),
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
      const partialOrDoneRecord = isComplete
        ? await buildCompleteRecord()
        : buildBaseRecord(false);
      if (!partialOrDoneRecord) {
        return 'preempted';
      }

      const stillValid = await persistSafely(partialOrDoneRecord);
      if (!stillValid) {
        return 'preempted';
      }

      // Queue updates UI state only when the full game finishes; opened game updates live.
      if (priority === 'opened_game' || isComplete) {
        this.deps.onRecordUpdated(partialOrDoneRecord);
      }
      const durationPatch = isComplete ? this.recomputeDurationStats(false) : {};
      this.emitStatus(
        {
          mode: priority,
          activeGameUrl: game.url,
          activeOpponent: game.opponentUsername,
          currentDonePositions: countDone(),
          currentTotalPositions: totalPositions,
          ...durationPatch,
        },
        isComplete,
      );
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
