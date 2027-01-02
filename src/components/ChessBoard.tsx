import { useRef, useState } from 'react';
import type { Color, PieceSymbol, Square } from 'chess.js';
import type { MoveClassification } from '../chess/classification';
import type { FinalKingAnimations } from '../chess/games';
import { squareToCoords, type ReplayPly } from '../chess/replay';
import type { LegalTargetInfo } from '../chess/whatIf';
import { MoveBadge } from './MoveBadge';
import {
  DEFAULT_PIECE_SET,
  getPieceImageUrl,
  type PieceSetId,
} from './pieceAssets';

interface ChessBoardProps {
  readonly ply: ReplayPly;
  readonly flipped: boolean;
  readonly animatePieces: boolean;
  readonly pieceSet?: PieceSetId;
  readonly bestMoveArrow?: { readonly from: Square; readonly to: Square } | null;
  readonly moveBadge?: MoveClassification | null;
  readonly kingEndAnimations?: FinalKingAnimations;
  readonly kingEndAnimNonce?: number;
  readonly interactive?: boolean;
  readonly selectedSquare?: Square | null;
  readonly legalTargets?: ReadonlyMap<Square, LegalTargetInfo>;
  readonly pendingPromotion?: {
    readonly from: Square;
    readonly to: Square;
    readonly color: Color;
  } | null;
  readonly onSquareTap?: (square: Square) => void;
  readonly onSelectForDrag?: (square: Square) => void;
  readonly onPieceDrop?: (from: Square, to: Square) => void;
  readonly onSelectPromotion?: (piece: PieceSymbol) => void;
  readonly onCancelPromotion?: () => void;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const;
const PROMO_PIECES: readonly PieceSymbol[] = ['q', 'r', 'b', 'n'];
const DRAG_THRESHOLD_PX = 12;

function clientPointToSquare(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  flipped: boolean,
): Square | null {
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const relX = (clientX - rect.left) / rect.width;
  const relY = (clientY - rect.top) / rect.height;
  if (relX < 0 || relX >= 1 || relY < 0 || relY >= 1) {
    return null;
  }
  const col = Math.min(7, Math.max(0, Math.floor(relX * 8)));
  const row = Math.min(7, Math.max(0, Math.floor(relY * 8)));
  const file = FILES[flipped ? 7 - col : col]!;
  const rank = RANKS[flipped ? 7 - row : row]!;
  return `${file}${rank}` as Square;
}

interface ActiveDragSession {
  readonly pointerId: number;
  readonly fromSquare: Square;
  readonly pieceId: string | null;
  readonly code: string | null;
  readonly wasSelectedBeforePress: boolean;
  readonly startX: number;
  readonly startY: number;
  movedBeyondTap: boolean;
}

interface DragVisualState {
  readonly pieceId: string;
  readonly code: string;
  readonly fromSquare: Square;
  readonly pctX: number;
  readonly pctY: number;
  readonly hoverSquare: Square | null;
}

export function ChessBoard({
  ply,
  flipped,
  animatePieces,
  pieceSet = DEFAULT_PIECE_SET,
  bestMoveArrow = null,
  moveBadge = null,
  kingEndAnimations,
  kingEndAnimNonce = 0,
  interactive = false,
  selectedSquare = null,
  legalTargets,
  pendingPromotion = null,
  onSquareTap,
  onSelectForDrag,
  onPieceDrop,
  onSelectPromotion,
  onCancelPromotion,
}: ChessBoardProps) {
  const displayFiles = flipped ? [...FILES].reverse() : FILES;
  const displayRanks = flipped ? [...RANKS].reverse() : RANKS;

  const boardRef = useRef<HTMLDivElement | null>(null);
  const dragSessionRef = useRef<ActiveDragSession | null>(null);
  const [dragVisual, setDragVisual] = useState<DragVisualState | null>(null);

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
      const shorten = 18;
      arrowCoords = {
        x1: sx + (dx / len) * 14,
        y1: sy + (dy / len) * 14,
        x2: ex - (dx / len) * shorten,
        y2: ey - (dy / len) * shorten,
      };
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || pendingPromotion) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    const boardEl = boardRef.current;
    if (!boardEl) return;

    const rect = boardEl.getBoundingClientRect();
    const sq = clientPointToSquare(e.clientX, e.clientY, rect, flipped);
    if (!sq) return;

    const piece = ply.pieces.find((p) => p.square === sq);
    const isMovableOwnPiece = Boolean(piece && piece.color === ply.turn);
    const wasSelectedBeforePress = selectedSquare === sq;

    dragSessionRef.current = {
      pointerId: e.pointerId,
      fromSquare: sq,
      pieceId: isMovableOwnPiece ? piece!.id : null,
      code: isMovableOwnPiece
        ? `${piece!.color}${piece!.type.toUpperCase()}`
        : null,
      wasSelectedBeforePress,
      startX: e.clientX,
      startY: e.clientY,
      movedBeyondTap: false,
    };

    if (isMovableOwnPiece) {
      // Immediately show legal dots & capture rings as soon as user touches a piece
      onSelectForDrag?.(sq);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    const boardEl = boardRef.current;
    if (!session || session.pointerId !== e.pointerId || !boardEl || !session.code || !session.pieceId) {
      return;
    }

    const dist = Math.hypot(e.clientX - session.startX, e.clientY - session.startY);
    if (!session.movedBeyondTap && dist < DRAG_THRESHOLD_PX) {
      return;
    }
    session.movedBeyondTap = true;

    const rect = boardEl.getBoundingClientRect();
    const pctX = ((e.clientX - rect.left) / rect.width) * 100;
    const pctY = ((e.clientY - rect.top) / rect.height) * 100;
    const hoverSquare = clientPointToSquare(e.clientX, e.clientY, rect, flipped);

    setDragVisual({
      pieceId: session.pieceId,
      code: session.code,
      fromSquare: session.fromSquare,
      pctX,
      pctY,
      hoverSquare,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) {
      return;
    }
    dragSessionRef.current = null;
    setDragVisual(null);

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors
    }

    const boardEl = boardRef.current;
    if (!boardEl) return;
    const rect = boardEl.getBoundingClientRect();
    const dropSq = clientPointToSquare(e.clientX, e.clientY, rect, flipped);

    // Dragging/dropping onto a DIFFERENT square attempts the move
    if (session.pieceId && dropSq && dropSq !== session.fromSquare) {
      onPieceDrop?.(session.fromSquare, dropSq);
      return;
    }

    // Releasing back on the same square (even with slight Android thumb jitter) counts as a tap!
    const tappedSq = dropSq ?? session.fromSquare;
    if (session.pieceId && tappedSq === session.fromSquare) {
      if (session.wasSelectedBeforePress) {
        onSquareTap?.(tappedSq);
      }
      return;
    }

    onSquareTap?.(tappedSq);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (session && session.pointerId === e.pointerId) {
      dragSessionRef.current = null;
      setDragVisual(null);
    }
  };

  return (
    <div
      ref={boardRef}
      className={`chess-board${interactive ? ' chess-board-interactive' : ''}`}
      role="img"
      aria-label={`Chessboard position at move ${ply.ply}${ply.san ? `: ${ply.san}` : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={(e) => {
        if (interactive) {
          e.preventDefault();
        }
      }}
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
            const isSelected = selectedSquare === square;
            const legalTarget = legalTargets?.get(square);
            const isDragHover = dragVisual?.hoverSquare === square && Boolean(legalTarget);

            return (
              <div
                key={square}
                data-square={square}
                className={[
                  'board-square',
                  isLight ? 'light' : 'dark',
                  isLastMove ? 'last-move' : '',
                  isSelected ? 'selected-square' : '',
                  isDragHover ? 'drag-hover-square' : '',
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
          const isDraggingThis = dragVisual?.pieceId === piece.id;
          const endAnim =
            piece.type === 'k'
              ? ((piece.color === 'w'
                  ? kingEndAnimations?.white
                  : kingEndAnimations?.black) ?? null)
              : null;
          const isCheckShake = Boolean(
            piece.type === 'k' &&
              ply.checkedKingSquare === piece.square &&
              !ply.isCheckmate &&
              !endAnim,
          );
          const innerClasses = [
            'board-piece-anim-inner',
            isCheckShake ? 'king-anim-check' : '',
            endAnim === 'triumph' ? 'king-anim-triumph' : '',
            endAnim === 'fall' ? 'king-anim-fall' : '',
            endAnim === 'nod' ? 'king-anim-nod' : '',
          ]
            .filter(Boolean)
            .join(' ');
          const animInnerKey = endAnim ? `end-${endAnim}-${kingEndAnimNonce}` : 'steady';

          return (
            <div
              key={piece.id}
              data-piece-id={piece.id}
              data-square={piece.square}
              data-king-anim={endAnim ?? (isCheckShake ? 'check' : undefined)}
              className={`board-piece${animatePieces ? ' animate' : ''}${isDraggingThis ? ' dragging-origin' : ''}`}
              style={{
                transform: `translate3d(${col * 100}%, ${row * 100}%, 0)`,
              }}
            >
              <div key={animInnerKey} className={innerClasses}>
                <img
                  src={getPieceImageUrl(pieceSet, code)}
                  alt={`${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}`}
                  className="board-piece-img"
                  draggable={false}
                />
                {endAnim === 'triumph' && (
                  <>
                    <svg
                      className="king-crown-badge"
                      viewBox="0 0 24 18"
                      aria-hidden="true"
                    >
                      <path
                        d="M2 15L4 4L9 9L12 2L15 9L20 4L22 15Z"
                        fill="#fbbf24"
                        stroke="#92400e"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <div className="king-confetti-burst" aria-hidden="true">
                      <span className="confetti-piece c0" />
                      <span className="confetti-piece c1" />
                      <span className="confetti-piece c2" />
                      <span className="confetti-piece c3" />
                      <span className="confetti-piece c4" />
                      <span className="confetti-piece c5" />
                      <span className="confetti-piece c6" />
                      <span className="confetti-piece c7" />
                    </div>
                  </>
                )}
              </div>
              {isMovedPiece && moveBadge && !isDraggingThis && (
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

      {/* Legal target dots and capture rings rendered ABOVE pieces so capture rings are always clear */}
      {legalTargets && legalTargets.size > 0 && (
        <div className="chess-board-legal-layer" aria-hidden="true">
          {Array.from(legalTargets.values()).map((target) => {
            const { col, row } = squareToCoords(target.to, flipped);
            return (
              <div
                key={target.to}
                data-legal-square={target.to}
                className="board-legal-cell"
                style={{
                  transform: `translate3d(${col * 100}%, ${row * 100}%, 0)`,
                }}
              >
                {target.isCapture ? (
                  <span className="legal-capture-ring" />
                ) : (
                  <span className="legal-target-dot" />
                )}
              </div>
            );
          })}
        </div>
      )}

      {dragVisual && (
        <div
          className="board-piece-drag-ghost"
          aria-hidden="true"
          style={{
            left: `${dragVisual.pctX}%`,
            top: `${dragVisual.pctY}%`,
          }}
        >
          <img
            src={getPieceImageUrl(pieceSet, dragVisual.code)}
            alt=""
            className="board-piece-img"
            draggable={false}
          />
        </div>
      )}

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

      {pendingPromotion && (
        <div
          className="promotion-overlay"
          role="dialog"
          aria-label="Choose promotion piece"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="promotion-picker">
            {PROMO_PIECES.map((sym) => {
              const code = `${pendingPromotion.color}${sym.toUpperCase()}`;
              return (
                <button
                  key={sym}
                  type="button"
                  className="promotion-option-btn"
                  aria-label={`Promote to ${sym === 'q' ? 'Queen' : sym === 'r' ? 'Rook' : sym === 'b' ? 'Bishop' : 'Knight'}`}
                  onClick={() => onSelectPromotion?.(sym)}
                >
                  <img
                    src={getPieceImageUrl(pieceSet, code)}
                    alt={sym}
                    className="promotion-piece-img"
                  />
                </button>
              );
            })}
            <button
              type="button"
              className="promotion-cancel-btn"
              onClick={() => onCancelPromotion?.()}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
