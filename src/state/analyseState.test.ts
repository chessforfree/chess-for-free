import { describe, expect, it } from 'vitest';
import type { ChessGameSummary } from '../chess/games';
import type { EngineAnalysis } from '../chess/uci';
import {
  INITIAL_ANALYSE_STATE,
  INITIAL_ENGINE_DISPLAY_STATE,
  analyseSelectionReducer,
  engineDisplayReducer,
  resolveVisibleAnalysis,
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

function makeSampleAnalysis(): EngineAnalysis {
  return {
    depth: 14,
    lines: [
      {
        multipv: 1,
        depth: 14,
        score: { type: 'cp', value: 45 },
        uciMoves: ['e2e4', 'e7e5'],
        sanMoves: ['1. e4', 'e5'],
        bestMoveUci: 'e2e4',
        bestMoveFrom: 'e2',
        bestMoveTo: 'e4',
      },
    ],
    bestMoveUci: 'e2e4',
    bestMoveFrom: 'e2',
    bestMoveTo: 'e4',
    isFinal: true,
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

describe('engineDisplayReducer & autoplay visibility', () => {
  it('clears prior score, arrow, and lines when autoplay starts so no stale analysis renders for new positions', () => {
    const sample = makeSampleAnalysis();

    let state = engineDisplayReducer(INITIAL_ENGINE_DISPLAY_STATE, {
      type: 'SEARCH_COMPLETE',
      analysis: sample,
    });
    expect(state.analysis).toEqual(sample);
    expect(
      resolveVisibleAnalysis({
        analysis: state.analysis,
        isPlaying: false,
        isGameOver: false,
      }),
    ).toEqual(sample);

    // Even before the effect dispatches AUTOPLAY_ACTIVE, visible analysis is suppressed on frame 0
    expect(
      resolveVisibleAnalysis({
        analysis: state.analysis,
        isPlaying: true,
        isGameOver: false,
      }),
    ).toBeNull();

    // Autoplay effect clears stored analysis, isAnalyzing, and errors
    state = engineDisplayReducer(state, { type: 'AUTOPLAY_ACTIVE' });
    expect(state.analysis).toBeNull();
    expect(state.isAnalyzing).toBe(false);
    expect(state.engineError).toBeNull();

    // Once autoplay pauses on a new position, old analysis remains cleared until new search updates
    expect(
      resolveVisibleAnalysis({
        analysis: state.analysis,
        isPlaying: false,
        isGameOver: false,
      }),
    ).toBeNull();
  });
});
