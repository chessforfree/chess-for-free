import type { ChessGameSummary } from '../chess/games';

export interface AnalyseSelectionState {
  readonly selectedGame: ChessGameSummary | null;
  readonly selectedPgn: string | null;
  readonly isLoadingPgn: boolean;
  readonly pgnError: string | null;
}

export const INITIAL_ANALYSE_STATE: AnalyseSelectionState = {
  selectedGame: null,
  selectedPgn: null,
  isLoadingPgn: false,
  pgnError: null,
};

export type AnalyseSelectionAction =
  | { readonly type: 'LOAD_START'; readonly game: ChessGameSummary }
  | { readonly type: 'LOAD_SUCCESS'; readonly pgn: string }
  | { readonly type: 'LOAD_ERROR'; readonly error: string }
  | { readonly type: 'LOAD_DONE' }
  | { readonly type: 'RESET' };

export function analyseSelectionReducer(
  state: AnalyseSelectionState,
  action: AnalyseSelectionAction,
): AnalyseSelectionState {
  switch (action.type) {
    case 'LOAD_START':
      return {
        selectedGame: action.game,
        selectedPgn: null,
        isLoadingPgn: true,
        pgnError: null,
      };
    case 'LOAD_SUCCESS':
      return {
        ...state,
        selectedPgn: action.pgn,
      };
    case 'LOAD_ERROR':
      return {
        ...state,
        pgnError: action.error,
      };
    case 'LOAD_DONE':
      return {
        ...state,
        isLoadingPgn: false,
      };
    case 'RESET':
      return INITIAL_ANALYSE_STATE;
  }
}

export function shouldResetAnalyseOnAccountLoad(
  currentActiveUsername: string | null,
  nextUsername: string,
): boolean {
  if (!currentActiveUsername) {
    return true;
  }
  return currentActiveUsername.trim().toLowerCase() !== nextUsername.trim().toLowerCase();
}
