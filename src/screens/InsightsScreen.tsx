import { useMemo } from 'react';
import { BarChart3 } from 'lucide-react';
import type { CachedGameAnalysisRecord, PlayerGameAnalysisSummary } from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import { computePlayerInsights } from '../chess/insights';
import type { GameAnalysisCoordinator } from '../services/analysisCoordinator';
import { useCoordinatorStatus } from '../services/useCoordinatorStatus';

interface InsightsScreenProps {
  readonly activeUsername: string | null;
  readonly displayUsername: string | null;
  readonly games: readonly ChessGameSummary[];
  readonly summariesByUrl: ReadonlyMap<string, PlayerGameAnalysisSummary>;
  readonly analysesByUrl: ReadonlyMap<string, CachedGameAnalysisRecord>;
  readonly coordinator: GameAnalysisCoordinator;
  readonly onGoToGames: () => void;
  readonly onGoToStart: () => void;
}

function InsightsLiveStatus({
  coordinator,
  variant,
}: {
  readonly coordinator: GameAnalysisCoordinator;
  readonly variant: 'empty' | 'inline';
}) {
  const queueStatus = useCoordinatorStatus(coordinator);
  if (variant === 'empty') {
    return (
      <>
        {queueStatus.mode === 'queue' && queueStatus.activeOpponent
          ? ` Currently analysing game vs ${queueStatus.activeOpponent} (${queueStatus.currentDonePositions}/${queueStatus.currentTotalPositions})...`
          : ' Open Home or wait for background analysis to finish your first game.'}
      </>
    );
  }
  return queueStatus.mode === 'queue' && queueStatus.activeOpponent ? (
    <>{` · Analysing vs ${queueStatus.activeOpponent}`}</>
  ) : null;
}

export function InsightsScreen({
  activeUsername,
  displayUsername,
  games,
  summariesByUrl,
  analysesByUrl,
  coordinator,
  onGoToGames,
  onGoToStart,
}: InsightsScreenProps) {
  const insights = useMemo(
    () => computePlayerInsights(games, summariesByUrl, analysesByUrl),
    [games, summariesByUrl, analysesByUrl],
  );

  if (!activeUsername) {
    return (
      <section className="card placeholder-card">
        <h1>Insights</h1>
        <p>Enter a Chess.com username to inspect accuracy trends, openings, and phase errors.</p>
        <button type="button" className="btn btn-primary" onClick={onGoToStart}>
          Choose player
        </button>
      </section>
    );
  }

  if (insights.analysedCount === 0) {
    return (
      <section className="card placeholder-card">
        <BarChart3 size={28} color="var(--brand-green)" />
        <h1>Insights</h1>
        <p>
          Based on 0 of {insights.totalGamesCount} analysed games.
          <InsightsLiveStatus coordinator={coordinator} variant="empty" />
        </p>
        <button type="button" className="btn btn-primary" onClick={onGoToGames}>
          Browse Games
        </button>
      </section>
    );
  }

  const timeline = insights.accuracyTimeline;
  const chartWidth = 310;
  const chartHeight = 116;
  const padL = 28;
  const padR = 10;
  const padT = 10;
  const padB = 20;
  const plotW = chartWidth - padL - padR;
  const plotH = chartHeight - padT - padB;

  const polylinePoints = timeline
    .map((pt, idx) => {
      const x =
        timeline.length === 1
          ? padL + plotW / 2
          : padL + (idx / (timeline.length - 1)) * plotW;
      const clamped = Math.max(0, Math.min(100, pt.accuracy));
      const y = padT + ((100 - clamped) / 100) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <section className="insights-screen">
      <div className="card insights-header-card">
        <div className="insights-header-top">
          <h1 className="settings-title">
            Insights · {displayUsername ?? activeUsername}
          </h1>
          <span className="outcome-badge win">
            {insights.overallAccuracy !== null
              ? `${insights.overallAccuracy.toFixed(1)}% est.`
              : '—'}
          </span>
        </div>
        <p className="home-subnote">
          Based on {insights.analysedCount} of {insights.totalGamesCount} analysed games
          <InsightsLiveStatus coordinator={coordinator} variant="inline" />
        </p>
      </div>

      {/* 1. Accuracy Over Time */}
      <div className="card insights-card">
        <div className="insights-section-head">
          <h2 className="settings-title">Estimated Accuracy Over Time</h2>
          <span className="insights-muted-tag">
            {timeline.length} game{timeline.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="rating-chart-wrap">
          <svg
            className="rating-chart-svg"
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            role="img"
            aria-label={`Estimated accuracy chart across ${timeline.length} analysed games`}
          >
            {[100, 75, 50, 25].map((pct) => {
              const y = padT + ((100 - pct) / 100) * plotH;
              return (
                <g key={pct}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={chartWidth - padR}
                    y2={y}
                    className="rating-chart-grid"
                  />
                  <text x={2} y={y + 3} className="rating-chart-label">
                    {pct}%
                  </text>
                </g>
              );
            })}
            {timeline.length > 1 && (
              <polyline
                fill="none"
                stroke="#089a6c"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={polylinePoints}
              />
            )}
            {timeline.map((pt, idx) => {
              const x =
                timeline.length === 1
                  ? padL + plotW / 2
                  : padL + (idx / (timeline.length - 1)) * plotW;
              const y =
                padT + ((100 - Math.max(0, Math.min(100, pt.accuracy))) / 100) * plotH;
              const outcomeClass =
                pt.outcome === 'win'
                  ? 'outcome-win'
                  : pt.outcome === 'loss'
                    ? 'outcome-loss'
                    : 'outcome-draw';
              return (
                <circle
                  key={pt.gameId}
                  cx={x}
                  cy={y}
                  r={timeline.length > 35 ? 2.2 : 3.2}
                  className={`rating-chart-dot ${outcomeClass}`}
                >
                  <title>{`vs ${pt.opponent} (${pt.color}): ${pt.accuracy.toFixed(1)}%`}</title>
                </circle>
              );
            })}
            <text x={padL} y={chartHeight - 4} className="rating-chart-label">
              Oldest
            </text>
            <text
              x={chartWidth - padR}
              y={chartHeight - 4}
              textAnchor="end"
              className="rating-chart-label"
            >
              Newest
            </text>
          </svg>
        </div>
      </div>

      {/* 2. Results by Color */}
      <div className="card insights-card">
        <h2 className="settings-title">Results by Color</h2>
        <div className="insights-color-grid">
          {[insights.whiteStats, insights.blackStats].map((stat) => (
            <div key={stat.color} className="insights-color-box">
              <div className="insights-color-head">
                <span className={`color-pip ${stat.color}`} />
                <strong style={{ textTransform: 'capitalize' }}>{stat.color}</strong>
                <span className="insights-muted-tag">{stat.games}g</span>
              </div>
              <div className="insights-wdl-row">
                <span className="delta-pos">{stat.wins}W</span>
                <span>·</span>
                <span className="delta-neutral">{stat.draws}D</span>
                <span>·</span>
                <span className="delta-neg">{stat.losses}L</span>
              </div>
              <div className="insights-color-meta">
                <span>
                  Win: {stat.winRate !== null ? `${stat.winRate}%` : '—'}
                </span>
                <span>
                  Acc:{' '}
                  {stat.averageAccuracy !== null
                    ? `${stat.averageAccuracy.toFixed(1)}%`
                    : '—'}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Blunders & Mistakes by Game Phase */}
      <div className="card insights-card">
        <div className="insights-section-head">
          <h2 className="settings-title">Blunders by Game Phase</h2>
          <span className="insights-muted-tag">Saved stats</span>
        </div>
        <div className="insights-phase-list">
          {(['opening', 'middlegame', 'endgame'] as const).map((phaseKey) => {
            const p = insights.phaseBreakdown[phaseKey];
            return (
              <div key={phaseKey} className="insights-phase-row">
                <div className="insights-phase-title">
                  <strong style={{ textTransform: 'capitalize' }}>{phaseKey}</strong>
                  <span className="insights-muted-tag">{p.moves} moves</span>
                </div>
                <div className="insights-phase-counts">
                  <span className="phase-chip blunder">
                    {p.blunders} blunder{p.blunders === 1 ? '' : 's'}
                    {p.blunderRatePer100Moves !== null
                      ? ` (${p.blunderRatePer100Moves.toFixed(1)}/100)`
                      : ''}
                  </span>
                  <span className="phase-chip mistake">
                    {p.mistakes} mistake{p.mistakes === 1 ? '' : 's'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Most Played Openings */}
      <div className="card insights-card">
        <h2 className="settings-title">Most Played Openings</h2>
        {insights.topOpenings.length === 0 ? (
          <p className="home-subnote">
            No standard opening names recorded for these analysed games yet.
          </p>
        ) : (
          <ul className="insights-openings-list">
            {insights.topOpenings.map((op) => (
              <li key={`${op.eco}-${op.name}`} className="insights-opening-row">
                <div className="insights-opening-name">
                  <span className="opening-name-pill">{op.eco}</span>
                  <span>{op.name}</span>
                </div>
                <span className="insights-opening-record">
                  {op.games}g · {op.wins}/{op.draws}/{op.losses}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
