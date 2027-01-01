import { describe, expect, it } from 'vitest';
import { buildUciPositionCommand, parseGameReplay } from './replay';
import {
  computeAdvantageWhitePercent,
  convertUciPvToSan,
  formatWhiteEvalLabel,
  normalizeScoreToWhite,
  parseUciBestMoveLine,
  parseUciInfoLine,
} from './uci';

describe('UCI parsing & White-perspective normalization', () => {
  const startFen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const afterE4Fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

  it('parses cp and mate info lines and normalizes Black-to-move scores to White', () => {
    const whiteInfo = parseUciInfoLine(
      'info depth 12 seldepth 18 multipv 1 score cp 45 nodes 12345 pv e2e4 e7e5 g1f3',
      'w',
      startFen,
    );
    expect(whiteInfo).not.toBeNull();
    expect(whiteInfo?.depth).toBe(12);
    expect(whiteInfo?.multipv).toBe(1);
    expect(whiteInfo?.score).toEqual({ type: 'cp', value: 45 });
    expect(whiteInfo?.bestMoveFrom).toBe('e2');
    expect(whiteInfo?.bestMoveTo).toBe('e4');
    expect(whiteInfo?.sanMoves).toEqual(['1. e4', 'e5', '2. Nf3']);

    // Black to move: engine reports +150 (Black ahead) -> normalized to -150 from White's side
    const blackInfo = parseUciInfoLine(
      'info depth 14 multipv 2 score cp 150 pv c7c5 g1f3',
      'b',
      afterE4Fen,
    );
    expect(blackInfo?.score).toEqual({ type: 'cp', value: -150 });
    expect(blackInfo?.sanMoves).toEqual(['1... c5', '2. Nf3']);

    // Black to move: engine reports mate in 2 (Black mates White) -> -2 from White's side
    const blackMate = parseUciInfoLine(
      'info depth 10 multipv 1 score mate 2 pv d8h4',
      'b',
      afterE4Fen,
    );
    expect(blackMate?.score).toEqual({ type: 'mate', value: -2 });
  });

  it('ignores lowerbound and upperbound aspiration scores', () => {
    expect(
      parseUciInfoLine(
        'info depth 15 multipv 1 score cp 120 lowerbound nodes 5000 pv e2e4',
        'w',
        startFen,
      ),
    ).toBeNull();

    expect(
      parseUciInfoLine(
        'info depth 15 multipv 1 score mate 3 upperbound nodes 5000 pv e2e4',
        'w',
        startFen,
      ),
    ).toBeNull();
  });

  it('avoids -0 when negating 0 cp', () => {
    expect(Object.is(normalizeScoreToWhite({ type: 'cp', value: 0 }, 'b').value, 0)).toBe(
      true,
    );
  });

  it('parses bestmove lines including (none)', () => {
    expect(parseUciBestMoveLine('bestmove e2e4 ponder e7e5')).toEqual({
      bestMoveUci: 'e2e4',
    });
    expect(parseUciBestMoveLine('bestmove (none)')).toEqual({
      bestMoveUci: null,
    });
  });

  it('converts UCI PV lines cleanly to SAN', () => {
    expect(convertUciPvToSan(startFen, ['e2e4', 'e7e5', 'g1f3', 'b8c6'])).toEqual([
      '1. e4',
      'e5',
      '2. Nf3',
      'Nc6',
    ]);
  });
});

describe('Advantage bar & terminal positions', () => {
  it('shows exact terminal results for checkmate and stalemate/draw', () => {
    expect(computeAdvantageWhitePercent(null, 'white_win')).toBe(100);
    expect(formatWhiteEvalLabel(null, 'white_win')).toBe('1-0');

    expect(computeAdvantageWhitePercent(null, 'black_win')).toBe(0);
    expect(formatWhiteEvalLabel(null, 'black_win')).toBe('0-1');

    expect(computeAdvantageWhitePercent(null, 'draw')).toBe(50);
    expect(formatWhiteEvalLabel(null, 'draw')).toBe('½-½');
  });

  it('formats White-side centipawn and mate labels', () => {
    expect(formatWhiteEvalLabel({ type: 'cp', value: 142 }, null)).toBe('+1.4');
    expect(formatWhiteEvalLabel({ type: 'cp', value: -215 }, null)).toBe('-2.2');
    expect(formatWhiteEvalLabel({ type: 'cp', value: 3 }, null)).toBe('0.0');
    expect(formatWhiteEvalLabel({ type: 'mate', value: 3 }, null)).toBe('M3');
    expect(formatWhiteEvalLabel({ type: 'mate', value: -2 }, null)).toBe('-M2');
    expect(formatWhiteEvalLabel(null, null)).toBe('...');
  });

  it('detects terminal outcome on checkmate & stalemate in replay and builds startpos+moves command', () => {
    // Fool's mate (Black wins)
    const mateReplay = parseGameReplay('1. f3 e5 2. g4 Qh4# 0-1');
    const lastMatePly = mateReplay.plies[mateReplay.totalPlies]!;
    expect(lastMatePly.isGameOver).toBe(true);
    expect(lastMatePly.terminalOutcome).toBe('black_win');
    expect(lastMatePly.terminalReason).toBe('Checkmate');
    expect(buildUciPositionCommand(mateReplay, 4)).toBe(
      'position startpos moves f2f3 e7e5 g2g4 d8h4',
    );
    expect(buildUciPositionCommand(mateReplay, 0)).toBe('position startpos');

    // Shortest stalemate
    const stalemateReplay = parseGameReplay(
      '1. e3 a5 2. Qh5 Ra6 3. Qxa5 h5 4. h4 Rah6 5. Qxc7 f6 6. Qxd7+ Kf7 7. Qxb7 Qd3 8. Qxb8 Qh7 9. Qxc8 Kg6 10. Qe6 1/2-1/2',
    );
    const lastStalePly = stalemateReplay.plies[stalemateReplay.totalPlies]!;
    expect(lastStalePly.isGameOver).toBe(true);
    expect(lastStalePly.terminalOutcome).toBe('draw');
    expect(lastStalePly.terminalReason).toBe('Stalemate');
  });
});
