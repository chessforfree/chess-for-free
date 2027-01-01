import { useState, type FormEvent } from 'react';
import { AlertCircle, Loader2, Search, WifiOff } from 'lucide-react';
import type { SavedAccount } from '../state/storage';
import { publicAssetUrl } from '../utils/assets';

interface StartScreenProps {
  readonly effectiveTheme: 'light' | 'dark';
  readonly initialUsername?: string;
  readonly isLoading: boolean;
  readonly statusMessage: string | null;
  readonly errorMessage: string | null;
  readonly isOfflineError: boolean;
  readonly savedAccounts: readonly SavedAccount[];
  readonly onSubmitUsername: (username: string) => void;
  readonly onSelectSavedAccount: (username: string) => void;
}

export function StartScreen({
  effectiveTheme,
  initialUsername = '',
  isLoading,
  statusMessage,
  errorMessage,
  isOfflineError,
  savedAccounts,
  onSubmitUsername,
  onSelectSavedAccount,
}: StartScreenProps) {
  const [usernameInput, setUsernameInput] = useState(initialUsername);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmitUsername(usernameInput);
  };

  const wordmarkSrc =
    effectiveTheme === 'dark'
      ? publicAssetUrl('logo-wordmark-dark.png')
      : publicAssetUrl('logo-wordmark.png');
  const defaultMark = publicAssetUrl('logo-mark.png');

  return (
    <section className="card start-hero" aria-labelledby="start-heading">
      <img
        src={wordmarkSrc}
        alt="Chess For Free"
        className="start-wordmark"
      />
      <h1 id="start-heading" style={{ position: 'absolute', left: '-9999px' }}>
        Chess For Free
      </h1>
      <p className="start-subtitle">
        Enter any public Chess.com username to load standard chess games directly in your browser.
      </p>

      <form className="fetch-form" onSubmit={handleSubmit}>
        <label htmlFor="chesscom-username" style={{ position: 'absolute', left: '-9999px' }}>
          Chess.com username
        </label>
        <input
          id="chesscom-username"
          type="text"
          className="text-input"
          placeholder="Chess.com username"
          value={usernameInput}
          onChange={(e) => setUsernameInput(e.target.value)}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={isLoading}
        />
        <button type="submit" className="btn btn-primary" disabled={isLoading}>
          {isLoading ? (
            <>
              <Loader2 size={18} className="spin" />
              <span>Fetching...</span>
            </>
          ) : (
            <>
              <Search size={18} />
              <span>Fetch games</span>
            </>
          )}
        </button>
      </form>

      {statusMessage && (
        <div className="banner banner-info" role="status" style={{ width: '100%' }}>
          <div className="banner-content">
            <Loader2 size={18} className="spin" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{statusMessage}</span>
          </div>
        </div>
      )}

      {errorMessage && (
        <div className="banner banner-error" role="alert" style={{ width: '100%', textAlign: 'left' }}>
          <div className="banner-content">
            {isOfflineError ? (
              <WifiOff size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            ) : (
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            )}
            <span>{errorMessage}</span>
          </div>
        </div>
      )}

      {savedAccounts.length > 0 && (
        <div className="saved-accounts-box">
          <div className="saved-accounts-label">Saved accounts</div>
          <div className="saved-accounts-chips">
            {savedAccounts.map((acct) => (
              <button
                key={acct.username}
                type="button"
                className="account-chip"
                disabled={isLoading}
                onClick={() => onSelectSavedAccount(acct.username)}
              >
                <img
                  src={acct.avatar || defaultMark}
                  alt=""
                  className="account-chip-avatar"
                />
                <span>{acct.username}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
