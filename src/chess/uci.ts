import { Chess, type Color, type Square } from 'chess.js';
import type { TerminalOutcome } from './replay';

export interface EngineScore {
  readonly type: 'cp' | 'mate';
  /** Positive favors White, negative favors Black. */
  readonly value: number;
}

export interface EngineLine {
  readonly multipv: number;
  readonly depth: number;
  readonly score: EngineScore;
  readonly uciMoves: readonly string[];
  readonly sanMoves: readonly string[];
  readonly bestMoveUci: string | null;
  readonly bestMoveFrom: Square | null;
  readonly bestMoveTo: Square | null;
}

export interface EngineAnalysis {
  readonly depth: number;
  readonly lines: readonly EngineLine[];
  readonly bestMoveUci: string | null;
  readonly bestMoveFrom: Square | null;
  readonly bestMoveTo: Square | null;
  readonly isFinal: boolean;
  readonly timedOut?: boolean;
}

export function normalizeScoreToWhite(
  score: EngineScore,
  sideToMove: Color,
): EngineScore {
  if (sideToMove === 'w') {
    return {
      type: score.type,
      value: score.value === 0 ? 0 : score.value,
    };
  }
  const negated = -score.value;
  return {
    type: score.type,
    value: negated === 0 ? 0 : negated,
  };
}

export function parseUciMoveSquares(uciMove: string | null | undefined): {
  readonly from: Square | null;
  readonly to: Square | null;
} {
  if (!uciMove || uciMove.length < 4) {
    return { from: null, to: null };
  }
  const from = uciMove.slice(0, 2);
  const to = uciMove.slice(2, 4);
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) {
    return { from: null, to: null };
  }
  return {
    from: from as Square,
    to: to as Square,
  };
}

export function convertUciPvToSan(
  fen: string,
  uciMoves: readonly string[],
  maxPlies = 8,
): string[] {
  if (uciMoves.length === 0) {
    return [];
  }
  try {
    const chess = new Chess(fen);
    const result: string[] = [];
    const limit = Math.min(uciMoves.length, maxPlies);

    for (let i = 0; i < limit; i += 1) {
      const uci = uciMoves[i];
      if (!uci || uci.length < 4) break;
      const from = uci.slice(0, 2);
      const to = uci.slice(2, 4);
      const promotion = uci.length >= 5 ? uci[4] : undefined;

      const moveNumber = chess.moveNumber();
      const turn = chess.turn();
      const applied = chess.move({ from, to, promotion });

      if (turn === 'w') {
        result.push(`${moveNumber}. ${applied.san}`);
      } else if (i === 0) {
        result.push(`${moveNumber}... ${applied.san}`);
      } else {
        result.push(applied.san);
      }
    }
    return result;
  } catch {
    return [...uciMoves.slice(0, maxPlies)];
  }
}

/**
 * Parses a UCI `info` line from Stockfish.
 * Ignores `lowerbound` and `upperbound` aspiration bounds so only exact scores are shown.
 */
export function parseUciInfoLine(
  rawLine: string,
  sideToMove: Color,
  fen: string,
): EngineLine | null {
  const line = rawLine.trim();
  if (!line.startsWith('info ')) {
    return null;
  }

  // Ignore fail-high / fail-low bounds
  if (/\b(lowerbound|upperbound)\b/.test(line)) {
    return null;
  }

  const depthMatch = /\bdepth\s+(\d+)\b/.exec(line);
  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)\b/.exec(line);
  const pvMatch = /\bpv\s+(.+)$/.exec(line);

  if (!depthMatch || !depthMatch[1] || !scoreMatch || !scoreMatch[1] || !scoreMatch[2] || !pvMatch || !pvMatch[1]) {
    return null;
  }

  const multipvMatch = /\bmultipv\s+(\d+)\b/.exec(line);
  const depth = Number(depthMatch[1]);
  const multipv = multipvMatch && multipvMatch[1] ? Number(multipvMatch[1]) : 1;
  const rawScore: EngineScore = {
    type: scoreMatch[1] as 'cp' | 'mate',
    value: Number(scoreMatch[2]),
  };

  if (!Number.isFinite(depth) || !Number.isFinite(multipv) || !Number.isFinite(rawScore.value)) {
    return null;
  }

  const score = normalizeScoreToWhite(rawScore, sideToMove);
  const uciMoves = pvMatch[1].trim().split(/\s+/).filter(Boolean);
  const bestMoveUci = uciMoves[0] ?? null;
  const { from, to } = parseUciMoveSquares(bestMoveUci);
  const sanMoves = convertUciPvToSan(fen, uciMoves);

  return {
    multipv,
    depth,
    score,
    uciMoves,
    sanMoves,
    bestMoveUci,
    bestMoveFrom: from,
    bestMoveTo: to,
  };
}

export function parseUciBestMoveLine(rawLine: string): {
  readonly bestMoveUci: string | null;
} | null {
  const line = rawLine.trim();
  if (!line.startsWith('bestmove ')) {
    return null;
  }
  const match = /^bestmove\s+(\S+)/.exec(line);
  const token = match?.[1] ?? null;
  if (!token || token === '(none)' || token === '0000') {
    return { bestMoveUci: null };
  }
  return { bestMoveUci: token };
}

/**
 * Computes White's advantage bar percentage (0..100) from either a terminal
 * board outcome or a White-normalized UCI score using the SPEC Win% curve.
 */
export function computeAdvantageWhitePercent(
  score: EngineScore | null,
  terminalOutcome: TerminalOutcome | null,
): number {
  if (terminalOutcome === 'white_win') {
    return 100;
  }
  if (terminalOutcome === 'black_win') {
    return 0;
  }
  if (terminalOutcome === 'draw') {
    return 50;
  }
  if (!score) {
    return 50;
  }
  if (score.type === 'mate') {
    if (score.value > 0) return 100;
    if (score.value < 0) return 0;
    return 50;
  }
  const winPct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.value)) - 1);
  return Math.max(2, Math.min(98, winPct));
}

export function formatWhiteEvalLabel(
  score: EngineScore | null,
  terminalOutcome: TerminalOutcome | null,
): string {
  if (terminalOutcome === 'white_win') {
    return '1-0';
  }
  if (terminalOutcome === 'black_win') {
    return '0-1';
  }
  if (terminalOutcome === 'draw') {
    return '½-½';
  }
  if (!score) {
    return '...';
  }
  if (score.type === 'mate') {
    if (score.value > 0) {
      return `M${score.value}`;
    }
    if (score.value < 0) {
      return `-M${Math.abs(score.value)}`;
    }
    return 'M0';
  }
  const tenths = Math.round(Math.abs(score.value) / 10);
  if (tenths === 0) {
    return '0.0';
  }
  const sign = score.value > 0 ? '+' : '-';
  return `${sign}${(tenths / 10).toFixed(1)}`;
}
