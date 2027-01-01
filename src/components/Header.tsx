import { useEffect, useRef, useState } from 'react';
import { LogOut, RefreshCw, UserPlus } from 'lucide-react';
import type { ChessComProfile } from '../services/chesscom';
import {
  resolveDisplayUsername,
  type SavedAccount,
} from '../state/storage';
import { publicAssetUrl } from '../utils/assets';

interface HeaderProps {
  readonly activeUsername: string | null;
  readonly profile: ChessComProfile | null;
  readonly savedAccounts: readonly SavedAccount[];
  readonly onGoHome: () => void;
  readonly onSwitchAccount: (username: string) => void;
  readonly onAddAccount: () => void;
  readonly onRequestLogout: () => void;
}

export function Header({
  activeUsername,
  profile,
  savedAccounts,
  onGoHome,
  onSwitchAccount,
  onAddAccount,
  onRequestLogout,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const handleOutsideClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const defaultMark = publicAssetUrl('logo-mark.png');
  const avatarSrc = profile?.avatar || defaultMark;
  const displayName = resolveDisplayUsername(
    activeUsername,
    profile?.username,
    savedAccounts,
  );

  return (
    <header className="app-header">
      <button type="button" className="header-brand" onClick={onGoHome}>
        <img
          src={defaultMark}
          alt="Chess For Free knight mark"
          className="header-brand-logo"
        />
        <span className="header-brand-title">Chess For Free</span>
      </button>

      <div className="profile-menu-wrapper" ref={menuRef}>
        <button
          type="button"
          className="profile-trigger"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-label="Account menu"
          onClick={() => setMenuOpen((prev) => !prev)}
        >
          <img src={avatarSrc} alt="" className="profile-avatar" />
          <span className="profile-trigger-name">
            {displayName ?? 'Account'}
          </span>
        </button>

        {menuOpen && (
          <div className="profile-dropdown" role="menu">
            {savedAccounts.length > 0 && (
              <>
                <div className="profile-dropdown-section">Switch account</div>
                {savedAccounts.map((acct) => {
                  const isCurrent =
                    activeUsername !== null &&
                    acct.username.toLowerCase() === activeUsername.toLowerCase();
                  return (
                    <button
                      key={acct.username}
                      type="button"
                      role="menuitem"
                      className="profile-dropdown-item"
                      onClick={() => {
                        setMenuOpen(false);
                        onSwitchAccount(acct.username);
                      }}
                    >
                      <img
                        src={acct.avatar || defaultMark}
                        alt=""
                        className="profile-dropdown-avatar"
                      />
                      <span>
                        {acct.username}
                        {isCurrent ? ' (active)' : ''}
                      </span>
                      {!isCurrent && <RefreshCw size={14} style={{ marginLeft: 'auto' }} />}
                    </button>
                  );
                })}
                <div className="profile-dropdown-divider" />
              </>
            )}

            <button
              type="button"
              role="menuitem"
              className="profile-dropdown-item"
              onClick={() => {
                setMenuOpen(false);
                onAddAccount();
              }}
            >
              <UserPlus size={16} />
              <span>Add account</span>
            </button>

            {activeUsername && (
              <button
                type="button"
                role="menuitem"
                className="profile-dropdown-item danger"
                onClick={() => {
                  setMenuOpen(false);
                  onRequestLogout();
                }}
              >
                <LogOut size={16} />
                <span>Log out</span>
              </button>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
