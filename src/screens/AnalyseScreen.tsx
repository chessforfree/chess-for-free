import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChessGameSummary } from '../chess/games';
import { clampPly, parseGameReplay } from '../chess/replay';
import { ChessBoard } from '../components/ChessBoard';
import { playChessSound, unlockAudioOnUserTap } from '../services/sound';

interface AnalyseScreenProps {
  readonly game: ChessGameSummary | null;
  readonly pgn: string | null;
  readonly isLoadingPgn: boolean;
  readonly pgnError: string | null;
  readonly soundEnabled: boolean;
  readonly onToggleSound: () => void;
  readonly onRetryLoadPgn: () => void;
  readonly onGoToGames: () => void;
}

export function AnalyseScreen({
  game,
  pgn,
  isLoadingPgn,
  pgnError,
  soundEnabled,
  onToggleSound,
  onRetryLoadPgn,
  onGoToGames,
}: AnalyseScreenProps) {
  const [currentPly, setCurrentPly] = useState(0);
  const currentPlyRef = useRef(0);
  const [flipped, setFlipped] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [animatePieces, setAnimatePieces] = useState(false);
  const moveListRef = useRef<HTMLDivElement | null>(null);

  const replay = useMemo(() => parseGameReplay(pgn ?? ''), [pgn]);

  // Reset ply and orient board from player's side when game changes
  useEffect(() => {
    currentPlyRef.current = 0;
    setCurrentPly(0);
    setIsPlaying(false);
    setAnimatePieces(false);
    setFlipped(game?.playerColor === 'black');
  }, [game?.id, game?.playerColor]);

  const stepToPly = useCallback(
    (targetPly: number, opts: { readonly fromAutoPlay?: boolean } = {}) => {
      if (!opts.fromAutoPlay) {
        unlockAudioOnUserTap();
        setIsPlaying(false);
      }

      const prev = currentPlyRef.current;
      const next = clampPly(targetPly, replay.totalPlies);
      const delta = next - prev;
      currentPlyRef.current = next;

      setAnimatePieces(Math.abs(delta) === 1);
      setCurrentPly(next);

      if (delta === 1) {
        const plyObj = replay.plies[next];
        if (plyObj) {
          playChessSound(plyObj.soundEffect, soundEnabled);
        }
      }
    },
    [replay.plies, replay.totalPlies, soundEnabled],
  );

  // Auto-play timer
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    if (currentPly >= replay.totalPlies) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => {
      stepToPly(currentPly + 1, { fromAutoPlay: true });
    }, 750);

    return () => window.clearTimeout(timer);
  }, [isPlaying, currentPly, replay.totalPlies, stepToPly]);

  // Keyboard navigation
  useEffect(() => {
    if (!game || isLoadingPgn || replay.totalPlies === 0) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepToPly(currentPlyRef.current - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepToPly(currentPlyRef.current + 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        stepToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        stepToPly(replay.totalPlies);
      } else if (e.key === ' ') {
        e.preventDefault();
        unlockAudioOnUserTap();
        if (currentPlyRef.current >= replay.totalPlies) {
          currentPlyRef.current = 0;
          setCurrentPly(0);
          setAnimatePieces(false);
        }
        setIsPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [game, isLoadingPgn, replay.totalPlies, stepToPly]);

  if (!game) {
    return (
      <section className="card placeholder-card">
        <h1>Analyse</h1>
        <p>Select any game from your Games list to replay moves on the board.</p>
        <button type="button" className="btn btn-primary" onClick={onGoToGames}>
          Choose a game
        </button>
      </section>
    );
  }

  const activePly = replay.plies[clampPly(currentPly, replay.totalPlies)] ?? replay.plies[0]!;

  // Build move pairs for compact move list
  const movePairs: Array<{
    readonly moveNumber: number;
    readonly whitePly?: (typeof replay.plies)[number];
    readonly blackPly?: (typeof replay.plies)[number];
  }> = [];
  for (let i = 1; i < replay.plies.length; i += 2) {
    movePairs.push({
      moveNumber: Math.floor((i - 1) / 2) + 1,
      whitePly: replay.plies[i],
      blackPly: replay.plies[i + 1],
    });
  }

  const topPlayer = flipped
    ? { name: game.playerColor === 'white' ? game.playerUsername : game.opponentUsername, rating: game.playerColor === 'white' ? game.playerRating : game.opponentRating, color: 'White' }
    : { name: game.playerColor === 'black' ? game.playerUsername : game.opponentUsername, rating: game.playerColor === 'black' ? game.playerRating : game.opponentRating, color: 'Black' };
  const bottomPlayer = flipped
    ? { name: game.playerColor === 'black' ? game.playerUsername : game.opponentUsername, rating: game.playerColor === 'black' ? game.playerRating : game.opponentRating, color: 'Black' }
    : { name: game.playerColor === 'white' ? game.playerUsername : game.opponentUsername, rating: game.playerColor === 'white' ? game.playerRating : game.opponentRating, color: 'White' };

  return (
    <section className="analyse-layout">
      {/* Toolbar */}
      <div className="card analyse-toolbar">
        <div className="analyse-toolbar-left">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              unlockAudioOnUserTap();
              setFlipped((prev) => !prev);
            }}
            aria-label="Flip board"
          >
            <Repeat size={15} />
            <span>Flip</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              unlockAudioOnUserTap();
              onToggleSound();
            }}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{soundEnabled ? 'Sound On' : 'Muted'}</span>
          </button>
        </div>

        <span className="analyse-ply-counter">
          Ply {activePly.ply} / {replay.totalPlies}
          {activePly.san ? ` · ${activePly.san}` : ''}
        </span>
      </div>

      {isLoadingPgn && (
        <div className="banner banner-info" role="status">
          <div className="banner-content">
            <Loader2 size={18} className="spin" />
            <span>Loading game moves...</span>
          </div>
        </div>
      )}

      {pgnError && (
        <div className="banner banner-error" role="alert">
          <div className="banner-content">
            <span>{pgnError}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRetryLoadPgn}
          >
            <RotateCcw size={14} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {!isLoadingPgn && !pgnError && replay.error && (
        <div className="banner banner-warn" role="alert">
          <div className="banner-content">
            <span>{replay.error}</span>
          </div>
        </div>
      )}

      {/* Board & Player Labels */}
      <div className="board-panel">
        <div className="board-player-bar">
          <span className={`color-pip ${topPlayer.color.toLowerCase()}`} />
          <strong>{topPlayer.name}</strong>
          <span className="game-rating">({topPlayer.rating})</span>
        </div>

        <ChessBoard
          ply={activePly}
          flipped={flipped}
          animatePieces={animatePieces}
        />

        <div className="board-player-bar">
          <span className={`color-pip ${bottomPlayer.color.toLowerCase()}`} />
          <strong>{bottomPlayer.name}</strong>
          <span className="game-rating">({bottomPlayer.rating})</span>
          <span className="board-result-pill">{game.resultDetail}</span>
        </div>
      </div>

      {/* Navigation */}
      <div className="card replay-nav" role="group" aria-label="Move navigation">
        <button
          type="button"
          className="btn btn-secondary replay-btn"
          aria-label="First move"
          disabled={currentPly === 0 || isLoadingPgn}
          onClick={() => stepToPly(0)}
        >
          <ChevronsLeft size={20} />
        </button>

        <button
          type="button"
          className="btn btn-secondary replay-btn"
          aria-label="Previous move"
          disabled={currentPly === 0 || isLoadingPgn}
          onClick={() => stepToPly(currentPly - 1)}
        >
          <ChevronLeft size={20} />
        </button>

        <button
          type="button"
          className="btn btn-primary replay-btn"
          aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
          disabled={replay.totalPlies === 0 || isLoadingPgn}
          onClick={() => {
            unlockAudioOnUserTap();
            if (currentPlyRef.current >= replay.totalPlies) {
              currentPlyRef.current = 0;
              setCurrentPly(0);
              setAnimatePieces(false);
            }
            setIsPlaying((prev) => !prev);
          }}
        >
          {isPlaying ? <Pause size={20} /> : <Play size={20} />}
        </button>

        <button
          type="button"
          className="btn btn-secondary replay-btn"
          aria-label="Next move"
          disabled={currentPly >= replay.totalPlies || isLoadingPgn}
          onClick={() => stepToPly(currentPly + 1)}
        >
          <ChevronRight size={20} />
        </button>

        <button
          type="button"
          className="btn btn-secondary replay-btn"
          aria-label="Last move"
          disabled={currentPly >= replay.totalPlies || isLoadingPgn}
          onClick={() => stepToPly(replay.totalPlies)}
        >
          <ChevronsRight size={20} />
        </button>
      </div>

      {/* Compact Move List */}
      {movePairs.length > 0 && (
        <div className="card move-list-card" ref={moveListRef} aria-label="Move list">
          {movePairs.map((pair) => (
            <div key={pair.moveNumber} className="move-pair">
              <span className="move-num">{pair.moveNumber}.</span>
              {pair.whitePly && (
                <button
                  type="button"
                  className={`move-chip${currentPly === pair.whitePly.ply ? ' active' : ''}`}
                  onClick={() => stepToPly(pair.whitePly!.ply)}
                >
                  {pair.whitePly.san}
                </button>
              )}
              {pair.blackPly && (
                <button
                  type="button"
                  className={`move-chip${currentPly === pair.blackPly.ply ? ' active' : ''}`}
                  onClick={() => stepToPly(pair.blackPly!.ply)}
                >
                  {pair.blackPly.san}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
