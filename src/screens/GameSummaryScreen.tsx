import { ArrowLeft, Loader2, Play, RotateCcw } from 'lucide-react';
import {
  derivePlayerGameSummary,
  type CachedGameAnalysisRecord,
  type MoveClassification,
} from '../chess/classification';
import { pickKnightMascotSummaryLine } from '../chess/commentary';
import type { ChessGameSummary } from '../chess/games';
import { computeGameRatingChange } from '../chess/ratings';
import { MOVE_BADGE_META, MoveBadge } from '../components/MoveBadge';
import type { GameAnalysisCoordinator } from '../services/analysisCoordinator';
import { useCoordinatorStatus } from '../services/useCoordinatorStatus';
import { publicAssetUrl } from '../utils/assets';

interface GameSummaryScreenProps {
  readonly game: ChessGameSummary;
  readonly allGames: readonly ChessGameSummary[];
  readonly cachedRecord: CachedGameAnalysisRecord | null;
  readonly coordinator: GameAnalysisCoordinator;
  readonly isLoadingPgn: boolean;
  readonly pgnError: string | null;
  readonly onReviewGame: () => void;
  readonly onBackToGames: () => void;
  readonly onRetryLoadPgn: () => void;
}

const SUMMARY_MOVE_ORDER: readonly MoveClassification[] = [
  'book',
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

function formatDateLong(endTimeSec: number): string {
  return new Date(endTimeSec * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatRatingDelta(delta: number | null): string {
  if (delta === null) return '—';
  if (delta > 0) return `+${delta}`;
  return String(delta);
}

function SummaryQueueProgress({
  gameUrl,
  cachedRecord,
  coordinator,
}: {
  readonly gameUrl: string;
  readonly cachedRecord: CachedGameAnalysisRecord | null;
  readonly coordinator: GameAnalysisCoordinator;
}) {
  const queueStatus = useCoordinatorStatus(coordinator);
  const donePositions =
    cachedRecord && !cachedRecord.isComplete
      ? Object.keys(cachedRecord.positions).length
      : queueStatus.activeGameUrl === gameUrl
        ? queueStatus.currentDonePositions
        : 0;
  const totalPositions =
    cachedRecord?.totalPlies && cachedRecord.totalPlies > 0
      ? cachedRecord.totalPlies + 1
      : queueStatus.activeGameUrl === gameUrl
        ? queueStatus.currentTotalPositions
        : 0;
  const progressPct =
    totalPositions > 0
      ? Math.min(99, Math.round((donePositions / totalPositions) * 100))
      : 8;

  return (
    <div className="game-summary-progress" role="status">
      <div className="queue-card-top">
        <span className="queue-title">
          Analysing depth 12
          {totalPositions > 0 ? ` (${donePositions}/${totalPositions})` : '…'}
        </span>
        <span className="analyse-ply-counter">{progressPct}%</span>
      </div>
      <div className="queue-progress-track" aria-hidden="true">
        <div className="queue-progress-fill" style={{ width: `${progressPct}%` }} />
      </div>
    </div>
  );
}

export function GameSummaryScreen({
  game,
  allGames,
  cachedRecord,
  coordinator,
  isLoadingPgn,
  pgnError,
  onReviewGame,
  onBackToGames,
  onRetryLoadPgn,
}: GameSummaryScreenProps) {
  const whiteSummary =
    cachedRecord && cachedRecord.isComplete
      ? derivePlayerGameSummary(cachedRecord, 'white')
      : null;
  const blackSummary =
    cachedRecord && cachedRecord.isComplete
      ? derivePlayerGameSummary(cachedRecord, 'black')
      : null;

  const isPlayerWhite = game.playerColor === 'white';
  const whitePlayer = {
    username: isPlayerWhite ? game.playerUsername : game.opponentUsername,
    rating: isPlayerWhite ? game.playerRating : game.opponentRating,
    isMe: isPlayerWhite,
  };
  const blackPlayer = {
    username: !isPlayerWhite ? game.playerUsername : game.opponentUsername,
    rating: !isPlayerWhite ? game.playerRating : game.opponentRating,
    isMe: !isPlayerWhite,
  };

  const mySummary = isPlayerWhite ? whiteSummary : blackSummary;
  const myRatingDelta = computeGameRatingChange(game, allGames);
  const isComplete = Boolean(cachedRecord?.isComplete);

  const winnerHeading =
    game.outcome === 'win'
      ? `${game.playerUsername} won`
      : game.outcome === 'loss'
        ? `${game.opponentUsername} won`
        : 'Draw';

  const mascotLine = pickKnightMascotSummaryLine({
    outcome: game.outcome,
    accuracy: mySummary?.estimatedAccuracy ?? null,
    brilliants: mySummary?.moveCounts.brilliant ?? 0,
    blunders: mySummary?.moveCounts.blunder ?? 0,
    isComplete,
  });

  const outcomeBadgeClass =
    game.outcome === 'win' ? 'win' : game.outcome === 'loss' ? 'loss' : 'draw';

  return (
    <section className="game-summary-screen" aria-label="Game summary">
      <div className="game-summary-topbar">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={onBackToGames}
        >
          <ArrowLeft size={15} />
          <span>Games</span>
        </button>
        <span className="game-summary-meta">
          {formatDateLong(game.endTime)} · {game.timeClass}
        </span>
      </div>

      {/* Hero Outcome & Primary Review CTA */}
      <div className="card game-summary-hero">
        <div className="game-summary-result-row">
          <div>
            <h1 className="game-summary-title">{winnerHeading}</h1>
            <p className="game-summary-subtitle">{game.resultDetail}</p>
          </div>
          <span className={`outcome-badge ${outcomeBadgeClass}`}>
            {game.outcome.toUpperCase()}
          </span>
        </div>

        {/* My rating & change */}
        <div className="game-summary-rating-strip">
          <div className="game-summary-stat-pill">
            <span className="home-stat-label">My rating</span>
            <strong>
              {game.playerRating}{' '}
              <span
                className={
                  myRatingDelta === null
                    ? 'delta-neutral'
                    : myRatingDelta > 0
                      ? 'delta-pos'
                      : myRatingDelta < 0
                        ? 'delta-neg'
                        : 'delta-neutral'
                }
              >
                ({formatRatingDelta(myRatingDelta)})
              </span>
            </strong>
          </div>
          <div className="game-summary-stat-pill">
            <span className="home-stat-label">Mode</span>
            <strong>{game.rated ? 'Rated' : 'Casual'}</strong>
          </div>
        </div>

        {/* Live Analysis Progress while depth-12 runs */}
        {isLoadingPgn ? (
          <div className="banner banner-info compact-banner" role="status">
            <Loader2 size={15} className="spin" />
            <span>Loading moves...</span>
          </div>
        ) : pgnError ? (
          <div className="banner banner-error compact-banner" role="alert">
            <span>{pgnError}</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={onRetryLoadPgn}
            >
              <RotateCcw size={14} />
              <span>Retry</span>
            </button>
          </div>
        ) : !isComplete ? (
          <SummaryQueueProgress
            gameUrl={game.url}
            cachedRecord={cachedRecord}
            coordinator={coordinator}
          />
        ) : null}

        {/* Knight Mascot Funny Bubble */}
        <div className="mascot-callout">
          <img
            src={publicAssetUrl('logo-mark.png')}
            alt="Chess For Free knight mascot"
            className="mascot-avatar"
          />
          <p className="mascot-speech">{mascotLine}</p>
        </div>

        <button
          type="button"
          className="btn btn-primary review-game-cta"
          onClick={onReviewGame}
          disabled={isLoadingPgn}
        >
          <Play size={18} />
          <span>Review game</span>
        </button>
      </div>

      {/* Players Accuracy & Move-Type Breakdown */}
      <div className="card game-summary-players-card">
        <div className="summary-players-header">
          <div className="summary-player-col">
            <div className="summary-player-id">
              <span className="color-pip white" />
              <strong>{whitePlayer.username}</strong>
              {whitePlayer.isMe && <span className="summary-you-tag">You</span>}
            </div>
            <span className="game-rating">Rating {whitePlayer.rating}</span>
            <strong className="summary-accuracy-num">
              {whiteSummary?.estimatedAccuracy !== null &&
              whiteSummary?.estimatedAccuracy !== undefined
                ? `${whiteSummary.estimatedAccuracy.toFixed(1)}%`
                : '—'}
            </strong>
          </div>

          <div className="summary-vs-mid">
            <span className="home-stat-label">Est. Accuracy</span>
          </div>

          <div className="summary-player-col align-right">
            <div className="summary-player-id align-right">
              {blackPlayer.isMe && <span className="summary-you-tag">You</span>}
              <strong>{blackPlayer.username}</strong>
              <span className="color-pip black" />
            </div>
            <span className="game-rating">Rating {blackPlayer.rating}</span>
            <strong className="summary-accuracy-num">
              {blackSummary?.estimatedAccuracy !== null &&
              blackSummary?.estimatedAccuracy !== undefined
                ? `${blackSummary.estimatedAccuracy.toFixed(1)}%`
                : '—'}
            </strong>
          </div>
        </div>

        <div className="summary-move-table" role="table" aria-label="Move counts by player">
          {SUMMARY_MOVE_ORDER.map((type) => (
            <div key={type} className="summary-move-row" role="row">
              <span className="summary-count-cell" role="cell">
                {whiteSummary ? whiteSummary.moveCounts[type] : '—'}
              </span>
              <span className="summary-type-cell" role="cell">
                <MoveBadge classification={type} size="inline" />
                <span>{MOVE_BADGE_META[type].label}</span>
              </span>
              <span className="summary-count-cell align-right" role="cell">
                {blackSummary ? blackSummary.moveCounts[type] : '—'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
