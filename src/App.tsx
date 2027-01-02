import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
  type PlayerGameAnalysisSummary,
} from './chess/classification';
import {
  extractArchiveLabel,
  splitGamesAndPgns,
  validateUsername,
  type ChessGameSummary,
} from './chess/games';
import { loadOpeningsBook } from './chess/openings';
import {
  GameAnalysisCoordinator,
  recalculateStaleAnalysisRecords,
  type AnalysisCoordinatorStatus,
} from './services/analysisCoordinator';
import {
  ChessComApiError,
  fetchArchiveMonth,
  fetchPlayerArchives,
  fetchPlayerProfile,
  type ChessComProfile,
  type RequestStatusEvent,
} from './services/chesscom';
import { StockfishEngineController, type WorkerLike } from './services/stockfishEngine';
import { publicAssetUrl } from './utils/assets';
import {
  INITIAL_ANALYSE_STATE,
  analyseSelectionReducer,
  shouldResetAnalyseOnAccountLoad,
} from './state/analyseState';
import {
  clearAllCache,
  clearPlayerCache,
  deleteCachedAnalysis,
  getAllCachedAnalyses,
  getCachedGamePgn,
  getCachedProfile,
  saveCachedAnalysis,
  saveCachedProfile,
  streamCachedMonths,
  type CachedMonthRecord,
} from './state/db';
import {
  loadMonthsSequentially,
  retryFailedMonth,
  type FailedMonthItem,
} from './state/monthLoader';
import { createLatestPgnLoader } from './state/pgnLoader';
import {
  clearAllSavedData,
  loadActiveUsername,
  loadCommentaryPreference,
  loadDefaultMaxDepthPreference,
  loadPieceSetPreference,
  loadQueuePausedPreference,
  loadSavedAccounts,
  loadSoundPreference,
  loadThemePreference,
  loadVoicePreference,
  removeSavedAccount,
  resolveDisplayUsername,
  resolveEffectiveTheme,
  saveActiveUsername,
  saveCommentaryPreference,
  saveDefaultMaxDepthPreference,
  savePieceSetPreference,
  saveQueuePausedPreference,
  saveSoundPreference,
  saveThemePreference,
  saveVoicePreference,
  upsertSavedAccount,
  type AnalysisMaxDepthOption,
  type SavedAccount,
  type ThemePreference,
} from './state/storage';
import type { PieceSetId } from './components/pieceAssets';
import { BottomBar, type NavTab } from './components/BottomBar';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { AnalyseScreen } from './screens/AnalyseScreen';
import { GameSummaryScreen } from './screens/GameSummaryScreen';
import { GamesScreen } from './screens/GamesScreen';
import { HomeScreen } from './screens/HomeScreen';
import { InsightsScreen } from './screens/InsightsScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { StartScreen } from './screens/StartScreen';

const INITIAL_QUEUE_STATUS: AnalysisCoordinatorStatus = {
  mode: 'idle',
  activeGameUrl: null,
  activeOpponent: null,
  currentDonePositions: 0,
  currentTotalPositions: 0,
  queuePaused: false,
  isAnalyseActive: false,
  isTabHidden: false,
  lastGameDurationMs: null,
  averageGameDurationMs: null,
  error: null,
  notice: null,
};

export function App() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    loadThemePreference(),
  );
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(loadThemePreference()),
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    loadSoundPreference(),
  );
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(() =>
    loadVoicePreference(),
  );
  const [commentaryEnabled, setCommentaryEnabled] = useState<boolean>(() =>
    loadCommentaryPreference(),
  );
  const [pieceSet, setPieceSet] = useState<PieceSetId>(() =>
    loadPieceSetPreference(),
  );
  const [defaultMaxDepth, setDefaultMaxDepth] = useState<AnalysisMaxDepthOption>(
    () => loadDefaultMaxDepthPreference(),
  );
  const [queuePaused, setQueuePaused] = useState<boolean>(() =>
    loadQueuePausedPreference(),
  );

  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() =>
    loadSavedAccounts(),
  );
  const [activeUsername, setActiveUsername] = useState<string | null>(() =>
    loadActiveUsername(),
  );
  const activeUsernameRef = useRef<string | null>(activeUsername);
  activeUsernameRef.current = activeUsername;

  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    loadActiveUsername() ? 'games' : 'home',
  );
  const [showStartScreen, setShowStartScreen] = useState<boolean>(
    () => !loadActiveUsername(),
  );

  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [games, setGames] = useState<ChessGameSummary[]>([]);
  const gamesRef = useRef<ChessGameSummary[]>(games);
  gamesRef.current = games;
  const [archiveUrls, setArchiveUrls] = useState<string[]>([]);
  const [failedMonths, setFailedMonths] = useState<FailedMonthItem[]>([]);
  const [loadingProgress, setLoadingProgress] = useState<{
    loadedMonths: number;
    totalMonths: number;
  } | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const isLoadingRef = useRef(false);
  isLoadingRef.current = isLoading;
  const [retryingMonthUrl, setRetryingMonthUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);
  const [isOfflineError, setIsOfflineError] = useState(false);
  const [showLogoutPrompt, setShowLogoutPrompt] = useState(false);
  const [isTabHidden, setIsTabHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  );

  // Selected game & on-demand PGN state for Analyse screen
  const [analyseState, dispatchAnalyse] = useReducer(
    analyseSelectionReducer,
    INITIAL_ANALYSE_STATE,
  );
  const [analyseView, setAnalyseView] = useState<'summary' | 'board'>('board');
  const [initialPlyRequest, setInitialPlyRequest] = useState<{
    readonly ply: number | null;
    readonly nonce: number;
  }>({ ply: null, nonce: 0 });

  const [analysesByUrl, setAnalysesByUrl] = useState<
    Map<string, CachedGameAnalysisRecord>
  >(() => new Map());
  const analysesByUrlRef = useRef<Map<string, CachedGameAnalysisRecord>>(new Map());
  const [queueStatus, setQueueStatus] =
    useState<AnalysisCoordinatorStatus>(INITIAL_QUEUE_STATUS);

  const abortControllerRef = useRef<AbortController | null>(null);
  const didBootRestoreRef = useRef(false);

  const monthGamesRef = useRef<Map<string, readonly ChessGameSummary[]>>(new Map());
  const cachedByUrlRef = useRef<Map<string, CachedMonthRecord>>(new Map());
  const orderedArchivesRef = useRef<string[]>([]);
  const stoppedAtIndexRef = useRef<number | null>(null);
  const loadedCountRef = useRef<number>(0);
  const memoryPgnsRef = useRef<Map<string, string>>(new Map());
  const pgnLoaderRef = useRef(createLatestPgnLoader());

  const coordinatorRef = useRef<GameAnalysisCoordinator | null>(null);
  if (!coordinatorRef.current) {
    const engine = new StockfishEngineController({
      createWorker: () =>
        new Worker(
          publicAssetUrl('stockfish/stockfish-19-lite-single.js'),
        ) as unknown as WorkerLike,
    });
    coordinatorRef.current = new GameAnalysisCoordinator({
      engine,
      loadPgn: async (game) => {
        const mem = memoryPgnsRef.current.get(game.url);
        if (mem) return mem;

        const cached = await getCachedGamePgn(game.url);
        if (cached.ok && cached.value) {
          memoryPgnsRef.current.set(game.url, cached.value);
          return cached.value;
        }

        if (!isLoadingRef.current && game.archiveUrl && activeUsernameRef.current) {
          try {
            const monthGames = await fetchArchiveMonth(
              game.archiveUrl,
              activeUsernameRef.current,
            );
            const { pgns } = splitGamesAndPgns(monthGames, game.archiveUrl);
            for (const entry of pgns) {
              memoryPgnsRef.current.set(entry.url, entry.pgn);
            }
            return memoryPgnsRef.current.get(game.url) ?? null;
          } catch {
            return null;
          }
        }
        return null;
      },
      loadOpenings: () => loadOpeningsBook().catch(() => null),
      saveAnalysis: async (record) => {
        const res = await saveCachedAnalysis(record);
        if (!res.ok && res.notice) {
          setCacheNotice(res.notice);
        }
      },
      onRecordUpdated: (record) => {
        analysesByUrlRef.current.set(record.url, record);
        setAnalysesByUrl((prev) => {
          const next = new Map(prev);
          next.set(record.url, record);
          return next;
        });
      },
      onStatusChanged: (nextStatus) => {
        setQueueStatus(nextStatus);
      },
    });
  }

  useEffect(() => {
    const coord = coordinatorRef.current;
    return () => {
      coord?.dispose();
      if (coordinatorRef.current === coord) {
        coordinatorRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      setIsTabHidden(document.hidden);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // Load saved analysis records from IndexedDB on startup & recalculate if version changed
  useEffect(() => {
    let active = true;
    void (async () => {
      const res = await getAllCachedAnalyses();
      if (!active) return;
      if (!res.ok && res.notice) {
        setCacheNotice(res.notice);
        return;
      }
      if (!res.value) return;

      const hydrated = await recalculateStaleAnalysisRecords({
        records: res.value,
        loadPgn: async (url) => {
          const mem = memoryPgnsRef.current.get(url);
          if (mem) return mem;
          const cached = await getCachedGamePgn(url);
          if (cached.ok && cached.value) {
            memoryPgnsRef.current.set(url, cached.value);
            return cached.value;
          }
          return null;
        },
        loadOpenings: () => loadOpeningsBook().catch(() => null),
        saveAnalysis: async (record) => {
          await saveCachedAnalysis(record);
        },
        deleteAnalysis: async (url) => {
          await deleteCachedAnalysis(url);
        },
        nowMs: Date.now(),
      });
      if (!active) return;

      analysesByUrlRef.current = hydrated;
      setAnalysesByUrl(hydrated);
      coordinatorRef.current?.setGamesAndAnalyses(gamesRef.current, hydrated);
    })();
    return () => {
      active = false;
    };
    // Hydrate saved analyses once on startup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep coordinator synced with loaded games & hydrated analyses
  useEffect(() => {
    coordinatorRef.current?.setGamesAndAnalyses(games, analysesByUrlRef.current);
  }, [games]);

  const isAnalyseActive =
    !showStartScreen && activeTab === 'analyse' && Boolean(analyseState.selectedGame);
  const isBoardViewActive = isAnalyseActive && analyseView === 'board';

  // Keep coordinator context synced with Analyse state, visibility, and manual pause
  useEffect(() => {
    coordinatorRef.current?.setContext({
      isAnalyseActive,
      openedGame: analyseState.selectedGame,
      openedGamePgn: analyseState.selectedPgn,
      isTabHidden,
      queuePaused,
    });
  }, [
    isAnalyseActive,
    analyseState.selectedGame,
    analyseState.selectedPgn,
    isTabHidden,
    queuePaused,
  ]);

  const summariesByUrl = useMemo(() => {
    const map = new Map<string, PlayerGameAnalysisSummary>();
    for (const g of games) {
      const rec = analysesByUrl.get(g.url);
      if (rec) {
        map.set(g.url, derivePlayerGameSummary(rec, g.playerColor));
      }
    }
    return map;
  }, [games, analysesByUrl]);

  const rebuildFlatGames = useCallback(() => {
    const map = monthGamesRef.current;
    const order = orderedArchivesRef.current;
    const seen = new Set<string>();
    const combined: ChessGameSummary[] = [];

    for (let i = 0; i < order.length; i += 1) {
      const url = order[i];
      if (!url) continue;
      const list = map.get(url);
      if (!list) continue;
      for (let j = 0; j < list.length; j += 1) {
        const g = list[j];
        if (!g || seen.has(g.id)) continue;
        seen.add(g.id);
        combined.push(g);
      }
    }

    if (order.length === 0 && map.size > 0) {
      const keys = Array.from(map.keys()).sort((a, b) =>
        extractArchiveLabel(b).localeCompare(extractArchiveLabel(a)),
      );
      for (const k of keys) {
        const list = map.get(k);
        if (!list) continue;
        for (const g of list) {
          if (!seen.has(g.id)) {
            seen.add(g.id);
            combined.push(g);
          }
        }
      }
    }

    setGames(combined);
  }, []);

  useEffect(() => {
    const update = () => {
      const next = resolveEffectiveTheme(themePreference);
      setEffectiveTheme(next);
      document.documentElement.setAttribute('data-theme', next);
    };
    update();

    if (themePreference !== 'system' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [themePreference]);

  const handleStatusEvent = useCallback((event: RequestStatusEvent) => {
    if (event.type === 'rate_limit_wait') {
      const secs = Math.ceil(event.waitMs / 1000);
      setStatusMessage(
        `Chess.com rate limit reached. Waiting ${secs}s before retry (${event.attempt}/${event.maxRetries})...`,
      );
    }
  }, []);

  const loadPlayerAndGames = useCallback(
    async (rawUsername: string) => {
      const validation = validateUsername(rawUsername);
      if (!validation.valid) {
        setErrorMessage(validation.error);
        setIsOfflineError(false);
        return;
      }

      abortControllerRef.current?.abort();
      pgnLoaderRef.current.cancelPending();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const username = validation.username;
      if (shouldResetAnalyseOnAccountLoad(activeUsernameRef.current, username)) {
        dispatchAnalyse({ type: 'RESET' });
      }
      setIsLoading(true);
      setErrorMessage(null);
      setIsOfflineError(false);
      setCacheNotice(null);
      monthGamesRef.current = new Map();
      cachedByUrlRef.current = new Map();
      orderedArchivesRef.current = [];
      stoppedAtIndexRef.current = null;
      loadedCountRef.current = 0;
      memoryPgnsRef.current = new Map();
      setGames([]);
      setFailedMonths([]);
      setLoadingProgress(null);

      // Hydrate cached profile & months first for instant startup
      const cachedProfileRes = await getCachedProfile(username);
      if (!cachedProfileRes.ok && cachedProfileRes.notice) {
        setCacheNotice(cachedProfileRes.notice);
      } else if (cachedProfileRes.value) {
        setProfile(cachedProfileRes.value);
      }

      setStatusMessage(`Loading cached games for "${username}"...`);
      const streamRes = await streamCachedMonths(username, {
        batchSize: 6,
        signal: controller.signal,
        onBatch: (batch) => {
          for (const rec of batch) {
            cachedByUrlRef.current.set(rec.archiveUrl, rec);
            monthGamesRef.current.set(rec.archiveUrl, rec.games);
          }
          rebuildFlatGames();
        },
      });
      if (controller.signal.aborted) {
        return;
      }
      if (!streamRes.ok && streamRes.notice) {
        setCacheNotice(streamRes.notice);
      }

      if (cachedByUrlRef.current.size > 0) {
        setActiveUsername(username);
        setShowStartScreen(false);
        setActiveTab('games');
      }

      setStatusMessage(`Checking player "${username}"...`);

      try {
        const fetchedProfile = await fetchPlayerProfile(username, {
          signal: controller.signal,
          onStatus: handleStatusEvent,
        });
        if (controller.signal.aborted) {
          return;
        }

        saveActiveUsername(fetchedProfile.username);
        const updatedAccounts = upsertSavedAccount({
          username: fetchedProfile.username,
          avatar: fetchedProfile.avatar,
          url: fetchedProfile.url,
        });
        setSavedAccounts(updatedAccounts);
        setActiveUsername(fetchedProfile.username.toLowerCase());
        setProfile(fetchedProfile);
        setShowStartScreen(false);
        setActiveTab('games');

        const profileSaveRes = await saveCachedProfile(fetchedProfile);
        if (!profileSaveRes.ok && profileSaveRes.notice) {
          setCacheNotice(profileSaveRes.notice);
        }

        setStatusMessage('Fetching monthly archive list...');
        const archives = await fetchPlayerArchives(fetchedProfile.username, {
          signal: controller.signal,
          onStatus: handleStatusEvent,
        });
        if (controller.signal.aborted) {
          return;
        }

        orderedArchivesRef.current = archives;
        setArchiveUrls(archives);

        let alreadyFinishedCount = 0;
        for (const url of archives) {
          const rec = cachedByUrlRef.current.get(url);
          if (rec && rec.isFinished) {
            alreadyFinishedCount += 1;
            monthGamesRef.current.set(url, rec.games);
          }
        }
        rebuildFlatGames();
        loadedCountRef.current = alreadyFinishedCount;
        setLoadingProgress({
          loadedMonths: alreadyFinishedCount,
          totalMonths: archives.length,
        });

        if (archives.length > 0) {
          const result = await loadMonthsSequentially({
            urls: archives,
            startIndex: 0,
            username: fetchedProfile.username,
            cachedByUrl: cachedByUrlRef.current,
            monthGames: monthGamesRef.current,
            memoryPgns: memoryPgnsRef.current,
            signal: controller.signal,
            initialLoadedCount: 0,
            onStatusMessage: (msg) => setStatusMessage(msg),
            onStatusEvent: handleStatusEvent,
            onMonthLoaded: (loaded, total) => {
              loadedCountRef.current = loaded;
              setLoadingProgress({ loadedMonths: loaded, totalMonths: total });
              rebuildFlatGames();
            },
            onMonthFailed: (item) => {
              setFailedMonths((prev) =>
                prev.some((m) => m.url === item.url) ? prev : [...prev, item],
              );
            },
            onCacheNotice: (notice) => setCacheNotice(notice),
          });
          if (!controller.signal.aborted) {
            stoppedAtIndexRef.current = result.stoppedAtIndex;
            loadedCountRef.current = result.loadedMonths;
            setLoadingProgress({
              loadedMonths: result.loadedMonths,
              totalMonths: archives.length,
            });
            rebuildFlatGames();
          }
        }
      } catch (err) {
        if (
          controller.signal.aborted ||
          (err instanceof ChessComApiError && err.code === 'ABORTED')
        ) {
          return;
        }

        if (err instanceof ChessComApiError) {
          if (err.code === 'NOT_FOUND') {
            setErrorMessage(`Player "${username}" was not found on Chess.com.`);
          } else {
            setErrorMessage(err.message);
          }
          setIsOfflineError(err.code === 'OFFLINE');
        } else {
          setErrorMessage('Unexpected error while fetching player data.');
          setIsOfflineError(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
          setStatusMessage(null);
        }
      }
    },
    [handleStatusEvent, rebuildFlatGames],
  );

  useEffect(() => {
    if (didBootRestoreRef.current) {
      return;
    }
    didBootRestoreRef.current = true;

    const restored = loadActiveUsername();
    if (restored) {
      void loadPlayerAndGames(restored);
    }
  }, [loadPlayerAndGames]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleRetryFailedMonth = useCallback(
    async (failed: FailedMonthItem) => {
      if (!activeUsername) {
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsLoading(true);
      setRetryingMonthUrl(failed.url);

      try {
        const result = await retryFailedMonth({
          failed,
          urls: archiveUrls,
          username: activeUsername,
          stoppedAtIndex: stoppedAtIndexRef.current,
          cachedByUrl: cachedByUrlRef.current,
          monthGames: monthGamesRef.current,
          memoryPgns: memoryPgnsRef.current,
          signal: controller.signal,
          currentLoadedCount: loadedCountRef.current,
          onStatusMessage: (msg) => setStatusMessage(msg),
          onStatusEvent: handleStatusEvent,
          onMonthRecovered: (recoveredUrl, loaded, total) => {
            loadedCountRef.current = loaded;
            setFailedMonths((prev) => prev.filter((item) => item.url !== recoveredUrl));
            setLoadingProgress({ loadedMonths: loaded, totalMonths: total });
            rebuildFlatGames();
          },
          onMonthFailed: (item) => {
            setFailedMonths((prev) =>
              prev.some((m) => m.url === item.url)
                ? prev.map((m) => (m.url === item.url ? item : m))
                : [...prev, item],
            );
          },
          onCacheNotice: (notice) => setCacheNotice(notice),
        });

        if (!controller.signal.aborted) {
          stoppedAtIndexRef.current = result.stoppedAtIndex;
          loadedCountRef.current = result.loadedMonths;
          rebuildFlatGames();
        }
      } finally {
        if (!controller.signal.aborted) {
          setRetryingMonthUrl(null);
          setIsLoading(false);
          setStatusMessage(null);
        }
      }
    },
    [activeUsername, archiveUrls, handleStatusEvent, rebuildFlatGames],
  );

  const loadPgnForGame = useCallback(
    async (
      game: ChessGameSummary,
      targetPly: number | null = null,
      openSummary = false,
    ) => {
      setShowStartScreen(false);
      setActiveTab('analyse');
      setAnalyseView(openSummary ? 'summary' : 'board');
      setInitialPlyRequest((prev) => ({
        ply: targetPly,
        nonce: prev.nonce + 1,
      }));

      await pgnLoaderRef.current.load(
        game,
        activeUsername,
        memoryPgnsRef.current,
        handleStatusEvent,
        {
          onStart: (selected) => {
            dispatchAnalyse({ type: 'LOAD_START', game: selected });
          },
          onSuccess: (pgn) => {
            dispatchAnalyse({ type: 'LOAD_SUCCESS', pgn });
          },
          onError: (msg) => {
            dispatchAnalyse({ type: 'LOAD_ERROR', error: msg });
          },
          onCacheNotice: (notice) => {
            setCacheNotice(notice);
          },
          onFinally: () => {
            dispatchAnalyse({ type: 'LOAD_DONE' });
          },
        },
      );
    },
    [activeUsername, handleStatusEvent],
  );

  const handleChangeTheme = (pref: ThemePreference) => {
    setThemePreference(pref);
    saveThemePreference(pref);
  };

  const handleToggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveSoundPreference(next);
      return next;
    });
  };

  const handleToggleVoice = () => {
    setVoiceEnabled((prev) => {
      const next = !prev;
      saveVoicePreference(next);
      return next;
    });
  };

  const handleToggleCommentary = () => {
    setCommentaryEnabled((prev) => {
      const next = !prev;
      saveCommentaryPreference(next);
      return next;
    });
  };

  const handleChangePieceSet = (nextSet: PieceSetId) => {
    setPieceSet(nextSet);
    savePieceSetPreference(nextSet);
  };

  const handleChangeDefaultMaxDepth = (nextDepth: AnalysisMaxDepthOption) => {
    setDefaultMaxDepth(nextDepth);
    saveDefaultMaxDepthPreference(nextDepth);
  };

  const handleToggleQueuePause = () => {
    setQueuePaused((prev) => {
      const next = !prev;
      saveQueuePausedPreference(next);
      return next;
    });
  };

  const resetActiveSessionState = () => {
    monthGamesRef.current = new Map();
    cachedByUrlRef.current = new Map();
    orderedArchivesRef.current = [];
    stoppedAtIndexRef.current = null;
    loadedCountRef.current = 0;
    memoryPgnsRef.current = new Map();
    setActiveUsername(null);
    setProfile(null);
    setGames([]);
    dispatchAnalyse({ type: 'RESET' });
    setInitialPlyRequest((prev) => ({ ply: null, nonce: prev.nonce + 1 }));
    setArchiveUrls([]);
    setFailedMonths([]);
    setLoadingProgress(null);
    setShowStartScreen(true);
  };

  const handleLogout = async (deleteCurrentAccountData: boolean) => {
    abortControllerRef.current?.abort();
    pgnLoaderRef.current.cancelPending();
    setShowLogoutPrompt(false);
    setIsLoading(false);
    setRetryingMonthUrl(null);
    setStatusMessage(null);
    setErrorMessage(null);
    setIsOfflineError(false);

    if (deleteCurrentAccountData && activeUsername) {
      await coordinatorRef.current?.stopAndClearAll();
      const remaining = removeSavedAccount(activeUsername);
      setSavedAccounts(remaining);
      await clearPlayerCache(activeUsername);
      const refreshed = await getAllCachedAnalyses();
      if (refreshed.ok && refreshed.value) {
        const nextMap = new Map<string, CachedGameAnalysisRecord>();
        for (const r of refreshed.value) nextMap.set(r.url, r);
        analysesByUrlRef.current = nextMap;
        setAnalysesByUrl(nextMap);
        coordinatorRef.current?.setGamesAndAnalyses([], nextMap);
      }
    } else {
      coordinatorRef.current?.clearLivePosition(true);
      saveActiveUsername(null);
    }

    resetActiveSessionState();
  };

  const handleClearSavedData = async () => {
    abortControllerRef.current?.abort();
    pgnLoaderRef.current.cancelPending();
    setShowLogoutPrompt(false);
    setIsLoading(false);
    setRetryingMonthUrl(null);
    setStatusMessage(null);
    setErrorMessage(null);
    setIsOfflineError(false);

    // Stop queue & engine FIRST so nothing writes back after IndexedDB wipe
    await coordinatorRef.current?.stopAndClearAll();

    clearAllSavedData();
    setSavedAccounts([]);
    await clearAllCache();
    const emptyMap = new Map<string, CachedGameAnalysisRecord>();
    analysesByUrlRef.current = emptyMap;
    setAnalysesByUrl(emptyMap);
    resetActiveSessionState();
  };

  const handleSelectTab = (tab: NavTab) => {
    setShowStartScreen(false);
    setActiveTab(tab);
  };

  const displayUsername = resolveDisplayUsername(
    activeUsername,
    profile?.username,
    savedAccounts,
  );

  const renderMainContent = () => {
    if (showStartScreen) {
      return (
        <StartScreen
          effectiveTheme={effectiveTheme}
          isLoading={isLoading}
          statusMessage={statusMessage}
          errorMessage={errorMessage}
          isOfflineError={isOfflineError}
          savedAccounts={savedAccounts}
          onSubmitUsername={(username) => void loadPlayerAndGames(username)}
          onSelectSavedAccount={(username) => void loadPlayerAndGames(username)}
        />
      );
    }

    switch (activeTab) {
      case 'games':
        return (
          <GamesScreen
            activeUsername={activeUsername}
            displayUsername={displayUsername}
            profile={profile}
            games={games}
            summariesByUrl={summariesByUrl}
            queueStatus={queueStatus}
            isLoading={isLoading}
            loadingProgress={loadingProgress}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            cacheNotice={cacheNotice}
            failedMonths={failedMonths}
            retryingMonthUrl={retryingMonthUrl}
            onRetryMonth={(m) => void handleRetryFailedMonth(m)}
            onRefreshAll={() => {
              if (activeUsername) {
                void loadPlayerAndGames(activeUsername);
              }
            }}
            onOpenGame={(game) => void loadPgnForGame(game, 0, true)}
            onGoToStart={() => {
              setErrorMessage(null);
              setShowStartScreen(true);
            }}
          />
        );
      case 'analyse':
        if (analyseState.selectedGame && analyseView === 'summary') {
          return (
            <GameSummaryScreen
              game={analyseState.selectedGame}
              allGames={games}
              cachedRecord={analysesByUrl.get(analyseState.selectedGame.url) ?? null}
              queueStatus={queueStatus}
              isLoadingPgn={analyseState.isLoadingPgn}
              pgnError={analyseState.pgnError}
              onReviewGame={() => setAnalyseView('board')}
              onBackToGames={() => setActiveTab('games')}
              onRetryLoadPgn={() => {
                if (analyseState.selectedGame) {
                  void loadPgnForGame(
                    analyseState.selectedGame,
                    initialPlyRequest.ply,
                    true,
                  );
                }
              }}
            />
          );
        }
        return (
          <AnalyseScreen
            game={analyseState.selectedGame}
            pgn={analyseState.selectedPgn}
            isLoadingPgn={analyseState.isLoadingPgn}
            pgnError={analyseState.pgnError}
            soundEnabled={soundEnabled}
            voiceEnabled={voiceEnabled}
            commentaryEnabled={commentaryEnabled}
            pieceSet={pieceSet}
            defaultMaxDepth={defaultMaxDepth}
            isActiveScreen={isBoardViewActive}
            coordinator={coordinatorRef.current!}
            queueStatus={queueStatus}
            gameSummary={
              analyseState.selectedGame
                ? summariesByUrl.get(analyseState.selectedGame.url) ?? null
                : null
            }
            cachedRecord={
              analyseState.selectedGame
                ? analysesByUrl.get(analyseState.selectedGame.url) ?? null
                : null
            }
            initialPly={initialPlyRequest.ply}
            initialPlyNonce={initialPlyRequest.nonce}
            onToggleSound={handleToggleSound}
            onToggleVoice={handleToggleVoice}
            onRetryLoadPgn={() => {
              if (analyseState.selectedGame) {
                void loadPgnForGame(analyseState.selectedGame, initialPlyRequest.ply, false);
              }
            }}
            onOpenSummary={
              analyseState.selectedGame ? () => setAnalyseView('summary') : undefined
            }
            onGoToGames={() => setActiveTab('games')}
          />
        );
      case 'home':
        return (
          <HomeScreen
            activeUsername={activeUsername}
            displayUsername={displayUsername}
            games={games}
            summariesByUrl={summariesByUrl}
            queueStatus={queueStatus}
            onToggleQueuePause={handleToggleQueuePause}
            onOpenGameAtPly={(game, ply) => void loadPgnForGame(game, ply, false)}
            onGoToGames={() => setActiveTab('games')}
            onGoToStart={() => {
              setErrorMessage(null);
              setShowStartScreen(true);
            }}
          />
        );
      case 'insights':
        return (
          <InsightsScreen
            activeUsername={activeUsername}
            displayUsername={displayUsername}
            games={games}
            summariesByUrl={summariesByUrl}
            analysesByUrl={analysesByUrl}
            queueStatus={queueStatus}
            onGoToGames={() => setActiveTab('games')}
            onGoToStart={() => {
              setErrorMessage(null);
              setShowStartScreen(true);
            }}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            themePreference={themePreference}
            onChangeTheme={handleChangeTheme}
            pieceSet={pieceSet}
            onChangePieceSet={handleChangePieceSet}
            soundEnabled={soundEnabled}
            onToggleSound={handleToggleSound}
            voiceEnabled={voiceEnabled}
            onToggleVoice={handleToggleVoice}
            commentaryEnabled={commentaryEnabled}
            onToggleCommentary={handleToggleCommentary}
            defaultMaxDepth={defaultMaxDepth}
            onChangeDefaultMaxDepth={handleChangeDefaultMaxDepth}
            onClearData={() => handleClearSavedData()}
            hasSavedData={Boolean(activeUsername || savedAccounts.length > 0)}
          />
        );
    }
  };

  return (
    <div className={`app-shell${isBoardViewActive ? ' app-shell-analyse' : ''}`}>
      <Header
        activeUsername={activeUsername}
        profile={profile}
        savedAccounts={savedAccounts}
        onGoHome={() => {
          if (activeUsername) {
            setShowStartScreen(false);
            setActiveTab('games');
          } else {
            setShowStartScreen(true);
          }
        }}
        onSwitchAccount={(username) => {
          dispatchAnalyse({ type: 'RESET' });
          void loadPlayerAndGames(username);
        }}
        onAddAccount={() => {
          setErrorMessage(null);
          setIsOfflineError(false);
          setShowStartScreen(true);
        }}
        onRequestLogout={() => setShowLogoutPrompt(true)}
      />

      <main className="app-main">
        {renderMainContent()}
        {!isBoardViewActive && <Footer />}
      </main>

      <BottomBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
      />

      {showLogoutPrompt && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="logout-title">
          <div className="modal-card">
            <h2 id="logout-title" className="modal-title">
              Log out of {displayUsername ?? activeUsername}?
            </h2>
            <p className="modal-text">
              Choose whether to keep this account in your list or delete saved data for{' '}
              <strong>{displayUsername ?? activeUsername}</strong> from this device.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleLogout(false)}
              >
                Log out (keep saved data)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleLogout(true)}
              >
                Log out &amp; delete saved data
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowLogoutPrompt(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
