import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { StoredPositionEval } from './classification';
import { explainMove, isExplainableClassification } from './explain';

function posEval(
  ply: number,
  topMoves: StoredPositionEval['topMoves'],
  score = topMoves[0]?.score ?? null,
): StoredPositionEval {
  return {
    ply,
    depth: 12,
    score,
    bestMoveUci: topMoves[0]?.uci ?? null,
    topMoves,
    timedOut: false,
    terminalOutcome: null,
  };
}

describe('Fact-based Explain (confirming tactics via depth-12 engine lines)', () => {
  it('supports only Brilliant, Great, Mistake, Blunder, and Best', () => {
    expect(isExplainableClassification('brilliant')).toBe(true);
    expect(isExplainableClassification('great')).toBe(true);
    expect(isExplainableClassification('best')).toBe(true);
    expect(isExplainableClassification('mistake')).toBe(true);
    expect(isExplainableClassification('blunder')).toBe(true);
    expect(isExplainableClassification('book')).toBe(false);
    expect(isExplainableClassification('good')).toBe(false);
    expect(isExplainableClassification('inaccuracy')).toBe(false);
  });

  it('says exactly how much worse the second-best move was for Great moves', () => {
    const beforeFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const chess = new Chess(beforeFen);
    chess.move('Nf3');
    const afterFen = chess.fen();

    const beforePos = posEval(1, [
      { uci: 'g1f3', score: { type: 'cp', value: 250 }, pvUcis: ['g1f3', 'b8c6'] },
      { uci: 'd2d3', score: { type: 'cp', value: 0 }, pvUcis: ['d2d3'] },
    ]);
    const afterPos = posEval(2, [
      { uci: 'b8c6', score: { type: 'cp', value: 250 }, pvUcis: ['b8c6'] },
    ]);

    const exp = explainMove({
      classification: 'great',
      beforeFen,
      afterFen,
      playedUci: 'g1f3',
      playedSan: 'Nf3',
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPos,
    });

    const text = exp.details.join(' ');
    expect(text).toContain('second-best option');
    expect(text).toContain('d3');
    expect(text).toMatch(/Win% points worse/);
    expect(exp.evalChange).toContain('+2.5');
  });

  it('claims a hanging piece or fork ONLY when confirmed by the engine PV line', () => {
    // Black leaves queen hanging on h4, White plays Nf3 and loses? Wait:
    // Setup: White plays 1. Ke2? or leaves d4 knight undefended where Black's PV captures d4 vs PV does NOT capture d4.
    const beforeFen = '4k3/8/8/3q4/3N4/8/4P3/4K3 w - - 0 1';
    const chess = new Chess(beforeFen);
    const mv = chess.move({ from: 'e2', to: 'e4' }); // leaves Nd4 undefended vs Qd5
    const afterFen = chess.fen();

    const beforePos = posEval(1, [
      { uci: 'd4f3', score: { type: 'cp', value: 10 }, pvUcis: ['d4f3'] },
    ]);

    // Case A: Engine PV confirms Black captures Nd4 with Qxd4
    const afterPosConfirmed = posEval(2, [
      { uci: 'd5d4', score: { type: 'cp', value: -450 }, pvUcis: ['d5d4', 'e1e2'] },
    ]);
    const expConfirmed = explainMove({
      classification: 'blunder',
      beforeFen,
      afterFen,
      playedUci: `${mv.from}${mv.to}`,
      playedSan: mv.san,
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPosConfirmed,
    });
    expect(expConfirmed.details.join(' ')).toContain('Leaves the knight on d4 hanging');

    // Case B: Engine PV plays something else (e.g. e8d7), MUST NOT invent a "Leaves knight hanging" claim!
    const afterPosNotConfirmed = posEval(2, [
      { uci: 'e8d7', score: { type: 'cp', value: -300 }, pvUcis: ['e8d7', 'e4d5'] },
    ]);
    const expUnconfirmed = explainMove({
      classification: 'blunder',
      beforeFen,
      afterFen,
      playedUci: `${mv.from}${mv.to}`,
      playedSan: mv.san,
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPosNotConfirmed,
    });
    expect(expUnconfirmed.details.join(' ')).not.toContain('hanging');
    expect(expUnconfirmed.details.join(' ')).toContain('Better was');
  });

  it('claims a fork only when confirmed by PV capture, and falls back cleanly when no motif matches', () => {
    // White knight jumps to c7 forking king e8 and rook a8; PV captures Ra8
    const beforeFen = 'r3k3/8/8/1N6/8/8/8/4K3 w q - 0 1';
    const chess = new Chess(beforeFen);
    const mv = chess.move({ from: 'b5', to: 'c7' });
    const afterFen = chess.fen();

    const beforePos = posEval(1, [
      {
        uci: 'b5c7',
        score: { type: 'cp', value: 520 },
        pvUcis: ['b5c7', 'e8d8', 'c7a8'],
      },
    ]);
    const afterPosForkConfirmed = posEval(2, [
      { uci: 'e8d8', score: { type: 'cp', value: 520 }, pvUcis: ['e8d8', 'c7a8'] },
    ]);
    const forkExp = explainMove({
      classification: 'best',
      beforeFen,
      afterFen,
      playedUci: `${mv.from}${mv.to}`,
      playedSan: mv.san,
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPosForkConfirmed,
    });
    expect(forkExp.details.join(' ')).toContain('forks');
    expect(forkExp.details.join(' ')).toContain('a8');

    // If PV did not win a forked target (e.g. e8e7 e1e2), no fake fork claim; falls back to line + eval shift!
    const afterPosNoForkCapture = posEval(2, [
      { uci: 'e8d8', score: { type: 'cp', value: 10 }, pvUcis: ['e8d8', 'e1e2'] },
    ]);
    const fallbackExp = explainMove({
      classification: 'best',
      beforeFen,
      afterFen,
      playedUci: `${mv.from}${mv.to}`,
      playedSan: mv.san,
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPosNoForkCapture,
    });
    expect(fallbackExp.details.join(' ')).not.toContain('forks');
    expect(fallbackExp.details.join(' ')).toContain('Engine prefers');
    expect(fallbackExp.evalChange).toBeTruthy();
  });

  it('reports missed mate accurately', () => {
    const beforeFen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
    const chess = new Chess(beforeFen);
    const mv = chess.move('Kf1');
    const afterFen = chess.fen();

    const beforePos = posEval(1, [
      { uci: 'e1e8', score: { type: 'mate', value: 1 }, pvUcis: ['e1e8'] },
    ]);
    const afterPos = posEval(2, [
      { uci: 'g7g6', score: { type: 'cp', value: 20 }, pvUcis: ['g7g6'] },
    ]);

    const exp = explainMove({
      classification: 'blunder',
      beforeFen,
      afterFen,
      playedUci: `${mv.from}${mv.to}`,
      playedSan: mv.san,
      mover: 'w',
      beforePosition: beforePos,
      afterPosition: afterPos,
    });
    expect(exp.details.join(' ')).toContain('Missed forced mate in 1');
  });
});
