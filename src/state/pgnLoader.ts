import { splitGamesAndPgns, type ChessGameSummary } from '../chess/games';
import { fetchArchiveMonth, type ChessComRequestOptions } from '../services/chesscom';
import { getCachedGamePgn, type CacheOperationResult } from './db';

export interface PgnLoaderDeps {
  readonly getCachedPgn: (url: string) => Promise<CacheOperationResult<string | null>>;
  readonly fetchMonth: (
    archiveUrl: string,
    username: string,
    options?: ChessComRequestOptions,
  ) => ReturnType<typeof fetchArchiveMonth>;
}

const DEFAULT_DEPS: PgnLoaderDeps = {
  getCachedPgn: getCachedGamePgn,
  fetchMonth: fetchArchiveMonth,
};

export interface PgnLoaderCallbacks {
  readonly onStart: (game: ChessGameSummary) => void;
  readonly onSuccess: (pgn: string) => void;
  readonly onError: (message: string) => void;
  readonly onCacheNotice: (notice: string) => void;
  readonly onFinally: () => void;
}

export function createLatestPgnLoader(deps: PgnLoaderDeps = DEFAULT_DEPS) {
  let latestRequestId = 0;

  return {
    cancelPending() {
      latestRequestId += 1;
    },

    async load(
      game: ChessGameSummary,
      activeUsername: string | null,
      memoryPgns: Map<string, string>,
      onStatusEvent: ChessComRequestOptions['onStatus'],
      callbacks: PgnLoaderCallbacks,
    ): Promise<void> {
      const requestId = ++latestRequestId;
      const isStale = () => requestId !== latestRequestId;

      callbacks.onStart(game);

      try {
        // 1. Check separate IndexedDB pgns store keyed by game URL
        const cached = await deps.getCachedPgn(game.url);
        if (isStale()) {
          return;
        }
        if (cached.ok && cached.value) {
          callbacks.onSuccess(cached.value);
          return;
        }
        if (!cached.ok && cached.notice) {
          callbacks.onCacheNotice(cached.notice);
        }

        // 2. Check in-memory fallback (when IndexedDB was unavailable/full)
        const memPgn = memoryPgns.get(game.url);
        if (memPgn) {
          callbacks.onSuccess(memPgn);
          return;
        }

        // 3. On-demand fallback: fetch the game's archive month to obtain PGN
        if (game.archiveUrl && activeUsername) {
          const monthGames = await deps.fetchMonth(game.archiveUrl, activeUsername, {
            onStatus: onStatusEvent,
          });
          if (isStale()) {
            return;
          }
          const { pgns } = splitGamesAndPgns(monthGames, game.archiveUrl);
          for (const entry of pgns) {
            memoryPgns.set(entry.url, entry.pgn);
          }
          const matched = pgns.find((entry) => entry.url === game.url);
          if (matched) {
            callbacks.onSuccess(matched.pgn);
            return;
          }
        }

        if (!isStale()) {
          callbacks.onError('No PGN is available for this game.');
        }
      } catch (err) {
        if (!isStale()) {
          callbacks.onError(
            err instanceof Error ? err.message : 'Failed to load PGN for this game.',
          );
        }
      } finally {
        if (!isStale()) {
          callbacks.onFinally();
        }
      }
    },
  };
}
