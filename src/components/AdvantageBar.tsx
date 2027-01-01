import type { TerminalOutcome } from '../chess/replay';
import {
  computeAdvantageWhitePercent,
  formatWhiteEvalLabel,
  type EngineScore,
} from '../chess/uci';

interface AdvantageBarProps {
  readonly score: EngineScore | null;
  readonly terminalOutcome: TerminalOutcome | null;
  readonly terminalReason: string | null;
  readonly depth: number;
  readonly targetDepth: number;
  readonly isAnalyzing: boolean;
  readonly engineError: string | null;
}

export function AdvantageBar({
  score,
  terminalOutcome,
  terminalReason,
  depth,
  targetDepth,
  isAnalyzing,
  engineError,
}: AdvantageBarProps) {
  const whitePct = computeAdvantageWhitePercent(score, terminalOutcome);
  const label = formatWhiteEvalLabel(score, terminalOutcome);
  const whiteFavored = whitePct >= 50;

  let detailText = '';
  if (terminalReason) {
    detailText = terminalReason;
  } else if (engineError) {
    detailText = 'Engine unavailable';
  } else if (depth > 0) {
    detailText = isAnalyzing ? `Depth ${depth}/${targetDepth}` : `Depth ${depth}`;
  } else if (isAnalyzing) {
    detailText = 'Analysing...';
  }

  return (
    <div
      className="advantage-bar-wrap"
      role="status"
      aria-label={`Position evaluation from White's side: ${label}${detailText ? ` (${detailText})` : ''}`}
    >
      <div className="advantage-bar-track">
        <div
          className="advantage-bar-white"
          style={{ width: `${whitePct}%` }}
        />
        <div className="advantage-bar-midline" aria-hidden="true" />
        <span
          className={`advantage-bar-score ${whiteFavored ? 'on-white' : 'on-black'}`}
        >
          {label}
        </span>
        {detailText && (
          <span
            className={`advantage-bar-detail ${whiteFavored ? 'on-black' : 'on-white'}`}
          >
            {detailText}
          </span>
        )}
      </div>
    </div>
  );
}
