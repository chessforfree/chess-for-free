import {
  ANALYSIS_VERSION,
  buildPliesMetaFromReplay,
  buildSavedGameInsightsMeta,
  type CachedGameAnalysisRecord,
  type SavedGameInsightsMeta,
  type StoredPlyMeta,
} from '../chess/classification';
import { createOpeningsBook, type OpeningsBook } from '../chess/openings';
import { parseGameReplay, type TerminalOutcome } from '../chess/replay';
import type { Color } from 'chess.js';

export interface WorkerPlyStep {
  readonly ply: number;
  readonly fen: string;
  readonly turn: Color;
  readonly uci: string | null;
  readonly isGameOver: boolean;
  readonly terminalOutcome: TerminalOutcome | null;
}

export interface PreparedGamePayload {
  readonly error: string | null;
  readonly totalPlies: number;
  readonly initialFen: string | null;
  readonly isStandardStart: boolean;
  readonly pliesMeta: Record<number, StoredPlyMeta>;
  readonly plySteps: readonly WorkerPlyStep[];
}

export type ClassificationWorkerRequest =
  | {
      readonly id: number;
      readonly type: 'INIT_OPENINGS';
      readonly openingsUrl: string;
    }
  | {
      readonly id: number;
      readonly type: 'UPGRADE_RECORD';
      readonly record: CachedGameAnalysisRecord;
      readonly pgn: string;
      readonly nowMs: number;
    }
  | {
      readonly id: number;
      readonly type: 'PREPARE_GAME';
      readonly pgn: string;
    }
  | {
      readonly id: number;
      readonly type: 'FINALIZE_INSIGHTS';
      readonly pgn: string;
      readonly record: CachedGameAnalysisRecord;
    };

export type ClassificationWorkerResponse =
  | { readonly id: number; readonly type: 'INIT_OPENINGS'; readonly ok: boolean }
  | {
      readonly id: number;
      readonly type: 'UPGRADE_RECORD';
      readonly ok: true;
      readonly upgraded: CachedGameAnalysisRecord;
    }
  | {
      readonly id: number;
      readonly type: 'UPGRADE_RECORD';
      readonly ok: false;
      readonly reason: 'invalid_pgn' | 'no_openings';
    }
  | {
      readonly id: number;
      readonly type: 'PREPARE_GAME';
      readonly payload: PreparedGamePayload;
    }
  | {
      readonly id: number;
      readonly type: 'FINALIZE_INSIGHTS';
      readonly insightsMeta: SavedGameInsightsMeta | null;
    };

let openingsBook: OpeningsBook | null = null;
let openingsPromise: Promise<OpeningsBook | null> | null = null;

async function ensureOpeningsBook(openingsUrl?: string): Promise<OpeningsBook | null> {
  if (openingsBook) {
    return openingsBook;
  }
  if (!openingsUrl) {
    return null;
  }
  if (!openingsPromise) {
    openingsPromise = fetch(openingsUrl)
      .then(async (res) => {
        if (!res.ok) return null;
        const data = (await res.json()) as Record<string, string>;
        openingsBook = createOpeningsBook(data);
        return openingsBook;
      })
      .catch(() => null);
  }
  return openingsPromise;
}

if (typeof self !== 'undefined') {
  let lastOpeningsUrl: string | undefined;

  self.onmessage = async (event: MessageEvent<ClassificationWorkerRequest>) => {
    const req = event.data;
    if (!req) return;

    if (req.type === 'INIT_OPENINGS') {
      lastOpeningsUrl = req.openingsUrl;
      const book = await ensureOpeningsBook(req.openingsUrl);
      const reply: ClassificationWorkerResponse = {
        id: req.id,
        type: 'INIT_OPENINGS',
        ok: book !== null,
      };
      self.postMessage(reply);
      return;
    }

    const book = await ensureOpeningsBook(lastOpeningsUrl);

    if (req.type === 'UPGRADE_RECORD') {
      if (!book) {
        const reply: ClassificationWorkerResponse = {
          id: req.id,
          type: 'UPGRADE_RECORD',
          ok: false,
          reason: 'no_openings',
        };
        self.postMessage(reply);
        return;
      }

      const replay = parseGameReplay(req.pgn);
      if (replay.error) {
        const reply: ClassificationWorkerResponse = {
          id: req.id,
          type: 'UPGRADE_RECORD',
          ok: false,
          reason: 'invalid_pgn',
        };
        self.postMessage(reply);
        return;
      }

      const updatedPliesMeta = buildPliesMetaFromReplay(replay, book);
      const baseUpgraded: CachedGameAnalysisRecord = {
        ...req.record,
        analysisVersion: ANALYSIS_VERSION,
        totalPlies: replay.totalPlies,
        isStandardStart: replay.initialFen === null,
        pliesMeta: updatedPliesMeta,
        updatedAt: req.nowMs,
      };
      const insightsMeta = buildSavedGameInsightsMeta(replay, baseUpgraded, book);
      const upgraded: CachedGameAnalysisRecord = {
        ...baseUpgraded,
        insightsMeta,
      };
      const reply: ClassificationWorkerResponse = {
        id: req.id,
        type: 'UPGRADE_RECORD',
        ok: true,
        upgraded,
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'PREPARE_GAME') {
      const replay = parseGameReplay(req.pgn);
      if (replay.error) {
        const reply: ClassificationWorkerResponse = {
          id: req.id,
          type: 'PREPARE_GAME',
          payload: {
            error: replay.error,
            totalPlies: 0,
            initialFen: null,
            isStandardStart: true,
            pliesMeta: {},
            plySteps: [],
          },
        };
        self.postMessage(reply);
        return;
      }

      const pliesMeta = buildPliesMetaFromReplay(replay, book);
      const plySteps: WorkerPlyStep[] = replay.plies.map((p) => ({
        ply: p.ply,
        fen: p.fen,
        turn: p.turn,
        uci: p.uci,
        isGameOver: p.isGameOver,
        terminalOutcome: p.terminalOutcome,
      }));
      const reply: ClassificationWorkerResponse = {
        id: req.id,
        type: 'PREPARE_GAME',
        payload: {
          error: null,
          totalPlies: replay.totalPlies,
          initialFen: replay.initialFen,
          isStandardStart: replay.initialFen === null,
          pliesMeta,
          plySteps,
        },
      };
      self.postMessage(reply);
      return;
    }

    if (req.type === 'FINALIZE_INSIGHTS') {
      const replay = parseGameReplay(req.pgn);
      const insightsMeta = replay.error
        ? null
        : buildSavedGameInsightsMeta(replay, req.record, book);
      const reply: ClassificationWorkerResponse = {
        id: req.id,
        type: 'FINALIZE_INSIGHTS',
        insightsMeta,
      };
      self.postMessage(reply);
    }
  };
}
