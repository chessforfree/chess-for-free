import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractArchiveLabel,
  mergeAndSortGames,
  validateUsername,
  type ChessGame,
} from './chess/games';
import {
  ChessComApiError,
  fetchArchiveMonth,
  fetchPlayerArchives,
  fetchPlayerProfile,
  type ChessComProfile,
  type RequestStatusEvent,
} from './services/chesscom';
import {
  clearAllSavedData,
  loadActiveUsername,
  loadSavedAccounts,
  loadThemePreference,
  resolveEffectiveTheme,
  saveActiveUsername,
  saveThemePreference,
  upsertSavedAccount,
  type SavedAccount,
  type ThemePreference,
} from './state/storage';
import { BottomBar, type NavTab } from './components/BottomBar';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { GamesScreen, type FailedMonthItem } from './screens/GamesScreen';
import { PlaceholderScreen } from './screens/PlaceholderScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { StartScreen } from './screens/StartScreen';

export function App() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    loadThemePreference(),
  );
  const [effectiveTheme, setEffectiveTheme] = useState<'light' | 'dark'>(() =>
    resolveEffectiveTheme(loadThemePreference()),
  );

  const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>(() =>
    loadSavedAccounts(),
  );
  const [activeUsername, setActiveUsername] = useState<string | null>(() =>
    loadActiveUsername(),
  );

  const [activeTab, setActiveTab] = useState<NavTab>(() =>
    loadActiveUsername() ? 'games' : 'home',
  );
  const [showStartScreen, setShowStartScreen] = useState<boolean>(
    () => !loadActiveUsername(),
  );

  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [games, setGames] = useState<ChessGame[]>([]);
  const [archiveUrls, setArchiveUrls] = useState<string[]>([]);
  const [failedMonths, setFailedMonths] = useState<FailedMonthItem[]>([]);
  const [loadingProgress, setLoadingProgress] = useState<{
    loadedMonths: number;
    totalMonths: number;
  } | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [retryingMonthUrl, setRetryingMonthUrl] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isOfflineError, setIsOfflineError] = useState(false);
  const [showLogoutPrompt, setShowLogoutPrompt] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const didBootRestoreRef = useRef(false);

  // Sync theme attribute on documentElement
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

  const loadMonthsSequentially = useCallback(
    async (
      urls: readonly string[],
      startIndex: number,
      username: string,
      signal: AbortSignal,
      initialLoadedCount: number,
    ) => {
      let loadedCount = initialLoadedCount;

      for (let i = startIndex; i < urls.length; i += 1) {
        if (signal.aborted) {
          return;
        }
        const monthUrl = urls[i];
        if (!monthUrl) {
          continue;
        }
        const label = extractArchiveLabel(monthUrl);
        setStatusMessage(`Loading ${label} (${i + 1} of ${urls.length})...`);

        try {
          const monthGames = await fetchArchiveMonth(monthUrl, username, {
            signal,
            onStatus: handleStatusEvent,
          });
          if (signal.aborted) {
            return;
          }
          loadedCount += 1;
          setLoadingProgress({ loadedMonths: loadedCount, totalMonths: urls.length });
          setGames((prev) => mergeAndSortGames(prev, monthGames));
        } catch (err) {
          if (signal.aborted || (err instanceof ChessComApiError && err.code === 'ABORTED')) {
            return;
          }
          const message =
            err instanceof Error ? err.message : 'Failed to load this month.';
          const code = err instanceof ChessComApiError ? err.code : 'NETWORK_ERROR';

          setFailedMonths((prev) => {
            if (prev.some((m) => m.url === monthUrl)) {
              return prev;
            }
            return [...prev, { url: monthUrl, label, message, index: i }];
          });

          // If offline or rate limit exhausted, stop remaining months so the user
          // keeps already-loaded games and can Retry from here.
          if (code === 'OFFLINE' || code === 'RATE_LIMITED') {
            break;
          }
        }
      }
    },
    [handleStatusEvent],
  );

  const loadPlayerAndGames = useCallback(
    async (rawUsername: string) => {
      const validation = validateUsername(rawUsername);
      if (!validation.valid) {
        setErrorMessage(validation.error);
        setIsOfflineError(false);
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const username = validation.username;
      setIsLoading(true);
      setErrorMessage(null);
      setIsOfflineError(false);
      setStatusMessage(`Checking player "${username}"...`);

      try {
        const fetchedProfile = await fetchPlayerProfile(username, {
          signal: controller.signal,
          onStatus: handleStatusEvent,
        });
        if (controller.signal.aborted) {
          return;
        }

        // Player exists: persist active user & saved account, reset game state for fresh fetch
        saveActiveUsername(fetchedProfile.username);
        const updatedAccounts = upsertSavedAccount({
          username: fetchedProfile.username,
          avatar: fetchedProfile.avatar,
          url: fetchedProfile.url,
        });
        setSavedAccounts(updatedAccounts);
        setActiveUsername(fetchedProfile.username.toLowerCase());
        setProfile(fetchedProfile);
        setGames([]);
        setArchiveUrls([]);
        setFailedMonths([]);
        setLoadingProgress(null);
        setShowStartScreen(false);
        setActiveTab('games');

        setStatusMessage('Fetching monthly archive list...');
        const archives = await fetchPlayerArchives(fetchedProfile.username, {
          signal: controller.signal,
          onStatus: handleStatusEvent,
        });
        if (controller.signal.aborted) {
          return;
        }

        setArchiveUrls(archives);
        setLoadingProgress({ loadedMonths: 0, totalMonths: archives.length });

        if (archives.length > 0) {
          await loadMonthsSequentially(
            archives,
            0,
            fetchedProfile.username,
            controller.signal,
            0,
          );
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
    [handleStatusEvent, loadMonthsSequentially],
  );

  // Restore active user and re-fetch games after page reload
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
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setRetryingMonthUrl(failed.url);
      setStatusMessage(`Retrying ${failed.label}...`);

      try {
        const monthGames = await fetchArchiveMonth(failed.url, activeUsername, {
          signal: controller.signal,
          onStatus: handleStatusEvent,
        });
        if (controller.signal.aborted) {
          return;
        }

        setGames((prev) => mergeAndSortGames(prev, monthGames));
        setFailedMonths((prev) => prev.filter((item) => item.url !== failed.url));
        setLoadingProgress((prev) =>
          prev
            ? { ...prev, loadedMonths: Math.min(prev.totalMonths, prev.loadedMonths + 1) }
            : prev,
        );

        // If earlier load stopped early (e.g. offline/rate limit), resume remaining months
        const nextIndex = failed.index + 1;
        if (
          nextIndex < archiveUrls.length &&
          loadingProgress &&
          loadingProgress.loadedMonths + 1 < archiveUrls.length
        ) {
          setIsLoading(true);
          await loadMonthsSequentially(
            archiveUrls,
            nextIndex,
            activeUsername,
            controller.signal,
            loadingProgress.loadedMonths + 1,
          );
        }
      } catch (err) {
        if (
          !controller.signal.aborted &&
          !(err instanceof ChessComApiError && err.code === 'ABORTED')
        ) {
          const message =
            err instanceof Error ? err.message : 'Failed to load this month.';
          setFailedMonths((prev) =>
            prev.map((item) =>
              item.url === failed.url ? { ...item, message } : item,
            ),
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setRetryingMonthUrl(null);
          setIsLoading(false);
          setStatusMessage(null);
        }
      }
    },
    [
      activeUsername,
      archiveUrls,
      handleStatusEvent,
      loadMonthsSequentially,
      loadingProgress,
    ],
  );

  const handleChangeTheme = (pref: ThemePreference) => {
    setThemePreference(pref);
    saveThemePreference(pref);
  };

  const handleLogout = (deleteSavedData: boolean) => {
    abortControllerRef.current?.abort();
    setShowLogoutPrompt(false);
    setIsLoading(false);
    setStatusMessage(null);
    setErrorMessage(null);
    setIsOfflineError(false);

    if (deleteSavedData) {
      clearAllSavedData();
      setSavedAccounts([]);
    } else {
      saveActiveUsername(null);
    }

    setActiveUsername(null);
    setProfile(null);
    setGames([]);
    setArchiveUrls([]);
    setFailedMonths([]);
    setLoadingProgress(null);
    setShowStartScreen(true);
  };

  const handleClearSavedData = () => {
    handleLogout(true);
  };

  const handleSelectTab = (tab: NavTab) => {
    setShowStartScreen(false);
    setActiveTab(tab);
  };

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
            profile={profile}
            games={games}
            isLoading={isLoading}
            loadingProgress={loadingProgress}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            failedMonths={failedMonths}
            retryingMonthUrl={retryingMonthUrl}
            onRetryMonth={(m) => void handleRetryFailedMonth(m)}
            onRefreshAll={() => {
              if (activeUsername) {
                void loadPlayerAndGames(activeUsername);
              }
            }}
            onGoToStart={() => {
              setErrorMessage(null);
              setShowStartScreen(true);
            }}
          />
        );
      case 'home':
        return (
          <PlaceholderScreen
            title="Home"
            description={
              activeUsername
                ? `Loaded ${games.length} standard games for ${profile?.username ?? activeUsername}. Accuracy summaries and move type cards will arrive in Phase 4.`
                : 'Enter a Chess.com username to get started.'
            }
            actionLabel={activeUsername ? 'View Games' : 'Enter username'}
            onAction={() => {
              if (activeUsername) {
                setActiveTab('games');
              } else {
                setShowStartScreen(true);
              }
            }}
          />
        );
      case 'analyse':
        return (
          <PlaceholderScreen
            title="Analyse"
            description="Interactive game replay and browser Stockfish analysis will be added in Phases 2 and 3."
            actionLabel="Back to Games"
            onAction={() => setActiveTab('games')}
          />
        );
      case 'insights':
        return (
          <PlaceholderScreen
            title="Insights"
            description="Accuracy trends, color breakdown, openings, and phase stats will appear here in Phase 6."
            actionLabel="Back to Games"
            onAction={() => setActiveTab('games')}
          />
        );
      case 'settings':
        return (
          <SettingsScreen
            themePreference={themePreference}
            onChangeTheme={handleChangeTheme}
            onClearData={handleClearSavedData}
            hasSavedData={Boolean(activeUsername || savedAccounts.length > 0)}
          />
        );
    }
  };

  return (
    <div className="app-shell">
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
        onSwitchAccount={(username) => void loadPlayerAndGames(username)}
        onAddAccount={() => {
          setErrorMessage(null);
          setIsOfflineError(false);
          setShowStartScreen(true);
        }}
        onRequestLogout={() => setShowLogoutPrompt(true)}
      />

      <main className="app-main">
        {renderMainContent()}
        <Footer />
      </main>

      <BottomBar
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
      />

      {showLogoutPrompt && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="logout-title">
          <div className="modal-card">
            <h2 id="logout-title" className="modal-title">
              Log out of {profile?.username ?? activeUsername}?
            </h2>
            <p className="modal-text">
              Choose whether to keep your saved account list or delete saved data from this device.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => handleLogout(false)}
              >
                Log out (keep saved accounts)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleLogout(true)}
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
