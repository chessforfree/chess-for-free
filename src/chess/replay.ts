import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';

export type SoundEffect =
  | 'move'
  | 'capture'
  | 'castle'
  | 'check'
  | 'promotion'
  | 'gameEnd';

export type TerminalOutcome = 'white_win' | 'black_win' | 'draw';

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
  readonly uci: string | null;
  readonly from: Square | null;
  readonly to: Square | null;
  readonly color: Color | null;
  readonly turn: Color;
  readonly isCapture: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly isEnPassant: boolean;
  readonly promotion: PieceSymbol | null;
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isGameOver: boolean;
  readonly terminalOutcome: TerminalOutcome | null;
  readonly terminalReason: string | null;
  readonly checkedKingSquare: Square | null;
  readonly soundEffect: SoundEffect | null;
  readonly pieces: readonly BoardPiece[];
}

export interface GameReplay {
  readonly initialFen: string | null;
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

export function findKingSquare(chess: Chess, color: Color): Square | null {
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

export function clonePieceList(map: ReadonlyMap<Square, BoardPiece>): BoardPiece[] {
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

export function detectTerminalState(chess: Chess): {
  readonly terminalOutcome: TerminalOutcome | null;
  readonly terminalReason: string | null;
} {
  if (!chess.isGameOver()) {
    return { terminalOutcome: null, terminalReason: null };
  }
  if (chess.isCheckmate()) {
    return {
      terminalOutcome: chess.turn() === 'b' ? 'white_win' : 'black_win',
      terminalReason: 'Checkmate',
    };
  }
  if (chess.isStalemate()) {
    return { terminalOutcome: 'draw', terminalReason: 'Stalemate' };
  }
  if (chess.isInsufficientMaterial()) {
    return { terminalOutcome: 'draw', terminalReason: 'Insufficient material' };
  }
  if (chess.isThreefoldRepetition()) {
    return { terminalOutcome: 'draw', terminalReason: 'Threefold repetition' };
  }
  if (chess.isDrawByFiftyMoves()) {
    return { terminalOutcome: 'draw', terminalReason: '50-move rule' };
  }
  return { terminalOutcome: 'draw', terminalReason: 'Draw' };
}

export function applyMoveToPieceMap(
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

export function classifyMoveSound(opts: {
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
      initialFen: null,
      plies: [
        {
          ply: 0,
          fen: emptyBoard.fen(),
          san: null,
          uci: null,
          from: null,
          to: null,
          color: null,
          turn: emptyBoard.turn(),
          isCapture: false,
          isCastle: false,
          isEnPassant: false,
          promotion: null,
          isCheck: false,
          isCheckmate: false,
          isGameOver: false,
          terminalOutcome: null,
          terminalReason: null,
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
      initialFen: null,
      plies: [
        {
          ply: 0,
          fen: fallback.fen(),
          san: null,
          uci: null,
          from: null,
          to: null,
          color: null,
          turn: fallback.turn(),
          isCapture: false,
          isCastle: false,
          isEnPassant: false,
          promotion: null,
          isCheck: false,
          isCheckmate: false,
          isGameOver: false,
          terminalOutcome: null,
          terminalReason: null,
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

  const startFen = headers['SetUp'] === '1' && headers['FEN'] ? headers['FEN'] : null;
  const sim = startFen ? new Chess(startFen) : new Chess();
  const pieceMap = buildInitialPieceMap(sim);

  const initialInCheck = sim.inCheck();
  const initialTerminal = detectTerminalState(sim);
  const plies: ReplayPly[] = [
    {
      ply: 0,
      fen: sim.fen(),
      san: null,
      uci: null,
      from: null,
      to: null,
      color: null,
      turn: sim.turn(),
      isCapture: false,
      isCastle: false,
      isEnPassant: false,
      promotion: null,
      isCheck: initialInCheck,
      isCheckmate: sim.isCheckmate(),
      isGameOver: sim.isGameOver(),
      terminalOutcome: initialTerminal.terminalOutcome,
      terminalReason: initialTerminal.terminalReason,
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
    const terminal = detectTerminalState(sim);
    const uci = `${applied.from}${applied.to}${applied.promotion ?? ''}`;

    plies.push({
      ply: i + 1,
      fen: sim.fen(),
      san: applied.san,
      uci,
      from: applied.from,
      to: applied.to,
      color: applied.color,
      turn: sim.turn(),
      isCapture: details.isCapture,
      isCastle: details.isCastle,
      isEnPassant: details.isEnPassant,
      promotion: details.promotion,
      isCheck,
      isCheckmate,
      isGameOver,
      terminalOutcome: terminal.terminalOutcome,
      terminalReason: terminal.terminalReason,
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
    initialFen: startFen,
    plies,
    totalPlies: verboseHistory.length,
    headers,
    error: null,
  };
}

/**
 * Builds a UCI `position` command with the start position (or custom SetUp FEN)
 * plus all moves up to `plyIndex`, so the engine detects repetitions and 50-move draws.
 */
export function buildUciPositionCommand(replay: GameReplay, plyIndex: number): string {
  const clamped = clampPly(plyIndex, replay.totalPlies);
  const moves: string[] = [];
  for (let i = 1; i <= clamped; i += 1) {
    const uci = replay.plies[i]?.uci;
    if (uci) {
      moves.push(uci);
    }
  }

  const base = replay.initialFen
    ? `position fen ${replay.initialFen}`
    : 'position startpos';

  return moves.length > 0 ? `${base} moves ${moves.join(' ')}` : base;
}

export function clampPly(ply: number, totalPlies: number): number {
  if (!Number.isFinite(ply)) {
    return 0;
  }
  return Math.max(0, Math.min(totalPlies, Math.trunc(ply)));
}
