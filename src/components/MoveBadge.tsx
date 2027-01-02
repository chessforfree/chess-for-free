import type { MoveClassification } from '../chess/classification';

export interface MoveBadgeMeta {
  readonly label: string;
  readonly color: string;
}

export const MOVE_BADGE_META: Readonly<Record<MoveClassification, MoveBadgeMeta>> = {
  book: { label: 'Book', color: '#1d4ed8' },
  brilliant: { label: 'Brilliant', color: '#4f46e5' },
  great: { label: 'Great', color: '#0f766e' },
  best: { label: 'Best', color: '#089a6c' },
  excellent: { label: 'Excellent', color: '#059669' },
  good: { label: 'Good', color: '#475569' },
  inaccuracy: { label: 'Inaccuracy', color: '#b45309' },
  mistake: { label: 'Mistake', color: '#c2410c' },
  blunder: { label: 'Blunder', color: '#be123c' },
};

interface MoveBadgeProps {
  readonly classification: MoveClassification;
  readonly size?: 'board' | 'inline';
  readonly animKey?: string | number;
}

function renderShape(classification: MoveClassification) {
  switch (classification) {
    case 'book':
      // Deep sapphire rounded bookmark crest with crisp open folio + ribbon
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <path
            d="M6 4.5 H26 C27.4 4.5 28.5 5.6 28.5 7 V27.5 L16 23.2 L3.5 27.5 V7 C3.5 5.6 4.6 4.5 6 4.5 Z"
            fill="#1d4ed8"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M8.5 10.5 C11.5 9.5 14 10.2 16 11.8 C18 10.2 20.5 9.5 23.5 10.5 V19.2 C20.5 18.2 18 18.9 16 20.3 C14 18.9 11.5 18.2 8.5 19.2 Z"
            fill="none"
            stroke="#ffffff"
            strokeWidth="2.1"
            strokeLinejoin="round"
          />
          <line
            x1="16"
            y1="11.8"
            x2="16"
            y2="20.1"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'brilliant':
      // Rounded 4-point diamond + twin sparkle
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <polygon
            points="16,2 30,16 16,30 2,16"
            fill="#4f46e5"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M12 10 L13.2 14 L17 15.2 L13.2 16.4 L12 20.5 L10.8 16.4 L7 15.2 L10.8 14 Z"
            fill="#ffffff"
          />
          <path
            d="M21 12 L21.8 14.5 L24.2 15.3 L21.8 16.1 L21 18.6 L20.2 16.1 L17.8 15.3 L20.2 14.5 Z"
            fill="#e0e7ff"
          />
        </svg>
      );
    case 'great':
      // Pointed shield with bold exclamation
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <path
            d="M6 4 H26 V16 C26 22.5 16 29 16 29 C16 29 6 22.5 6 16 Z"
            fill="#0f766e"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <rect x="14.2" y="8" width="3.6" height="9.5" rx="1.6" fill="#ffffff" />
          <circle cx="16" cy="21.5" r="2" fill="#ffffff" />
        </svg>
      );
    case 'best':
      // Rounded hexagon with crisp checkmark
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <polygon
            points="16,2.5 27.8,9.2 27.8,22.8 16,29.5 4.2,22.8 4.2,9.2"
            fill="#089a6c"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M10.2 16.3 L14.2 20.3 L22 12"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'excellent':
      // Stadium pill with plus glyph
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <rect
            x="3"
            y="5.5"
            width="26"
            height="21"
            rx="8.5"
            fill="#059669"
            stroke="#ffffff"
            strokeWidth="2.2"
          />
          <path
            d="M16 10.5 V21.5 M10.5 16 H21.5"
            stroke="#ffffff"
            strokeWidth="3.1"
            strokeLinecap="round"
          />
        </svg>
      );
    case 'good':
      // Soft notched square tag with crisp ring-dot
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <rect
            x="4.5"
            y="4.5"
            width="23"
            height="23"
            rx="6"
            fill="#475569"
            stroke="#ffffff"
            strokeWidth="2.2"
          />
          <circle cx="16" cy="16" r="4.3" fill="#ffffff" />
        </svg>
      );
    case 'inaccuracy':
      // Rounded warning triangle with ?!
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <polygon
            points="16,3 29.5,27 2.5,27"
            fill="#b45309"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <text
            x="16"
            y="23.5"
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="800"
            fill="#ffffff"
            fontFamily="system-ui, sans-serif"
          >
            ?!
          </text>
        </svg>
      );
    case 'mistake':
      // Asymmetric pennant badge with ?
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <path
            d="M5 6 H27 L24 26 H8 Z"
            fill="#c2410c"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <text
            x="16"
            y="22.5"
            textAnchor="middle"
            fontSize="15.5"
            fontWeight="900"
            fill="#ffffff"
            fontFamily="system-ui, sans-serif"
          >
            ?
          </text>
        </svg>
      );
    case 'blunder':
      // Cut octagon with bold X
      return (
        <svg viewBox="0 0 32 32" className="move-badge-svg" aria-hidden="true">
          <polygon
            points="10.5,3 21.5,3 29,10.5 29,21.5 21.5,29 10.5,29 3,21.5 3,10.5"
            fill="#be123c"
            stroke="#ffffff"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M11 11 L21 21 M21 11 L11 21"
            stroke="#ffffff"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export function MoveBadge({
  classification,
  size = 'board',
  animKey,
}: MoveBadgeProps) {
  const meta = MOVE_BADGE_META[classification];
  return (
    <span
      key={animKey}
      className={`move-badge move-badge-${size} badge-anim-${classification}`}
      title={meta.label}
      aria-label={`${meta.label} move`}
    >
      {renderShape(classification)}
    </span>
  );
}
