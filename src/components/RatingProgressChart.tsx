import type { PeriodRatingStats } from '../chess/ratings';

interface RatingProgressChartProps {
  readonly stats: PeriodRatingStats;
}

const CHART_W = 320;
const CHART_H = 112;
const PAD_L = 36;
const PAD_R = 12;
const PAD_T = 12;
const PAD_B = 22;

export function RatingProgressChart({ stats }: RatingProgressChartProps) {
  const { points, baselineRating, period, timeClass } = stats;

  if (points.length === 0) {
    return (
      <div className="rating-chart-empty" role="status">
        No rated {timeClass} games in the last {period === 'week' ? '7 days' : '30 days'}.
      </div>
    );
  }

  const allValues = points.map((p) => p.rating);
  if (baselineRating !== null) {
    allValues.push(baselineRating);
  }
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(20, rawMax - rawMin);
  const minVal = Math.floor((rawMin - span * 0.15) / 5) * 5;
  const maxVal = Math.ceil((rawMax + span * 0.15) / 5) * 5;
  const plotW = CHART_W - PAD_L - PAD_R;
  const plotH = CHART_H - PAD_T - PAD_B;

  const xForIndex = (idx: number): number => {
    if (points.length === 1) {
      return PAD_L + plotW / 2;
    }
    return PAD_L + (idx / (points.length - 1)) * plotW;
  };

  const yForRating = (val: number): number => {
    const ratio = (val - minVal) / Math.max(1, maxVal - minVal);
    return PAD_T + plotH - ratio * plotH;
  };

  const coords = points.map((pt, idx) => ({
    ...pt,
    x: xForIndex(idx),
    y: yForRating(pt.rating),
  }));

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPts =
    coords.length >= 2
      ? `${coords[0]!.x.toFixed(1)},${(PAD_T + plotH).toFixed(1)} ${polylinePts} ${coords[coords.length - 1]!.x.toFixed(1)},${(PAD_T + plotH).toFixed(1)}`
      : null;

  const baselineY = baselineRating !== null ? yForRating(baselineRating) : null;
  const firstDateLabel = new Date(points[0]!.endTime * 1000).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
  const lastDateLabel = new Date(
    points[points.length - 1]!.endTime * 1000,
  ).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="rating-chart-wrap">
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="rating-chart-svg"
        role="img"
        aria-label={`Rating progress chart for ${timeClass} over the last ${period === 'week' ? '7 days' : '30 days'}: ${points.length} games from ${points[0]!.rating} to ${points[points.length - 1]!.rating}`}
      >
        <defs>
          <linearGradient id="cff-rating-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand-green)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--brand-green)" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal grid lines */}
        <line
          x1={PAD_L}
          y1={PAD_T}
          x2={CHART_W - PAD_R}
          y2={PAD_T}
          className="rating-chart-grid"
        />
        <line
          x1={PAD_L}
          y1={PAD_T + plotH}
          x2={CHART_W - PAD_R}
          y2={PAD_T + plotH}
          className="rating-chart-grid"
        />

        {/* Y-axis min / max labels */}
        <text x={PAD_L - 4} y={PAD_T + 4} textAnchor="end" className="rating-chart-label">
          {maxVal}
        </text>
        <text
          x={PAD_L - 4}
          y={PAD_T + plotH}
          textAnchor="end"
          className="rating-chart-label"
        >
          {minVal}
        </text>

        {/* Pre-period baseline dashed line */}
        {baselineY !== null && baselineRating !== null && (
          <g>
            <line
              x1={PAD_L}
              y1={baselineY}
              x2={CHART_W - PAD_R}
              y2={baselineY}
              className="rating-chart-baseline"
            />
            <text
              x={CHART_W - PAD_R}
              y={Math.max(PAD_T + 9, baselineY - 3)}
              textAnchor="end"
              className="rating-chart-baseline-label"
            >
              Prev {baselineRating}
            </text>
          </g>
        )}

        {areaPts && <polygon points={areaPts} fill="url(#cff-rating-area)" />}

        {coords.length >= 2 && (
          <polyline
            fill="none"
            stroke="var(--brand-green)"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polylinePts}
          />
        )}

        {coords.map((pt) => (
          <circle
            key={pt.gameId}
            cx={pt.x}
            cy={pt.y}
            r={coords.length > 25 ? 2.4 : 3.5}
            className={`rating-chart-dot outcome-${pt.outcome}`}
          >
            <title>
              {pt.rating} vs {pt.opponent} ({pt.outcome})
            </title>
          </circle>
        ))}

        {/* X-axis date bounds */}
        <text x={PAD_L} y={CHART_H - 4} textAnchor="start" className="rating-chart-label">
          {firstDateLabel}
        </text>
        {points.length > 1 && firstDateLabel !== lastDateLabel && (
          <text
            x={CHART_W - PAD_R}
            y={CHART_H - 4}
            textAnchor="end"
            className="rating-chart-label"
          >
            {lastDateLabel}
          </text>
        )}
      </svg>
    </div>
  );
}
