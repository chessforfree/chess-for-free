import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ListTree,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { ChessGameSummary } from '../chess/games';
import {
  buildUciPositionCommand,
  clampPly,
  parseGameReplay,
} from '../chess/replay';
import { formatWhiteEvalLabel, type EngineAnalysis } from '../chess/uci';
import { AdvantageBar } from '../components/AdvantageBar';
import { ChessBoard } from '../components/ChessBoard';
import { playChessSound, unlockAudioOnUserTap } from '../services/sound';
import { StockfishEngineController, type WorkerLike } from '../services/stockfishEngine';
import {
  INITIAL_ENGINE_DISPLAY_STATE,
  engineDisplayReducer,
  resolveVisibleAnalysis,
} from '../state/analyseState';
import { publicAssetUrl } from '../utils/assets';

interface AnalyseScreenProps {
  readonly game: ChessGameSummary | null;
  readonly pgn: string | null;
  readonly isLoadingPgn: boolean;
  readonly pgnError: string | null;
  readonly soundEnabled: boolean;
  readonly isActiveScreen: boolean;
  readonly onToggleSound: () => void;
  readonly onRetryLoadPgn: () => void;
  readonly onGoToGames: () => void;
}

const DEPTH_OPTIONS = [12, 15, 18, 20] as const;
const DEFAULT_DEPTH = 18;
const MAX_MOVETIME_MS = 5000;
const STEP_DEBOUNCE_MS = 220;

export function AnalyseScreen({
  game,
  pgn,
  isLoadingPgn,
  pgnError,
  soundEnabled,
  isActiveScreen,
  onToggleSound,
  onRetryLoadPgn,
  onGoToGames,
}: AnalyseScreenProps) {
  const [currentPly, setCurrentPly] = useState(0);
  const currentPlyRef = useRef(0);
  const [flipped, setFlipped] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [animatePieces, setAnimatePieces] = useState(false);

  // Phase 3 controls: hidden until requested
  const [showBestMoveArrow, setShowBestMoveArrow] = useState(false);
  const [showTopLines, setShowTopLines] = useState(false);
  const [targetDepth, setTargetDepth] = useState<number>(DEFAULT_DEPTH);

  const [engineState, dispatchEngine] = useReducer(
    engineDisplayReducer,
    INITIAL_ENGINE_DISPLAY_STATE,
  );
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );

  const engineRef = useRef<StockfishEngineController | null>(null);
  const analysisCacheRef = useRef<Map<string, EngineAnalysis>>(new Map());
  const moveListRef = useRef<HTMLDivElement | null>(null);

  const replay = useMemo(() => parseGameReplay(pgn ?? ''), [pgn]);

  // Lazily manage Stockfish Web Worker lifecycle
  const getOrCreateEngine = useCallback(() => {
    if (!engineRef.current) {
      engineRef.current = new StockfishEngineController({
        createWorker: () =>
          new Worker(publicAssetUrl('stockfish/stockfish-19-lite-single.js')) as unknown as WorkerLike,
      });
    }
    return engineRef.current;
  }, []);

  useEffect(() => {
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Track tab visibility and stop engine immediately when tab is hidden
  useEffect(() => {
    const handleVisibilityChange = () => {
      const hidden = document.hidden;
      setIsTabHidden(hidden);
      if (hidden) {
        engineRef.current?.stop();
        dispatchEngine({ type: 'SEARCH_STOPPED' });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, []);

  // Stop engine immediately when leaving Analyse screen
  useEffect(() => {
    if (!isActiveScreen) {
      setIsPlaying(false);
      engineRef.current?.stop();
      dispatchEngine({ type: 'SEARCH_STOPPED' });
    }
  }, [isActiveScreen]);

  // Reset ply and orient board from player's side when game changes
  useEffect(() => {
    currentPlyRef.current = 0;
    setCurrentPly(0);
    setIsPlaying(false);
    setAnimatePieces(false);
    setFlipped(game?.playerColor === 'black');
    dispatchEngine({ type: 'CLEAR' });
    analysisCacheRef.current.clear();
    engineRef.current?.stop();
  }, [game?.id, game?.playerColor]);

  // Trigger Stockfish analysis for the active position
  useEffect(() => {
    if (!game || !pgn || isLoadingPgn || pgnError || !isActiveScreen || isTabHidden) {
      return;
    }

    const activePlyObj = replay.plies[clampPly(currentPly, replay.totalPlies)];
    if (!activePlyObj) {
      return;
    }

    // Do not call engine on checkmate, stalemate, or other terminal positions
    if (activePlyObj.isGameOver) {
      engineRef.current?.stop();
      dispatchEngine({ type: 'CLEAR' });
      return;
    }

    // Don't start a search on autoplay and clear stale analysis so old score/arrow/lines never show
    if (isPlaying) {
      engineRef.current?.stop();
      dispatchEngine({ type: 'AUTOPLAY_ACTIVE' });
      return;
    }

    const cacheKey = `${game.id}:${activePlyObj.ply}:${targetDepth}`;
    const cached = analysisCacheRef.current.get(cacheKey);
    if (cached) {
      dispatchEngine({ type: 'SEARCH_CACHED', analysis: cached });
      return;
    }

    // Stop superseded search immediately and debounce starting the next one
    engineRef.current?.stop();
    dispatchEngine({ type: 'SEARCH_START' });

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      const engine = getOrCreateEngine();
      const positionCommand = buildUciPositionCommand(replay, activePlyObj.ply);

      engine.analyzePosition({
        positionCommand,
        fen: activePlyObj.fen,
        turn: activePlyObj.turn,
        depth: targetDepth,
        movetimeMs: MAX_MOVETIME_MS,
        multipv: 3,
        onUpdate: (partial) => {
          if (cancelled) return;
          dispatchEngine({ type: 'SEARCH_UPDATE', analysis: partial });
        },
        onComplete: (finalResult) => {
          if (cancelled) return;
          if (finalResult.lines.length > 0) {
            analysisCacheRef.current.set(cacheKey, finalResult);
          }
          dispatchEngine({ type: 'SEARCH_COMPLETE', analysis: finalResult });
        },
        onError: (msg) => {
          if (cancelled) return;
          dispatchEngine({ type: 'SEARCH_ERROR', error: msg });
        },
      });
    }, STEP_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    game,
    pgn,
    isLoadingPgn,
    pgnError,
    isActiveScreen,
    isTabHidden,
    isPlaying,
    currentPly,
    targetDepth,
    replay,
    getOrCreateEngine,
  ]);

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
    if (!game || isLoadingPgn || replay.totalPlies === 0 || !isActiveScreen) {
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
  }, [game, isLoadingPgn, replay.totalPlies, isActiveScreen, stepToPly]);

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

  const activePly =
    replay.plies[clampPly(currentPly, replay.totalPlies)] ?? replay.plies[0]!;

  const visibleAnalysis = resolveVisibleAnalysis({
    analysis: engineState.analysis,
    isPlaying,
    isGameOver: activePly.isGameOver,
  });

  const topLine = visibleAnalysis?.lines[0] ?? null;
  const bestMoveArrow =
    showBestMoveArrow &&
    visibleAnalysis?.bestMoveFrom &&
    visibleAnalysis?.bestMoveTo
      ? { from: visibleAnalysis.bestMoveFrom, to: visibleAnalysis.bestMoveTo }
      : null;

  const cycleDepth = () => {
    unlockAudioOnUserTap();
    setTargetDepth((prev) => {
      const idx = DEPTH_OPTIONS.indexOf(prev as (typeof DEPTH_OPTIONS)[number]);
      return DEPTH_OPTIONS[(idx + 1) % DEPTH_OPTIONS.length] ?? DEFAULT_DEPTH;
    });
  };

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
    ? {
        name:
          game.playerColor === 'white'
            ? game.playerUsername
            : game.opponentUsername,
        rating:
          game.playerColor === 'white' ? game.playerRating : game.opponentRating,
        color: 'White',
      }
    : {
        name:
          game.playerColor === 'black'
            ? game.playerUsername
            : game.opponentUsername,
        rating:
          game.playerColor === 'black' ? game.playerRating : game.opponentRating,
        color: 'Black',
      };
  const bottomPlayer = flipped
    ? {
        name:
          game.playerColor === 'black'
            ? game.playerUsername
            : game.opponentUsername,
        rating:
          game.playerColor === 'black' ? game.playerRating : game.opponentRating,
        color: 'Black',
      }
    : {
        name:
          game.playerColor === 'white'
            ? game.playerUsername
            : game.opponentUsername,
        rating:
          game.playerColor === 'white' ? game.playerRating : game.opponentRating,
        color: 'White',
      };

  const commentaryStatus = activePly.terminalReason
    ? `${activePly.terminalReason}${activePly.san ? ` · ${activePly.san}` : ''}`
    : activePly.san
      ? `Move ${Math.ceil(activePly.ply / 2)}${activePly.ply % 2 === 1 ? '.' : '...'} ${activePly.san}`
      : 'Start position';

  return (
    <section className="analyse-screen">
      <div className="analyse-primary">
        {/* 1. Single-row icon toolbar (>= 44px targets) */}
        <div className="card analyse-toolbar" role="toolbar" aria-label="Board tools">
          <div className="analyse-toolbar-icons">
            <button
              type="button"
              className="btn btn-secondary icon-btn-44"
              onClick={() => {
                unlockAudioOnUserTap();
                setFlipped((prev) => !prev);
              }}
              aria-label="Flip board"
              title="Flip board"
            >
              <Repeat size={18} />
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${soundEnabled ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                onToggleSound();
              }}
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Mute sound' : 'Unmute sound'}
              title={soundEnabled ? 'Sound on' : 'Sound muted'}
            >
              {soundEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${showBestMoveArrow ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                setShowBestMoveArrow((prev) => !prev);
              }}
              aria-pressed={showBestMoveArrow}
              aria-label="Toggle best move arrow"
              title="Show best move arrow"
            >
              <ArrowUpRight size={18} />
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${showTopLines ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                setShowTopLines((prev) => !prev);
              }}
              aria-pressed={showTopLines}
              aria-label="Toggle top 3 lines"
              title="Show top 3 engine lines"
            >
              <ListTree size={18} />
            </button>

            <button
              type="button"
              className="btn btn-secondary icon-btn-44 depth-btn"
              onClick={cycleDepth}
              aria-label={`Analysis depth ${targetDepth}, tap to change`}
              title="Cycle analysis depth"
            >
              <span>D{targetDepth}</span>
            </button>
          </div>

          <span className="analyse-ply-counter">
            {activePly.ply}/{replay.totalPlies}
          </span>
        </div>

        {/* 2. Reserved Commentary Row (Phase 5 commentary & Explain slot) */}
        <div className="card commentary-slot" aria-label="Move summary">
          <span className="commentary-slot-text">{commentaryStatus}</span>
        </div>

        {isLoadingPgn && (
          <div className="banner banner-info compact-banner" role="status">
            <div className="banner-content">
              <Loader2 size={16} className="spin" />
              <span>Loading game moves...</span>
            </div>
          </div>
        )}

        {pgnError && (
          <div className="banner banner-error compact-banner" role="alert">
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
          <div className="banner banner-warn compact-banner" role="alert">
            <div className="banner-content">
              <span>{replay.error}</span>
            </div>
          </div>
        )}

        {/* 3. Advantage Bar */}
        <AdvantageBar
          score={topLine?.score ?? null}
          terminalOutcome={activePly.terminalOutcome}
          terminalReason={activePly.terminalReason}
          depth={visibleAnalysis?.depth ?? 0}
          targetDepth={targetDepth}
          isAnalyzing={engineState.isAnalyzing}
          engineError={engineState.engineError}
        />

        {/* 4. Board Stage (flexes to fill leftover vertical space) */}
        <div className="board-panel">
          <div className="board-player-bar">
            <span className={`color-pip ${topPlayer.color.toLowerCase()}`} />
            <strong className="board-player-name">{topPlayer.name}</strong>
            <span className="game-rating">({topPlayer.rating})</span>
          </div>

          <div className="board-stage">
            <ChessBoard
              ply={activePly}
              flipped={flipped}
              animatePieces={animatePieces}
              bestMoveArrow={bestMoveArrow}
            />
          </div>

          <div className="board-player-bar">
            <span className={`color-pip ${bottomPlayer.color.toLowerCase()}`} />
            <strong className="board-player-name">{bottomPlayer.name}</strong>
            <span className="game-rating">({bottomPlayer.rating})</span>
            <span className="board-result-pill">{game.resultDetail}</span>
          </div>
        </div>

        {/* 5. Navigation Controls */}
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
      </div>

      {/* Top 3 Engine Lines (hidden until toggled on) */}
      {showTopLines && (
        <div className="card top-lines-card" aria-label="Top 3 engine lines">
          <div className="top-lines-header">
            <span>Top 3 lines</span>
            {visibleAnalysis?.depth ? (
              <span className="top-lines-depth">Depth {visibleAnalysis.depth}</span>
            ) : null}
          </div>

          {activePly.isGameOver ? (
            <p className="top-lines-empty">
              Game finished ({activePly.terminalReason ?? 'Over'}).
            </p>
          ) : engineState.engineError ? (
            <p className="top-lines-empty">{engineState.engineError}</p>
          ) : !visibleAnalysis || visibleAnalysis.lines.length === 0 ? (
            <p className="top-lines-empty">
              {isPlaying ? 'Pause autoplay to inspect engine lines.' : 'Calculating engine lines...'}
            </p>
          ) : (
            <ul className="top-lines-list">
              {visibleAnalysis.lines.slice(0, 3).map((line) => (
                <li key={line.multipv} className="top-line-row">
                  <span className="top-line-eval">
                    {formatWhiteEvalLabel(line.score, null)}
                  </span>
                  <span className="top-line-pv">
                    {line.sanMoves.join(' ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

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
