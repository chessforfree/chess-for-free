import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  AudioLines,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CornerDownLeft,
  Lightbulb,
  ListTree,
  Loader2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Color, PieceSymbol, Square } from 'chess.js';
import {
  SAVED_LABEL_DEPTH,
  type CachedGameAnalysisRecord,
  type MoveClassification,
  type PlayerGameAnalysisSummary,
  type StoredPositionEval,
} from '../chess/classification';
import {
  extractMoveCommentaryFacts,
  pickCommentaryLine,
} from '../chess/commentary';
import { explainMove, isExplainableClassification } from '../chess/explain';
import {
  determineFinalKingAnimations,
  resolveAnalyseResultBanner,
  type ChessGameSummary,
} from '../chess/games';
import {
  getGameOpeningAtPly,
  loadOpeningsBook,
  type OpeningsBook,
} from '../chess/openings';
import {
  buildUciPositionCommand,
  clampPly,
  parseGameReplay,
} from '../chess/replay';
import { formatWhiteEvalLabel, type EngineAnalysis } from '../chess/uci';
import {
  applyWhatIfMove,
  attachWhatIfDepth12Evals,
  buildWhatIfUciPositionCommand,
  canAnchorExtendBook,
  createWhatIfBranch,
  getActiveWhatIfPly,
  getLegalMoveTargets,
  getWhatIfLatestEval12,
  needsPromotionChoice,
  toStoredPositionEvalAtDepth12,
  toTerminalStoredEval,
  undoWhatIfStep,
  type WhatIfBranch,
} from '../chess/whatIf';
import { AdvantageBar } from '../components/AdvantageBar';
import { ChessBoard } from '../components/ChessBoard';
import { MoveBadge } from '../components/MoveBadge';
import type { PieceSetId } from '../components/pieceAssets';
import type { GameAnalysisCoordinator } from '../services/analysisCoordinator';
import { useCoordinatorStatus } from '../services/useCoordinatorStatus';
import { playChessSound, unlockAudioOnUserTap } from '../services/sound';
import {
  SpeechVoiceController,
  type VoiceAvailability,
} from '../services/voice';
import {
  INITIAL_ENGINE_DISPLAY_STATE,
  engineDisplayReducer,
  resolveVisibleAnalysis,
  storedEvalToEngineAnalysis,
} from '../state/analyseState';
import type { AnalysisMaxDepthOption } from '../state/storage';

interface AnalyseScreenProps {
  readonly game: ChessGameSummary | null;
  readonly pgn: string | null;
  readonly isLoadingPgn: boolean;
  readonly pgnError: string | null;
  readonly soundEnabled: boolean;
  readonly voiceEnabled: boolean;
  readonly commentaryEnabled: boolean;
  readonly pieceSet: PieceSetId;
  readonly defaultMaxDepth: AnalysisMaxDepthOption;
  readonly isActiveScreen: boolean;
  readonly coordinator: GameAnalysisCoordinator;
  readonly gameSummary: PlayerGameAnalysisSummary | null;
  readonly cachedRecord: CachedGameAnalysisRecord | null;
  readonly initialPly: number | null;
  readonly initialPlyNonce: number;
  readonly onToggleSound: () => void;
  readonly onToggleVoice: () => void;
  readonly onRetryLoadPgn: () => void;
  readonly onOpenSummary?: () => void;
  readonly onGoToGames: () => void;
}

const DEPTH_OPTIONS = [12, 15, 18, 20] as const;
const DEFAULT_DEPTH = 18;
const MAX_MOVETIME_MS = 5000;
const STEP_DEBOUNCE_MS = 220;

function OpenedGameClassifyPill({
  coordinator,
  gameUrl,
  isWhatIf,
}: {
  readonly coordinator: GameAnalysisCoordinator;
  readonly gameUrl: string;
  readonly isWhatIf: boolean;
}) {
  const queueStatus = useCoordinatorStatus(coordinator);
  if (
    isWhatIf ||
    queueStatus.mode !== 'opened_game' ||
    queueStatus.activeGameUrl !== gameUrl ||
    queueStatus.currentTotalPositions <= 0
  ) {
    return null;
  }
  return (
    <span className="analyse-ply-counter">
      D12 {queueStatus.currentDonePositions}/{queueStatus.currentTotalPositions}
    </span>
  );
}

export function AnalyseScreen({
  game,
  pgn,
  isLoadingPgn,
  pgnError,
  soundEnabled,
  voiceEnabled,
  commentaryEnabled,
  pieceSet,
  defaultMaxDepth,
  isActiveScreen,
  coordinator,
  gameSummary,
  cachedRecord,
  initialPly,
  initialPlyNonce,
  onToggleSound,
  onToggleVoice,
  onRetryLoadPgn,
  onOpenSummary,
  onGoToGames,
}: AnalyseScreenProps) {
  const [currentPly, setCurrentPly] = useState(0);
  const currentPlyRef = useRef(0);
  const [flipped, setFlipped] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [animatePieces, setAnimatePieces] = useState(false);
  const [endAnimNonce, setEndAnimNonce] = useState(0);
  const wasOnFinalRealPlyRef = useRef(false);

  // Best-move arrow is always shown after every move by default; toolbar toggles hiding it
  const [showBestMoveArrow, setShowBestMoveArrow] = useState(true);
  const [showTopLines, setShowTopLines] = useState(false);
  const [showMoveList, setShowMoveList] = useState(false);
  const [targetDepth, setTargetDepth] = useState<number>(defaultMaxDepth);

  // Phase 5: Manual What-if (no automatic engine replies), Explain drawer, Commentary & Voice
  const [whatIfBranch, setWhatIfBranch] = useState<WhatIfBranch | null>(null);
  const whatIfBranchRef = useRef<WhatIfBranch | null>(null);
  const whatIfEpochRef = useRef(0);

  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null);
  const [pendingPromotion, setPendingPromotion] = useState<{
    readonly from: Square;
    readonly to: Square;
    readonly color: Color;
  } | null>(null);
  const [explainOpen, setExplainOpen] = useState(false);

  const [engineState, dispatchEngine] = useReducer(
    engineDisplayReducer,
    INITIAL_ENGINE_DISPLAY_STATE,
  );
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );
  const [openingsBook, setOpeningsBook] = useState<OpeningsBook | null>(null);
  const [voiceAvailability, setVoiceAvailability] =
    useState<VoiceAvailability>('pending');

  const analysisCacheRef = useRef<Map<string, EngineAnalysis>>(new Map());
  const cachedRecordRef = useRef<CachedGameAnalysisRecord | null>(cachedRecord);
  cachedRecordRef.current = cachedRecord;
  const liveDepth12ByFenRef = useRef<Map<string, StoredPositionEval>>(new Map());
  const usedLinesInGameRef = useRef<Set<string>>(new Set());
  const commentaryCacheRef = useRef<Map<string, string>>(new Map());
  const lastSpokenKeyRef = useRef<string | null>(null);
  const voiceControllerRef = useRef<SpeechVoiceController | null>(null);

  const replay = useMemo(() => parseGameReplay(pgn ?? ''), [pgn]);

  // Initialize free SpeechSynthesis voice controller (waits for voiceschanged on Android)
  useEffect(() => {
    const controller = new SpeechVoiceController({
      onAvailabilityChange: (next) => {
        setVoiceAvailability(next);
      },
    });
    voiceControllerRef.current = controller;
    setVoiceAvailability(controller.getAvailability());
    return () => {
      controller.dispose();
      if (voiceControllerRef.current === controller) {
        voiceControllerRef.current = null;
      }
    };
  }, []);

  // Lazy-load bundled openings dataset only when a standard game replay is needed
  useEffect(() => {
    if (
      !game ||
      isLoadingPgn ||
      replay.initialFen !== null ||
      replay.totalPlies === 0 ||
      openingsBook
    ) {
      return;
    }
    let cancelled = false;
    void loadOpeningsBook()
      .then((book) => {
        if (!cancelled) {
          setOpeningsBook(book);
        }
      })
      .catch(() => {
        // Gracefully degrade if openings asset cannot be read
      });
    return () => {
      cancelled = true;
    };
  }, [game, isLoadingPgn, replay.initialFen, replay.totalPlies, openingsBook]);

  // Stop live engine + speech immediately when tab is hidden
  useEffect(() => {
    const handleVisibilityChange = () => {
      const hidden = document.hidden;
      setIsTabHidden(hidden);
      if (hidden) {
        whatIfEpochRef.current += 1;
        voiceControllerRef.current?.cancel();
        coordinator.clearLivePosition(true);
        dispatchEngine({ type: 'SEARCH_STOPPED' });
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [coordinator]);

  // Stop live search & speech when leaving board screen
  useEffect(() => {
    if (!isActiveScreen) {
      setIsPlaying(false);
      whatIfEpochRef.current += 1;
      voiceControllerRef.current?.cancel();
      coordinator.clearLivePosition(true);
      dispatchEngine({ type: 'SEARCH_STOPPED' });
    }
  }, [isActiveScreen, coordinator]);

  // Cancel speech cleanly when voice is muted or autoplay runs
  useEffect(() => {
    if (!voiceEnabled || isPlaying) {
      voiceControllerRef.current?.cancel();
      if (!voiceEnabled) {
        lastSpokenKeyRef.current = null;
      }
    }
  }, [voiceEnabled, isPlaying]);

  useEffect(() => {
    setTargetDepth(defaultMaxDepth);
  }, [defaultMaxDepth]);

  // Reset ply, What-if branch, commentary history, Explain, and engine cache when game changes
  useEffect(() => {
    const startPly = clampPly(initialPly ?? 0, replay.totalPlies);
    currentPlyRef.current = startPly;
    setCurrentPly(startPly);
    setIsPlaying(false);
    setAnimatePieces(false);
    setFlipped(game?.playerColor === 'black');
    whatIfEpochRef.current += 1;
    whatIfBranchRef.current = null;
    setWhatIfBranch(null);
    setSelectedSquare(null);
    setPendingPromotion(null);
    setExplainOpen(false);
    setShowMoveList(false);
    wasOnFinalRealPlyRef.current = false;
    setEndAnimNonce((prev) => prev + 1);
    usedLinesInGameRef.current = new Set();
    commentaryCacheRef.current = new Map();
    lastSpokenKeyRef.current = null;
    voiceControllerRef.current?.cancel();
    dispatchEngine({ type: 'CLEAR' });
    analysisCacheRef.current.clear();
    liveDepth12ByFenRef.current.clear();
    coordinator.clearLivePosition(true);
  }, [game?.id, game?.playerColor, initialPly, initialPlyNonce, replay.totalPlies, coordinator]);

  // Priority 1 live Stockfish analysis for real game positions (produces best-move arrow + eval bar)
  useEffect(() => {
    if (
      whatIfBranch !== null ||
      !game ||
      !pgn ||
      isLoadingPgn ||
      pgnError ||
      !isActiveScreen ||
      isTabHidden
    ) {
      return;
    }

    const activePlyObj = replay.plies[clampPly(currentPly, replay.totalPlies)];
    if (!activePlyObj) {
      return;
    }

    if (activePlyObj.isGameOver) {
      coordinator.clearLivePosition(true);
      dispatchEngine({ type: 'CLEAR' });
      return;
    }

    if (isPlaying) {
      coordinator.clearLivePosition(true);
      dispatchEngine({ type: 'AUTOPLAY_ACTIVE' });
      return;
    }

    const cacheKey = `${game.id}:${activePlyObj.ply}:${targetDepth}`;
    const cached = analysisCacheRef.current.get(cacheKey);
    if (cached) {
      coordinator.clearLivePosition(false);
      dispatchEngine({ type: 'SEARCH_CACHED', analysis: cached });
      return;
    }

    coordinator.clearLivePosition(true);
    const seedPos =
      cachedRecordRef.current?.positions[activePlyObj.ply] ??
      liveDepth12ByFenRef.current.get(activePlyObj.fen) ??
      null;
    const seededAnalysis = storedEvalToEngineAnalysis(seedPos, activePlyObj.fen);
    if (seededAnalysis) {
      dispatchEngine({ type: 'SEARCH_UPDATE', analysis: seededAnalysis });
    } else {
      dispatchEngine({ type: 'SEARCH_START' });
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || whatIfBranchRef.current !== null) return;
      const positionCommand = buildUciPositionCommand(replay, activePlyObj.ply);

      coordinator.requestLivePosition({
        gameUrl: game.url,
        positionCommand,
        fen: activePlyObj.fen,
        turn: activePlyObj.turn,
        depth: targetDepth,
        movetimeMs: MAX_MOVETIME_MS,
        multipv: 3,
        onUpdate: (partial) => {
          if (cancelled || whatIfBranchRef.current !== null) return;
          const d12 = toStoredPositionEvalAtDepth12(activePlyObj.ply, partial, null);
          if (d12 && !liveDepth12ByFenRef.current.has(activePlyObj.fen)) {
            liveDepth12ByFenRef.current.set(activePlyObj.fen, d12);
          }
          dispatchEngine({ type: 'SEARCH_UPDATE', analysis: partial });
        },
        onComplete: (finalResult) => {
          if (cancelled || whatIfBranchRef.current !== null) return;
          const d12 = toStoredPositionEvalAtDepth12(activePlyObj.ply, finalResult, null);
          if (d12 && !liveDepth12ByFenRef.current.has(activePlyObj.fen)) {
            liveDepth12ByFenRef.current.set(activePlyObj.fen, d12);
          }
          if (finalResult.lines.length > 0) {
            analysisCacheRef.current.set(cacheKey, finalResult);
          }
          dispatchEngine({ type: 'SEARCH_COMPLETE', analysis: finalResult });
        },
        onError: (msg) => {
          if (cancelled || whatIfBranchRef.current !== null) return;
          dispatchEngine({ type: 'SEARCH_ERROR', error: msg });
        },
      });
    }, STEP_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    whatIfBranch,
    game,
    pgn,
    isLoadingPgn,
    pgnError,
    currentPly,
    targetDepth,
    isPlaying,
    isActiveScreen,
    isTabHidden,
    replay,
    coordinator,
  ]);

  // Priority 1 evaluation for manual What-if moves: always search the current board FIRST
  // so the best-move arrow & eval bar update right away for the side to move.
  const runWhatIfLiveEvaluation = useCallback(
    (params: {
      readonly branch: WhatIfBranch;
      readonly moveIndex: number;
      readonly beforeFen: string;
      readonly beforePositionCommand: string;
      readonly evalBefore12: StoredPositionEval | null;
      readonly epoch: number;
    }) => {
      if (!game) return;
      const { branch, moveIndex, beforeFen, beforePositionCommand, epoch } = params;

      const step = branch.moves[moveIndex];
      if (!step) return;
      const targetPly = step.ply;

      const resolvedBeforeFromRef =
        params.evalBefore12 ?? liveDepth12ByFenRef.current.get(beforeFen) ?? null;

      if (resolvedBeforeFromRef) {
        liveDepth12ByFenRef.current.set(beforeFen, resolvedBeforeFromRef);
        const withBefore = attachWhatIfDepth12Evals(
          whatIfBranchRef.current ?? branch,
          moveIndex,
          { evalBefore12: resolvedBeforeFromRef },
        );
        whatIfBranchRef.current = withBefore;
        setWhatIfBranch(withBefore);
      }

      const fetchMissingBeforeBaseline = (afterEval12: StoredPositionEval | null) => {
        if (epoch !== whatIfEpochRef.current) return;
        const cachedBefore = liveDepth12ByFenRef.current.get(beforeFen) ?? resolvedBeforeFromRef;
        if (cachedBefore) {
          const curBranch = whatIfBranchRef.current;
          if (!curBranch) return;
          const locked = attachWhatIfDepth12Evals(curBranch, moveIndex, {
            evalBefore12: cachedBefore,
            evalAfter12: afterEval12,
          });
          whatIfBranchRef.current = locked;
          setWhatIfBranch(locked);
          return;
        }

        const turnBefore: Color = beforeFen.split(' ')[1] === 'b' ? 'b' : 'w';
        coordinator.requestLivePosition({
          gameUrl: game.url,
          positionCommand: beforePositionCommand,
          fen: beforeFen,
          turn: turnBefore,
          depth: SAVED_LABEL_DEPTH,
          movetimeMs: MAX_MOVETIME_MS,
          multipv: 3,
          onUpdate: () => undefined,
          onComplete: (baselineResult) => {
            if (epoch !== whatIfEpochRef.current) return;
            const base12 = toStoredPositionEvalAtDepth12(
              targetPly.ply - 1,
              baselineResult,
              null,
            );
            if (!base12) return;
            liveDepth12ByFenRef.current.set(beforeFen, base12);
            const curBranch = whatIfBranchRef.current;
            if (!curBranch) return;
            const locked = attachWhatIfDepth12Evals(curBranch, moveIndex, {
              evalBefore12: base12,
              evalAfter12: afterEval12,
            });
            whatIfBranchRef.current = locked;
            setWhatIfBranch(locked);
          },
          onError: () => undefined,
        });
      };

      if (targetPly.isGameOver && targetPly.terminalOutcome) {
        const termAfter = toTerminalStoredEval(targetPly.ply, targetPly.terminalOutcome);
        const locked = attachWhatIfDepth12Evals(
          whatIfBranchRef.current ?? branch,
          moveIndex,
          { evalBefore12: resolvedBeforeFromRef, evalAfter12: termAfter },
        );
        whatIfBranchRef.current = locked;
        setWhatIfBranch(locked);
        coordinator.clearLivePosition(true);
        dispatchEngine({ type: 'CLEAR' });
        if (!resolvedBeforeFromRef) {
          fetchMissingBeforeBaseline(termAfter);
        }
        return;
      }

      let d12Captured: StoredPositionEval | null =
        liveDepth12ByFenRef.current.get(targetPly.fen) ?? null;
      const seededAfter = storedEvalToEngineAnalysis(d12Captured, targetPly.fen);
      if (seededAfter) {
        dispatchEngine({ type: 'SEARCH_UPDATE', analysis: seededAfter });
      } else {
        dispatchEngine({ type: 'SEARCH_START' });
      }

      const afterCommand = buildWhatIfUciPositionCommand(replay, branch);
      const searchDepth = Math.max(SAVED_LABEL_DEPTH, targetDepth);

      const handleSnapshot = (snapshot: EngineAnalysis, isFinal: boolean) => {
        if (epoch !== whatIfEpochRef.current) return;
        dispatchEngine({
          type: isFinal ? 'SEARCH_COMPLETE' : 'SEARCH_UPDATE',
          analysis: snapshot,
        });

        if (!d12Captured) {
          const candidate = toStoredPositionEvalAtDepth12(
            targetPly.ply,
            snapshot,
            null,
          );
          if (candidate) {
            d12Captured = candidate;
            liveDepth12ByFenRef.current.set(targetPly.fen, candidate);
          }
        }

        if (d12Captured) {
          const curBranch = whatIfBranchRef.current;
          if (!curBranch || epoch !== whatIfEpochRef.current) return;
          const updated = attachWhatIfDepth12Evals(curBranch, moveIndex, {
            evalBefore12: liveDepth12ByFenRef.current.get(beforeFen) ?? resolvedBeforeFromRef,
            evalAfter12: d12Captured,
          });
          whatIfBranchRef.current = updated;
          setWhatIfBranch(updated);
        }

        if (isFinal && !liveDepth12ByFenRef.current.get(beforeFen) && !resolvedBeforeFromRef) {
          fetchMissingBeforeBaseline(d12Captured);
        }
      };

      coordinator.requestLivePosition({
        gameUrl: game.url,
        positionCommand: afterCommand,
        fen: targetPly.fen,
        turn: targetPly.turn,
        depth: searchDepth,
        movetimeMs: MAX_MOVETIME_MS,
        multipv: 3,
        onUpdate: (partial) => handleSnapshot(partial, false),
        onComplete: (finalResult) => handleSnapshot(finalResult, true),
        onError: (msg) => {
          if (epoch !== whatIfEpochRef.current) return;
          dispatchEngine({ type: 'SEARCH_ERROR', error: msg });
        },
      });
    },
    [coordinator, game, replay, targetDepth],
  );

  // Refresh live Advantage Bar & best-move arrow after Undo inside What-if
  const refreshWhatIfDisplayAfterUndo = useCallback(
    (branch: WhatIfBranch, epoch: number) => {
      if (!game) return;
      const plyObj = getActiveWhatIfPly(branch);
      if (plyObj.isGameOver) {
        coordinator.clearLivePosition(true);
        dispatchEngine({ type: 'CLEAR' });
        return;
      }
      dispatchEngine({ type: 'SEARCH_START' });
      coordinator.requestLivePosition({
        gameUrl: game.url,
        positionCommand: buildWhatIfUciPositionCommand(replay, branch),
        fen: plyObj.fen,
        turn: plyObj.turn,
        depth: Math.max(SAVED_LABEL_DEPTH, targetDepth),
        movetimeMs: MAX_MOVETIME_MS,
        multipv: 3,
        onUpdate: (partial) => {
          if (epoch !== whatIfEpochRef.current) return;
          dispatchEngine({ type: 'SEARCH_UPDATE', analysis: partial });
        },
        onComplete: (finalResult) => {
          if (epoch !== whatIfEpochRef.current) return;
          dispatchEngine({ type: 'SEARCH_COMPLETE', analysis: finalResult });
        },
        onError: (msg) => {
          if (epoch !== whatIfEpochRef.current) return;
          dispatchEngine({ type: 'SEARCH_ERROR', error: msg });
        },
      });
    },
    [coordinator, game, replay, targetDepth],
  );

  const exitWhatIfToRealPly = useCallback(
    (targetRealPly: number, animate: boolean) => {
      whatIfEpochRef.current += 1;
      voiceControllerRef.current?.cancel();
      coordinator.clearLivePosition(true);
      whatIfBranchRef.current = null;
      setWhatIfBranch(null);
      setSelectedSquare(null);
      setPendingPromotion(null);
      setExplainOpen(false);
      const next = clampPly(targetRealPly, replay.totalPlies);
      currentPlyRef.current = next;
      setAnimatePieces(animate);
      setCurrentPly(next);
      dispatchEngine({ type: 'CLEAR' });
    },
    [coordinator, replay.totalPlies],
  );

  const stepToPly = useCallback(
    (targetPly: number, options?: { readonly fromAutoPlay?: boolean }) => {
      if (!options?.fromAutoPlay) {
        unlockAudioOnUserTap();
        setIsPlaying(false);
      }

      if (whatIfBranchRef.current !== null) {
        const clamped = clampPly(targetPly, replay.totalPlies);
        exitWhatIfToRealPly(clamped, false);
        return;
      }

      const prev = currentPlyRef.current;
      const next = clampPly(targetPly, replay.totalPlies);
      const delta = next - prev;
      currentPlyRef.current = next;
      setSelectedSquare(null);
      setPendingPromotion(null);
      setExplainOpen(false);
      setShowMoveList(false);

      setAnimatePieces(Math.abs(delta) === 1);
      setCurrentPly(next);

      if (delta === 1) {
        const plyObj = replay.plies[next];
        if (plyObj) {
          playChessSound(plyObj.soundEffect, soundEnabled);
        }
      }
    },
    [exitWhatIfToRealPly, replay.plies, replay.totalPlies, soundEnabled],
  );

  const handleBackToGame = useCallback(() => {
    unlockAudioOnUserTap();
    setIsPlaying(false);
    const branch = whatIfBranchRef.current;
    if (!branch) return;
    exitWhatIfToRealPly(branch.anchorPly, false);
  }, [exitWhatIfToRealPly]);

  const handleUndoWhatIf = useCallback(() => {
    unlockAudioOnUserTap();
    setIsPlaying(false);
    const branch = whatIfBranchRef.current;
    if (!branch) return;

    whatIfEpochRef.current += 1;
    const myEpoch = whatIfEpochRef.current;
    voiceControllerRef.current?.cancel();
    setSelectedSquare(null);
    setPendingPromotion(null);
    setExplainOpen(false);

    const nextBranch = undoWhatIfStep(branch);
    if (!nextBranch) {
      exitWhatIfToRealPly(branch.anchorPly, false);
      return;
    }

    whatIfBranchRef.current = nextBranch;
    setAnimatePieces(false);
    setWhatIfBranch(nextBranch);
    const activeAfterUndo = getActiveWhatIfPly(nextBranch);
    const cachedEval12 =
      nextBranch.moves[nextBranch.moves.length - 1]?.evalAfter12 ??
      liveDepth12ByFenRef.current.get(activeAfterUndo.fen) ??
      null;
    const seeded = storedEvalToEngineAnalysis(cachedEval12, activeAfterUndo.fen);
    if (seeded) {
      dispatchEngine({ type: 'SEARCH_UPDATE', analysis: seeded });
    }
    refreshWhatIfDisplayAfterUndo(nextBranch, myEpoch);
  }, [exitWhatIfToRealPly, refreshWhatIfDisplayAfterUndo]);

  const commitWhatIfMove = useCallback(
    (from: Square, to: Square, promotion?: PieceSymbol) => {
      if (!game || isLoadingPgn || pgnError || (replay.totalPlies === 0 && !replay.plies[0])) {
        return;
      }
      unlockAudioOnUserTap();
      setIsPlaying(false);
      setSelectedSquare(null);
      setPendingPromotion(null);
      setExplainOpen(false);
      setShowMoveList(false);

      let activeBranch = whatIfBranchRef.current;
      let beforePositionCommand: string;
      let beforePlyObj = replay.plies[clampPly(currentPlyRef.current, replay.totalPlies)]!;

      if (!activeBranch) {
        const anchorPly = beforePlyObj.ply;
        const anchorEval12 =
          cachedRecord?.positions[anchorPly] ??
          liveDepth12ByFenRef.current.get(beforePlyObj.fen) ??
          (beforePlyObj.isGameOver && beforePlyObj.terminalOutcome
            ? toTerminalStoredEval(anchorPly, beforePlyObj.terminalOutcome)
            : null);

        const priorClasses = gameSummary?.plies.reduce<
          Array<MoveClassification | null | undefined>
        >((acc, p) => {
          acc[p.ply] = p.classification;
          return acc;
        }, []);

        const anchorBookOk = canAnchorExtendBook(
          replay.initialFen === null,
          anchorPly,
          openingsBook,
          replay,
          priorClasses,
        );
        activeBranch = createWhatIfBranch(beforePlyObj, anchorBookOk, anchorEval12);
        beforePositionCommand = buildUciPositionCommand(replay, anchorPly);
      } else {
        beforePlyObj = getActiveWhatIfPly(activeBranch);
        beforePositionCommand = buildWhatIfUciPositionCommand(replay, activeBranch);
      }

      if (beforePlyObj.isGameOver) {
        return;
      }

      const evalBefore12 = getWhatIfLatestEval12(activeBranch);
      const nextBranch = applyWhatIfMove({
        branch: activeBranch,
        from,
        to,
        promotion,
        isEngineReply: false,
        openingsBook,
        replayIsStandardStart: replay.initialFen === null,
        evalBefore12,
      });
      if (!nextBranch) {
        return;
      }

      whatIfEpochRef.current += 1;
      const myEpoch = whatIfEpochRef.current;
      whatIfBranchRef.current = nextBranch;
      setAnimatePieces(true);
      setWhatIfBranch(nextBranch);

      const movedPlyObj = getActiveWhatIfPly(nextBranch);
      playChessSound(movedPlyObj.soundEffect, soundEnabled);

      runWhatIfLiveEvaluation({
        branch: nextBranch,
        moveIndex: nextBranch.moves.length - 1,
        beforeFen: beforePlyObj.fen,
        beforePositionCommand,
        evalBefore12,
        epoch: myEpoch,
      });
    },
    [
      cachedRecord?.positions,
      game,
      gameSummary?.plies,
      isLoadingPgn,
      openingsBook,
      pgnError,
      replay,
      runWhatIfLiveEvaluation,
      soundEnabled,
    ],
  );

  const attemptBoardMove = useCallback(
    (from: Square, to: Square) => {
      const activeObj = whatIfBranchRef.current
        ? getActiveWhatIfPly(whatIfBranchRef.current)
        : replay.plies[clampPly(currentPlyRef.current, replay.totalPlies)];
      if (!activeObj || activeObj.isGameOver) return;

      if (needsPromotionChoice(activeObj.fen, from, to)) {
        setPendingPromotion({ from, to, color: activeObj.turn });
        setSelectedSquare(null);
        return;
      }
      commitWhatIfMove(from, to);
    },
    [commitWhatIfMove, replay.plies, replay.totalPlies],
  );

  // Auto-play timer
  useEffect(() => {
    if (!isPlaying || whatIfBranch !== null) {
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
  }, [isPlaying, whatIfBranch, currentPly, replay.totalPlies, stepToPly]);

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
      if (e.key === 'Escape' && pendingPromotion) {
        e.preventDefault();
        setPendingPromotion(null);
        return;
      }
      if (e.key === 'Escape' && (explainOpen || showTopLines || showMoveList)) {
        e.preventDefault();
        setExplainOpen(false);
        setShowTopLines(false);
        setShowMoveList(false);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (whatIfBranchRef.current) {
          handleUndoWhatIf();
        } else {
          stepToPly(currentPlyRef.current - 1);
        }
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (!whatIfBranchRef.current) {
          stepToPly(currentPlyRef.current + 1);
        }
      } else if (e.key === 'Home') {
        e.preventDefault();
        stepToPly(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        stepToPly(replay.totalPlies);
      } else if (e.key === ' ') {
        e.preventDefault();
        if (whatIfBranchRef.current) return;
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
  }, [
    game,
    isLoadingPgn,
    replay.totalPlies,
    isActiveScreen,
    pendingPromotion,
    explainOpen,
    showTopLines,
    showMoveList,
    handleUndoWhatIf,
    stepToPly,
  ]);

  const realPly =
    replay.plies[clampPly(currentPly, replay.totalPlies)] ?? replay.plies[0]!;
  const isWhatIf = whatIfBranch !== null && whatIfBranch.moves.length > 0;
  const activeWhatIfMove = isWhatIf
    ? whatIfBranch!.moves[whatIfBranch!.moves.length - 1]!
    : null;
  const activePly = activeWhatIfMove ? activeWhatIfMove.ply : realPly;

  const classifiedRealPly =
    !isWhatIf && activePly.ply > 0 && gameSummary
      ? gameSummary.plies.find((p) => p.ply === activePly.ply) ?? null
      : null;

  const moveBadge: MoveClassification | null = isWhatIf
    ? activeWhatIfMove!.classification
    : classifiedRealPly?.classification ?? null;

  const prevPlyForFacts = useMemo(() => {
    if (!game) return null;
    if (isWhatIf && whatIfBranch && whatIfBranch.moves.length > 0) {
      const idx = whatIfBranch.moves.length - 1;
      return idx === 0
        ? whatIfBranch.anchorReplayPly
        : whatIfBranch.moves[idx - 1]!.ply;
    }
    if (activePly.ply > 0) {
      return replay.plies[activePly.ply - 1] ?? null;
    }
    return null;
  }, [game, isWhatIf, whatIfBranch, activePly.ply, replay.plies]);

  const openingInfo = useMemo(() => {
    if (!game || !openingsBook || replay.totalPlies === 0 || isWhatIf) {
      return null;
    }
    return getGameOpeningAtPly(replay, activePly.ply, openingsBook);
  }, [game, openingsBook, replay, activePly.ply, isWhatIf]);

  const legalTargets = useMemo(() => {
    if (!game || !selectedSquare || isLoadingPgn || Boolean(pgnError) || activePly.isGameOver) {
      return undefined;
    }
    return getLegalMoveTargets(activePly.fen, selectedSquare);
  }, [game, selectedSquare, isLoadingPgn, pgnError, activePly.fen, activePly.isGameOver]);

  // Build fact-aware non-repeating commentary within the game (20+ lines per move type)
  const commentaryKey = useMemo(() => {
    if (!moveBadge || !game) return null;
    if (isWhatIf && whatIfBranch) {
      return `${game.id}:wi:${whatIfBranch.anchorPly}:${whatIfBranch.moves.length}:${activePly.uci ?? ''}:${moveBadge}`;
    }
    return `${game.id}:real:${activePly.ply}:${moveBadge}`;
  }, [moveBadge, game, isWhatIf, whatIfBranch, activePly.uci, activePly.ply]);

  const commentaryQuip = useMemo(() => {
    if (!moveBadge || !commentaryKey) return null;
    const cached = commentaryCacheRef.current.get(commentaryKey);
    if (cached) return cached;

    const facts = prevPlyForFacts
      ? extractMoveCommentaryFacts({
          beforeFen: prevPlyForFacts.fen,
          afterFen: activePly.fen,
          from: activePly.from,
          to: activePly.to,
          mover: activePly.color ?? 'w',
          classification: moveBadge,
          isCheck: activePly.isCheck,
          isCheckmate: activePly.isCheckmate,
          isCastle: activePly.isCastle,
          isEnPassant: activePly.isEnPassant,
          promotion: activePly.promotion,
          isCapture: activePly.isCapture,
        })
      : undefined;

    const picked = pickCommentaryLine(moveBadge, usedLinesInGameRef.current, facts);
    commentaryCacheRef.current.set(commentaryKey, picked);
    return picked;
  }, [
    moveBadge,
    commentaryKey,
    prevPlyForFacts,
    activePly.fen,
    activePly.from,
    activePly.to,
    activePly.color,
    activePly.isCheck,
    activePly.isCheckmate,
    activePly.isCastle,
    activePly.isEnPassant,
    activePly.promotion,
    activePly.isCapture,
  ]);

  const commentaryMainText = useMemo(() => {
    if (activePly.terminalReason) {
      return activePly.san
        ? `${activePly.terminalReason} (${activePly.san})${
            commentaryEnabled && commentaryQuip ? ` — ${commentaryQuip}` : ''
          }`
        : activePly.terminalReason;
    }
    if (!activePly.san) {
      return 'Tap or drag any piece to try What-if moves for both sides.';
    }
    const movePrefix = `${Math.ceil(activePly.ply / 2)}${activePly.ply % 2 === 1 ? '.' : '...'} ${activePly.san}`;
    if (commentaryEnabled && commentaryQuip) {
      return `${movePrefix} — ${commentaryQuip}`;
    }
    return movePrefix;
  }, [activePly.terminalReason, activePly.san, activePly.ply, commentaryEnabled, commentaryQuip]);

  const isFinalRealPly = Boolean(
    game &&
      !isWhatIf &&
      !isLoadingPgn &&
      !pgnError &&
      replay.totalPlies > 0 &&
      activePly.ply === replay.totalPlies,
  );

  useEffect(() => {
    if (isFinalRealPly && !wasOnFinalRealPlyRef.current) {
      setEndAnimNonce((prev) => prev + 1);
    }
    wasOnFinalRealPlyRef.current = isFinalRealPly;
  }, [isFinalRealPly]);

  const handleReplayEndAnimation = useCallback(() => {
    unlockAudioOnUserTap();
    setEndAnimNonce((prev) => prev + 1);
    playChessSound('gameEnd', soundEnabled);
  }, [soundEnabled]);

  const kingEndAnimations = useMemo(
    () =>
      game
        ? determineFinalKingAnimations({
            gameOutcome: game.outcome,
            playerColor: game.playerColor,
            isFinalRealPly,
            isWhatIf,
          })
        : { white: null, black: null },
    [game, isFinalRealPly, isWhatIf],
  );

  const resultBanner = useMemo(
    () =>
      game
        ? resolveAnalyseResultBanner({
            game,
            isFinalRealPly,
            isWhatIf,
            whatIfTerminalReason: isWhatIf ? activePly.terminalReason : null,
          })
        : null,
    [game, isFinalRealPly, isWhatIf, activePly.terminalReason],
  );

  // Speak only the funny commentary for the latest move when Voice & Commentary are enabled
  useEffect(() => {
    if (
      !game ||
      !voiceEnabled ||
      !commentaryEnabled ||
      !isActiveScreen ||
      isTabHidden ||
      isPlaying ||
      isLoadingPgn ||
      !activePly.san ||
      !commentaryQuip
    ) {
      return;
    }
    const speakKey = `${commentaryKey ?? activePly.fen}:${commentaryQuip}`;
    if (lastSpokenKeyRef.current === speakKey) {
      return;
    }
    lastSpokenKeyRef.current = speakKey;
    voiceControllerRef.current?.speak(commentaryQuip);
  }, [
    game,
    voiceEnabled,
    commentaryEnabled,
    isActiveScreen,
    isTabHidden,
    isPlaying,
    isLoadingPgn,
    activePly.san,
    activePly.fen,
    commentaryKey,
    commentaryQuip,
  ]);

  const canExplain = isExplainableClassification(moveBadge);
  const activeExplanation = useMemo(() => {
    if (!game || !explainOpen || !canExplain || !moveBadge) {
      return null;
    }
    if (isWhatIf && whatIfBranch && activeWhatIfMove) {
      const idx = whatIfBranch.moves.length - 1;
      const beforeFen =
        idx === 0
          ? whatIfBranch.anchorReplayPly.fen
          : whatIfBranch.moves[idx - 1]!.ply.fen;
      return explainMove({
        classification: moveBadge,
        beforeFen,
        afterFen: activeWhatIfMove.ply.fen,
        playedUci: activeWhatIfMove.ply.uci ?? '',
        playedSan: activeWhatIfMove.ply.san ?? '',
        mover: activeWhatIfMove.ply.color ?? 'w',
        isRealSacrifice: activeWhatIfMove.isRealSacrifice,
        beforePosition: activeWhatIfMove.evalBefore12 ?? undefined,
        afterPosition: activeWhatIfMove.evalAfter12 ?? undefined,
      });
    }

    const plyNum = activePly.ply;
    const prevRealPly = replay.plies[plyNum - 1];
    if (!prevRealPly) return null;

    return explainMove({
      classification: moveBadge,
      beforeFen: prevRealPly.fen,
      afterFen: activePly.fen,
      playedUci: activePly.uci ?? '',
      playedSan: activePly.san ?? '',
      mover: activePly.color ?? 'w',
      isRealSacrifice: cachedRecord?.pliesMeta[plyNum]?.isRealSacrifice,
      beforePosition: cachedRecord?.positions[plyNum - 1],
      afterPosition: cachedRecord?.positions[plyNum],
    });
  }, [
    game,
    explainOpen,
    canExplain,
    moveBadge,
    isWhatIf,
    whatIfBranch,
    activeWhatIfMove,
    activePly,
    replay.plies,
    cachedRecord,
  ]);

  if (!game) {
    return (
      <section className="card placeholder-card">
        <h1>Analyse</h1>
        <p>Select any game from your Games list to inspect its summary and review moves.</p>
        <button type="button" className="btn btn-primary" onClick={onGoToGames}>
          Choose a game
        </button>
      </section>
    );
  }

  const handleSquareTap = (square: Square) => {
    if (isLoadingPgn || Boolean(pgnError) || activePly.isGameOver) {
      return;
    }
    if (selectedSquare && legalTargets?.has(square)) {
      attemptBoardMove(selectedSquare, square);
      return;
    }
    if (selectedSquare === square) {
      setSelectedSquare(null);
      return;
    }
    const pieceOnSq = activePly.pieces.find((p) => p.square === square);
    if (pieceOnSq && pieceOnSq.color === activePly.turn) {
      setSelectedSquare(square);
    } else {
      setSelectedSquare(null);
    }
  };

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

  return (
    <section className="analyse-screen">
      <div className="analyse-primary">
        {/* 1. Single-row icon toolbar (6 icons >= 44px + clear move/what-if counter) */}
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
              <Repeat size={17} />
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
              {soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${voiceEnabled ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                onToggleVoice();
              }}
              aria-pressed={voiceEnabled}
              aria-label={voiceEnabled ? 'Mute voice' : 'Unmute voice'}
              title={
                voiceAvailability === 'unavailable'
                  ? 'Voice unavailable on this browser'
                  : voiceEnabled
                    ? 'Voice on'
                    : 'Voice muted'
              }
            >
              <AudioLines size={17} />
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${showBestMoveArrow ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                setShowBestMoveArrow((prev) => !prev);
              }}
              aria-pressed={showBestMoveArrow}
              aria-label={showBestMoveArrow ? 'Hide best move arrow' : 'Show best move arrow'}
              title="Show or hide best move arrow"
            >
              <ArrowUpRight size={17} />
            </button>

            <button
              type="button"
              className={`btn btn-secondary icon-btn-44${showTopLines ? ' active-toggle' : ''}`}
              onClick={() => {
                unlockAudioOnUserTap();
                setShowTopLines((prev) => !prev);
                setShowMoveList(false);
              }}
              aria-pressed={showTopLines}
              aria-label="Toggle top 3 lines"
              title="Show top 3 engine lines"
            >
              <ListTree size={17} />
            </button>

            <button
              type="button"
              className="btn btn-secondary icon-btn-44 depth-btn"
              onClick={cycleDepth}
              aria-label={`Maximum live analysis depth ${targetDepth}, tap to change`}
              title="Cycle maximum live analysis depth (~5s search limit)"
            >
              <span className="depth-btn-sub">Max</span>
              <span>D{targetDepth}</span>
            </button>
          </div>

          <button
            type="button"
            className="analyse-ply-counter-btn"
            onClick={() => {
              if (!isWhatIf) {
                setShowMoveList((prev) => !prev);
                setShowTopLines(false);
              }
            }}
            title={
              isWhatIf
                ? `${whatIfBranch!.moves.length} what-if move(s) from move ${whatIfBranch!.anchorPly}`
                : 'Tap to toggle move list'
            }
          >
            {isWhatIf
              ? `WI +${whatIfBranch!.moves.length}`
              : `${activePly.ply}/${replay.totalPlies}`}
          </button>
        </div>

        {/* 2. Fixed-Height Commentary Bubble + Result Banner on Final Move + Opening + Explain */}
        <div className="card commentary-slot" aria-label="Move commentary">
          <div className="commentary-top-row">
            {moveBadge && <MoveBadge classification={moveBadge} size="inline" />}
            {resultBanner ? (
              <span className="commentary-slot-text">
                <strong
                  className={`result-banner-inline outcome-${resultBanner.outcome}`}
                >
                  {resultBanner.headline}
                </strong>
                {resultBanner.isRealResult && commentaryEnabled && commentaryQuip
                  ? ` — ${commentaryQuip}`
                  : ''}
              </span>
            ) : (
              <span className="commentary-slot-text">{commentaryMainText}</span>
            )}
          </div>

          <div className="commentary-meta-bar">
            {isWhatIf && (
              <span className="whatif-pill">
                What-if · +{whatIfBranch!.moves.length} move
                {whatIfBranch!.moves.length === 1 ? '' : 's'}
              </span>
            )}
            {!isWhatIf && openingInfo && (
              <span
                className="opening-name-pill"
                title={`${openingInfo.eco}: ${openingInfo.name}`}
              >
                {openingInfo.eco} {openingInfo.name}
              </span>
            )}
            <OpenedGameClassifyPill
              coordinator={coordinator}
              gameUrl={game.url}
              isWhatIf={isWhatIf}
            />
            {resultBanner?.isRealResult && (
              <button
                type="button"
                className="btn btn-secondary explain-btn"
                onClick={handleReplayEndAnimation}
                title="Replay end-of-game king animation"
              >
                <RotateCcw size={12} />
                <span>Replay</span>
              </button>
            )}
            {canExplain && (
              <button
                type="button"
                className={`btn btn-secondary explain-btn${explainOpen ? ' active-toggle' : ''}`}
                onClick={() => setExplainOpen((prev) => !prev)}
                aria-expanded={explainOpen}
              >
                <Lightbulb size={13} />
                <span>Explain</span>
              </button>
            )}
          </div>
        </div>

        {voiceEnabled && voiceAvailability === 'unavailable' && (
          <div className="banner banner-info compact-banner" role="status">
            <span>Voice not available on this device — showing text commentary only.</span>
          </div>
        )}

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

        {/* 3. Non-Overlapping Advantage Bar */}
        <AdvantageBar
          score={topLine?.score ?? null}
          terminalOutcome={activePly.terminalOutcome}
          terminalReason={activePly.terminalReason}
          depth={visibleAnalysis?.depth ?? 0}
          targetDepth={targetDepth}
          isAnalyzing={engineState.isAnalyzing}
          engineError={engineState.engineError}
        />

        {/* 4. Board Stage + In-Place Overlays (zero outer page scroll) */}
        <div className="board-panel">
          <div className="board-player-bar">
            <span className={`color-pip ${topPlayer.color.toLowerCase()}`} />
            <strong className="board-player-name">{topPlayer.name}</strong>
            <span className="game-rating">({topPlayer.rating})</span>
            {onOpenSummary && (
              <button
                type="button"
                className="summary-back-pill"
                onClick={onOpenSummary}
                title="Back to Match Summary"
              >
                <ArrowLeft size={12} />
                <span>Summary</span>
              </button>
            )}
          </div>

          <div className="board-stage">
            <ChessBoard
              ply={activePly}
              flipped={flipped}
              animatePieces={animatePieces}
              pieceSet={pieceSet}
              bestMoveArrow={bestMoveArrow}
              moveBadge={moveBadge}
              kingEndAnimations={kingEndAnimations}
              kingEndAnimNonce={endAnimNonce}
              interactive={!isLoadingPgn && !pgnError && !activePly.isGameOver}
              selectedSquare={selectedSquare}
              legalTargets={legalTargets}
              pendingPromotion={pendingPromotion}
              onSelectForDrag={(sq) => {
                if (!isLoadingPgn && !pgnError && !activePly.isGameOver) {
                  setSelectedSquare(sq);
                }
              }}
              onSquareTap={handleSquareTap}
              onPieceDrop={attemptBoardMove}
              onSelectPromotion={(piece) => {
                if (!pendingPromotion) return;
                commitWhatIfMove(pendingPromotion.from, pendingPromotion.to, piece);
              }}
              onCancelPromotion={() => setPendingPromotion(null)}
            />
          </div>

          <div className="board-player-bar">
            <span className={`color-pip ${bottomPlayer.color.toLowerCase()}`} />
            <strong className="board-player-name">{bottomPlayer.name}</strong>
            <span className="game-rating">({bottomPlayer.rating})</span>
            <span className="board-result-pill">
              {isWhatIf ? 'Both sides manual' : game.resultDetail}
            </span>
          </div>

          {/* Floating in-place drawers so the main Analyse screen has zero page scroll */}
          {explainOpen && activeExplanation && (
            <div className="card analyse-float-drawer" role="region" aria-label="Move explanation">
              <div className="explain-header">
                <strong>{activeExplanation.headline}</strong>
                <button
                  type="button"
                  className="btn btn-secondary explain-close-btn"
                  aria-label="Close explanation"
                  onClick={() => setExplainOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <ul className="explain-list">
                {activeExplanation.details.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
              {activeExplanation.evalChange && (
                <p className="explain-eval-meta">
                  Eval (D12): {activeExplanation.evalChange}
                </p>
              )}
            </div>
          )}

          {showTopLines && (
            <div className="card analyse-float-drawer" aria-label="Top 3 engine lines">
              <div className="explain-header">
                <strong>
                  Top 3 lines{' '}
                  {visibleAnalysis?.depth ? `(D${visibleAnalysis.depth})` : ''}
                </strong>
                <button
                  type="button"
                  className="btn btn-secondary explain-close-btn"
                  aria-label="Close top lines"
                  onClick={() => setShowTopLines(false)}
                >
                  <X size={14} />
                </button>
              </div>

              {activePly.isGameOver ? (
                <p className="top-lines-empty">
                  Game finished ({activePly.terminalReason ?? 'Over'}).
                </p>
              ) : engineState.engineError ? (
                <p className="top-lines-empty">{engineState.engineError}</p>
              ) : !visibleAnalysis || visibleAnalysis.lines.length === 0 ? (
                <p className="top-lines-empty">
                  {isPlaying
                    ? 'Pause autoplay to inspect engine lines.'
                    : 'Calculating engine lines...'}
                </p>
              ) : (
                <ul className="top-lines-list">
                  {visibleAnalysis.lines.slice(0, 3).map((line) => (
                    <li key={line.multipv} className="top-line-row">
                      <span className="top-line-eval">
                        {formatWhiteEvalLabel(line.score, null)}
                      </span>
                      <span className="top-line-pv">{line.sanMoves.join(' ')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {showMoveList && movePairs.length > 0 && (
            <div className="card analyse-float-drawer" aria-label="Move list">
              <div className="explain-header">
                <strong>Game moves</strong>
                <button
                  type="button"
                  className="btn btn-secondary explain-close-btn"
                  aria-label="Close move list"
                  onClick={() => setShowMoveList(false)}
                >
                  <X size={14} />
                </button>
              </div>
              <div className="move-list-inline-wrap">
                {movePairs.map((pair) => (
                  <div key={pair.moveNumber} className="move-pair">
                    <span className="move-num">{pair.moveNumber}.</span>
                    {pair.whitePly && (
                      <button
                        type="button"
                        className={`move-chip${!isWhatIf && currentPly === pair.whitePly.ply ? ' active' : ''}`}
                        onClick={() => stepToPly(pair.whitePly!.ply)}
                      >
                        {pair.whitePly.san}
                      </button>
                    )}
                    {pair.blackPly && (
                      <button
                        type="button"
                        className={`move-chip${!isWhatIf && currentPly === pair.blackPly.ply ? ' active' : ''}`}
                        onClick={() => stepToPly(pair.blackPly!.ply)}
                      >
                        {pair.blackPly.san}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 5. Navigation Controls (First, Prev, Play/Pause, Next, Last, Undo, Back to game) */}
        <div className="card replay-nav" role="group" aria-label="Move navigation">
          <button
            type="button"
            className="btn btn-secondary replay-btn"
            aria-label="First move"
            disabled={(!isWhatIf && currentPly === 0) || isLoadingPgn}
            onClick={() => stepToPly(0)}
          >
            <ChevronsLeft size={18} />
          </button>

          <button
            type="button"
            className="btn btn-secondary replay-btn"
            aria-label="Previous move"
            disabled={(!isWhatIf && currentPly === 0) || isLoadingPgn}
            onClick={() => {
              if (isWhatIf && whatIfBranch) {
                stepToPly(whatIfBranch.anchorPly - 1);
              } else {
                stepToPly(currentPly - 1);
              }
            }}
          >
            <ChevronLeft size={18} />
          </button>

          <button
            type="button"
            className="btn btn-primary replay-btn"
            aria-label={isPlaying ? 'Pause replay' : 'Play replay'}
            disabled={replay.totalPlies === 0 || isLoadingPgn || isWhatIf}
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
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>

          <button
            type="button"
            className="btn btn-secondary replay-btn"
            aria-label="Next move"
            disabled={(!isWhatIf && currentPly >= replay.totalPlies) || isLoadingPgn}
            onClick={() => {
              if (isWhatIf && whatIfBranch) {
                stepToPly(whatIfBranch.anchorPly + 1);
              } else {
                stepToPly(currentPly + 1);
              }
            }}
          >
            <ChevronRight size={18} />
          </button>

          <button
            type="button"
            className="btn btn-secondary replay-btn"
            aria-label="Last move"
            disabled={(!isWhatIf && currentPly >= replay.totalPlies) || isLoadingPgn}
            onClick={() => stepToPly(replay.totalPlies)}
          >
            <ChevronsRight size={18} />
          </button>

          <button
            type="button"
            className={`btn btn-secondary replay-btn${isWhatIf ? ' replay-btn-whatif' : ''}`}
            aria-label="Undo what-if move"
            title="Undo what-if move"
            disabled={!isWhatIf || isLoadingPgn}
            onClick={handleUndoWhatIf}
          >
            <Undo2 size={18} />
          </button>

          <button
            type="button"
            className={`btn btn-secondary replay-btn${isWhatIf ? ' replay-btn-whatif' : ''}`}
            aria-label="Back to game"
            title="Back to game"
            disabled={!isWhatIf || isLoadingPgn}
            onClick={handleBackToGame}
          >
            <CornerDownLeft size={18} />
          </button>
        </div>
      </div>
    </section>
  );
}
