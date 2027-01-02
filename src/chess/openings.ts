import type { GameReplay } from './replay';
import { publicAssetUrl } from '../utils/assets';

export interface OpeningInfo {
  readonly eco: string;
  readonly name: string;
}

export interface OpeningsBook {
  hasPosition(fen: string): boolean;
  getOpeningInfo(fen: string): OpeningInfo | null;
  readonly size: number;
}

/**
 * Extracts the 4-field position key: piece placement, side to move, castling, en passant.
 */
export function toPositionKey4(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(' ');
}

export function createOpeningsBook(
  entries: Readonly<Record<string, string>>,
): OpeningsBook {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(entries)) {
    map.set(toPositionKey4(key), value);
  }

  return {
    get size() {
      return map.size;
    },
    hasPosition(fen: string): boolean {
      return map.has(toPositionKey4(fen));
    },
    getOpeningInfo(fen: string): OpeningInfo | null {
      const raw = map.get(toPositionKey4(fen));
      if (!raw) {
        return null;
      }
      const sep = raw.indexOf('|');
      if (sep <= 0) {
        return null;
      }
      return {
        eco: raw.slice(0, sep),
        name: raw.slice(sep + 1),
      };
    },
  };
}

/**
 * Finds the deepest named opening reached consecutively along the game's
 * standard opening theory up to `targetPly`.
 * Games starting from a custom FEN have no Book moves or opening match.
 */
export function getGameOpeningAtPly(
  replay: GameReplay,
  targetPly: number,
  book: OpeningsBook,
): OpeningInfo | null {
  if (replay.initialFen !== null || replay.totalPlies === 0) {
    return null;
  }

  const limit = Math.min(targetPly, replay.totalPlies);
  let latest: OpeningInfo | null = null;
  for (let ply = 1; ply <= limit; ply += 1) {
    const plyObj = replay.plies[ply];
    if (!plyObj || !book.hasPosition(plyObj.fen)) {
      break;
    }
    const named = book.getOpeningInfo(plyObj.fen);
    if (named) {
      latest = named;
    }
  }
  return latest;
}

let cachedBookPromise: Promise<OpeningsBook> | null = null;

/**
 * Lazily loads the bundled CC0 chess-openings position lookup once on demand
 * without hitting any external API at runtime.
 */
export function loadOpeningsBook(): Promise<OpeningsBook> {
  if (cachedBookPromise) {
    return cachedBookPromise;
  }

  cachedBookPromise = fetch(publicAssetUrl('openings/openings.json'))
    .then(async (res) => {
      if (!res.ok) {
        throw new Error(`Failed to load openings dataset (${res.status})`);
      }
      const data = (await res.json()) as Record<string, string>;
      return createOpeningsBook(data);
    })
    .catch((err) => {
      cachedBookPromise = null;
      throw err;
    });

  return cachedBookPromise;
}

export function resetOpeningsBookCacheForTests(): void {
  cachedBookPromise = null;
}
