import type { Square } from 'chess.js';
import type { MoveClassification } from '../chess/classification';
import { squareToCoords, type ReplayPly } from '../chess/replay';
import { publicAssetUrl } from '../utils/assets';
import { MoveBadge } from './MoveBadge';
import { CBURNETT_PIECE_URLS } from './pieceAssets';

interface ChessBoardProps {
  readonly ply: ReplayPly;
  readonly flipped: boolean;
  readonly animatePieces: boolean;
  readonly bestMoveArrow?: { readonly from: Square; readonly to: Square } | null;
  readonly moveBadge?: MoveClassification | null;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

export function ChessBoard({
  ply,
  flipped,
  animatePieces,
  bestMoveArrow = null,
  moveBadge = null,
}: ChessBoardProps) {
  const displayFiles = flipped ? [...FILES].reverse() : FILES;
  const displayRanks = flipped ? [...RANKS].reverse() : RANKS;

  let arrowCoords: {
    readonly x1: number;
    readonly y1: number;
    readonly x2: number;
    readonly y2: number;
  } | null = null;

  if (bestMoveArrow && bestMoveArrow.from !== bestMoveArrow.to) {
    const start = squareToCoords(bestMoveArrow.from, flipped);
    const end = squareToCoords(bestMoveArrow.to, flipped);
    const sx = start.col * 100 + 50;
    const sy = start.row * 100 + 50;
    const ex = end.col * 100 + 50;
    const ey = end.row * 100 + 50;
    const dx = ex - sx;
    const dy = ey - sy;
    const len = Math.hypot(dx, dy);
    if (len > 0) {
      // Pull back tip slightly so arrowhead sits cleanly inside destination square
      const shorten = 18;
      arrowCoords = {
        x1: sx + (dx / len) * 14,
        y1: sy + (dy / len) * 14,
        x2: ex - (dx / len) * shorten,
        y2: ey - (dy / len) * shorten,
      };
    }
  }

  return (
    <div
      className="chess-board"
      role="img"
      aria-label={`Chessboard position at move ${ply.ply}${ply.san ? `: ${ply.san}` : ''}`}
    >
      <div className="chess-board-grid">
        {displayRanks.map((rank, rowIdx) =>
          displayFiles.map((file, colIdx) => {
            const square = `${file}${rank}` as Square;
            const fileIndex = FILES.indexOf(file);
            const rankNum = Number(rank);
            const isLight = (fileIndex + rankNum) % 2 === 1;
            const isLastMove = ply.from === square || ply.to === square;
            const isCheckedKing = ply.checkedKingSquare === square;

            return (
              <div
                key={square}
                data-square={square}
                className={[
                  'board-square',
                  isLight ? 'light' : 'dark',
                  isLastMove ? 'last-move' : '',
                  isCheckedKing ? 'in-check' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {colIdx === 0 && (
                  <span className="coord-rank" aria-hidden="true">
                    {rank}
                  </span>
                )}
                {rowIdx === 7 && (
                  <span className="coord-file" aria-hidden="true">
                    {file}
                  </span>
                )}
              </div>
            );
          }),
        )}
      </div>

      <div className="chess-board-pieces">
        {ply.pieces.map((piece) => {
          const { col, row } = squareToCoords(piece.square, flipped);
          const code = `${piece.color}${piece.type.toUpperCase()}`;
          const isMovedPiece = Boolean(moveBadge && ply.to && piece.square === ply.to);
          return (
            <div
              key={piece.id}
              data-piece-id={piece.id}
              data-square={piece.square}
              className={`board-piece${animatePieces ? ' animate' : ''}`}
              style={{
                transform: `translate3d(${col * 100}%, ${row * 100}%, 0)`,
              }}
            >
              <img
                src={
                  CBURNETT_PIECE_URLS[code] ??
                  publicAssetUrl(`pieces/cburnett/${code}.svg`)
                }
                alt={`${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`}
                className="board-piece-img"
                draggable={false}
              />
              {isMovedPiece && moveBadge && (
                <MoveBadge
                  classification={moveBadge}
                  size="board"
                  animKey={`${ply.ply}-${moveBadge}`}
                />
              )}
            </div>
          );
        })}
      </div>

      {arrowCoords && (
        <svg
          className="chess-board-overlay"
          viewBox="0 0 800 800"
          aria-hidden="true"
        >
          <defs>
            <marker
              id="best-move-arrowhead"
              markerWidth="4.5"
              markerHeight="4.5"
              refX="2.2"
              refY="2.25"
              orient="auto"
            >
              <polygon points="0 0, 4.5 2.25, 0 4.5" fill="rgba(8, 154, 108, 0.92)" />
            </marker>
          </defs>
          <line
            x1={arrowCoords.x1}
            y1={arrowCoords.y1}
            x2={arrowCoords.x2}
            y2={arrowCoords.y2}
            stroke="rgba(8, 154, 108, 0.88)"
            strokeWidth="18"
            strokeLinecap="round"
            markerEnd="url(#best-move-arrowhead)"
          />
        </svg>
      )}
    </div>
  );
}
