import { AudioLines, Trash2, Volume2, VolumeX } from 'lucide-react';
import { unlockAudioOnUserTap } from '../services/sound';
import type { ThemePreference } from '../state/storage';

interface SettingsScreenProps {
  readonly themePreference: ThemePreference;
  readonly onChangeTheme: (pref: ThemePreference) => void;
  readonly soundEnabled: boolean;
  readonly onToggleSound: () => void;
  readonly voiceEnabled: boolean;
  readonly onToggleVoice: () => void;
  readonly onClearData: () => void;
  readonly hasSavedData: boolean;
}

export function SettingsScreen({
  themePreference,
  onChangeTheme,
  soundEnabled,
  onToggleSound,
  voiceEnabled,
  onToggleVoice,
  onClearData,
  hasSavedData,
}: SettingsScreenProps) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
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
        <h2 className="settings-title">Audio</h2>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
            Board move and game-end sounds
          </span>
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
          <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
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
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">Saved Data</h2>
        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
          Remove saved usernames, cached monthly archives, and PGNs from this browser.
        </p>
        <div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!hasSavedData}
            onClick={onClearData}
          >
            <Trash2 size={15} />
            <span>Clear saved data</span>
          </button>
        </div>
      </div>

      <div className="card settings-group">
        <h2 className="settings-title">About &amp; Credits</h2>
        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
          Chess For Free loads public games from the Chess.com Published-Data API and runs
          in your browser at zero cost.
        </p>
        <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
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
          <li>
            Chess pieces: <strong>cburnett</strong> SVG set by Colin M. L. Burnett (GPLv2+, via{' '}
            <code>lichess-org/lila</code>).
          </li>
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
