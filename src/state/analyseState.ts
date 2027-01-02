import type { StoredPositionEval } from '../chess/classification';
import type { ChessGameSummary } from '../chess/games';
import {
  convertUciPvToSan,
  parseUciMoveSquares,
  type EngineAnalysis,
  type EngineLine,
} from '../chess/uci';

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

export interface EngineDisplayState {
  readonly analysis: EngineAnalysis | null;
  readonly isAnalyzing: boolean;
  readonly engineError: string | null;
}

export const INITIAL_ENGINE_DISPLAY_STATE: EngineDisplayState = {
  analysis: null,
  isAnalyzing: false,
  engineError: null,
};

export type EngineDisplayAction =
  | { readonly type: 'CLEAR' }
  | { readonly type: 'AUTOPLAY_ACTIVE' }
  | { readonly type: 'SEARCH_START' }
  | { readonly type: 'SEARCH_STOPPED' }
  | { readonly type: 'SEARCH_CACHED'; readonly analysis: EngineAnalysis }
  | { readonly type: 'SEARCH_UPDATE'; readonly analysis: EngineAnalysis }
  | { readonly type: 'SEARCH_COMPLETE'; readonly analysis: EngineAnalysis }
  | { readonly type: 'SEARCH_ERROR'; readonly error: string };

export function engineDisplayReducer(
  state: EngineDisplayState,
  action: EngineDisplayAction,
): EngineDisplayState {
  switch (action.type) {
    case 'CLEAR':
    case 'AUTOPLAY_ACTIVE':
      return INITIAL_ENGINE_DISPLAY_STATE;
    case 'SEARCH_START':
      return {
        analysis: null,
        isAnalyzing: true,
        engineError: null,
      };
    case 'SEARCH_STOPPED':
      return {
        ...state,
        isAnalyzing: false,
      };
    case 'SEARCH_CACHED':
    case 'SEARCH_COMPLETE':
      return {
        analysis: action.analysis,
        isAnalyzing: false,
        engineError: null,
      };
    case 'SEARCH_UPDATE':
      return {
        analysis: action.analysis,
        isAnalyzing: true,
        engineError: null,
      };
    case 'SEARCH_ERROR':
      return {
        ...state,
        isAnalyzing: false,
        engineError: action.error,
      };
  }
}

export function storedEvalToEngineAnalysis(
  stored: StoredPositionEval | null | undefined,
  fen: string,
): EngineAnalysis | null {
  if (!stored || stored.timedOut || stored.terminalOutcome !== null) {
    return null;
  }
  const bestMoveUci = stored.bestMoveUci ?? stored.topMoves[0]?.uci ?? null;
  const { from, to } = parseUciMoveSquares(bestMoveUci);
  if (!bestMoveUci || !from || !to) {
    return null;
  }

  const lines: EngineLine[] = stored.topMoves
    .filter((tm) => Boolean(tm.uci))
    .slice(0, 3)
    .map((tm, index) => {
      const sq = parseUciMoveSquares(tm.uci);
      const uciMoves =
        tm.pvUcis && tm.pvUcis.length > 0 ? tm.pvUcis : [tm.uci];
      return {
        multipv: index + 1,
        depth: stored.depth,
        score: tm.score,
        uciMoves,
        sanMoves: convertUciPvToSan(fen, uciMoves),
        bestMoveUci: tm.uci,
        bestMoveFrom: sq.from,
        bestMoveTo: sq.to,
      };
    });

  if (lines.length === 0 && stored.score) {
    lines.push({
      multipv: 1,
      depth: stored.depth,
      score: stored.score,
      uciMoves: [bestMoveUci],
      sanMoves: convertUciPvToSan(fen, [bestMoveUci]),
      bestMoveUci,
      bestMoveFrom: from,
      bestMoveTo: to,
    });
  }

  return {
    depth: stored.depth,
    lines,
    bestMoveUci,
    bestMoveFrom: from,
    bestMoveTo: to,
    isFinal: false,
    timedOut: false,
  };
}

export function resolveVisibleAnalysis(params: {
  readonly analysis: EngineAnalysis | null;
  readonly isPlaying: boolean;
  readonly isGameOver: boolean;
}): EngineAnalysis | null {
  if (params.isPlaying || params.isGameOver) {
    return null;
  }
  return params.analysis;
}
