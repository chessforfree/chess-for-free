import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Filter,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  DATE_PRESET_LABELS,
  DEFAULT_GAMES_FILTERS,
  filterGames,
  hasActiveFilters,
  type ColorFilter,
  type DatePreset,
  type GamesFilterState,
  type ResultFilter,
  type TimeClassFilter,
} from '../chess/filters';
import type { PlayerGameAnalysisSummary } from '../chess/classification';
import { formatTimeControl, type ChessGameSummary } from '../chess/games';
import { MoveBadge } from '../components/MoveBadge';
import type { GameAnalysisCoordinator } from '../services/analysisCoordinator';
import { useCoordinatorStatus } from '../services/useCoordinatorStatus';
import type { ChessComProfile } from '../services/chesscom';
import { publicAssetUrl } from '../utils/assets';

export interface FailedMonthItem {
  readonly url: string;
  readonly label: string;
  readonly message: string;
  readonly index: number;
}

interface GamesScreenProps {
  readonly activeUsername: string | null;
  readonly displayUsername?: string | null;
  readonly profile: ChessComProfile | null;
  readonly games: readonly ChessGameSummary[];
  readonly summariesByUrl: ReadonlyMap<string, PlayerGameAnalysisSummary>;
  readonly coordinator: GameAnalysisCoordinator;
  readonly isLoading: boolean;
  readonly loadingProgress: { readonly loadedMonths: number; readonly totalMonths: number } | null;
  readonly statusMessage: string | null;
  readonly errorMessage: string | null;
  readonly cacheNotice: string | null;
  readonly failedMonths: readonly FailedMonthItem[];
  readonly retryingMonthUrl: string | null;
  readonly onRetryMonth: (month: FailedMonthItem) => void;
  readonly onRefreshAll: () => void;
  readonly onOpenGame: (game: ChessGameSummary) => void;
  readonly onGoToStart: () => void;
}

const PAGE_SIZE = 50;

const GAME_DATE_FORMATTER =
  typeof Intl !== 'undefined'
    ? new Intl.DateTimeFormat(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

function formatGameDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return 'Unknown date';
  }
  const d = new Date(unixSeconds * 1000);
  return GAME_DATE_FORMATTER
    ? GAME_DATE_FORMATTER.format(d)
    : d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
}

function UnanalysedGameStatus({
  gameUrl,
  coordinator,
}: {
  readonly gameUrl: string;
  readonly coordinator: GameAnalysisCoordinator;
}) {
  const queueStatus = useCoordinatorStatus(coordinator);
  const isActivelyAnalysing = queueStatus.activeGameUrl === gameUrl;
  return (
    <span className="game-status-unanalysed">
      {isActivelyAnalysing && queueStatus.currentTotalPositions > 0
        ? `Analysing (${queueStatus.currentDonePositions}/${queueStatus.currentTotalPositions})…`
        : queueStatus.queuePaused
          ? 'Not analysed · Queue paused'
          : 'Not analysed · Queued'}
    </span>
  );
}

export function GamesScreen({
  activeUsername,
  displayUsername,
  profile,
  games,
  summariesByUrl,
  coordinator,
  isLoading,
  loadingProgress,
  statusMessage,
  errorMessage,
  cacheNotice,
  failedMonths,
  retryingMonthUrl,
  onRetryMonth,
  onRefreshAll,
  onOpenGame,
  onGoToStart,
}: GamesScreenProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [filters, setFilters] = useState<GamesFilterState>(DEFAULT_GAMES_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
    setFilters(DEFAULT_GAMES_FILTERS);
  }, [activeUsername]);

  const filteredGames = useMemo(
    () => filterGames(games, filters),
    [games, filters],
  );

  const filtersActive = hasActiveFilters(filters);

  const updateFilter = <K extends keyof GamesFilterState>(
    key: K,
    value: GamesFilterState[K],
  ) => {
    setVisibleCount(PAGE_SIZE);
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const resetFilters = () => {
    setVisibleCount(PAGE_SIZE);
    setFilters(DEFAULT_GAMES_FILTERS);
  };

  if (!activeUsername) {
    return (
      <section className="card placeholder-card">
        <h2>No player selected</h2>
        <p>Choose a Chess.com username to load and view standard chess games.</p>
        <button type="button" className="btn btn-primary" onClick={onGoToStart}>
          Enter username
        </button>
      </section>
    );
  }

  const visibleGames = filteredGames.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredGames.length - visibleGames.length);

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="card games-header-card">
        <div className="games-player-row">
          <img
            src={profile?.avatar || publicAssetUrl('logo-mark.png')}
            alt=""
            className="games-player-avatar"
          />
          <div>
            <h1 className="games-player-title">
              {profile?.username ?? displayUsername ?? activeUsername}
            </h1>
            <p className="games-player-meta">
              {filtersActive
                ? `${filteredGames.length} of ${games.length} games`
                : `${games.length} standard ${games.length === 1 ? 'game' : 'games'}`}
              {loadingProgress && loadingProgress.totalMonths > 0
                ? ` · ${loadingProgress.loadedMonths} of ${loadingProgress.totalMonths} months`
                : ''}
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn btn-secondary btn-sm${filtersActive ? ' filter-active-btn' : ''}`}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((prev) => !prev)}
          >
            <Filter size={14} />
            <span>Filters{filtersActive ? ' •' : ''}</span>
          </button>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefreshAll}
            disabled={isLoading}
          >
            <RefreshCw size={15} className={isLoading ? 'spin' : undefined} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {filtersOpen && (
        <div className="card filters-panel" aria-label="Game filters">
          <div className="filters-grid">
            <label className="filter-field">
              <span className="filter-label">Result</span>
              <select
                className="filter-select"
                value={filters.result}
                onChange={(e) => updateFilter('result', e.target.value as ResultFilter)}
              >
                <option value="all">All results</option>
                <option value="win">Win</option>
                <option value="loss">Loss</option>
                <option value="draw">Draw</option>
              </select>
            </label>

            <label className="filter-field">
              <span className="filter-label">Color</span>
              <select
                className="filter-select"
                value={filters.color}
                onChange={(e) => updateFilter('color', e.target.value as ColorFilter)}
              >
                <option value="all">Both colors</option>
                <option value="white">White</option>
                <option value="black">Black</option>
              </select>
            </label>

            <label className="filter-field">
              <span className="filter-label">Time control</span>
              <select
                className="filter-select"
                value={filters.timeClass}
                onChange={(e) =>
                  updateFilter('timeClass', e.target.value as TimeClassFilter)
                }
              >
                <option value="all">All speeds</option>
                <option value="bullet">Bullet</option>
                <option value="blitz">Blitz</option>
                <option value="rapid">Rapid</option>
                <option value="daily">Daily</option>
              </select>
            </label>

            <label className="filter-field">
              <span className="filter-label">Date (local time)</span>
              <select
                className="filter-select"
                value={filters.datePreset}
                onChange={(e) => updateFilter('datePreset', e.target.value as DatePreset)}
              >
                {(Object.keys(DATE_PRESET_LABELS) as DatePreset[]).map((preset) => (
                  <option key={preset} value={preset}>
                    {DATE_PRESET_LABELS[preset]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {filters.datePreset === 'custom' && (
            <div className="filters-date-row">
              <label className="filter-field">
                <span className="filter-label">From</span>
                <input
                  type="date"
                  className="filter-select"
                  value={filters.dateFrom}
                  onChange={(e) => updateFilter('dateFrom', e.target.value)}
                />
              </label>
              <label className="filter-field">
                <span className="filter-label">To</span>
                <input
                  type="date"
                  className="filter-select"
                  value={filters.dateTo}
                  onChange={(e) => updateFilter('dateTo', e.target.value)}
                />
              </label>
            </div>
          )}

          {filtersActive && (
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={resetFilters}
              >
                <X size={14} />
                <span>Clear filters</span>
              </button>
            </div>
          )}
        </div>
      )}

      {cacheNotice && (
        <div className="banner banner-warn" role="status">
          <div className="banner-content">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{cacheNotice}</span>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="banner banner-info" role="status">
          <div className="banner-content">
            <Loader2 size={18} className="spin" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="banner banner-error" role="alert">
          <div className="banner-content">
            <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefreshAll}
            disabled={isLoading}
          >
            <RotateCcw size={14} />
            <span>Retry</span>
          </button>
        </div>
      )}

      {failedMonths.map((failed) => {
        const isRetrying = retryingMonthUrl === failed.url;
        return (
          <div key={failed.url} className="banner banner-warn" role="alert">
            <div className="banner-content">
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                Failed to load <strong>{failed.label}</strong>: {failed.message}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isRetrying || isLoading}
              onClick={() => onRetryMonth(failed)}
            >
              {isRetrying ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <RotateCcw size={14} />
              )}
              <span>Retry</span>
            </button>
          </div>
        );
      })}

      {games.length === 0 && !isLoading && !errorMessage && failedMonths.length === 0 && (
        <div className="card placeholder-card">
          <h2>No standard chess games found</h2>
          <p>
            No completed standard chess games were found in{' '}
            {profile?.username ?? displayUsername ?? activeUsername}
            &apos;s public archives.
          </p>
        </div>
      )}

      {games.length > 0 && filteredGames.length === 0 && (
        <div className="card placeholder-card">
          <h2>No matching games</h2>
          <p>No loaded games match your current filters.</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
            Clear filters
          </button>
        </div>
      )}

      {visibleGames.length > 0 && (
        <>
          <ul className="games-list" aria-label="Games list">
            {visibleGames.map((game) => {
              const badgeClass =
                game.outcome === 'win'
                  ? 'win'
                  : game.outcome === 'loss'
                    ? 'loss'
                    : 'draw';

              const summary = summariesByUrl.get(game.url);
              const firstColType =
                summary && summary.moveCounts.brilliant > 0 ? 'brilliant' : 'great';
              const thirdColType =
                summary && summary.moveCounts.blunder > 0 ? 'blunder' : 'excellent';

              return (
                <li key={game.id} className="game-row-item">
                  <div
                    role="button"
                    tabIndex={0}
                    className="game-row game-row-interactive"
                    onClick={() => onOpenGame(game)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onOpenGame(game);
                      }
                    }}
                  >
                    <div className="game-row-top">
                      <div className="game-opponent">
                        <span
                          className={`color-pip ${game.playerColor}`}
                          title={`Played as ${game.playerColor}`}
                        />
                        <span className="game-opponent-name">
                          vs {game.opponentUsername}
                        </span>
                        <span className="game-rating">({game.opponentRating})</span>
                      </div>

                      <span className={`outcome-badge ${badgeClass}`}>
                        {game.resultDetail}
                      </span>
                    </div>

                    <div className="game-row-bottom">
                      <div className="game-meta-group">
                        <span>{formatGameDate(game.endTime)}</span>
                        <span>·</span>
                        <span>
                          {game.timeClass} ({formatTimeControl(game.timeControl, game.timeClass)})
                        </span>
                        <span>·</span>
                        <span title={`White: ${game.whiteResult}, Black: ${game.blackResult}`}>
                          {game.playerColor === 'white' ? 'White' : 'Black'} ({game.playerRating})
                        </span>
                      </div>

                      {game.url && (
                        <a
                          href={game.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="game-link"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <span>Chess.com</span>
                          <ExternalLink size={13} />
                        </a>
                      )}
                    </div>

                    <div className="game-analysis-row">
                      {summary?.isComplete ? (
                        <>
                          <span className="game-accuracy-pill">
                            {summary.estimatedAccuracy !== null
                              ? `${summary.estimatedAccuracy.toFixed(1)}% est.`
                              : 'Estimated: —'}
                          </span>
                          <div className="game-counts-group">
                            <span
                              className="game-count-chip"
                              title={firstColType === 'brilliant' ? 'Brilliant' : 'Great'}
                            >
                              <MoveBadge classification={firstColType} size="inline" />
                              <span>{summary.moveCounts[firstColType]}</span>
                            </span>
                            <span className="game-count-chip" title="Best">
                              <MoveBadge classification="best" size="inline" />
                              <span>{summary.moveCounts.best}</span>
                            </span>
                            <span
                              className="game-count-chip"
                              title={thirdColType === 'blunder' ? 'Blunder' : 'Excellent'}
                            >
                              <MoveBadge classification={thirdColType} size="inline" />
                              <span>{summary.moveCounts[thirdColType]}</span>
                            </span>
                          </div>
                        </>
                      ) : (
                        <UnanalysedGameStatus
                          gameUrl={game.url}
                          coordinator={coordinator}
                        />
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {remainingCount > 0 && (
            <div className="load-more-wrap">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
              >
                Load more ({visibleGames.length} of {filteredGames.length})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
