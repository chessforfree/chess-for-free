import { Chess, type PieceSymbol, type Square } from 'chess.js';
import {
  SAVED_LABEL_DEPTH,
  classifyMove,
  isRealMaterialSacrifice,
  type MoveClassification,
  type StoredPositionEval,
} from './classification';
import type { OpeningsBook } from './openings';
import {
  applyMoveToPieceMap,
  classifyMoveSound,
  clonePieceList,
  detectTerminalState,
  findKingSquare,
  type BoardPiece,
  type GameReplay,
  type ReplayPly,
  type TerminalOutcome,
} from './replay';
import type { EngineAnalysis } from './uci';

export interface LegalTargetInfo {
  readonly to: Square;
  readonly isCapture: boolean;
  readonly isPromotion: boolean;
}

export interface WhatIfPly {
  readonly ply: ReplayPly;
  readonly isEngineReply: boolean;
  readonly legalMovesBefore: number;
  readonly isRealSacrifice: boolean;
  readonly isBookPosition: boolean;
  readonly evalBefore12: StoredPositionEval | null;
  readonly evalAfter12: StoredPositionEval | null;
  readonly classification: MoveClassification | null;
  readonly winPctBefore: number | null;
  readonly winPctAfter: number | null;
  readonly drop: number | null;
}

export interface WhatIfBranch {
  readonly anchorPly: number;
  readonly anchorReplayPly: ReplayPly;
  readonly anchorCanExtendBook: boolean;
  readonly anchorEval12: StoredPositionEval | null;
  readonly moves: readonly WhatIfPly[];
}

export function createWhatIfBranch(
  anchorReplayPly: ReplayPly,
  anchorCanExtendBook = false,
  anchorEval12: StoredPositionEval | null = null,
): WhatIfBranch {
  return {
    anchorPly: anchorReplayPly.ply,
    anchorReplayPly,
    anchorCanExtendBook,
    anchorEval12,
    moves: [],
  };
}

export function getActiveWhatIfPly(branch: WhatIfBranch): ReplayPly {
  return branch.moves[branch.moves.length - 1]?.ply ?? branch.anchorReplayPly;
}

export function getWhatIfLatestEval12(branch: WhatIfBranch): StoredPositionEval | null {
  if (branch.moves.length === 0) {
    return branch.anchorEval12;
  }
  return branch.moves[branch.moves.length - 1]?.evalAfter12 ?? null;
}

export function getLegalMoveTargets(
  fen: string,
  fromSquare: Square,
): ReadonlyMap<Square, LegalTargetInfo> {
  const targets = new Map<Square, LegalTargetInfo>();
  try {
    const chess = new Chess(fen);
    const legal = chess.moves({ square: fromSquare, verbose: true });
    for (const m of legal) {
      const existing = targets.get(m.to);
      const isCapture = Boolean(existing?.isCapture || m.isCapture() || m.isEnPassant());
      const isPromotion = Boolean(existing?.isPromotion || m.promotion);
      targets.set(m.to, {
        to: m.to,
        isCapture,
        isPromotion,
      });
    }
  } catch {
    return targets;
  }
  return targets;
}

export function needsPromotionChoice(
  fen: string,
  fromSquare: Square,
  toSquare: Square,
): boolean {
  try {
    const chess = new Chess(fen);
    return chess
      .moves({ square: fromSquare, verbose: true })
      .some((m) => m.to === toSquare && Boolean(m.promotion));
  } catch {
    return false;
  }
}

export function toTerminalStoredEval(
  ply: number,
  terminalOutcome: TerminalOutcome,
): StoredPositionEval {
  return {
    ply,
    depth: SAVED_LABEL_DEPTH,
    score: null,
    bestMoveUci: null,
    topMoves: [],
    timedOut: false,
    terminalOutcome,
  };
}

/**
 * Converts an EngineAnalysis to a StoredPositionEval ONLY if it represents exact
 * depth 12 (or an unambiguous terminal/mate solution). Deeper live searches
 * (e.g. depth 15/18/20) return null so badges never flip after depth 12.
 */
export function toStoredPositionEvalAtDepth12(
  ply: number,
  analysis: EngineAnalysis,
  terminalOutcome: TerminalOutcome | null = null,
): StoredPositionEval | null {
  if (terminalOutcome !== null) {
    return toTerminalStoredEval(ply, terminalOutcome);
  }
  if (analysis.lines.length === 0) {
    return null;
  }
  const topScore = analysis.lines[0]?.score ?? null;
  const isMateSolved = Boolean(
    analysis.isFinal && !analysis.timedOut && topScore?.type === 'mate',
  );
  if (analysis.depth !== SAVED_LABEL_DEPTH && !isMateSolved) {
    return null;
  }

  return {
    ply,
    depth: analysis.depth,
    score: topScore,
    bestMoveUci: analysis.bestMoveUci,
    topMoves: analysis.lines
      .filter((line) => line.bestMoveUci !== null)
      .map((line) => ({
        uci: line.bestMoveUci!,
        score: line.score,
        pvUcis: line.uciMoves.slice(0, 6),
      })),
    timedOut: Boolean(analysis.timedOut),
    terminalOutcome: null,
  };
}

function buildPieceMapFromList(pieces: readonly BoardPiece[]): Map<Square, BoardPiece> {
  const map = new Map<Square, BoardPiece>();
  for (const p of pieces) {
    map.set(p.square, p);
  }
  return map;
}

function evaluateCanBeBookAtIndex(
  branch: WhatIfBranch,
  moveIndex: number,
): boolean {
  if (!branch.anchorCanExtendBook) {
    return false;
  }
  for (let i = 0; i < moveIndex; i += 1) {
    const prior = branch.moves[i];
    if (!prior || prior.classification !== 'book') {
      return false;
    }
  }
  return Boolean(branch.moves[moveIndex]?.isBookPosition);
}

export function applyWhatIfMove(params: {
  readonly branch: WhatIfBranch;
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PieceSymbol;
  readonly isEngineReply: boolean;
  readonly openingsBook: OpeningsBook | null;
  readonly replayIsStandardStart: boolean;
  readonly evalBefore12?: StoredPositionEval | null;
}): WhatIfBranch | null {
  const {
    branch,
    from,
    to,
    promotion,
    isEngineReply,
    openingsBook,
    replayIsStandardStart,
  } = params;

  const currentPlyObj = getActiveWhatIfPly(branch);
  const chess = new Chess(currentPlyObj.fen);
  const legalMovesBefore = chess.moves().length;

  let applied;
  try {
    applied = chess.move({
      from,
      to,
      promotion: promotion ?? undefined,
    });
  } catch {
    return null;
  }
  if (!applied) {
    return null;
  }

  const pieceMap = buildPieceMapFromList(currentPlyObj.pieces);
  const details = applyMoveToPieceMap(pieceMap, applied);
  const isCheck = chess.inCheck();
  const isCheckmate = chess.isCheckmate();
  const isGameOver = chess.isGameOver();
  const terminal = detectTerminalState(chess);
  const afterFen = chess.fen();
  const uci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;
  const nextPlyNumber = currentPlyObj.ply + 1;

  const nextReplayPly: ReplayPly = {
    ply: nextPlyNumber,
    fen: afterFen,
    san: applied.san,
    uci,
    from: applied.from,
    to: applied.to,
    color: applied.color,
    turn: chess.turn(),
    isCapture: details.isCapture,
    isCastle: details.isCastle,
    isEnPassant: details.isEnPassant,
    promotion: details.promotion,
    isCheck,
    isCheckmate,
    isGameOver,
    terminalOutcome: terminal.terminalOutcome,
    terminalReason: terminal.terminalReason,
    checkedKingSquare: isCheck ? findKingSquare(chess, chess.turn()) : null,
    soundEffect: classifyMoveSound({
      ...details,
      isCheck,
      isGameOver,
    }),
    pieces: clonePieceList(pieceMap),
  };

  const isRealSacrifice =
    legalMovesBefore > 1
      ? isRealMaterialSacrifice(
          currentPlyObj.fen,
          { from: applied.from, to: applied.to },
          afterFen,
          applied.color,
        )
      : false;

  const isBookPosition =
    replayIsStandardStart &&
    openingsBook !== null &&
    openingsBook.hasPosition(afterFen);

  const evalBefore12 =
    params.evalBefore12 ?? getWhatIfLatestEval12(branch) ?? null;
  const evalAfter12 = terminal.terminalOutcome
    ? toTerminalStoredEval(nextPlyNumber, terminal.terminalOutcome)
    : null;

  const moveIndex = branch.moves.length;
  const priorMovesAllBook =
    branch.anchorCanExtendBook &&
    branch.moves.every((m) => m.classification === 'book');
  const canBeBook = priorMovesAllBook && isBookPosition;

  let classification: MoveClassification | null = null;
  let winPctBefore: number | null = null;
  let winPctAfter: number | null = null;
  let drop: number | null = null;

  if (evalBefore12 && evalAfter12) {
    const out = classifyMove({
      mover: applied.color,
      playedUci: uci,
      legalMovesBefore,
      isRealSacrifice,
      canBeBook,
      beforePosition: evalBefore12,
      afterPosition: evalAfter12,
    });
    classification = out.classification;
    winPctBefore = out.winPctBefore;
    winPctAfter = out.winPctAfter;
    drop = out.drop;
  }

  const nextWhatIfPly: WhatIfPly = {
    ply: nextReplayPly,
    isEngineReply,
    legalMovesBefore,
    isRealSacrifice,
    isBookPosition,
    evalBefore12,
    evalAfter12,
    classification,
    winPctBefore,
    winPctAfter,
    drop,
  };

  const updatedBranch: WhatIfBranch = {
    ...branch,
    moves: [...branch.moves.slice(0, moveIndex), nextWhatIfPly],
  };
  return updatedBranch;
}

/**
 * Attaches fixed depth-12 evaluations to a What-if move and locks its badge.
 * Never overrides a move whose depth-12 before & after evaluations are already recorded.
 */
export function attachWhatIfDepth12Evals(
  branch: WhatIfBranch,
  moveIndex: number,
  evals: {
    readonly evalBefore12?: StoredPositionEval | null;
    readonly evalAfter12?: StoredPositionEval | null;
  },
): WhatIfBranch {
  const target = branch.moves[moveIndex];
  if (!target) {
    return branch;
  }

  const evalBefore12 = target.evalBefore12 ?? evals.evalBefore12 ?? null;
  const evalAfter12 = target.evalAfter12 ?? evals.evalAfter12 ?? null;

  if (
    target.classification !== null &&
    target.evalBefore12 !== null &&
    target.evalAfter12 !== null
  ) {
    return branch;
  }

  let classification = target.classification;
  let winPctBefore = target.winPctBefore;
  let winPctAfter = target.winPctAfter;
  let drop = target.drop;

  if (evalBefore12 && evalAfter12 && target.ply.color && target.ply.uci) {
    const canBeBook = evaluateCanBeBookAtIndex(branch, moveIndex);
    const out = classifyMove({
      mover: target.ply.color,
      playedUci: target.ply.uci,
      legalMovesBefore: target.legalMovesBefore,
      isRealSacrifice: target.isRealSacrifice,
      canBeBook,
      beforePosition: evalBefore12,
      afterPosition: evalAfter12,
    });
    classification = out.classification;
    winPctBefore = out.winPctBefore;
    winPctAfter = out.winPctAfter;
    drop = out.drop;
  }

  const nextMoves = branch.moves.map((m, idx) =>
    idx === moveIndex
      ? {
          ...m,
          evalBefore12,
          evalAfter12,
          classification,
          winPctBefore,
          winPctAfter,
          drop,
        }
      : m,
  );

  return {
    ...branch,
    moves: nextMoves,
  };
}

/**
 * Steps back in What-if mode.
 * When `engineReplyEnabled` is true and the last move is an automatic engine reply,
 * removes both the engine reply and the user move so the user is back on their turn.
 * Returns null when no What-if moves remain (exiting What-if mode back to anchorPly).
 */
export function undoWhatIfStep(
  branch: WhatIfBranch,
  engineReplyEnabled: boolean,
): WhatIfBranch | null {
  if (branch.moves.length === 0) {
    return null;
  }
  const top = branch.moves[branch.moves.length - 1]!;
  const removeCount =
    engineReplyEnabled && top.isEngineReply && branch.moves.length >= 2 ? 2 : 1;
  const remaining = branch.moves.slice(0, branch.moves.length - removeCount);
  if (remaining.length === 0) {
    return null;
  }
  return {
    ...branch,
    moves: remaining,
  };
}

export function buildWhatIfUciPositionCommand(
  replay: GameReplay,
  branch: WhatIfBranch,
): string {
  const moves: string[] = [];
  const maxRealPly = Math.min(branch.anchorPly, replay.totalPlies);
  for (let i = 1; i <= maxRealPly; i += 1) {
    const uci = replay.plies[i]?.uci;
    if (uci) {
      moves.push(uci);
    }
  }
  for (const step of branch.moves) {
    if (step.ply.uci) {
      moves.push(step.ply.uci);
    }
  }
  const base = replay.initialFen
    ? `position fen ${replay.initialFen}`
    : 'position startpos';
  return moves.length > 0 ? `${base} moves ${moves.join(' ')}` : base;
}

export function canAnchorExtendBook(
  isStandardStart: boolean,
  anchorPly: number,
  openingsBook: OpeningsBook | null,
  replay: GameReplay,
  priorClassifications?: readonly (MoveClassification | null | undefined)[],
): boolean {
  if (!isStandardStart || !openingsBook) {
    return false;
  }
  for (let ply = 1; ply <= anchorPly; ply += 1) {
    const plyObj = replay.plies[ply];
    if (!plyObj || !openingsBook.hasPosition(plyObj.fen)) {
      return false;
    }
    if (priorClassifications && priorClassifications[ply] && priorClassifications[ply] !== 'book') {
      return false;
    }
  }
  return true;
}
