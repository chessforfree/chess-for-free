import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { formatTimeControl, type ChessGame } from '../chess/games';
import type { ChessComProfile } from '../services/chesscom';

export interface FailedMonthItem {
  readonly url: string;
  readonly label: string;
  readonly message: string;
  readonly index: number;
}

interface GamesScreenProps {
  readonly activeUsername: string | null;
  readonly profile: ChessComProfile | null;
  readonly games: readonly ChessGame[];
  readonly isLoading: boolean;
  readonly loadingProgress: { readonly loadedMonths: number; readonly totalMonths: number } | null;
  readonly statusMessage: string | null;
  readonly errorMessage: string | null;
  readonly failedMonths: readonly FailedMonthItem[];
  readonly retryingMonthUrl: string | null;
  readonly onRetryMonth: (month: FailedMonthItem) => void;
  readonly onRefreshAll: () => void;
  readonly onGoToStart: () => void;
}

const PAGE_SIZE = 50;

function formatGameDate(unixSeconds: number): string {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) {
    return 'Unknown date';
  }
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function GamesScreen({
  activeUsername,
  profile,
  games,
  isLoading,
  loadingProgress,
  statusMessage,
  errorMessage,
  failedMonths,
  retryingMonthUrl,
  onRetryMonth,
  onRefreshAll,
  onGoToStart,
}: GamesScreenProps) {
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [activeUsername]);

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

  const visibleGames = games.slice(0, visibleCount);
  const remainingCount = Math.max(0, games.length - visibleGames.length);

  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="card games-header-card">
        <div className="games-player-row">
          <img
            src={profile?.avatar || '/logo-mark.png'}
            alt=""
            className="games-player-avatar"
          />
          <div>
            <h1 className="games-player-title">{profile?.username ?? activeUsername}</h1>
            <p className="games-player-meta">
              {games.length} standard {games.length === 1 ? 'game' : 'games'} loaded
              {loadingProgress && loadingProgress.totalMonths > 0
                ? ` · ${loadingProgress.loadedMonths} of ${loadingProgress.totalMonths} months`
                : ''}
            </p>
          </div>
        </div>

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
            No completed standard chess games were found in {profile?.username ?? activeUsername}
            &apos;s public archives.
          </p>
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

              return (
                <li key={game.id} className="game-row">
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
                      >
                        <span>Chess.com</span>
                        <ExternalLink size={13} />
                      </a>
                    )}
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
                Load more ({visibleGames.length} of {games.length})
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
