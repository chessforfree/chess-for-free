import { useMemo, useState } from 'react';
import { ArrowRight, Pause, Play } from 'lucide-react';
import {
  computeAllTimeEstimatedAccuracy,
  type MoveClassification,
  type PlayerGameAnalysisSummary,
} from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import { MoveBadge } from '../components/MoveBadge';
import type { AnalysisCoordinatorStatus } from '../services/analysisCoordinator';

interface HomeScreenProps {
  readonly activeUsername: string | null;
  readonly displayUsername: string | null;
  readonly games: readonly ChessGameSummary[];
  readonly summariesByUrl: ReadonlyMap<string, PlayerGameAnalysisSummary>;
  readonly queueStatus: AnalysisCoordinatorStatus;
  readonly onToggleQueuePause: () => void;
  readonly onOpenGameAtPly: (game: ChessGameSummary, initialPly: number) => void;
  readonly onGoToGames: () => void;
  readonly onGoToStart: () => void;
}

type HomeCardType = Extract<MoveClassification, 'brilliant' | 'best' | 'excellent'>;

const HOME_CARDS: ReadonlyArray<{ readonly type: HomeCardType; readonly label: string }> = [
  { type: 'brilliant', label: 'Brilliant' },
  { type: 'best', label: 'Best' },
  { type: 'excellent', label: 'Excellent' },
];

function formatDurationSeconds(ms: number): string {
  const sec = ms / 1000;
  return sec >= 10 ? `${sec.toFixed(1)}s` : `${sec.toFixed(2)}s`;
}

function formatShortDate(endTimeSec: number): string {
  return new Date(endTimeSec * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function HomeScreen({
  activeUsername,
  displayUsername,
  games,
  summariesByUrl,
  queueStatus,
  onToggleQueuePause,
  onOpenGameAtPly,
  onGoToGames,
  onGoToStart,
}: HomeScreenProps) {
  const [selectedMoveType, setSelectedMoveType] = useState<HomeCardType | null>(null);

  const stats = useMemo(() => {
    const accuracies: number[] = [];
    const totals: Record<HomeCardType, number> = {
      brilliant: 0,
      best: 0,
      excellent: 0,
    };
    let analysedCount = 0;

    for (const game of games) {
      const summary = summariesByUrl.get(game.url);
      if (!summary || !summary.isComplete) {
        continue;
      }
      analysedCount += 1;
      if (summary.estimatedAccuracy !== null) {
        accuracies.push(summary.estimatedAccuracy);
      }
      totals.brilliant += summary.moveCounts.brilliant;
      totals.best += summary.moveCounts.best;
      totals.excellent += summary.moveCounts.excellent;
    }

    return {
      analysedCount,
      totalGames: games.length,
      allTimeAccuracy: computeAllTimeEstimatedAccuracy(accuracies),
      totals,
    };
  }, [games, summariesByUrl]);

  const matchingGames = useMemo(() => {
    if (!selectedMoveType) {
      return [];
    }
    const items: Array<{
      readonly game: ChessGameSummary;
      readonly count: number;
      readonly firstPly: number;
    }> = [];

    for (const game of games) {
      const summary = summariesByUrl.get(game.url);
      if (!summary || !summary.isComplete) continue;
      const count = summary.moveCounts[selectedMoveType];
      const firstPly = summary.firstMovePlyByType[selectedMoveType];
      if (count > 0 && firstPly !== undefined) {
        items.push({ game, count, firstPly });
      }
    }
    return items;
  }, [games, summariesByUrl, selectedMoveType]);

  if (!activeUsername) {
    return (
      <section className="card placeholder-card">
        <h1>Home</h1>
        <p>Enter a Chess.com username to load games and view your analysis summary.</p>
        <button type="button" className="btn btn-primary" onClick={onGoToStart}>
          Enter username
        </button>
      </section>
    );
  }

  const totalGames = stats.totalGames;
  const analysedCount = stats.analysedCount;
  const progressPct = totalGames > 0 ? Math.round((analysedCount / totalGames) * 100) : 0;

  let queueLabel = 'Queue idle';
  if (totalGames > 0 && analysedCount >= totalGames) {
    queueLabel = 'All games analysed (depth 12)';
  } else if (queueStatus.queuePaused) {
    queueLabel = 'Background queue paused';
  } else if (queueStatus.mode === 'queue') {
    queueLabel = queueStatus.activeOpponent
      ? `Analysing vs ${queueStatus.activeOpponent} (${queueStatus.currentDonePositions}/${queueStatus.currentTotalPositions})`
      : 'Analysing newest games…';
  } else if (queueStatus.mode === 'opened_game' || queueStatus.mode === 'live') {
    queueLabel = 'Paused while viewing Analyse';
  } else if (totalGames > 0) {
    queueLabel = 'Preparing next game…';
  }

  return (
    <section className="home-screen" aria-label="Home summary">
      <div className="card home-summary-card">
        <div className="games-header">
          <div>
            <h1 className="games-title">{displayUsername ?? activeUsername}</h1>
            <p className="home-subnote">
              {totalGames === 0
                ? 'No standard chess games loaded yet.'
                : analysedCount < totalGames
                  ? `Based on ${analysedCount} of ${totalGames} analysed games`
                  : `Based on ${analysedCount} analysed games`}
            </p>
          </div>

          <button type="button" className="btn btn-secondary btn-sm" onClick={onGoToGames}>
            Games
          </button>
        </div>

        <div className="home-summary-stats">
          <div className="home-stat-box">
            <span className="home-stat-label">Estimated accuracy</span>
            <strong className="home-stat-value">
              {stats.allTimeAccuracy !== null ? `${stats.allTimeAccuracy.toFixed(1)}%` : '—'}
            </strong>
          </div>
          <div className="home-stat-box">
            <span className="home-stat-label">Games played</span>
            <strong className="home-stat-value">{totalGames}</strong>
          </div>
        </div>
      </div>

      {totalGames > 0 && (
        <div className="card queue-card" role="status" aria-label="Background analysis queue">
          <div className="queue-card-top">
            <span className="queue-title">{queueLabel}</span>
            {analysedCount < totalGames && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onToggleQueuePause}
              >
                {queueStatus.queuePaused ? <Play size={14} /> : <Pause size={14} />}
                <span>{queueStatus.queuePaused ? 'Resume' : 'Pause'}</span>
              </button>
            )}
          </div>

          <div className="queue-progress-track" aria-hidden="true">
            <div className="queue-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="queue-meta-row">
            <span>
              {analysedCount} / {totalGames} complete
            </span>
            {queueStatus.lastGameDurationMs !== null && (
              <span>
                Last: {formatDurationSeconds(queueStatus.lastGameDurationMs)}
                {queueStatus.averageGameDurationMs !== null
                  ? ` · Avg: ${formatDurationSeconds(queueStatus.averageGameDurationMs)}/game`
                  : ''}
              </span>
            )}
          </div>

          {queueStatus.notice && (
            <p className="home-subnote" role="alert" style={{ marginTop: '4px' }}>
              {queueStatus.notice}
            </p>
          )}
        </div>
      )}

      <div className="home-move-grid" role="group" aria-label="Move type totals">
        {HOME_CARDS.map(({ type, label }) => {
          const isSelected = selectedMoveType === type;
          return (
            <button
              key={type}
              type="button"
              className={`home-move-card${isSelected ? ' selected' : ''}`}
              aria-pressed={isSelected}
              onClick={() => setSelectedMoveType((prev) => (prev === type ? null : type))}
            >
              <MoveBadge classification={type} size="inline" />
              <strong className="home-move-count">{stats.totals[type]}</strong>
              <span className="home-move-label">{label}</span>
            </button>
          );
        })}
      </div>

      {selectedMoveType && (
        <div className="card" aria-label={`Games with ${selectedMoveType} moves`}>
          <div className="games-header" style={{ marginBottom: 8 }}>
            <h2 className="queue-title" style={{ margin: 0 }}>
              Games with {HOME_CARDS.find((c) => c.type === selectedMoveType)?.label} moves (
              {matchingGames.length})
            </h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSelectedMoveType(null)}
            >
              Close
            </button>
          </div>

          {matchingGames.length === 0 ? (
            <p className="home-subnote">
              {analysedCount === 0
                ? 'No analysed games yet. Wait for the background queue or open a game in Analyse.'
                : `No analysed games have ${selectedMoveType} moves yet.`}
            </p>
          ) : (
            <ul className="games-list">
              {matchingGames.slice(0, 50).map(({ game, count, firstPly }) => (
                <li key={game.id}>
                  <button
                    type="button"
                    className="game-row game-row-interactive"
                    style={{ width: '100%', textAlign: 'left' }}
                    onClick={() => onOpenGameAtPly(game, firstPly)}
                  >
                    <div className="game-row-top">
                      <span className="game-opponent-name">
                        vs {game.opponentUsername} ({game.opponentRating})
                      </span>
                      <span className="game-count-chip">
                        <MoveBadge classification={selectedMoveType} size="inline" />
                        <span>{count}</span>
                        <ArrowRight size={14} />
                      </span>
                    </div>
                    <div className="game-row-bottom">
                      <span>
                        {formatShortDate(game.endTime)} · Move{' '}
                        {Math.ceil(firstPly / 2)}
                        {firstPly % 2 === 1 ? '.' : '...'}
                      </span>
                      <span>{game.resultDetail}</span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
