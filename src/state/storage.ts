import { DEFAULT_PIECE_SET, type PieceSetId } from '../components/pieceAssets';
import { extractDisplayUsername, normalizeUsername } from '../chess/games';

export type ThemePreference = 'system' | 'light' | 'dark';
export type AnalysisMaxDepthOption = 12 | 15 | 18 | 20;

export const ANALYSIS_DEPTH_OPTIONS: readonly AnalysisMaxDepthOption[] = [12, 15, 18, 20];
export const DEFAULT_ANALYSIS_MAX_DEPTH: AnalysisMaxDepthOption = 18;

export interface SavedAccount {
  readonly username: string;
  readonly avatar?: string;
  readonly url: string;
}

const ACTIVE_USER_KEY = 'cff_active_username';
const SAVED_ACCOUNTS_KEY = 'cff_saved_accounts';
const THEME_KEY = 'cff_theme';
const SOUND_KEY = 'cff_sound_enabled';

function safeGetStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadActiveUsername(): string | null {
  const storage = safeGetStorage();
  const raw = storage?.getItem(ACTIVE_USER_KEY);
  if (!raw) {
    return null;
  }
  const normalized = normalizeUsername(raw);
  return normalized || null;
}

export function saveActiveUsername(username: string | null): void {
  const storage = safeGetStorage();
  if (!storage) {
    return;
  }
  if (username) {
    storage.setItem(ACTIVE_USER_KEY, normalizeUsername(username));
  } else {
    storage.removeItem(ACTIVE_USER_KEY);
  }
}

export function loadSavedAccounts(): SavedAccount[] {
  const storage = safeGetStorage();
  const raw = storage?.getItem(SAVED_ACCOUNTS_KEY);
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .filter(
        (item): item is SavedAccount =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as SavedAccount).username === 'string' &&
          typeof (item as SavedAccount).url === 'string',
      )
      .map((item) => ({
        ...item,
        username: extractDisplayUsername(item.url, item.username),
      }));
  } catch {
    return [];
  }
}

export function upsertSavedAccount(account: SavedAccount): SavedAccount[] {
  const existing = loadSavedAccounts();
  const target = normalizeUsername(account.username);
  const displayAccount: SavedAccount = {
    ...account,
    username: extractDisplayUsername(account.url, account.username),
  };
  const filtered = existing.filter((a) => normalizeUsername(a.username) !== target);
  const updated = [displayAccount, ...filtered];
  const storage = safeGetStorage();
  storage?.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
  return updated;
}

export function resolveDisplayUsername(
  activeUsername: string | null,
  profileUsername: string | null | undefined,
  savedAccounts: readonly SavedAccount[],
): string | null {
  if (profileUsername) {
    return profileUsername;
  }
  if (!activeUsername) {
    return null;
  }
  const normalized = normalizeUsername(activeUsername);
  const matched = savedAccounts.find(
    (acct) => normalizeUsername(acct.username) === normalized,
  );
  return matched ? extractDisplayUsername(matched.url, matched.username) : activeUsername;
}

export function removeSavedAccount(username: string): SavedAccount[] {
  const target = normalizeUsername(username);
  const existing = loadSavedAccounts();
  const updated = existing.filter((a) => normalizeUsername(a.username) !== target);
  const storage = safeGetStorage();
  if (storage) {
    storage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(updated));
    const active = loadActiveUsername();
    if (active === target) {
      storage.removeItem(ACTIVE_USER_KEY);
    }
  }
  return updated;
}

export function clearAllSavedData(): void {
  const storage = safeGetStorage();
  if (!storage) {
    return;
  }
  storage.removeItem(ACTIVE_USER_KEY);
  storage.removeItem(SAVED_ACCOUNTS_KEY);
}

export function loadThemePreference(): ThemePreference {
  const storage = safeGetStorage();
  const raw = storage?.getItem(THEME_KEY);
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'system';
}

export function saveThemePreference(theme: ThemePreference): void {
  const storage = safeGetStorage();
  storage?.setItem(THEME_KEY, theme);
}

export function resolveEffectiveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') {
    return pref;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const QUEUE_PAUSED_KEY = 'cff_queue_paused';
const VOICE_KEY = 'cff_voice_enabled';
const COMMENTARY_KEY = 'cff_commentary_enabled';
const PIECE_SET_KEY = 'cff_piece_set';
const MAX_DEPTH_KEY = 'cff_default_max_depth';

export function loadSoundPreference(): boolean {
  const storage = safeGetStorage();
  const raw = storage?.getItem(SOUND_KEY);
  if (raw === 'false') {
    return false;
  }
  return true;
}

export function saveSoundPreference(enabled: boolean): void {
  const storage = safeGetStorage();
  storage?.setItem(SOUND_KEY, enabled ? 'true' : 'false');
}

export function loadVoicePreference(): boolean {
  const storage = safeGetStorage();
  return storage?.getItem(VOICE_KEY) === 'true';
}

export function saveVoicePreference(enabled: boolean): void {
  const storage = safeGetStorage();
  storage?.setItem(VOICE_KEY, enabled ? 'true' : 'false');
}

export function loadCommentaryPreference(): boolean {
  const storage = safeGetStorage();
  return storage?.getItem(COMMENTARY_KEY) !== 'false';
}

export function saveCommentaryPreference(enabled: boolean): void {
  const storage = safeGetStorage();
  storage?.setItem(COMMENTARY_KEY, enabled ? 'true' : 'false');
}

export function loadPieceSetPreference(): PieceSetId {
  const storage = safeGetStorage();
  const raw = storage?.getItem(PIECE_SET_KEY);
  if (raw === 'chessnut' || raw === 'merida' || raw === 'cburnett') {
    return raw;
  }
  return DEFAULT_PIECE_SET;
}

export function savePieceSetPreference(pieceSet: PieceSetId): void {
  const storage = safeGetStorage();
  storage?.setItem(PIECE_SET_KEY, pieceSet);
}

export function loadDefaultMaxDepthPreference(): AnalysisMaxDepthOption {
  const storage = safeGetStorage();
  const raw = Number(storage?.getItem(MAX_DEPTH_KEY));
  if (raw === 12 || raw === 15 || raw === 18 || raw === 20) {
    return raw;
  }
  return DEFAULT_ANALYSIS_MAX_DEPTH;
}

export function saveDefaultMaxDepthPreference(depth: AnalysisMaxDepthOption): void {
  const storage = safeGetStorage();
  storage?.setItem(MAX_DEPTH_KEY, String(depth));
}

export function loadQueuePausedPreference(): boolean {
  const storage = safeGetStorage();
  return storage?.getItem(QUEUE_PAUSED_KEY) === 'true';
}

export function saveQueuePausedPreference(paused: boolean): void {
  const storage = safeGetStorage();
  storage?.setItem(QUEUE_PAUSED_KEY, paused ? 'true' : 'false');
}
