import { useState } from 'react';
import { AudioLines, MessageSquare, Trash2, Volume2, VolumeX } from 'lucide-react';
import {
  PIECE_SET_CATALOG,
  getPieceImageUrl,
  type PieceSetId,
} from '../components/pieceAssets';
import { unlockAudioOnUserTap } from '../services/sound';
import {
  ANALYSIS_DEPTH_OPTIONS,
  type AnalysisMaxDepthOption,
  type ThemePreference,
} from '../state/storage';

interface SettingsScreenProps {
  readonly themePreference: ThemePreference;
  readonly onChangeTheme: (pref: ThemePreference) => void;
  readonly pieceSet: PieceSetId;
  readonly onChangePieceSet: (pieceSet: PieceSetId) => void;
  readonly soundEnabled: boolean;
  readonly onToggleSound: () => void;
  readonly voiceEnabled: boolean;
  readonly onToggleVoice: () => void;
  readonly commentaryEnabled: boolean;
  readonly onToggleCommentary: () => void;
  readonly defaultMaxDepth: AnalysisMaxDepthOption;
  readonly onChangeDefaultMaxDepth: (depth: AnalysisMaxDepthOption) => void;
  readonly onClearData: () => Promise<void> | void;
  readonly hasSavedData: boolean;
}

const PREVIEW_CODES = ['wK', 'wQ', 'wN', 'bK', 'bQ', 'bN'] as const;

export function SettingsScreen({
  themePreference,
  onChangeTheme,
  pieceSet,
  onChangePieceSet,
  soundEnabled,
  onToggleSound,
  voiceEnabled,
  onToggleVoice,
  commentaryEnabled,
  onToggleCommentary,
  defaultMaxDepth,
  onChangeDefaultMaxDepth,
  onClearData,
  hasSavedData,
}: SettingsScreenProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  const handleConfirmClear = async () => {
    setIsClearing(true);
    try {
      await onClearData();
    } finally {
      setIsClearing(false);
      setConfirmClear(false);
    }
  };

  return (
    <section className="settings-screen">
      <div className="card settings-group">
        <h1 className="settings-title">Appearance</h1>
        <div className="theme-options" role="radiogroup" aria-label="Theme">
          {(['system', 'light', 'dark'] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={themePreference === option}
              className={`theme-option-btn${themePreference === option ? ' active' : ''}`}
              onClick={() => onChangeTheme(option)}
            >
              {option.charAt(0).toUpperCase() + option.slice(1)}
            </button>
          ))}
        </div>
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">Chess Pieces</h2>
        <div className="piece-set-list" role="radiogroup" aria-label="Piece set">
          {PIECE_SET_CATALOG.map((set) => {
            const active = pieceSet === set.id;
            return (
              <button
                key={set.id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`piece-set-card${active ? ' active' : ''}`}
                onClick={() => onChangePieceSet(set.id)}
              >
                <div className="piece-set-head">
                  <strong>{set.name}</strong>
                  <span className="piece-set-license">
                    {set.author} · {set.license}
                  </span>
                </div>
                <div className="piece-set-preview-strip" aria-hidden="true">
                  {PREVIEW_CODES.map((code, idx) => (
                    <span
                      key={code}
                      className={`piece-preview-sq ${idx % 2 === 0 ? 'light' : 'dark'}`}
                    >
                      <img
                        src={getPieceImageUrl(set.id, code)}
                        alt=""
                        className="piece-preview-img"
                      />
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">Audio &amp; Commentary</h2>
        <div className="settings-toggle-row">
          <span className="settings-toggle-label">Board move and game-end sounds</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={soundEnabled}
            onClick={() => {
              unlockAudioOnUserTap();
              onToggleSound();
            }}
          >
            {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{soundEnabled ? 'On' : 'Off'}</span>
          </button>
        </div>

        <div className="settings-toggle-row">
          <span className="settings-toggle-label">
            Spoken commentary voice (SpeechSynthesis)
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={voiceEnabled}
            onClick={() => {
              unlockAudioOnUserTap();
              onToggleVoice();
            }}
          >
            <AudioLines size={15} />
            <span>{voiceEnabled ? 'On' : 'Off'}</span>
          </button>
        </div>

        <div className="settings-toggle-row">
          <span className="settings-toggle-label">
            Funny move commentary text in Analyse
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={commentaryEnabled}
            onClick={onToggleCommentary}
          >
            <MessageSquare size={15} />
            <span>{commentaryEnabled ? 'On' : 'Off'}</span>
          </button>
        </div>
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">Live Analysis Max Depth</h2>
        <p className="settings-subnote">
          Maximum depth for live board evaluation (searches also stop at ~5 seconds on phones).
          Saved move labels and accuracy always use Depth 12.
        </p>
        <div className="depth-options-grid" role="radiogroup" aria-label="Maximum live analysis depth">
          {ANALYSIS_DEPTH_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              role="radio"
              aria-checked={defaultMaxDepth === opt}
              className={`theme-option-btn${defaultMaxDepth === opt ? ' active' : ''}`}
              onClick={() => onChangeDefaultMaxDepth(opt)}
            >
              Max D{opt}
            </button>
          ))}
        </div>
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">Saved Data</h2>
        <p className="settings-subnote">
          Stops any active engine or background analysis, then removes saved usernames,
          cached monthly archives, PGNs, and saved analyses from this browser.
        </p>
        {!confirmClear ? (
          <div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!hasSavedData || isClearing}
              onClick={() => setConfirmClear(true)}
            >
              <Trash2 size={15} />
              <span>Clear saved data</span>
            </button>
          </div>
        ) : (
          <div className="clear-confirm-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={isClearing}
              onClick={() => void handleConfirmClear()}
            >
              {isClearing ? 'Clearing…' : 'Confirm clear all'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isClearing}
              onClick={() => setConfirmClear(false)}
            >
              Cancel
            </button>
          </div>
        )}
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">About &amp; Credits</h2>
        <p className="settings-subnote">
          Chess For Free loads public games from the Chess.com Published-Data API and runs
          in your browser at zero cost.
        </p>
        <ul className="credits-list">
          <li>
            Chess engine:{' '}
            <strong>Stockfish 19</strong> (lite single-threaded WASM,{' '}
            <code>stockfish@19.0.2</code>) — GPL-3.0 (
            <a
              href="https://github.com/nmrugg/stockfish.js/tree/v19.0.2"
              target="_blank"
              rel="noopener noreferrer"
            >
              stockfish.js v19.0.2 source
            </a>
            ,{' '}
            <a
              href="https://github.com/official-stockfish/Stockfish"
              target="_blank"
              rel="noopener noreferrer"
            >
              Stockfish upstream
            </a>
            ).
          </li>
          <li>
            Opening book:{' '}
            <a
              href="https://github.com/lichess-org/chess-openings"
              target="_blank"
              rel="noopener noreferrer"
            >
              lichess-org/chess-openings
            </a>{' '}
            (CC0-1.0 public domain).
          </li>
          {PIECE_SET_CATALOG.map((set) => (
            <li key={set.id}>
              Piece set — <strong>{set.name}</strong> by {set.author} ({set.license},{' '}
              <a href={set.sourceUrl} target="_blank" rel="noopener noreferrer">
                source
              </a>
              ).
            </li>
          ))}
          <li>
            Chess move rules &amp; PGN parsing: <strong>chess.js</strong> (BSD-2-Clause).
          </li>
          <li>
            UI icons: <strong>Lucide</strong> (ISC).
          </li>
        </ul>
        <p style={{ margin: 0, fontSize: '0.9rem', fontWeight: 600 }}>
          Not affiliated with Chess.com.
        </p>
        <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--text-muted)' }}>
          Licensed under GNU GPL-3.0.
        </p>
      </div>
    </section>
  );
}
