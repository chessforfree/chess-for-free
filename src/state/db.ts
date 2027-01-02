import {
  extractDisplayUsername,
  type ChessGameSummary,
  type GamePgnEntry,
} from '../chess/games';
import type { CachedGameAnalysisRecord } from '../chess/classification';
import type { ChessComProfile } from '../services/chesscom';

const DB_NAME = 'chess-for-free-db';
const DB_VERSION = 2;
const STORE_PROFILES = 'profiles';
const STORE_MONTHS = 'months';
const STORE_PGNS = 'pgns';
const STORE_ANALYSES = 'analyses';

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

export interface CachedProfileRecord extends ChessComProfile {
  readonly displayUsername?: string;
  readonly updatedAt: number;
}

export interface CachedMonthRecord {
  readonly archiveUrl: string;
  readonly username: string;
  readonly yearMonth: string; // YYYY-MM
  readonly isFinished: boolean;
  readonly fetchedAt: number;
  readonly games: readonly ChessGameSummary[];
}

export interface CachedPgnRecord {
  readonly url: string;
  readonly pgn: string;
  readonly archiveUrl?: string;
  readonly savedAt: number;
}

export interface CacheOperationResult<T> {
  readonly ok: boolean;
  readonly value?: T;
  readonly notice?: string;
}

/**
 * Returns the UTC timestamp (ms) at which the given YYYY-MM month ends
 * (i.e. 00:00:00.000Z on the 1st of the following month).
 */
export function getMonthEndUtcMs(yearMonth: string): number | null {
  const match = /^(\d{4})-(\d{2})$/.exec(yearMonth.trim());
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]); // 1..12
  if (month < 1 || month > 12) {
    return null;
  }
  return Date.UTC(year, month, 1, 0, 0, 0, 0);
}

/**
 * A month is considered finished only if it was fetched at least 48 hours
 * after that month ended in UTC, ensuring late games from Chess.com API are included.
 */
export function isMonthFinishedAtFetch(
  yearMonth: string,
  fetchedAtMs: number,
): boolean {
  const monthEndMs = getMonthEndUtcMs(yearMonth);
  if (monthEndMs === null) {
    return false;
  }
  return fetchedAtMs >= monthEndMs + FORTY_EIGHT_HOURS_MS;
}

function classifyStorageError(err: unknown): string {
  if (err && typeof err === 'object' && 'name' in err) {
    const name = String((err as { name: unknown }).name);
    if (name === 'QuotaExceededError') {
      return 'Browser storage is full — continuing without saving cache.';
    }
    if (name === 'SecurityError' || name === 'InvalidStateError') {
      return 'Local cache is unavailable in this browser — continuing without cache.';
    }
  }
  return 'Local cache is unavailable — continuing without cache.';
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }

  return new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROFILES)) {
        db.createObjectStore(STORE_PROFILES, { keyPath: 'username' });
      }
      if (!db.objectStoreNames.contains(STORE_MONTHS)) {
        const months = db.createObjectStore(STORE_MONTHS, { keyPath: 'archiveUrl' });
        months.createIndex('by_username', 'username', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_PGNS)) {
        const pgns = db.createObjectStore(STORE_PGNS, { keyPath: 'url' });
        pgns.createIndex('by_archive', 'archiveUrl', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ANALYSES)) {
        db.createObjectStore(STORE_ANALYSES, { keyPath: 'url' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    request.onblocked = () => reject(new Error('IndexedDB open blocked'));
  });
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function runIdbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function getCachedProfile(
  username: string,
): Promise<CacheOperationResult<CachedProfileRecord | null>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_PROFILES, 'readonly');
    const store = tx.objectStore(STORE_PROFILES);
    const result = await runIdbRequest(
      store.get(username.trim().toLowerCase()) as IDBRequest<
        CachedProfileRecord | undefined
      >,
    );
    if (!result) {
      return { ok: true, value: null };
    }
    return {
      ok: true,
      value: {
        ...result,
        username: extractDisplayUsername(
          result.url,
          result.displayUsername ?? result.username,
        ),
      },
    };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function saveCachedProfile(
  profile: ChessComProfile,
): Promise<CacheOperationResult<void>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_PROFILES, 'readwrite');
    const store = tx.objectStore(STORE_PROFILES);
    const displayUsername = extractDisplayUsername(profile.url, profile.username);
    const record: CachedProfileRecord = {
      ...profile,
      username: profile.username.toLowerCase(),
      displayUsername,
      updatedAt: Date.now(),
    };
    await runIdbRequest(store.put(record));
    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function saveCachedMonthAndPgns(
  record: CachedMonthRecord,
  pgns: readonly GamePgnEntry[],
): Promise<CacheOperationResult<void>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction([STORE_MONTHS, STORE_PGNS], 'readwrite');
    const monthsStore = tx.objectStore(STORE_MONTHS);
    const pgnsStore = tx.objectStore(STORE_PGNS);

    monthsStore.put({
      ...record,
      username: record.username.toLowerCase(),
    });

    const savedAt = record.fetchedAt;
    for (let i = 0; i < pgns.length; i += 1) {
      const entry = pgns[i];
      if (!entry || !entry.url || !entry.pgn) continue;
      const pgnRecord: CachedPgnRecord = {
        url: entry.url,
        pgn: entry.pgn,
        archiveUrl: entry.archiveUrl ?? record.archiveUrl,
        savedAt,
      };
      pgnsStore.put(pgnRecord);
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    });

    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

/**
 * Loads all cached months for a username in newest-first batches, yielding between
 * batches so large accounts (150+ months) hydrate smoothly without freezing the UI.
 */
export async function streamCachedMonths(
  username: string,
  options: {
    readonly batchSize?: number;
    readonly signal?: AbortSignal;
    readonly onBatch: (months: readonly CachedMonthRecord[]) => void;
  },
): Promise<CacheOperationResult<CachedMonthRecord[]>> {
  const batchSize = options.batchSize ?? 6;
  let db: IDBDatabase | null = null;

  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_MONTHS, 'readonly');
    const index = tx.objectStore(STORE_MONTHS).index('by_username');
    const all = await runIdbRequest(
      index.getAll(username.trim().toLowerCase()) as IDBRequest<CachedMonthRecord[]>,
    );

    if (options.signal?.aborted) {
      return { ok: true, value: [] };
    }

    // Sort newest month first
    all.sort((a, b) => b.yearMonth.localeCompare(a.yearMonth));

    for (let i = 0; i < all.length; i += batchSize) {
      if (options.signal?.aborted) {
        return { ok: true, value: all };
      }
      const chunk = all.slice(i, i + batchSize);
      options.onBatch(chunk);
      if (i + batchSize < all.length) {
        await yieldToBrowser();
      }
    }

    return { ok: true, value: all };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function getCachedGamePgn(
  url: string,
): Promise<CacheOperationResult<string | null>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_PGNS, 'readonly');
    const store = tx.objectStore(STORE_PGNS);
    const rec = await runIdbRequest(
      store.get(url) as IDBRequest<CachedPgnRecord | undefined>,
    );
    return { ok: true, value: rec?.pgn ?? null };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function getCachedAnalysis(
  url: string,
): Promise<CacheOperationResult<CachedGameAnalysisRecord | null>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_ANALYSES, 'readonly');
    const store = tx.objectStore(STORE_ANALYSES);
    const rec = await runIdbRequest(
      store.get(url) as IDBRequest<CachedGameAnalysisRecord | undefined>,
    );
    return { ok: true, value: rec ?? null };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function saveCachedAnalysis(
  record: CachedGameAnalysisRecord,
): Promise<CacheOperationResult<void>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_ANALYSES, 'readwrite');
    tx.objectStore(STORE_ANALYSES).put(record);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Save analysis failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Save analysis aborted'));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function getAllCachedAnalyses(): Promise<
  CacheOperationResult<CachedGameAnalysisRecord[]>
> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_ANALYSES, 'readonly');
    const all = await runIdbRequest(
      tx.objectStore(STORE_ANALYSES).getAll() as IDBRequest<
        CachedGameAnalysisRecord[]
      >,
    );
    return { ok: true, value: all };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function streamCachedAnalyses(options: {
  readonly batchSize?: number;
  readonly isCancelled?: () => boolean;
  readonly onBatch: (records: readonly CachedGameAnalysisRecord[]) => void | Promise<void>;
}): Promise<CacheOperationResult<number>> {
  const batchSize = options.batchSize ?? 25;
  let db: IDBDatabase | null = null;
  let totalRead = 0;

  try {
    db = await openDatabase();
    let lastKey: string | null = null;

    while (!options.isCancelled?.()) {
      const tx = db.transaction(STORE_ANALYSES, 'readonly');
      const store = tx.objectStore(STORE_ANALYSES);
      const range: IDBKeyRange | undefined =
        lastKey !== null ? IDBKeyRange.lowerBound(lastKey, true) : undefined;
      const batch: CachedGameAnalysisRecord[] = await runIdbRequest(
        store.getAll(range, batchSize) as IDBRequest<CachedGameAnalysisRecord[]>,
      );

      if (options.isCancelled?.() || batch.length === 0) {
        break;
      }

      totalRead += batch.length;
      lastKey = batch[batch.length - 1]!.url;
      await options.onBatch(batch);

      if (batch.length < batchSize) {
        break;
      }
      await yieldToBrowser();
    }

    return { ok: true, value: totalRead };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function deleteCachedAnalysis(
  url: string,
): Promise<CacheOperationResult<void>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(STORE_ANALYSES, 'readwrite');
    tx.objectStore(STORE_ANALYSES).delete(url);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Delete analysis failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Delete analysis aborted'));
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function clearPlayerCache(
  username: string,
): Promise<CacheOperationResult<void>> {
  const normalized = username.trim().toLowerCase();
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(
      [STORE_PROFILES, STORE_MONTHS, STORE_PGNS, STORE_ANALYSES],
      'readwrite',
    );
    const profilesStore = tx.objectStore(STORE_PROFILES);
    const monthsStore = tx.objectStore(STORE_MONTHS);
    const pgnsStore = tx.objectStore(STORE_PGNS);
    const analysesStore = tx.objectStore(STORE_ANALYSES);

    profilesStore.delete(normalized);

    const allMonths = await runIdbRequest(
      monthsStore.getAll() as IDBRequest<CachedMonthRecord[]>,
    );

    const protectedUrls = new Set<string>();
    const playerMonths: CachedMonthRecord[] = [];
    for (const m of allMonths) {
      if (m.username.toLowerCase() === normalized) {
        playerMonths.push(m);
      } else {
        for (const g of m.games) {
          if (g.url) {
            protectedUrls.add(g.url);
          }
        }
      }
    }

    const candidateUrls = new Set<string>();
    const pgnIndex = pgnsStore.index('by_archive');
    for (const m of playerMonths) {
      monthsStore.delete(m.archiveUrl);
      for (const g of m.games) {
        if (g.url) {
          candidateUrls.add(g.url);
        }
      }
      const pgnKeys = await runIdbRequest(pgnIndex.getAllKeys(m.archiveUrl));
      for (const key of pgnKeys) {
        candidateUrls.add(String(key));
      }
    }

    for (const url of candidateUrls) {
      if (!protectedUrls.has(url)) {
        pgnsStore.delete(url);
        analysesStore.delete(url);
      }
    }

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Clear player cache failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Clear player cache aborted'));
    });

    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}

export async function clearAllCache(): Promise<CacheOperationResult<void>> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDatabase();
    const tx = db.transaction(
      [STORE_PROFILES, STORE_MONTHS, STORE_PGNS, STORE_ANALYSES],
      'readwrite',
    );
    tx.objectStore(STORE_PROFILES).clear();
    tx.objectStore(STORE_MONTHS).clear();
    tx.objectStore(STORE_PGNS).clear();
    tx.objectStore(STORE_ANALYSES).clear();

    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Clear all cache failed'));
      tx.onabort = () => reject(tx.error ?? new Error('Clear all cache aborted'));
    });

    return { ok: true };
  } catch (err) {
    return { ok: false, notice: classifyStorageError(err) };
  } finally {
    db?.close();
  }
}
