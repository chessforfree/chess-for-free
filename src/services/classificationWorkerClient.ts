import {
  ANALYSIS_VERSION,
  buildPliesMetaFromReplay,
  buildSavedGameInsightsMeta,
  type CachedGameAnalysisRecord,
  type SavedGameInsightsMeta,
} from '../chess/classification';
import type { OpeningsBook } from '../chess/openings';
import { parseGameReplay } from '../chess/replay';
import { publicAssetUrl } from '../utils/assets';
import type {
  ClassificationWorkerRequest,
  ClassificationWorkerResponse,
  PreparedGamePayload,
  WorkerPlyStep,
} from './classificationWorker';

export type { PreparedGamePayload, WorkerPlyStep };

export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function buildUciCommandFromSteps(
  initialFen: string | null,
  steps: readonly WorkerPlyStep[],
  plyIndex: number,
): string {
  const clamped = Math.max(0, Math.min(steps.length - 1, Math.trunc(plyIndex)));
  const moves: string[] = [];
  for (let i = 1; i <= clamped; i += 1) {
    const uci = steps[i]?.uci;
    if (uci) {
      moves.push(uci);
    }
  }
  const base = initialFen ? `position fen ${initialFen}` : 'position startpos';
  return moves.length > 0 ? `${base} moves ${moves.join(' ')}` : base;
}

export interface ClassificationProcessor {
  initOpenings(loadOpenings: () => Promise<OpeningsBook | null>): Promise<boolean>;
  upgradeRecord(params: {
    readonly record: CachedGameAnalysisRecord;
    readonly pgn: string;
    readonly nowMs: number;
    readonly loadOpenings: () => Promise<OpeningsBook | null>;
  }): Promise<
    | { readonly ok: true; readonly upgraded: CachedGameAnalysisRecord }
    | { readonly ok: false; readonly reason: 'invalid_pgn' | 'no_openings' }
  >;
  prepareGame(params: {
    readonly pgn: string;
    readonly loadOpenings: () => Promise<OpeningsBook | null>;
  }): Promise<PreparedGamePayload>;
  finalizeInsights(params: {
    readonly pgn: string;
    readonly record: CachedGameAnalysisRecord;
    readonly loadOpenings: () => Promise<OpeningsBook | null>;
  }): Promise<SavedGameInsightsMeta | null>;
  dispose(): void;
}

export function createClassificationProcessor(
  useWorker = typeof Worker !== 'undefined',
): ClassificationProcessor {
  let worker: Worker | null = null;
  let nextId = 1;
  let disposed = false;
  let openingsInitialized = false;
  const pending = new Map<
    number,
    { resolve: (res: ClassificationWorkerResponse) => void; reject: (err: Error) => void }
  >();

  const ensureWorker = (): Worker | null => {
    if (!useWorker || disposed || typeof Worker === 'undefined') {
      return null;
    }
    if (worker) {
      return worker;
    }
    try {
      const w = new Worker(new URL('./classificationWorker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (ev: MessageEvent<ClassificationWorkerResponse>) => {
        const res = ev.data;
        if (!res) return;
        const entry = pending.get(res.id);
        if (entry) {
          pending.delete(res.id);
          entry.resolve(res);
        }
      };
      w.onerror = () => {
        for (const entry of pending.values()) {
          entry.reject(new Error('Classification worker failed'));
        }
        pending.clear();
        try {
          w.terminate();
        } catch {
          // Ignore terminate error
        }
        worker = null;
        openingsInitialized = false;
      };
      worker = w;
      return w;
    } catch {
      return null;
    }
  };

  const callWorker = (
    buildMsg: (id: number) => ClassificationWorkerRequest,
  ): Promise<ClassificationWorkerResponse> | null => {
    const w = ensureWorker();
    if (!w) return null;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      w.postMessage(buildMsg(id));
    });
  };

  const resolveOpeningsUrl = (): string => {
    const rel = publicAssetUrl('openings/openings.json');
    if (typeof window !== 'undefined' && window.location?.origin) {
      return new URL(rel, window.location.origin).href;
    }
    return rel;
  };

  const ensureWorkerOpenings = async (): Promise<boolean> => {
    if (openingsInitialized) return true;
    const p = callWorker((id) => ({
      id,
      type: 'INIT_OPENINGS',
      openingsUrl: resolveOpeningsUrl(),
    }));
    if (!p) return false;
    try {
      const res = await p;
      openingsInitialized = res.type === 'INIT_OPENINGS' && res.ok;
      return openingsInitialized;
    } catch {
      return false;
    }
  };

  return {
    async initOpenings(loadOpenings) {
      const w = ensureWorker();
      if (w) {
        return ensureWorkerOpenings();
      }
      const book = await loadOpenings();
      return book !== null;
    },

    async upgradeRecord({ record, pgn, nowMs, loadOpenings }) {
      const w = ensureWorker();
      if (w && (await ensureWorkerOpenings())) {
        const p = callWorker((id) => ({
          id,
          type: 'UPGRADE_RECORD',
          record,
          pgn,
          nowMs,
        }));
        if (p) {
          try {
            const res = await p;
            if (res.type === 'UPGRADE_RECORD') {
              return res.ok
                ? { ok: true, upgraded: res.upgraded }
                : { ok: false, reason: res.reason };
            }
          } catch {
            // Fall through to yielded main-thread fallback if worker crashed
          }
        }
      }

      // Yielded fallback (one game at a time so taps always win)
      await yieldToMainThread();
      const book = await loadOpenings();
      if (!book) {
        return { ok: false, reason: 'no_openings' };
      }
      const replay = parseGameReplay(pgn);
      if (replay.error) {
        return { ok: false, reason: 'invalid_pgn' };
      }
      await yieldToMainThread();
      const updatedPliesMeta = buildPliesMetaFromReplay(replay, book);
      const baseUpgraded: CachedGameAnalysisRecord = {
        ...record,
        analysisVersion: ANALYSIS_VERSION,
        totalPlies: replay.totalPlies,
        isStandardStart: replay.initialFen === null,
        pliesMeta: updatedPliesMeta,
        updatedAt: nowMs,
      };
      const insightsMeta = buildSavedGameInsightsMeta(replay, baseUpgraded, book);
      return {
        ok: true,
        upgraded: { ...baseUpgraded, insightsMeta },
      };
    },

    async prepareGame({ pgn, loadOpenings }) {
      const w = ensureWorker();
      if (w && (await ensureWorkerOpenings())) {
        const p = callWorker((id) => ({
          id,
          type: 'PREPARE_GAME',
          pgn,
        }));
        if (p) {
          try {
            const res = await p;
            if (res.type === 'PREPARE_GAME') {
              return res.payload;
            }
          } catch {
            // Fall back cleanly
          }
        }
      }

      await yieldToMainThread();
      const replay = parseGameReplay(pgn);
      if (replay.error) {
        return {
          error: replay.error,
          totalPlies: 0,
          initialFen: null,
          isStandardStart: true,
          pliesMeta: {},
          plySteps: [],
        };
      }
      const book = await loadOpenings().catch(() => null);
      await yieldToMainThread();
      const pliesMeta = buildPliesMetaFromReplay(replay, book);
      const plySteps: WorkerPlyStep[] = replay.plies.map((ply) => ({
        ply: ply.ply,
        fen: ply.fen,
        turn: ply.turn,
        uci: ply.uci,
        isGameOver: ply.isGameOver,
        terminalOutcome: ply.terminalOutcome,
      }));
      return {
        error: null,
        totalPlies: replay.totalPlies,
        initialFen: replay.initialFen,
        isStandardStart: replay.initialFen === null,
        pliesMeta,
        plySteps,
      };
    },

    async finalizeInsights({ pgn, record, loadOpenings }) {
      const w = ensureWorker();
      if (w && (await ensureWorkerOpenings())) {
        const p = callWorker((id) => ({
          id,
          type: 'FINALIZE_INSIGHTS',
          pgn,
          record,
        }));
        if (p) {
          try {
            const res = await p;
            if (res.type === 'FINALIZE_INSIGHTS') {
              return res.insightsMeta;
            }
          } catch {
            // Fall back cleanly
          }
        }
      }

      await yieldToMainThread();
      const replay = parseGameReplay(pgn);
      if (replay.error) return null;
      const book = await loadOpenings().catch(() => null);
      return buildSavedGameInsightsMeta(replay, record, book);
    },

    dispose() {
      disposed = true;
      for (const entry of pending.values()) {
        entry.reject(new Error('Classification processor disposed'));
      }
      pending.clear();
      try {
        worker?.terminate();
      } catch {
        // Ignore terminate error
      }
      worker = null;
    },
  };
}
