import type { Square } from 'chess.js';
import { squareToCoords, type ReplayPly } from '../chess/replay';
import { publicAssetUrl } from '../utils/assets';
import { CBURNETT_PIECE_URLS } from './pieceAssets';

interface ChessBoardProps {
  readonly ply: ReplayPly;
  readonly flipped: boolean;
  readonly animatePieces: boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;

export function ChessBoard({ ply, flipped, animatePieces }: ChessBoardProps) {
  const displayFiles = flipped ? [...FILES].reverse() : FILES;
  const displayRanks = flipped ? [...RANKS].reverse() : RANKS;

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
                src={CBURNETT_PIECE_URLS[code] ?? publicAssetUrl(`pieces/cburnett/${code}.svg`)}
                alt={`${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`}
                className="board-piece-img"
                draggable={false}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
