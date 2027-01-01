export type GameOutcome = 'win' | 'loss' | 'draw';

export interface ChessComGamePlayer {
  readonly username: string;
  readonly rating: number;
  readonly result: string;
}

export interface ChessComRawGame {
  readonly url: string;
  readonly pgn?: string;
  readonly time_control: string;
  readonly end_time: number;
  readonly rated: boolean;
  readonly rules: string;
  readonly time_class: string;
  readonly white: ChessComGamePlayer;
  readonly black: ChessComGamePlayer;
}

export interface ChessGameSummary {
  readonly id: string;
  readonly url: string;
  readonly archiveUrl?: string;
  readonly endTime: number;
  readonly timeControl: string;
  readonly timeClass: string;
  readonly rated: boolean;
  readonly playerColor: 'white' | 'black';
  readonly playerUsername: string;
  readonly playerRating: number;
  readonly opponentUsername: string;
  readonly opponentRating: number;
  readonly whiteResult: string;
  readonly blackResult: string;
  readonly playerResultCode: string;
  readonly opponentResultCode: string;
  readonly outcome: GameOutcome | 'unknown';
  readonly resultDetail: string;
}

export interface ChessGame extends ChessGameSummary {
  readonly pgn: string;
}

export interface GamePgnEntry {
  readonly url: string;
  readonly pgn: string;
  readonly archiveUrl?: string;
}

/**
 * Official Chess.com Published-Data API game result codes mapped to win/loss/draw
 * from the perspective of the player carrying that result code.
 */
export const CHESSCOM_RESULT_OUTCOMES: Readonly<Record<string, GameOutcome>> = {
  win: 'win',
  checkmated: 'loss',
  timeout: 'loss',
  resigned: 'loss',
  lose: 'loss',
  abandoned: 'loss',
  kingofthehill: 'loss',
  threecheck: 'loss',
  bughousepartnerlose: 'loss',
  agreed: 'draw',
  repetition: 'draw',
  stalemate: 'draw',
  insufficient: 'draw',
  '50move': 'draw',
  timevsinsufficient: 'draw',
};

const RESULT_CODE_REASONS: Readonly<Record<string, string>> = {
  checkmated: 'Checkmate',
  timeout: 'Timeout',
  resigned: 'Resignation',
  lose: 'Loss',
  abandoned: 'Abandonment',
  kingofthehill: 'King of the Hill',
  threecheck: 'Three-check',
  bughousepartnerlose: 'Partner lost',
  agreed: 'Agreement',
  repetition: 'Repetition',
  stalemate: 'Stalemate',
  insufficient: 'Insufficient material',
  '50move': '50-move rule',
  timevsinsufficient: 'Timeout vs insufficient material',
};

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function extractDisplayUsername(
  profileUrl: string | undefined,
  fallbackUsername: string,
): string {
  const fallback = fallbackUsername.trim();
  if (!profileUrl) {
    return fallback;
  }
  const match = /\/member\/([^/?#]+)\/?/i.exec(profileUrl.trim());
  if (!match || !match[1]) {
    return fallback;
  }
  let extracted = match[1];
  try {
    extracted = decodeURIComponent(extracted);
  } catch {
    // Keep raw path segment if malformed percent encoding
  }
  if (!fallback || extracted.toLowerCase() === fallback.toLowerCase()) {
    return extracted;
  }
  return fallback;
}

export type UsernameValidationResult =
  | { readonly valid: true; readonly username: string }
  | { readonly valid: false; readonly error: string };

export function validateUsername(raw: string): UsernameValidationResult {
  const username = normalizeUsername(raw);
  if (!username) {
    return { valid: false, error: 'Please enter a Chess.com username.' };
  }
  if (username.length > 50) {
    return { valid: false, error: 'Username is too long.' };
  }
  if (!/^[a-z0-9_-]+$/.test(username)) {
    return {
      valid: false,
      error: 'Usernames may only contain letters, numbers, hyphens, and underscores.',
    };
  }
  return { valid: true, username };
}

export function mapResultCodeToOutcome(code: string): GameOutcome | 'unknown' {
  const normalized = code.trim().toLowerCase();
  return CHESSCOM_RESULT_OUTCOMES[normalized] ?? 'unknown';
}

export function formatResultDetail(
  playerCode: string,
  opponentCode: string,
  outcome: GameOutcome | 'unknown',
): string {
  const pCode = playerCode.trim().toLowerCase();
  const oCode = opponentCode.trim().toLowerCase();

  if (outcome === 'win') {
    const reason = RESULT_CODE_REASONS[oCode];
    return reason ? `Won (${reason})` : 'Won';
  }
  if (outcome === 'loss') {
    const reason = RESULT_CODE_REASONS[pCode];
    return reason ? `Lost (${reason})` : 'Lost';
  }
  if (outcome === 'draw') {
    const reason = RESULT_CODE_REASONS[pCode] ?? RESULT_CODE_REASONS[oCode];
    return reason ? `Draw (${reason})` : 'Draw';
  }
  return playerCode || 'Unknown';
}

export function isStandardChessGame(game: Pick<ChessComRawGame, 'rules'>): boolean {
  return game.rules === 'chess';
}

export function normalizeArchiveGames(
  rawGames: readonly ChessComRawGame[],
  playerUsername: string,
): ChessGame[] {
  const target = normalizeUsername(playerUsername);
  const normalized: ChessGame[] = [];

  for (const game of rawGames) {
    if (!isStandardChessGame(game)) {
      continue;
    }

    const whiteName = normalizeUsername(game.white.username);
    const blackName = normalizeUsername(game.black.username);

    let playerColor: 'white' | 'black';
    let playerSide: ChessComGamePlayer;
    let opponentSide: ChessComGamePlayer;

    if (whiteName === target) {
      playerColor = 'white';
      playerSide = game.white;
      opponentSide = game.black;
    } else if (blackName === target) {
      playerColor = 'black';
      playerSide = game.black;
      opponentSide = game.white;
    } else {
      continue;
    }

    const outcome = mapResultCodeToOutcome(playerSide.result);
    const id = game.url || `${game.end_time}-${whiteName}-${blackName}`;

    normalized.push({
      id,
      url: game.url,
      pgn: game.pgn ?? '',
      endTime: game.end_time,
      timeControl: game.time_control,
      timeClass: game.time_class,
      rated: game.rated,
      playerColor,
      playerUsername: playerSide.username,
      playerRating: playerSide.rating,
      opponentUsername: opponentSide.username,
      opponentRating: opponentSide.rating,
      whiteResult: game.white.result,
      blackResult: game.black.result,
      playerResultCode: playerSide.result,
      opponentResultCode: opponentSide.result,
      outcome,
      resultDetail: formatResultDetail(playerSide.result, opponentSide.result, outcome),
    });
  }

  normalized.sort((a, b) => b.endTime - a.endTime);
  return normalized;
}

export function mergeAndSortGames<T extends ChessGameSummary>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const byId = new Map<string, T>();
  for (const game of existing) {
    byId.set(game.id, game);
  }
  for (const game of incoming) {
    byId.set(game.id, game);
  }
  return Array.from(byId.values()).sort((a, b) => b.endTime - a.endTime);
}

export function toGameSummary(
  game: ChessGame,
  archiveUrl?: string,
): ChessGameSummary {
  const { pgn: _pgn, ...rest } = game;
  return archiveUrl ? { ...rest, archiveUrl } : rest;
}

export function splitGamesAndPgns(
  games: readonly ChessGame[],
  archiveUrl?: string,
): { readonly summaries: ChessGameSummary[]; readonly pgns: GamePgnEntry[] } {
  const summaries: ChessGameSummary[] = [];
  const pgns: GamePgnEntry[] = [];

  for (const game of games) {
    summaries.push(toGameSummary(game, archiveUrl));
    if (game.url && game.pgn) {
      pgns.push({
        url: game.url,
        pgn: game.pgn,
        archiveUrl,
      });
    }
  }

  return { summaries, pgns };
}

export function formatTimeControl(timeControl: string, timeClass: string): string {
  const trimmed = timeControl.trim();
  if (!trimmed) {
    return timeClass;
  }

  // Daily games look like "1/86400" (1 day per move) or "1/259200" (3 days)
  if (trimmed.startsWith('1/')) {
    const seconds = Number(trimmed.slice(2));
    if (Number.isFinite(seconds) && seconds > 0) {
      const days = Math.round(seconds / 86400);
      if (days >= 1) {
        return days === 1 ? '1 day' : `${days} days`;
      }
    }
    return timeClass || trimmed;
  }

  const parts = trimmed.split('+');
  const baseSeconds = Number(parts[0]);
  const increment = parts[1] !== undefined ? Number(parts[1]) : 0;

  if (Number.isFinite(baseSeconds) && baseSeconds > 0) {
    const minutes = baseSeconds / 60;
    const baseLabel = Number.isInteger(minutes)
      ? `${minutes}`
      : minutes < 1
        ? `${baseSeconds}s`
        : `${minutes.toFixed(1)}`;

    if (Number.isFinite(increment) && increment > 0) {
      return `${baseLabel}+${increment}`;
    }
    return Number.isInteger(minutes) ? `${minutes} min` : baseLabel;
  }

  return trimmed;
}

export function extractArchiveLabel(archiveUrl: string): string {
  const match = /\/games\/(\d{4})\/(\d{2})\/?$/.exec(archiveUrl);
  if (match && match[1] && match[2]) {
    return `${match[1]}-${match[2]}`;
  }
  return archiveUrl;
}
