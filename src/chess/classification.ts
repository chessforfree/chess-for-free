import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import { getGameOpeningAtPly, type OpeningInfo, type OpeningsBook } from './openings';
import type { BoardPiece, GameReplay, TerminalOutcome } from './replay';
import type { EngineScore } from './uci';

export const ANALYSIS_VERSION = 3;
export const SAVED_LABEL_DEPTH = 12;

export type MoveClassification =
  | 'book'
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

export type MoveTypeCounts = Readonly<Record<MoveClassification, number>>;

export type GamePhase = 'opening' | 'middlegame' | 'endgame';

export interface PhaseErrorCounts {
  readonly moves: number;
  readonly blunders: number;
  readonly mistakes: number;
}

export type PhaseCountsByPhase = Readonly<Record<GamePhase, PhaseErrorCounts>>;

export interface SavedGameInsightsMeta {
  readonly opening: OpeningInfo | null;
  readonly whitePhases: PhaseCountsByPhase;
  readonly blackPhases: PhaseCountsByPhase;
}

export interface EvaluatedMoveTopLine {
  readonly uci: string;
  readonly score: EngineScore;
  readonly pvUcis?: readonly string[];
}

export interface StoredPositionEval {
  readonly ply: number;
  readonly depth: number;
  /** Best score normalized to White's side (null if terminal draw/win or timed out). */
  readonly score: EngineScore | null;
  readonly bestMoveUci: string | null;
  readonly topMoves: readonly EvaluatedMoveTopLine[];
  readonly timedOut: boolean;
  readonly terminalOutcome: TerminalOutcome | null;
}

export interface StoredPlyMeta {
  readonly ply: number;
  readonly mover: Color;
  readonly uci: string;
  readonly san: string;
  readonly legalMovesBefore: number;
  readonly isRealSacrifice: boolean;
  readonly isBookPosition?: boolean;
}

export interface CachedGameAnalysisRecord {
  readonly url: string;
  readonly analysisVersion: number;
  readonly depth: number;
  readonly totalPlies: number;
  readonly isStandardStart?: boolean;
  /** Unique positions keyed by ply (0..totalPlies). */
  readonly positions: Readonly<Record<number, StoredPositionEval>>;
  /** Half-move metadata keyed by ply (1..totalPlies). */
  readonly pliesMeta: Readonly<Record<number, StoredPlyMeta>>;
  /** Saved opening & phase blunder/mistake breakdown so Insights never re-reads PGNs. */
  readonly insightsMeta?: SavedGameInsightsMeta;
  readonly activeElapsedMs: number;
  readonly isComplete: boolean;
  readonly completedAt?: number;
  readonly updatedAt: number;
}

export interface ClassifiedPlyResult {
  readonly ply: number;
  readonly mover: Color;
  readonly uci: string;
  readonly san: string;
  readonly classification: MoveClassification | null;
  readonly winPctBefore: number | null;
  readonly winPctAfter: number | null;
  readonly drop: number | null;
  readonly moveAccuracy: number | null;
}

export interface PlayerGameAnalysisSummary {
  readonly url: string;
  readonly analysisVersion: number;
  readonly depth: number;
  readonly isComplete: boolean;
  readonly playerColor: 'white' | 'black';
  readonly estimatedAccuracy: number | null;
  readonly moveCounts: MoveTypeCounts;
  readonly firstMovePlyByType: Readonly<Partial<Record<MoveClassification, number>>>;
  readonly plies: readonly ClassifiedPlyResult[];
  readonly activeElapsedMs: number;
  readonly completedAt?: number;
}

const PIECE_VALUES: Readonly<Record<PieceSymbol, number>> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const SEE_ORDER_VALUE: Readonly<Record<PieceSymbol, number>> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 1000,
};

const MAX_EXCHANGE_DEPTH = 10;

export function createEmptyMoveCounts(): Record<MoveClassification, number> {
  return {
    book: 0,
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

/**
 * Converts a White-normalized EngineScore (or terminal outcome) into Win% [0..100]
 * from `perspective`'s point of view per SPEC.md.
 * Drawn final positions (stalemate, repetition, insufficient material, etc.) always score 50.
 */
export function computeWinPercentForSide(
  score: EngineScore | null,
  perspective: Color,
  terminalOutcome: TerminalOutcome | null = null,
): number | null {
  if (terminalOutcome === 'white_win') {
    return perspective === 'w' ? 100 : 0;
  }
  if (terminalOutcome === 'black_win') {
    return perspective === 'b' ? 100 : 0;
  }
  if (terminalOutcome === 'draw') {
    return 50;
  }
  if (!score) {
    return null;
  }

  const sideSign = perspective === 'w' ? 1 : -1;
  if (score.type === 'mate') {
    if (score.value === 0) {
      return 0;
    }
    return score.value * sideSign > 0 ? 100 : 0;
  }

  const cp = score.value * sideSign;
  const winPct = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
  return Math.max(0, Math.min(100, winPct));
}

export function computeMoveAccuracy(drop: number): number {
  const safeDrop = Math.max(0, drop);
  const raw = 103.1668 * Math.exp(-0.04354 * safeDrop) - 3.1669;
  return Math.max(0, Math.min(100, raw));
}

export function computeGameEstimatedAccuracy(
  moveAccuracies: readonly number[],
): number | null {
  if (moveAccuracies.length === 0) {
    return null;
  }
  let sum = 0;
  let reciprocalSum = 0;
  for (const acc of moveAccuracies) {
    const clamped = Math.max(0, Math.min(100, acc));
    sum += clamped;
    // Floor at 1 avoids divide-by-zero collapse when a single blunder scores 0 accuracy
    reciprocalSum += 1 / Math.max(1, clamped);
  }
  const arithmetic = sum / moveAccuracies.length;
  const harmonic = moveAccuracies.length / reciprocalSum;
  return Math.max(0, Math.min(100, 0.5 * (arithmetic + harmonic)));
}

export function computeAllTimeEstimatedAccuracy(
  gameAccuracies: readonly number[],
): number | null {
  if (gameAccuracies.length === 0) {
    return null;
  }
  const sum = gameAccuracies.reduce((acc, v) => acc + v, 0);
  return sum / gameAccuracies.length;
}

function getMaterialBalance(chess: Chess, perspective: Color): number {
  const board = chess.board();
  let sum = 0;
  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    if (!row) continue;
    for (let c = 0; c < 8; c += 1) {
      const piece = row[c];
      if (!piece) continue;
      const val = PIECE_VALUES[piece.type];
      sum += piece.color === perspective ? val : -val;
    }
  }
  return sum;
}

function solveSquareExchangeMinimax(
  chess: Chess,
  targetSquare: Square,
  moverColor: Color,
  depth: number,
): number | null {
  const captures = chess
    .moves({ verbose: true })
    .filter(
      (m) => m.to === targetSquare && (m.captured !== undefined || m.isCapture()),
    )
    .sort((a, b) => SEE_ORDER_VALUE[a.piece] - SEE_ORDER_VALUE[b.piece]);

  if (depth === 0) {
    if (captures.length === 0) {
      return null;
    }
    // Opponent starts the exchange and tries to minimize mover's material balance
    let bestForOpponent = Infinity;
    for (const cap of captures) {
      chess.move(cap);
      const result =
        solveSquareExchangeMinimax(chess, targetSquare, moverColor, depth + 1) ??
        getMaterialBalance(chess, moverColor);
      chess.undo();
      if (result < bestForOpponent) {
        bestForOpponent = result;
      }
    }
    return bestForOpponent;
  }

  const standPat = getMaterialBalance(chess, moverColor);
  if (captures.length === 0 || depth >= MAX_EXCHANGE_DEPTH) {
    return standPat;
  }

  const isMoverTurn = chess.turn() === moverColor;
  let best = standPat;

  for (const cap of captures) {
    chess.move(cap);
    const child =
      solveSquareExchangeMinimax(chess, targetSquare, moverColor, depth + 1) ??
      getMaterialBalance(chess, moverColor);
    chess.undo();
    if (isMoverTurn) {
      if (child > best) {
        best = child;
      }
    } else if (child < best) {
      best = child;
    }
  }

  return best;
}

/**
 * Evaluates the complete legal capture/recapture sequence on `targetSquare`
 * when it is the opponent's turn on `fen`, returning the mover's net material
 * loss compared to `baselineBalance` (or 0 if no profitable opponent capture exists).
 */
export function evaluateSquareExchangeNetLoss(
  fenOpponentTurn: string,
  targetSquare: Square,
  moverColor: Color,
  baselineBalance?: number,
  options?: { readonly skipValidation?: boolean },
): number {
  const chess = new Chess();
  chess.load(fenOpponentTurn, { skipValidation: Boolean(options?.skipValidation) });
  const baseline = baselineBalance ?? getMaterialBalance(chess, moverColor);
  const postExchangeBalance = solveSquareExchangeMinimax(
    chess,
    targetSquare,
    moverColor,
    0,
  );
  if (postExchangeBalance === null) {
    return 0;
  }
  return Math.max(0, baseline - postExchangeBalance);
}

function flipFenToOpponentTurn(
  fen: string,
  opponentColor: Color,
  skipValidation = false,
): string | null {
  const parts = fen.split(' ');
  if (parts.length < 4) {
    return null;
  }
  parts[1] = opponentColor;
  parts[3] = '-';
  const candidate = parts.join(' ');
  try {
    const chess = new Chess();
    chess.load(candidate, { skipValidation });
    return candidate;
  } catch {
    return null;
  }
}

function listMoverNonPawnSquares(chess: Chess, moverColor: Color): Square[] {
  const squares: Square[] = [];
  const board = chess.board();
  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    if (!row) continue;
    for (let c = 0; c < 8; c += 1) {
      const cell = row[c];
      if (cell && cell.color === moverColor && PIECE_VALUES[cell.type] >= 3) {
        squares.push(cell.square);
      }
    }
  }
  return squares;
}

/**
 * Detects whether a move newly offers at least a minor piece (>= 3 material)
 * that the opponent can genuinely win across the full capture sequence on a square.
 * Works even when the mover was in check before the move so already-hanging pieces
 * never count as new sacrifices.
 */
export function isRealMaterialSacrifice(
  beforeFen: string,
  move: { readonly from: Square; readonly to: Square },
  afterFen: string,
  moverColor: Color,
): boolean {
  const opponentColor: Color = moverColor === 'w' ? 'b' : 'w';
  const chessBefore = new Chess(beforeFen);
  const chessAfter = new Chess(afterFen);

  const beforeBalance = getMaterialBalance(chessBefore, moverColor);
  const wasInCheck = chessBefore.inCheck();

  // Always compute already-hanging losses on beforeFen, using skipValidation when mover was in check
  const beforeLosses = new Map<Square, number>();
  const beforeProbeFen = flipFenToOpponentTurn(beforeFen, opponentColor, wasInCheck);
  if (beforeProbeFen) {
    try {
      for (const sq of listMoverNonPawnSquares(chessBefore, moverColor)) {
        beforeLosses.set(
          sq,
          evaluateSquareExchangeNetLoss(beforeProbeFen, sq, moverColor, beforeBalance, {
            skipValidation: wasInCheck,
          }),
        );
      }
    } catch {
      // Ignore invalid probe positions
    }
  }

  for (const sq of listMoverNonPawnSquares(chessAfter, moverColor)) {
    const lossAfter = evaluateSquareExchangeNetLoss(
      afterFen,
      sq,
      moverColor,
      beforeBalance,
    );
    if (lossAfter < 3) {
      continue;
    }

    if (sq === move.to) {
      const wasMovedPieceAlreadyHanging = (beforeLosses.get(move.from) ?? 0) >= 3;
      if (!wasMovedPieceAlreadyHanging) {
        return true;
      }
    } else {
      const wasAlreadyHanging = (beforeLosses.get(sq) ?? 0) >= 3;
      if (!wasAlreadyHanging) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Builds per-ply metadata (sacrifice flag, book candidate flag, legal moves count)
 * from a parsed GameReplay and optional CC0 OpeningsBook.
 */
export function buildPliesMetaFromReplay(
  replay: GameReplay,
  openingsBook: OpeningsBook | null,
): Record<number, StoredPlyMeta> {
  const pliesMeta: Record<number, StoredPlyMeta> = {};
  const isStandardStart = replay.initialFen === null;

  for (let ply = 1; ply <= replay.totalPlies; ply += 1) {
    const beforePly = replay.plies[ply - 1];
    const afterPly = replay.plies[ply];
    if (!beforePly || !afterPly) continue;

    const legalMovesBefore = new Chess(beforePly.fen).moves().length;
    const sacrifice =
      legalMovesBefore > 1 && afterPly.from && afterPly.to && afterPly.color
        ? isRealMaterialSacrifice(
            beforePly.fen,
            { from: afterPly.from, to: afterPly.to },
            afterPly.fen,
            afterPly.color,
          )
        : false;

    const isBookPosition =
      isStandardStart && openingsBook !== null && openingsBook.hasPosition(afterPly.fen);

    pliesMeta[ply] = {
      ply,
      mover: afterPly.color ?? beforePly.turn,
      uci: afterPly.uci ?? '',
      san: afterPly.san ?? '',
      legalMovesBefore,
      isRealSacrifice: sacrifice,
      isBookPosition,
    };
  }

  return pliesMeta;
}

export interface ClassifyMoveInput {
  readonly mover: Color;
  readonly playedUci: string;
  readonly legalMovesBefore: number;
  readonly isRealSacrifice: boolean;
  readonly canBeBook?: boolean;
  readonly beforePosition: StoredPositionEval | undefined;
  readonly afterPosition: StoredPositionEval | undefined;
}

export interface ClassifyMoveOutput {
  readonly classification: MoveClassification | null;
  readonly winPctBefore: number | null;
  readonly winPctAfter: number | null;
  readonly drop: number | null;
  readonly moveAccuracy: number | null;
}

export function classifyMove(input: ClassifyMoveInput): ClassifyMoveOutput {
  const {
    mover,
    playedUci,
    legalMovesBefore,
    isRealSacrifice,
    canBeBook = false,
    beforePosition,
    afterPosition,
  } = input;

  const hasValidBeforeAndAfter =
    Boolean(beforePosition) &&
    Boolean(afterPosition) &&
    !beforePosition!.timedOut &&
    !afterPosition!.timedOut;

  const winPctBefore = hasValidBeforeAndAfter
    ? computeWinPercentForSide(
        beforePosition!.score,
        mover,
        beforePosition!.terminalOutcome,
      )
    : null;
  const winPctAfter = hasValidBeforeAndAfter
    ? computeWinPercentForSide(
        afterPosition!.score,
        mover,
        afterPosition!.terminalOutcome,
      )
    : null;

  const drop =
    winPctBefore !== null && winPctAfter !== null
      ? Math.max(0, winPctBefore - winPctAfter)
      : null;

  // Book takes priority over Brilliant, Great, Best, and Excellent when drop <= 5
  if (canBeBook && drop !== null && drop <= 5) {
    return {
      classification: 'book',
      winPctBefore,
      winPctAfter,
      drop,
      moveAccuracy: null,
    };
  }

  if (legalMovesBefore === 1) {
    return {
      classification: 'best',
      winPctBefore,
      winPctAfter,
      drop: drop ?? 0,
      moveAccuracy: drop !== null ? computeMoveAccuracy(drop) : 100,
    };
  }

  if (
    !hasValidBeforeAndAfter ||
    winPctBefore === null ||
    winPctAfter === null ||
    drop === null
  ) {
    return {
      classification: null,
      winPctBefore: null,
      winPctAfter: null,
      drop: null,
      moveAccuracy: null,
    };
  }

  const moveAccuracy = computeMoveAccuracy(drop);

  const line1 = beforePosition!.topMoves[0];
  const line2 = beforePosition!.topMoves[1];
  const topMoveUci = beforePosition!.bestMoveUci ?? line1?.uci ?? null;
  const isEngineTopMove = topMoveUci !== null && playedUci === topMoveUci;

  let classification: MoveClassification;
  if (isRealSacrifice && drop <= 2 && winPctBefore < 90 && winPctAfter >= 45) {
    classification = 'brilliant';
  } else if (isEngineTopMove && line1 && line2) {
    const win1 = computeWinPercentForSide(line1.score, mover, null);
    const win2 = computeWinPercentForSide(line2.score, mover, null);
    if (win1 !== null && win2 !== null && win1 - win2 >= 10) {
      classification = 'great';
    } else {
      classification = 'best';
    }
  } else if (isEngineTopMove) {
    classification = 'best';
  } else if (drop <= 2) {
    classification = 'excellent';
  } else if (drop <= 5) {
    classification = 'good';
  } else if (drop <= 10) {
    classification = 'inaccuracy';
  } else if (drop <= 20) {
    classification = 'mistake';
  } else {
    classification = 'blunder';
  }

  return {
    classification,
    winPctBefore,
    winPctAfter,
    drop,
    moveAccuracy,
  };
}

/**
 * Derives player-specific counts, first matching ply pointers, and estimated
 * accuracy from a color-agnostic CachedGameAnalysisRecord.
 * Book moves are excluded from accuracy and all other move counts.
 */
export function derivePlayerGameSummary(
  record: CachedGameAnalysisRecord,
  playerColor: 'white' | 'black',
): PlayerGameAnalysisSummary {
  const playerSide: Color = playerColor === 'white' ? 'w' : 'b';
  const counts = createEmptyMoveCounts();
  const firstMovePlyByType: Partial<Record<MoveClassification, number>> = {};
  const playerAccuracies: number[] = [];
  const classifiedPlies: ClassifiedPlyResult[] = [];
  let bookChainIntact = record.isStandardStart !== false;

  for (let ply = 1; ply <= record.totalPlies; ply += 1) {
    const meta = record.pliesMeta[ply];
    if (!meta) {
      bookChainIntact = false;
      continue;
    }

    const beforePosition = record.positions[ply - 1];
    const afterPosition = record.positions[ply];
    const res = classifyMove({
      mover: meta.mover,
      playedUci: meta.uci,
      legalMovesBefore: meta.legalMovesBefore,
      isRealSacrifice: meta.isRealSacrifice,
      canBeBook: bookChainIntact && Boolean(meta.isBookPosition),
      beforePosition,
      afterPosition,
    });

    if (res.classification !== 'book') {
      bookChainIntact = false;
    }

    classifiedPlies.push({
      ply,
      mover: meta.mover,
      uci: meta.uci,
      san: meta.san,
      classification: res.classification,
      winPctBefore: res.winPctBefore,
      winPctAfter: res.winPctAfter,
      drop: res.drop,
      moveAccuracy: res.moveAccuracy,
    });

    if (meta.mover === playerSide && res.classification !== null) {
      counts[res.classification] += 1;
      if (firstMovePlyByType[res.classification] === undefined) {
        firstMovePlyByType[res.classification] = ply;
      }
      if (res.classification !== 'book' && res.moveAccuracy !== null) {
        playerAccuracies.push(res.moveAccuracy);
      }
    }
  }

  return {
    url: record.url,
    analysisVersion: record.analysisVersion,
    depth: record.depth,
    isComplete: record.isComplete,
    playerColor,
    estimatedAccuracy: computeGameEstimatedAccuracy(playerAccuracies),
    moveCounts: counts,
    firstMovePlyByType,
    plies: classifiedPlies,
    activeElapsedMs: record.activeElapsedMs,
    completedAt: record.completedAt,
  };
}

export function createEmptyPhaseCounts(): Record<
  GamePhase,
  { moves: number; blunders: number; mistakes: number }
> {
  return {
    opening: { moves: 0, blunders: 0, mistakes: 0 },
    middlegame: { moves: 0, blunders: 0, mistakes: 0 },
    endgame: { moves: 0, blunders: 0, mistakes: 0 },
  };
}

/**
 * Classifies the game phase before a move using deterministic rules in SPEC.md:
 * - Endgame: total non-pawn non-king material <= 20, OR neither side has a queen
 *   and total non-pawn non-king material <= 26.
 * - Opening: not Endgame, and either a Book move or ply <= 16 with >= 1 queen.
 * - Middlegame: everything else.
 */
export function classifyPositionPhase(
  piecesBefore: readonly BoardPiece[],
  ply: number,
  isBookMove: boolean,
): GamePhase {
  let nonPawnMaterial = 0;
  let hasQueen = false;
  for (const p of piecesBefore) {
    if (p.type === 'q') {
      nonPawnMaterial += 9;
      hasQueen = true;
    } else if (p.type === 'r') {
      nonPawnMaterial += 5;
    } else if (p.type === 'b' || p.type === 'n') {
      nonPawnMaterial += 3;
    }
  }

  if (nonPawnMaterial <= 20 || (!hasQueen && nonPawnMaterial <= 26)) {
    return 'endgame';
  }
  if (isBookMove || (ply <= 16 && hasQueen)) {
    return 'opening';
  }
  return 'middlegame';
}

export function buildSavedGameInsightsMeta(
  replay: GameReplay,
  record: CachedGameAnalysisRecord,
  openingsBook: OpeningsBook | null,
): SavedGameInsightsMeta {
  const opening =
    openingsBook !== null
      ? getGameOpeningAtPly(replay, replay.totalPlies, openingsBook)
      : null;

  const whitePhases = createEmptyPhaseCounts();
  const blackPhases = createEmptyPhaseCounts();
  const summary = derivePlayerGameSummary(record, 'white');

  for (const plyResult of summary.plies) {
    const beforePly = replay.plies[plyResult.ply - 1];
    if (!beforePly || plyResult.classification === null) {
      continue;
    }
    const phase = classifyPositionPhase(
      beforePly.pieces,
      plyResult.ply,
      plyResult.classification === 'book',
    );
    const bucket = plyResult.mover === 'w' ? whitePhases[phase] : blackPhases[phase];
    bucket.moves += 1;
    if (plyResult.classification === 'blunder') {
      bucket.blunders += 1;
    } else if (plyResult.classification === 'mistake') {
      bucket.mistakes += 1;
    }
  }

  return {
    opening,
    whitePhases,
    blackPhases,
  };
}
