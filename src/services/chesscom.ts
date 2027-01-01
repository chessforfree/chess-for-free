import {
  extractDisplayUsername,
  normalizeArchiveGames,
  normalizeUsername,
  type ChessComRawGame,
  type ChessGame,
} from '../chess/games';

export const CHESSCOM_API_BASE = 'https://api.chess.com/pub';

export interface ChessComProfile {
  readonly username: string;
  readonly playerId: number;
  readonly avatar?: string;
  readonly url: string;
  readonly title?: string;
  readonly status?: string;
}

export type ChessComErrorCode =
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'OFFLINE'
  | 'NETWORK_ERROR'
  | 'HTTP_ERROR'
  | 'ABORTED'
  | 'INVALID_RESPONSE';

export class ChessComApiError extends Error {
  readonly code: ChessComErrorCode;
  readonly status?: number;

  constructor(code: ChessComErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'ChessComApiError';
    this.code = code;
    this.status = status;
  }
}

export type RequestStatusEvent = {
  readonly type: 'rate_limit_wait';
  readonly attempt: number;
  readonly maxRetries: number;
  readonly waitMs: number;
  readonly url: string;
};

export interface ChessComRequestOptions {
  readonly signal?: AbortSignal;
  readonly onStatus?: (event: RequestStatusEvent) => void;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly isOnline?: () => boolean;
  readonly sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Ensures all Chess.com API requests run strictly sequentially, never in parallel.
 */
export class SequentialRequestQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}

export const defaultRequestQueue = new SequentialRequestQueue();

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new ChessComApiError('ABORTED', 'Request was cancelled.'));
  }

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(new ChessComApiError('ABORTED', 'Request was cancelled.'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function parseRetryAfterMs(headerValue: string | null, fallbackMs: number): number {
  if (!headerValue) {
    return fallbackMs;
  }
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.max(250, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(250, dateMs - Date.now());
  }
  return fallbackMs;
}

function defaultIsOnline(): boolean {
  if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
    return navigator.onLine;
  }
  return true;
}

async function fetchJsonQueued<T>(
  url: string,
  queue: SequentialRequestQueue,
  options: ChessComRequestOptions = {},
): Promise<T> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const isOnline = options.isOnline ?? defaultIsOnline;
  const sleep = options.sleepImpl ?? abortableSleep;
  const maxRetries = options.maxRetries ?? 3;
  const baseRetryDelayMs = options.baseRetryDelayMs ?? 1500;

  return queue.enqueue(async () => {
    let attempt = 0;

    while (true) {
      if (options.signal?.aborted) {
        throw new ChessComApiError('ABORTED', 'Request was cancelled.');
      }

      if (!isOnline()) {
        throw new ChessComApiError(
          'OFFLINE',
          'You appear to be offline. Check your connection and try again.',
        );
      }

      let response: Response;
      try {
        response = await fetchFn(url, {
          method: 'GET',
          headers: {
            Accept: 'application/json',
          },
          signal: options.signal,
        });
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw new ChessComApiError('ABORTED', 'Request was cancelled.');
        }
        if (!isOnline()) {
          throw new ChessComApiError(
            'OFFLINE',
            'You appear to be offline. Check your connection and try again.',
          );
        }
        throw new ChessComApiError(
          'NETWORK_ERROR',
          'Network error while contacting Chess.com. Please try again.',
        );
      }

      if (response.status === 429) {
        if (attempt >= maxRetries) {
          throw new ChessComApiError(
            'RATE_LIMITED',
            'Chess.com rate limit reached. Please wait a moment and try again.',
            429,
          );
        }
        attempt += 1;
        const fallbackWait = baseRetryDelayMs * Math.pow(2, attempt - 1);
        const waitMs = parseRetryAfterMs(response.headers.get('Retry-After'), fallbackWait);
        options.onStatus?.({
          type: 'rate_limit_wait',
          attempt,
          maxRetries,
          waitMs,
          url,
        });
        await sleep(waitMs, options.signal);
        continue;
      }

      if (response.status === 404 || response.status === 410) {
        throw new ChessComApiError(
          'NOT_FOUND',
          'Player or archive was not found on Chess.com.',
          response.status,
        );
      }

      if (!response.ok) {
        throw new ChessComApiError(
          'HTTP_ERROR',
          `Chess.com returned HTTP ${response.status}.`,
          response.status,
        );
      }

      try {
        return (await response.json()) as T;
      } catch {
        throw new ChessComApiError(
          'INVALID_RESPONSE',
          'Received an invalid response from Chess.com.',
          response.status,
        );
      }
    }
  });
}

interface RawProfileResponse {
  readonly username?: string;
  readonly player_id?: number;
  readonly avatar?: string;
  readonly url?: string;
  readonly title?: string;
  readonly status?: string;
}

interface RawArchivesResponse {
  readonly archives?: readonly string[];
}

interface RawMonthGamesResponse {
  readonly games?: readonly ChessComRawGame[];
}

export async function fetchPlayerProfile(
  username: string,
  options: ChessComRequestOptions = {},
  queue: SequentialRequestQueue = defaultRequestQueue,
): Promise<ChessComProfile> {
  const normalized = normalizeUsername(username);
  const url = `${CHESSCOM_API_BASE}/player/${encodeURIComponent(normalized)}`;
  const data = await fetchJsonQueued<RawProfileResponse>(url, queue, options);

  if (!data || typeof data.username !== 'string') {
    throw new ChessComApiError(
      'INVALID_RESPONSE',
      'Player profile response from Chess.com was incomplete.',
    );
  }

  const profileUrl =
    data.url ?? `https://www.chess.com/member/${encodeURIComponent(data.username)}`;

  return {
    username: extractDisplayUsername(data.url, data.username),
    playerId: data.player_id ?? 0,
    avatar: data.avatar,
    url: profileUrl,
    title: data.title,
    status: data.status,
  };
}

/**
 * Fetches archive URLs and returns them ordered newest month first.
 */
export async function fetchPlayerArchives(
  username: string,
  options: ChessComRequestOptions = {},
  queue: SequentialRequestQueue = defaultRequestQueue,
): Promise<string[]> {
  const normalized = normalizeUsername(username);
  const url = `${CHESSCOM_API_BASE}/player/${encodeURIComponent(normalized)}/games/archives`;
  const data = await fetchJsonQueued<RawArchivesResponse>(url, queue, options);

  if (!data || !Array.isArray(data.archives)) {
    throw new ChessComApiError(
      'INVALID_RESPONSE',
      'Archives list response from Chess.com was incomplete.',
    );
  }

  return [...data.archives].reverse();
}

export async function fetchArchiveMonth(
  archiveUrl: string,
  playerUsername: string,
  options: ChessComRequestOptions = {},
  queue: SequentialRequestQueue = defaultRequestQueue,
): Promise<ChessGame[]> {
  const data = await fetchJsonQueued<RawMonthGamesResponse>(archiveUrl, queue, options);

  if (!data || !Array.isArray(data.games)) {
    throw new ChessComApiError(
      'INVALID_RESPONSE',
      'Monthly games response from Chess.com was incomplete.',
    );
  }

  return normalizeArchiveGames(data.games, playerUsername);
}
