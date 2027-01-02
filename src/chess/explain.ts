import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import {
  computeWinPercentForSide,
  evaluateSquareExchangeNetLoss,
  isRealMaterialSacrifice,
  type MoveClassification,
  type StoredPositionEval,
} from './classification';
import { convertUciPvToSan, formatWhiteEvalLabel, type EngineScore } from './uci';

export interface ExplainMoveInput {
  readonly classification: MoveClassification | null;
  readonly beforeFen: string;
  readonly afterFen: string;
  readonly playedUci: string;
  readonly playedSan: string;
  readonly mover: Color;
  readonly isRealSacrifice?: boolean;
  readonly beforePosition: StoredPositionEval | undefined;
  readonly afterPosition: StoredPositionEval | undefined;
}

export interface MoveExplanation {
  readonly supported: boolean;
  readonly headline: string;
  readonly details: readonly string[];
  readonly evalChange: string | null;
  readonly engineLine: string | null;
}

const PIECE_NAMES: Readonly<Record<PieceSymbol, string>> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const PIECE_VALUE_NUM: Readonly<Record<PieceSymbol, number>> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const FILES = 'abcdefgh';

export function isExplainableClassification(
  classification: MoveClassification | null,
): boolean {
  return (
    classification === 'brilliant' ||
    classification === 'great' ||
    classification === 'mistake' ||
    classification === 'blunder' ||
    classification === 'best'
  );
}

function getTargetSquaresFromPv(
  pvUcis: readonly string[] | undefined,
  actorColor: Color,
  startTurn: Color,
  maxActorMoves = 2,
): Set<Square> {
  const squares = new Set<Square>();
  if (!pvUcis || pvUcis.length === 0) {
    return squares;
  }
  let turn: Color = startTurn;
  let count = 0;
  for (const uci of pvUcis) {
    if (uci.length < 4) break;
    if (turn === actorColor) {
      squares.add(uci.slice(2, 4) as Square);
      count += 1;
      if (count >= maxActorMoves) break;
    }
    turn = turn === 'w' ? 'b' : 'w';
  }
  return squares;
}

/**
 * Checks whether the given PV captures on any square in `candidateSquares` within the first `maxPlies`.
 */
function findCapturedSquareInPv(
  startFen: string,
  pvUcis: readonly string[] | undefined,
  capturerColor: Color,
  candidateSquares: ReadonlySet<Square>,
  maxPlies = 6,
): Square | null {
  if (!pvUcis || pvUcis.length === 0 || candidateSquares.size === 0) {
    return null;
  }
  try {
    const chess = new Chess(startFen);
    const limit = Math.min(pvUcis.length, maxPlies);
    for (let i = 0; i < limit; i += 1) {
      const uci = pvUcis[i];
      if (!uci || uci.length < 4) break;
      const turn = chess.turn();
      const move = chess.move({
        from: uci.slice(0, 2) as Square,
        to: uci.slice(2, 4) as Square,
        promotion: uci.length >= 5 ? (uci[4] as PieceSymbol) : undefined,
      });
      if (!move) break;
      if (turn === capturerColor && move.isCapture() && candidateSquares.has(move.to)) {
        return move.to;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function getMoverAttackedOpponentPieces(
  chess: Chess,
  attackerSquare: Square,
  attackerColor: Color,
): Array<{ readonly square: Square; readonly type: PieceSymbol }> {
  const opponentColor: Color = attackerColor === 'w' ? 'b' : 'w';
  const board = chess.board();
  const targets: Array<{ readonly square: Square; readonly type: PieceSymbol }> = [];

  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    if (!row) continue;
    for (let c = 0; c < 8; c += 1) {
      const cell = row[c];
      if (!cell || cell.color !== opponentColor || cell.type === 'p') {
        continue;
      }
      // Create a move probe on `cell.square` or check attackers if turn matches
      const attackers = chess.attackers(cell.square, attackerColor);
      if (attackers.includes(attackerSquare)) {
        targets.push({ square: cell.square, type: cell.type });
      }
    }
  }
  return targets;
}

interface PinFact {
  readonly pinnedSquare: Square;
  readonly pinnedType: PieceSymbol;
  readonly targetType: PieceSymbol;
}

function findRayPinsByColor(fen: string, pinnerColor: Color): PinFact[] {
  const opponentColor: Color = pinnerColor === 'w' ? 'b' : 'w';
  const chess = new Chess(fen);
  const board = chess.board();
  const pins: PinFact[] = [];

  const getAt = (f: number, r: number) => {
    if (f < 0 || f > 7 || r < 0 || r > 7) return null;
    const rankIdx = 7 - r;
    return board[rankIdx]?.[f] ?? null;
  };

  const directions: Array<{ readonly df: number; readonly dr: number; readonly sliders: PieceSymbol[] }> = [
    { df: 1, dr: 0, sliders: ['r', 'q'] },
    { df: -1, dr: 0, sliders: ['r', 'q'] },
    { df: 0, dr: 1, sliders: ['r', 'q'] },
    { df: 0, dr: -1, sliders: ['r', 'q'] },
    { df: 1, dr: 1, sliders: ['b', 'q'] },
    { df: 1, dr: -1, sliders: ['b', 'q'] },
    { df: -1, dr: 1, sliders: ['b', 'q'] },
    { df: -1, dr: -1, sliders: ['b', 'q'] },
  ];

  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const piece = getAt(file, rank);
      if (!piece || piece.color !== pinnerColor) continue;
      if (piece.type !== 'b' && piece.type !== 'r' && piece.type !== 'q') continue;

      for (const dir of directions) {
        if (!dir.sliders.includes(piece.type)) continue;
        let stepF = file + dir.df;
        let stepR = rank + dir.dr;
        let blocker: { square: Square; type: PieceSymbol; color: Color } | null = null;

        while (stepF >= 0 && stepF < 8 && stepR >= 0 && stepR < 8) {
          const hit = getAt(stepF, stepR);
          if (hit) {
            if (!blocker) {
              if (hit.color !== opponentColor || hit.type === 'k') {
                break;
              }
              blocker = hit;
            } else {
              if (
                hit.color === opponentColor &&
                (hit.type === 'k' ||
                  PIECE_VALUE_NUM[hit.type] > PIECE_VALUE_NUM[blocker.type])
              ) {
                pins.push({
                  pinnedSquare: blocker.square,
                  pinnedType: blocker.type,
                  targetType: hit.type,
                });
              }
              break;
            }
          }
          stepF += dir.df;
          stepR += dir.dr;
        }
      }
    }
  }

  return pins;
}

function squareNameToCoords(sq: Square): { file: number; rank: number } {
  return {
    file: FILES.indexOf(sq[0] ?? 'a'),
    rank: Number(sq[1] ?? '1') - 1,
  };
}

function detectImmediateMateThreatForColor(fen: string, attackerColor: Color): string | null {
  const parts = fen.split(' ');
  if (parts.length < 4) return null;
  parts[1] = attackerColor;
  parts[3] = '-';
  const probeFen = parts.join(' ');
  try {
    const chess = new Chess();
    chess.load(probeFen, { skipValidation: true });
    for (const m of chess.moves({ verbose: true })) {
      chess.move(m);
      const isMate = chess.isCheckmate();
      chess.undo();
      if (isMate) {
        return m.san;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function formatEvalShift(
  beforeScore: EngineScore | null | undefined,
  afterScore: EngineScore | null | undefined,
  winBefore: number | null,
  winAfter: number | null,
  beforeTerminal: StoredPositionEval['terminalOutcome'],
  afterTerminal: StoredPositionEval['terminalOutcome'],
): string | null {
  const left = formatWhiteEvalLabel(beforeScore ?? null, beforeTerminal ?? null);
  const right = formatWhiteEvalLabel(afterScore ?? null, afterTerminal ?? null);
  if (winBefore !== null && winAfter !== null) {
    return `${left} -> ${right} (Win% ${Math.round(winBefore)}% -> ${Math.round(winAfter)}%)`;
  }
  return `${left} -> ${right}`;
}

export function explainMove(input: ExplainMoveInput): MoveExplanation {
  const {
    classification,
    beforeFen,
    afterFen,
    playedUci,
    playedSan,
    mover,
    beforePosition,
    afterPosition,
  } = input;

  if (!classification || !isExplainableClassification(classification)) {
    return {
      supported: false,
      headline: 'Explanation available for Brilliant, Great, Mistake, Blunder, and Best moves.',
      details: [],
      evalChange: null,
      engineLine: null,
    };
  }

  if (!beforePosition || !afterPosition) {
    return {
      supported: true,
      headline: 'Depth-12 analysis for this move is still running.',
      details: ['Wait for depth-12 evaluations before and after this move to finish.'],
      evalChange: null,
      engineLine: null,
    };
  }

  const opponentColor: Color = mover === 'w' ? 'b' : 'w';
  const moverTurnSign = mover === 'w' ? 1 : -1;
  const winBefore = computeWinPercentForSide(
    beforePosition.score,
    mover,
    beforePosition.terminalOutcome,
  );
  const winAfter = computeWinPercentForSide(
    afterPosition.score,
    mover,
    afterPosition.terminalOutcome,
  );
  const drop =
    winBefore !== null && winAfter !== null ? Math.max(0, winBefore - winAfter) : null;

  const evalChange = formatEvalShift(
    beforePosition.score,
    afterPosition.score,
    winBefore,
    winAfter,
    beforePosition.terminalOutcome,
    afterPosition.terminalOutcome,
  );

  const beforeTopLine = beforePosition.topMoves[0];
  const beforeBestUcis =
    beforeTopLine?.pvUcis && beforeTopLine.pvUcis.length > 0
      ? beforeTopLine.pvUcis
      : beforePosition.bestMoveUci
        ? [beforePosition.bestMoveUci]
        : [];
  const beforeBestSan =
    beforeBestUcis.length > 0
      ? convertUciPvToSan(beforeFen, beforeBestUcis, 6).join(' ')
      : null;

  const afterTopLine = afterPosition.topMoves[0];
  const afterBestUcis =
    afterTopLine?.pvUcis && afterTopLine.pvUcis.length > 0
      ? afterTopLine.pvUcis
      : afterPosition.bestMoveUci
        ? [afterPosition.bestMoveUci]
        : [];
  const afterBestSan =
    afterBestUcis.length > 0
      ? convertUciPvToSan(afterFen, afterBestUcis, 6).join(' ')
      : null;

  const engineLine =
    classification === 'mistake' || classification === 'blunder'
      ? beforeBestSan
      : afterBestSan ?? beforeBestSan;

  const details: string[] = [];
  const movedFrom = playedUci.slice(0, 2) as Square;
  const movedTo = playedUci.slice(2, 4) as Square;

  const chessBefore = new Chess(beforeFen);
  const chessAfter = new Chess(afterFen);
  const moverTargetSquares = squareNameToCoords(movedTo);
  void moverTargetSquares;

  // 1. Mate facts (always exact)
  if (chessAfter.isCheckmate()) {
    details.push(`${playedSan} delivers checkmate.`);
  } else if (
    afterPosition.score?.type === 'mate' &&
    afterPosition.score.value * moverTurnSign > 0
  ) {
    const mateIn = Math.abs(afterPosition.score.value);
    details.push(`Forces checkmate in ${mateIn} move${mateIn === 1 ? '' : 's'}.`);
  } else if (
    (classification === 'mistake' || classification === 'blunder') &&
    beforePosition.score?.type === 'mate' &&
    beforePosition.score.value * moverTurnSign > 0 &&
    afterPosition.score?.type !== 'mate'
  ) {
    const missedIn = Math.abs(beforePosition.score.value);
    details.push(
      `Missed forced mate in ${missedIn}${beforeBestSan ? ` (better was ${beforeBestSan})` : ''}.`,
    );
  } else if (
    (classification === 'mistake' || classification === 'blunder') &&
    afterPosition.score?.type === 'mate' &&
    afterPosition.score.value * moverTurnSign < 0
  ) {
    const allowedIn = Math.abs(afterPosition.score.value);
    details.push(`Allows forced mate in ${allowedIn} move${allowedIn === 1 ? '' : 's'}.`);
  }

  // 2. Mate threat check (only if engine also confirms threat/advantage)
  if (
    details.length === 0 &&
    (classification === 'best' ||
      classification === 'great' ||
      classification === 'brilliant')
  ) {
    const threatSan = detectImmediateMateThreatForColor(afterFen, mover);
    const favorsMover = winAfter !== null && winAfter >= 65;
    if (threatSan && favorsMover) {
      details.push(`Creates an immediate checkmate threat with ${threatSan}.`);
    }
  } else if (
    details.length === 0 &&
    (classification === 'mistake' || classification === 'blunder')
  ) {
    const oppThreat = detectImmediateMateThreatForColor(afterFen, opponentColor);
    if (oppThreat && drop !== null && drop > 10) {
      details.push(`Walks into a mate threat (${oppThreat}).`);
    }
  }

  // 3. Brilliant material sacrifice fact
  if (classification === 'brilliant') {
    const isSac =
      input.isRealSacrifice ??
      isRealMaterialSacrifice(
        beforeFen,
        { from: movedFrom, to: movedTo },
        afterFen,
        mover,
      );
    if (isSac) {
      const movedPiece = chessAfter.get(movedTo);
      const pieceWord = movedPiece ? PIECE_NAMES[movedPiece.type] : 'material';
      details.push(
        `Newly offers material (${pieceWord} on ${movedTo}) that the opponent can take, while keeping a strong position.`,
      );
    }
  }

  // 4. Great move margin over second best (Requirement #4)
  if (classification === 'great') {
    const top1 = beforePosition.topMoves[0];
    const top2 = beforePosition.topMoves[1];
    if (top1 && top2) {
      const w1 = computeWinPercentForSide(top1.score, mover);
      const w2 = computeWinPercentForSide(top2.score, mover);
      if (w1 !== null && w2 !== null) {
        const gap = Math.max(0, w1 - w2);
        const secondSan = convertUciPvToSan(beforeFen, [top2.uci], 1)[0] ?? top2.uci;
        details.push(
          `Only clear move — the second-best option (${secondSan}) was ${gap.toFixed(1)} Win% points worse.`,
        );
      }
    }
  }

  // 5. Hanging piece, fork, and pin — STRICTLY confirmed by the engine line
  const isPositiveMove =
    classification === 'brilliant' ||
    classification === 'great' ||
    classification === 'best';
  const isBadMove = classification === 'mistake' || classification === 'blunder';

  if (isBadMove && drop !== null && drop > 5) {
    // a) Hanging piece left by mover AND confirmed by opponent's PV capturing it
    const oppTargets = new Set<Square>();
    const boardAfter = chessAfter.board();
    for (let r = 0; r < 8; r += 1) {
      const row = boardAfter[r];
      if (!row) continue;
      for (let c = 0; c < 8; c += 1) {
        const cell = row[c];
        if (!cell || cell.color !== mover || cell.type === 'k') continue;
        const netLoss = evaluateSquareExchangeNetLoss(afterFen, cell.square, mover);
        if (netLoss >= (cell.type === 'p' ? 1 : 3)) {
          oppTargets.add(cell.square);
        }
      }
    }
    const confirmedDropSq = findCapturedSquareInPv(
      afterFen,
      afterBestUcis,
      opponentColor,
      oppTargets,
      4,
    );
    if (confirmedDropSq) {
      const lostPiece = chessAfter.get(confirmedDropSq);
      const pieceWord = lostPiece ? PIECE_NAMES[lostPiece.type] : 'piece';
      details.push(
        `Leaves the ${pieceWord} on ${confirmedDropSq} hanging, which opponent can win${afterBestSan ? ` (${afterBestSan})` : ''}.`,
      );
    }

    // b) Fork allowed by mover AND confirmed by opponent's PV capturing a forked piece
    if (afterBestUcis.length >= 3) {
      const refutationUci = afterBestUcis[0]!;
      const probe = new Chess(afterFen);
      try {
        const rep = probe.move({
          from: refutationUci.slice(0, 2) as Square,
          to: refutationUci.slice(2, 4) as Square,
          promotion:
            refutationUci.length >= 5
              ? (refutationUci[4] as PieceSymbol)
              : undefined,
        });
        if (rep) {
          const forked = getMoverAttackedOpponentPieces(probe, rep.to, opponentColor);
          if (forked.length >= 2) {
            const forkSquares = new Set(forked.map((t) => t.square));
            const capturedForkedSq = findCapturedSquareInPv(
              afterFen,
              afterBestUcis,
              opponentColor,
              forkSquares,
              6,
            );
            if (capturedForkedSq) {
              details.push(
                `Allows a ${PIECE_NAMES[rep.piece]} fork with ${rep.san}, winning the ${PIECE_NAMES[probe.get(capturedForkedSq)?.type ?? 'p']} on ${capturedForkedSq}.`,
              );
            }
          }

          // c) Pin allowed by mover AND confirmed by opponent PV capturing pinned piece
          const oppPins = findRayPinsByColor(probe.fen(), opponentColor);
          if (oppPins.length > 0) {
            const pinSquares = new Set(oppPins.map((p) => p.pinnedSquare));
            const wonPinnedSq = findCapturedSquareInPv(
              afterFen,
              afterBestUcis,
              opponentColor,
              pinSquares,
              6,
            );
            if (wonPinnedSq) {
              const hitPin = oppPins.find((p) => p.pinnedSquare === wonPinnedSq);
              details.push(
                `Allows a pin on your ${PIECE_NAMES[hitPin?.pinnedType ?? 'n']} at ${wonPinnedSq} to your ${PIECE_NAMES[hitPin?.targetType ?? 'k']}, losing material in the engine line.`,
              );
            }
          }
        }
      } catch {
        // Ignore malformed refutation
      }
    }
  } else if (isPositiveMove) {
    const pvAfterPlay =
      afterBestUcis.length > 0
        ? [playedUci, ...afterBestUcis]
        : beforeBestUcis[0] === playedUci
          ? beforeBestUcis
          : [];
    const evalFavorsGain =
      (winAfter !== null && winAfter >= 55) ||
      (winBefore !== null && winAfter !== null && winAfter >= winBefore);

    // a) Winning capture on a hanging/undefended enemy piece
    const capturedPieceBefore = chessBefore.get(movedTo);
    if (
      capturedPieceBefore &&
      capturedPieceBefore.color === opponentColor &&
      capturedPieceBefore.type !== 'p' &&
      evalFavorsGain
    ) {
      details.push(
        `Captures the ${PIECE_NAMES[capturedPieceBefore.type]} on ${movedTo} while improving/holding your position.`,
      );
    }

    // b) Fork created by mover AND confirmed by engine line capturing a forked piece
    if (evalFavorsGain && afterBestUcis.length >= 2) {
      const attacked = getMoverAttackedOpponentPieces(chessAfter, movedTo, mover);
      if (attacked.length >= 2) {
        const forkSquares = new Set(attacked.map((t) => t.square));
        const wonForkedSq = findCapturedSquareInPv(
          beforeFen,
          pvAfterPlay,
          mover,
          forkSquares,
          6,
        );
        if (wonForkedSq) {
          const movedPiece = chessAfter.get(movedTo);
          const forkedTarget = chessAfter.get(wonForkedSq);
          details.push(
            `${movedPiece ? `The ${PIECE_NAMES[movedPiece.type]} on ${movedTo}` : playedSan} forks multiple pieces, with the engine line winning the ${PIECE_NAMES[forkedTarget?.type ?? 'p']} on ${wonForkedSq}.`,
          );
        }
      }

      // c) Pin created by mover AND confirmed by engine line capturing the pinned piece
      const moverPins = findRayPinsByColor(afterFen, mover);
      if (moverPins.length > 0) {
        const pinSquares = new Set(moverPins.map((p) => p.pinnedSquare));
        const wonPinSq = findCapturedSquareInPv(
          beforeFen,
          pvAfterPlay,
          mover,
          pinSquares,
          6,
        );
        if (wonPinSq) {
          const pin = moverPins.find((p) => p.pinnedSquare === wonPinSq);
          details.push(
            `Pins the ${PIECE_NAMES[pin?.pinnedType ?? 'n']} on ${wonPinSq} to the opponent's ${PIECE_NAMES[pin?.targetType ?? 'k']}, winning material in the engine line.`,
          );
        }
      }
    }

    // d) Engine line wins an opponent target square mentioned directly in mover targets
    if (details.length === 0 && evalFavorsGain && afterBestUcis.length >= 2) {
      const firstMoverTargets = getTargetSquaresFromPv(
        afterBestUcis,
        mover,
        opponentColor,
        1,
      );
      if (firstMoverTargets.size > 0 && winAfter !== null && winAfter >= 60) {
        // Only add neutral best-move PV summary below instead of claiming unconfirmed tactics
      }
    }
  }

  // 6. Better move line & honest fallback (per SPEC.md: never guess)
  if (isBadMove && beforeBestSan) {
    details.push(`Better was ${beforeBestSan}.`);
  } else if (details.length === 0) {
    details.push(
      engineLine
        ? `Engine prefers the line ${engineLine}.`
        : 'Matches the depth-12 engine evaluation.',
    );
  }

  const labelTitle =
    classification.charAt(0).toUpperCase() + classification.slice(1);
  return {
    supported: true,
    headline: `${labelTitle} · ${playedSan}`,
    details,
    evalChange,
    engineLine,
  };
}
