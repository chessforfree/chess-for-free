import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';

export type SoundEffect =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promotion'
  | 'gameEnd';

export interface BoardPiece {
  readonly id: string;
  readonly color: Color;
  readonly type: PieceSymbol;
  readonly square: Square;
}

export interface ReplayPly {
  readonly ply: number;
  readonly fen: string;
  readonly san: string | null;
  readonly from: Square | null;
  readonly to: Square | null;
  readonly color: Color | null;
  readonly isCapture: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly isEnPassant: boolean;
  readonly promotion: PieceSymbol | null;
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isGameOver: boolean;
  readonly checkedKingSquare: Square | null;
  readonly soundEffect: SoundEffect | null;
  readonly pieces: readonly BoardPiece[];
}

export interface GameReplay {
  readonly plies: readonly ReplayPly[];
  readonly totalPlies: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly error: string | null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export function squareToCoords(
  square: Square,
  flipped: boolean,
): { readonly col: number; readonly row: number } {
  const fileIdx = FILES.indexOf(square[0] as (typeof FILES)[number]);
  const rankNum = Number(square[1]); // 1..8
  const col = flipped ? 7 - fileIdx : fileIdx;
  const row = flipped ? rankNum - 1 : 8 - rankNum;
  return { col, row };
}

function findKingSquare(chess: Chess, color: Color): Square | null {
  const board = chess.board();
  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    if (!row) continue;
    for (let c = 0; c < 8; c += 1) {
      const cell = row[c];
      if (cell && cell.type === 'k' && cell.color === color) {
        return cell.square;
      }
    }
  }
  return null;
}

function buildInitialPieceMap(chess: Chess): Map<Square, BoardPiece> {
  const map = new Map<Square, BoardPiece>();
  const board = chess.board();
  let counter = 0;

  for (let r = 0; r < 8; r += 1) {
    const row = board[r];
    if (!row) continue;
    for (let c = 0; c < 8; c += 1) {
      const cell = row[c];
      if (cell) {
        counter += 1;
        map.set(cell.square, {
          id: `piece-${counter}`,
          color: cell.color,
          type: cell.type,
          square: cell.square,
        });
      }
    }
  }

  return map;
}

function clonePieceList(map: ReadonlyMap<Square, BoardPiece>): BoardPiece[] {
  return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
}

function detectCastleKind(move: Move): 'kingside' | 'queenside' | false {
  if (move.isKingsideCastle()) {
    return 'kingside';
  }
  if (move.isQueensideCastle()) {
    return 'queenside';
  }
  return false;
}

function applyMoveToPieceMap(
  pieceMap: Map<Square, BoardPiece>,
  move: Move,
): {
  readonly isCapture: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly isEnPassant: boolean;
  readonly promotion: PieceSymbol | null;
} {
  const isEnPassant = move.isEnPassant();
  const isCastle = detectCastleKind(move);
  const isCapture = move.isCapture() || isEnPassant;
  const promotion = move.promotion ?? null;

  const movingPiece = pieceMap.get(move.from);
  pieceMap.delete(move.from);

  // Remove captured pawn on en passant (sits on destination file & origin rank)
  if (isEnPassant) {
    const capturedSquare = `${move.to[0]}${move.from[1]}` as Square;
    pieceMap.delete(capturedSquare);
  } else if (isCapture) {
    pieceMap.delete(move.to);
  }

  if (movingPiece) {
    pieceMap.set(move.to, {
      id: movingPiece.id,
      color: movingPiece.color,
      type: promotion ?? movingPiece.type,
      square: move.to,
    });
  }

  // Move rook alongside king when castling so both pieces preserve IDs & slide smoothly
  if (isCastle) {
    const rank = move.color === 'w' ? '1' : '8';
    const rookFrom = (isCastle === 'kingside' ? `h${rank}` : `a${rank}`) as Square;
    const rookTo = (isCastle === 'kingside' ? `f${rank}` : `d${rank}`) as Square;
    const rookPiece = pieceMap.get(rookFrom);
    if (rookPiece) {
      pieceMap.delete(rookFrom);
      pieceMap.set(rookTo, {
        ...rookPiece,
        square: rookTo,
      });
    }
  }

  return {
    isCapture,
    isCastle,
    isEnPassant,
    promotion,
  };
}

function classifyMoveSound(opts: {
  readonly isCapture: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly promotion: PieceSymbol | null;
  readonly isCheck: boolean;
  readonly isGameOver: boolean;
}): SoundEffect {
  if (opts.isGameOver) {
    return 'gameEnd';
  }
  if (opts.isCheck) {
    return 'check';
  }
  if (opts.isCastle) {
    return 'castle';
  }
  if (opts.promotion) {
    return 'promotion';
  }
  if (opts.isCapture) {
    return 'capture';
  }
  return 'move';
}

export function parseGameReplay(pgn: string): GameReplay {
  const trimmed = pgn.trim();
  if (!trimmed) {
    const emptyBoard = new Chess();
    const initialMap = buildInitialPieceMap(emptyBoard);
    return {
      plies: [
        {
          ply: 0,
          fen: emptyBoard.fen(),
          san: null,
          from: null,
          to: null,
          color: null,
          isCapture: false,
          isCastle: false,
          isEnPassant: false,
          promotion: null,
          isCheck: false,
          isCheckmate: false,
          isGameOver: false,
          checkedKingSquare: null,
          soundEffect: null,
          pieces: clonePieceList(initialMap),
        },
      ],
      totalPlies: 0,
      headers: {},
      error: 'No PGN data available for this game.',
    };
  }

  const parsed = new Chess();
  try {
    parsed.loadPgn(trimmed);
  } catch (err) {
    const fallback = new Chess();
    return {
      plies: [
        {
          ply: 0,
          fen: fallback.fen(),
          san: null,
          from: null,
          to: null,
          color: null,
          isCapture: false,
          isCastle: false,
          isEnPassant: false,
          promotion: null,
          isCheck: false,
          isCheckmate: false,
          isGameOver: false,
          checkedKingSquare: null,
          soundEffect: null,
          pieces: clonePieceList(buildInitialPieceMap(fallback)),
        },
      ],
      totalPlies: 0,
      headers: {},
      error: err instanceof Error ? err.message : 'Unable to parse game PGN.',
    };
  }

  const headers = parsed.getHeaders();
  const verboseHistory = parsed.history({ verbose: true });

  const startFen = headers['SetUp'] === '1' && headers['FEN'] ? headers['FEN'] : undefined;
  const sim = startFen ? new Chess(startFen) : new Chess();
  const pieceMap = buildInitialPieceMap(sim);

  const initialInCheck = sim.inCheck();
  const plies: ReplayPly[] = [
    {
      ply: 0,
      fen: sim.fen(),
      san: null,
      from: null,
      to: null,
      color: null,
      isCapture: false,
      isCastle: false,
      isEnPassant: false,
      promotion: null,
      isCheck: initialInCheck,
      isCheckmate: sim.isCheckmate(),
      isGameOver: sim.isGameOver(),
      checkedKingSquare: initialInCheck ? findKingSquare(sim, sim.turn()) : null,
      soundEffect: null,
      pieces: clonePieceList(pieceMap),
    },
  ];

  for (let i = 0; i < verboseHistory.length; i += 1) {
    const move = verboseHistory[i];
    if (!move) continue;

    const applied = sim.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion,
    });

    const details = applyMoveToPieceMap(pieceMap, applied);
    const isCheck = sim.inCheck();
    const isCheckmate = sim.isCheckmate();
    const isGameOver = sim.isGameOver();

    plies.push({
      ply: i + 1,
      fen: sim.fen(),
      san: applied.san,
      from: applied.from,
      to: applied.to,
      color: applied.color,
      isCapture: details.isCapture,
      isCastle: details.isCastle,
      isEnPassant: details.isEnPassant,
      promotion: details.promotion,
      isCheck,
      isCheckmate,
      isGameOver,
      checkedKingSquare: isCheck ? findKingSquare(sim, sim.turn()) : null,
      soundEffect: classifyMoveSound({
        ...details,
        isCheck,
        isGameOver,
      }),
      pieces: clonePieceList(pieceMap),
    });
  }

  return {
    plies,
    totalPlies: verboseHistory.length,
    headers,
    error: null,
  };
}

export function clampPly(ply: number, totalPlies: number): number {
  if (!Number.isFinite(ply)) {
    return 0;
  }
  return Math.max(0, Math.min(totalPlies, Math.trunc(ply)));
}
