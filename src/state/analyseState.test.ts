import { describe, expect, it } from 'vitest';
import type { ChessGameSummary } from '../chess/games';
import {
  INITIAL_ANALYSE_STATE,
  analyseSelectionReducer,
  shouldResetAnalyseOnAccountLoad,
} from './analyseState';

function makeGame(id: string): ChessGameSummary {
  return {
    id,
    url: `https://www.chess.com/game/live/${id}`,
    endTime: 1790000000,
    timeControl: '180',
    timeClass: 'blitz',
    rated: true,
    playerColor: 'white',
    playerUsername: 'alice',
    playerRating: 1500,
    opponentUsername: 'opp',
    opponentRating: 1500,
    whiteResult: 'win',
    blackResult: 'resigned',
    playerResultCode: 'win',
    opponentResultCode: 'resigned',
    outcome: 'win',
    resultDetail: 'Won',
  };
}

describe('analyseSelectionReducer & account switching', () => {
  it('resets selected game, PGN, loading, and error state when switching accounts', () => {
    const game = makeGame('101');
    let state = analyseSelectionReducer(INITIAL_ANALYSE_STATE, {
      type: 'LOAD_START',
      game,
    });
    state = analyseSelectionReducer(state, {
      type: 'LOAD_SUCCESS',
      pgn: '1. e4 e5 *',
    });
    state = analyseSelectionReducer(state, {
      type: 'LOAD_ERROR',
      error: 'Previous warning',
    });

    expect(state.selectedGame?.id).toBe('101');
    expect(state.selectedPgn).toBe('1. e4 e5 *');
    expect(state.isLoadingPgn).toBe(true);
    expect(state.pgnError).toBe('Previous warning');

    expect(shouldResetAnalyseOnAccountLoad('alice', 'bob')).toBe(true);
    expect(shouldResetAnalyseOnAccountLoad(null, 'bob')).toBe(true);
    expect(shouldResetAnalyseOnAccountLoad('Alice', 'alice')).toBe(false);

    const reset = analyseSelectionReducer(state, { type: 'RESET' });
    expect(reset).toEqual(INITIAL_ANALYSE_STATE);
    expect(reset.selectedGame).toBeNull();
    expect(reset.selectedPgn).toBeNull();
    expect(reset.isLoadingPgn).toBe(false);
    expect(reset.pgnError).toBeNull();
  });
});
