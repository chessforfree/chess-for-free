import {
  extractArchiveLabel,
  splitGamesAndPgns,
  type ChessGameSummary,
  type GamePgnEntry,
} from '../chess/games';
import {
  ChessComApiError,
  fetchArchiveMonth,
  type ChessComRequestOptions,
} from '../services/chesscom';
import {
  isMonthFinishedAtFetch,
  saveCachedMonthAndPgns,
  type CacheOperationResult,
  type CachedMonthRecord,
} from './db';

export interface FailedMonthItem {
  readonly url: string;
  readonly label: string;
  readonly message: string;
  readonly index: number;
}

export interface MonthLoaderDeps {
  readonly fetchMonth: (
    archiveUrl: string,
    username: string,
    options?: ChessComRequestOptions,
  ) => ReturnType<typeof fetchArchiveMonth>;
  readonly saveMonthAndPgns: (
    record: CachedMonthRecord,
    pgns: readonly GamePgnEntry[],
  ) => Promise<CacheOperationResult<void>>;
  readonly now?: () => number;
}

const DEFAULT_DEPS: MonthLoaderDeps = {
  fetchMonth: fetchArchiveMonth,
  saveMonthAndPgns: saveCachedMonthAndPgns,
  now: () => Date.now(),
};

export interface LoadMonthsResult {
  readonly loadedMonths: number;
  readonly stoppedAtIndex: number | null;
}

/**
 * Loads months sequentially from `startIndex`, skipping any finished cached months.
 * Stops early (returning `stoppedAtIndex`) if offline or rate-limited.
 */
export async function loadMonthsSequentially(
  params: {
    readonly urls: readonly string[];
    readonly startIndex: number;
    readonly username: string;
    readonly cachedByUrl: Map<string, CachedMonthRecord>;
    readonly monthGames: Map<string, readonly ChessGameSummary[]>;
    readonly memoryPgns: Map<string, string>;
    readonly signal: AbortSignal;
    readonly initialLoadedCount: number;
    readonly onStatusMessage: (msg: string) => void;
    readonly onStatusEvent: NonNullable<ChessComRequestOptions['onStatus']>;
    readonly onMonthLoaded: (loadedMonths: number, totalMonths: number) => void;
    readonly onMonthFailed: (item: FailedMonthItem) => void;
    readonly onCacheNotice: (notice: string) => void;
  },
  deps: MonthLoaderDeps = DEFAULT_DEPS,
): Promise<LoadMonthsResult> {
  const {
    urls,
    startIndex,
    username,
    cachedByUrl,
    monthGames,
    memoryPgns,
    signal,
    onStatusMessage,
    onStatusEvent,
    onMonthLoaded,
    onMonthFailed,
    onCacheNotice,
  } = params;

  let loadedCount = params.initialLoadedCount;
  let stoppedAtIndex: number | null = null;
  const nowFn = deps.now ?? Date.now;

  for (let i = startIndex; i < urls.length; i += 1) {
    if (signal.aborted) {
      return { loadedMonths: loadedCount, stoppedAtIndex };
    }
    const monthUrl = urls[i];
    if (!monthUrl) {
      continue;
    }

    const cached = cachedByUrl.get(monthUrl);
    if (cached && cached.isFinished) {
      monthGames.set(monthUrl, cached.games);
      loadedCount += 1;
      continue;
    }

    const label = extractArchiveLabel(monthUrl);
    onStatusMessage(`Loading ${label} (${i + 1} of ${urls.length})...`);

    try {
      const rawMonthGames = await deps.fetchMonth(monthUrl, username, {
        signal,
        onStatus: onStatusEvent,
      });
      if (signal.aborted) {
        return { loadedMonths: loadedCount, stoppedAtIndex };
      }

      const { summaries, pgns } = splitGamesAndPgns(rawMonthGames, monthUrl);
      const fetchedAt = nowFn();
      const isFinished = isMonthFinishedAtFetch(label, fetchedAt);

      const record: CachedMonthRecord = {
        archiveUrl: monthUrl,
        username: username.toLowerCase(),
        yearMonth: label,
        isFinished,
        fetchedAt,
        games: summaries,
      };

      monthGames.set(monthUrl, summaries);
      cachedByUrl.set(monthUrl, record);
      loadedCount += 1;
      onMonthLoaded(loadedCount, urls.length);

      const cacheRes = await deps.saveMonthAndPgns(record, pgns);
      if (!cacheRes.ok) {
        if (cacheRes.notice) {
          onCacheNotice(cacheRes.notice);
        }
        for (const entry of pgns) {
          memoryPgns.set(entry.url, entry.pgn);
        }
      }
    } catch (err) {
      if (signal.aborted || (err instanceof ChessComApiError && err.code === 'ABORTED')) {
        return { loadedMonths: loadedCount, stoppedAtIndex };
      }
      const message = err instanceof Error ? err.message : 'Failed to load this month.';
      const code = err instanceof ChessComApiError ? err.code : 'NETWORK_ERROR';

      onMonthFailed({ url: monthUrl, label, message, index: i });

      if (code === 'OFFLINE' || code === 'RATE_LIMITED') {
        stoppedAtIndex = i;
        break;
      }
    }
  }

  return { loadedMonths: loadedCount, stoppedAtIndex };
}

/**
 * Retries a single failed month. If the previous load stopped early at this month
 * (e.g. offline/rate-limit), also resumes remaining unattempted months afterwards
 * while skipping any finished cached months in `cachedByUrl`.
 */
export async function retryFailedMonth(
  params: {
    readonly failed: FailedMonthItem;
    readonly urls: readonly string[];
    readonly username: string;
    readonly stoppedAtIndex: number | null;
    readonly cachedByUrl: Map<string, CachedMonthRecord>;
    readonly monthGames: Map<string, readonly ChessGameSummary[]>;
    readonly memoryPgns: Map<string, string>;
    readonly signal: AbortSignal;
    readonly currentLoadedCount: number;
    readonly onStatusMessage: (msg: string) => void;
    readonly onStatusEvent: NonNullable<ChessComRequestOptions['onStatus']>;
    readonly onMonthRecovered: (url: string, loadedMonths: number, totalMonths: number) => void;
    readonly onMonthFailed: (item: FailedMonthItem) => void;
    readonly onCacheNotice: (notice: string) => void;
  },
  deps: MonthLoaderDeps = DEFAULT_DEPS,
): Promise<LoadMonthsResult> {
  const {
    failed,
    urls,
    username,
    stoppedAtIndex,
    cachedByUrl,
    monthGames,
    memoryPgns,
    signal,
    onStatusMessage,
    onStatusEvent,
    onMonthRecovered,
    onMonthFailed,
    onCacheNotice,
  } = params;

  const nowFn = deps.now ?? Date.now;
  let loadedCount = params.currentLoadedCount;

  onStatusMessage(`Retrying ${failed.label}...`);

  try {
    const rawMonthGames = await deps.fetchMonth(failed.url, username, {
      signal,
      onStatus: onStatusEvent,
    });
    if (signal.aborted) {
      return { loadedMonths: loadedCount, stoppedAtIndex };
    }

    const { summaries, pgns } = splitGamesAndPgns(rawMonthGames, failed.url);
    const fetchedAt = nowFn();
    const isFinished = isMonthFinishedAtFetch(failed.label, fetchedAt);

    const record: CachedMonthRecord = {
      archiveUrl: failed.url,
      username: username.toLowerCase(),
      yearMonth: failed.label,
      isFinished,
      fetchedAt,
      games: summaries,
    };

    monthGames.set(failed.url, summaries);
    cachedByUrl.set(failed.url, record);
    loadedCount = Math.min(urls.length, loadedCount + 1);
    onMonthRecovered(failed.url, loadedCount, urls.length);

    const cacheRes = await deps.saveMonthAndPgns(record, pgns);
    if (!cacheRes.ok) {
      if (cacheRes.notice) {
        onCacheNotice(cacheRes.notice);
      }
      for (const entry of pgns) {
        memoryPgns.set(entry.url, entry.pgn);
      }
    }

    // Only resume subsequent months if the earlier run stopped at this failed index
    if (stoppedAtIndex !== null && failed.index === stoppedAtIndex) {
      if (failed.index + 1 < urls.length) {
        return await loadMonthsSequentially(
          {
            urls,
            startIndex: failed.index + 1,
            username,
            cachedByUrl,
            monthGames,
            memoryPgns,
            signal,
            initialLoadedCount: loadedCount,
            onStatusMessage,
            onStatusEvent,
            onMonthLoaded: (count, total) => onMonthRecovered(failed.url, count, total),
            onMonthFailed,
            onCacheNotice,
          },
          deps,
        );
      }
      return { loadedMonths: loadedCount, stoppedAtIndex: null };
    }

    return { loadedMonths: loadedCount, stoppedAtIndex };
  } catch (err) {
    if (signal.aborted || (err instanceof ChessComApiError && err.code === 'ABORTED')) {
      return { loadedMonths: loadedCount, stoppedAtIndex };
    }
    const message = err instanceof Error ? err.message : 'Failed to load this month.';
    onMonthFailed({ ...failed, message });
    return { loadedMonths: loadedCount, stoppedAtIndex };
  }
}
