import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_VERSION,
  classifyMove,
  computeAllTimeEstimatedAccuracy,
  computeGameEstimatedAccuracy,
  computeMoveAccuracy,
  computeWinPercentForSide,
  derivePlayerGameSummary,
  evaluateSquareExchangeNetLoss,
  isRealMaterialSacrifice,
  type CachedGameAnalysisRecord,
  type StoredPositionEval,
} from './classification';

function makeEval(
  ply: number,
  cpWhite: number,
  opts: {
    readonly topMoves?: ReadonlyArray<{ readonly uci: string; readonly cpWhite: number }>;
    readonly timedOut?: boolean;
    readonly terminalOutcome?: 'white_win' | 'black_win' | 'draw' | null;
    readonly depth?: number;
  } = {},
): StoredPositionEval {
  const topMoves = (opts.topMoves ?? [{ uci: 'e2e4', cpWhite }]).map((m) => ({
    uci: m.uci,
    score: { type: 'cp' as const, value: m.cpWhite },
  }));

  return {
    ply,
    depth: opts.depth ?? 12,
    score: opts.terminalOutcome ? null : { type: 'cp', value: cpWhite },
    bestMoveUci: topMoves[0]?.uci ?? null,
    topMoves,
    timedOut: opts.timedOut ?? false,
    terminalOutcome: opts.terminalOutcome ?? null,
  };
}

describe('Win% & SPEC accuracy formulas', () => {
  it('scores draw/stalemate terminal positions as 50 and checkmates as 100/0 without engine score', () => {
    expect(computeWinPercentForSide(null, 'w', 'draw')).toBe(50);
    expect(computeWinPercentForSide(null, 'b', 'draw')).toBe(50);
    expect(computeWinPercentForSide(null, 'w', 'white_win')).toBe(100);
    expect(computeWinPercentForSide(null, 'b', 'white_win')).toBe(0);
    expect(computeWinPercentForSide(null, 'w', 'black_win')).toBe(0);
    expect(computeWinPercentForSide(null, 'b', 'black_win')).toBe(100);
  });

  it('computes per-move, game arithmetic-harmonic, and all-time estimated accuracies', () => {
    expect(computeMoveAccuracy(0)).toBeCloseTo(100, 1);
    expect(computeMoveAccuracy(-5)).toBeCloseTo(100, 1);
    const acc10 = computeMoveAccuracy(10);
    expect(acc10).toBeCloseTo(103.1668 * Math.exp(-0.04354 * 10) - 3.1669, 4);
    expect(computeMoveAccuracy(200)).toBe(0);

    // Game accuracy averages arithmetic and harmonic means cleanly even with a 0 accuracy blunder
    const gameAcc = computeGameEstimatedAccuracy([98, 92, 0]);
    expect(gameAcc).not.toBeNull();
    expect(gameAcc!).toBeGreaterThan(25);
    expect(gameAcc!).toBeLessThan(70);

    expect(computeAllTimeEstimatedAccuracy([])).toBeNull();
    expect(computeAllTimeEstimatedAccuracy([80, 90])).toBeCloseTo(85, 5);
  });
});

describe('classifyMove SPEC rules', () => {
  it('classifies forced move, great, best, excellent, good, inaccuracy, mistake, blunder, and ignores timedOut', () => {
    // Forced single legal move -> Best without engine check
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'h1g1',
        legalMovesBefore: 1,
        isRealSacrifice: false,
        beforePosition: undefined,
        afterPosition: undefined,
      }).classification,
    ).toBe('best');

    // Great: engine top move and 2nd best is >= 10 Win% points worse
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'd2d4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: makeEval(0, 150, {
          topMoves: [
            { uci: 'd2d4', cpWhite: 150 }, // ~63.4%
            { uci: 'e2e4', cpWhite: 0 }, // 50.0% -> gap 13.4 >= 10
          ],
        }),
        afterPosition: makeEval(1, 150),
      }).classification,
    ).toBe('great');

    // Best: engine top move and 2nd best is < 10 Win% worse
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'd2d4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: makeEval(0, 40, {
          topMoves: [
            { uci: 'd2d4', cpWhite: 40 },
            { uci: 'e2e4', cpWhite: 20 },
          ],
        }),
        afterPosition: makeEval(1, 40),
      }).classification,
    ).toBe('best');

    // Threshold bands (non-top move): Drop <=2 Excellent, <=5 Good, <=10 Inaccuracy, <=20 Mistake, >20 Blunder
    const baseBefore = makeEval(0, 0, {
      topMoves: [{ uci: 'e2e4', cpWhite: 0 }], // 50.0%
    });

    // Drop ~ 1.8 -> Excellent
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'd2d4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, -20), // ~48.16% -> drop 1.84
      }).classification,
    ).toBe('excellent');

    // Drop ~ 3.7 -> Good
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'c2c4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, -40), // ~46.32% -> drop 3.68
      }).classification,
    ).toBe('good');

    // Drop ~ 7.3 -> Inaccuracy
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'a2a3',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, -80), // ~42.68% -> drop 7.32
      }).classification,
    ).toBe('inaccuracy');

    // Drop ~ 15.6 -> Mistake
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'g2g4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, -180), // ~34.05% -> drop 15.95
      }).classification,
    ).toBe('mistake');

    // Drop > 20 -> Blunder
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'f2f3',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, -300), // ~24.8% -> drop 25.2
      }).classification,
    ).toBe('blunder');

    // Timed-out search -> no label saved
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'd2d4',
        legalMovesBefore: 20,
        isRealSacrifice: false,
        beforePosition: baseBefore,
        afterPosition: makeEval(1, 0, { timedOut: true }),
      }).classification,
    ).toBeNull();
  });

  it('requires Drop <= 2, Win% before < 90, Win% after >= 45, and real sacrifice for Brilliant', () => {
    // Rejected if Win% before >= 90 (cp 650 ~ 91.6%)
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'g5f7',
        legalMovesBefore: 20,
        isRealSacrifice: true,
        beforePosition: makeEval(0, 650, { topMoves: [{ uci: 'g5f7', cpWhite: 650 }] }),
        afterPosition: makeEval(1, 650),
      }).classification,
    ).toBe('best');

    // Rejected if Win% after < 45 (cp -80 ~ 42.7%)
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'g5f7',
        legalMovesBefore: 20,
        isRealSacrifice: true,
        beforePosition: makeEval(0, -70, { topMoves: [{ uci: 'e2e4', cpWhite: -70 }] }),
        afterPosition: makeEval(1, -80),
      }).classification,
    ).toBe('excellent');

    // Accepted Brilliant
    expect(
      classifyMove({
        mover: 'w',
        playedUci: 'g5f7',
        legalMovesBefore: 20,
        isRealSacrifice: true,
        beforePosition: makeEval(0, 80, { topMoves: [{ uci: 'g5f7', cpWhite: 80 }] }),
        afterPosition: makeEval(1, 90),
      }).classification,
    ).toBe('brilliant');
  });
});

describe('Brilliant real-sacrifice detection & full capture sequence (SEE)', () => {
  it('detects a newly offered real minor/queen sacrifice', () => {
    // White Queen on h5 captures defended pawn on h7 while King on g8 can capture Q (loss = 8 >= 3)
    const before = 'rnbq1rk1/pppp1ppp/8/7Q/2B5/8/PPPPPPPP/RNB1K1NR w KQ - 0 1';
    const chess = new Chess(before);
    const move = chess.move('Qxh7+');
    const after = chess.fen();

    expect(
      isRealMaterialSacrifice(before, { from: move.from, to: move.to }, after, 'w'),
    ).toBe(true);
  });

  it('rejects an already-hanging piece when the move does not newly offer material', () => {
    // White Knight on c3 is ALREADY undefended and attacked by Black Bishop on b4; White ignores it with a2-a3
    const before = 'rnbqk1nr/pppp1ppp/8/8/1b6/2N5/PPPPPPPP/R1BQKBNR w KQkq - 0 1';
    const chess = new Chess(before);
    const move = chess.move('a3');
    const after = chess.fen();

    expect(
      isRealMaterialSacrifice(before, { from: move.from, to: move.to }, after, 'w'),
    ).toBe(false);
  });

  it('rejects moving onto a defended square where recapturing nets less than a minor piece', () => {
    // White moves Knight f3->e5 defended by Pawn d4 against Black Knight on c6 (NxN dxN -> net loss 0)
    const before = 'r1bqkbnr/pppppppp/2n5/8/3P4/5N2/PPP1PPPP/RNBQKB1R w KQkq - 0 1';
    const chess = new Chess(before);
    const move = chess.move('Ne5');
    const after = chess.fen();

    expect(evaluateSquareExchangeNetLoss(after, 'e5', 'w')).toBe(0);
    expect(
      isRealMaterialSacrifice(before, { from: move.from, to: move.to }, after, 'w'),
    ).toBe(false);
  });

  it('evaluates the whole multi-recapture exchange accurately (rejects net < 3, accepts net >= 3)', () => {
    // Case A: Net loss < 3 after 4-ply exchange: White N(3)xd5(P=1), Black Nxd5(-2), White Bxd5(+1), Black Qxd5(-2) -> net loss 2 < 3
    const fenMinor = '3qk3/8/5n2/3p4/8/2N2B2/8/4K3 w - - 0 1';
    const c1 = new Chess(fenMinor);
    const m1 = c1.move('Nxd5');
    expect(
      isRealMaterialSacrifice(fenMinor, { from: m1.from, to: m1.to }, c1.fen(), 'w'),
    ).toBe(false);

    // Case B: Net loss >= 3 after 4-ply exchange: White R(5)xd5(P=1), Black Nxd5(-4), White Bxd5(-1), Black Qxd5(-4) -> net loss 4 >= 3
    // Baseline material balance on fenRook is R(5)+B(3) - (Q(9)+N(3)+P(1)) = -5
    const fenRook = '3qk3/8/5n2/3p4/8/3R1B2/8/4K3 w - - 0 1';
    const c2 = new Chess(fenRook);
    const m2 = c2.move('Rxd5');
    expect(evaluateSquareExchangeNetLoss(c2.fen(), 'd5', 'w', -5)).toBe(4);
    expect(
      isRealMaterialSacrifice(fenRook, { from: m2.from, to: m2.to }, c2.fen(), 'w'),
    ).toBe(true);
  });
});

describe('Color-independent CachedGameAnalysisRecord & per-player summaries', () => {
  it('computes separate move counts and accuracy for White and Black from one shared game record', () => {
    const shared: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/shared-1',
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 2,
      positions: {
        0: makeEval(0, 20, { topMoves: [{ uci: 'e2e4', cpWhite: 20 }] }),
        1: makeEval(1, 20, { topMoves: [{ uci: 'e7e5', cpWhite: 20 }] }), // White played Best
        2: makeEval(2, 320), // Black blundered (-300cp -> drop > 20)
      },
      pliesMeta: {
        1: {
          ply: 1,
          mover: 'w',
          uci: 'e2e4',
          san: 'e4',
          legalMovesBefore: 20,
          isRealSacrifice: false,
        },
        2: {
          ply: 2,
          mover: 'b',
          uci: 'a7a6',
          san: 'a6',
          legalMovesBefore: 20,
          isRealSacrifice: false,
        },
      },
      activeElapsedMs: 1200,
      isComplete: true,
      completedAt: 1790000000000,
      updatedAt: 1790000000000,
    };

    const whiteSummary = derivePlayerGameSummary(shared, 'white');
    const blackSummary = derivePlayerGameSummary(shared, 'black');

    expect(whiteSummary.moveCounts.best).toBe(1);
    expect(whiteSummary.moveCounts.blunder).toBe(0);
    expect(whiteSummary.estimatedAccuracy).toBeCloseTo(100, 1);

    expect(blackSummary.moveCounts.best).toBe(0);
    expect(blackSummary.moveCounts.blunder).toBe(1);
    expect(blackSummary.firstMovePlyByType.blunder).toBe(2);
    expect(blackSummary.estimatedAccuracy!).toBeLessThan(35);
  });

  it('still detects already-hanging pieces when the mover is in check before the move', () => {
    // White King e1 is IN CHECK from Black Qh4+; White Nc3 is ALREADY undefended and attacked by Black Bb4.
    // Escaping check with Ke2 leaves Nc3 hanging, but Nc3 was already hanging before the move.
    const checkFen = 'rnb1k1nr/pppp1ppp/8/8/1b5q/2N2P2/P1PP2PP/R1BQKBNR w KQkq - 0 1';
    const c1 = new Chess(checkFen);
    const escapeMove = c1.move('Ke2');
    expect(
      isRealMaterialSacrifice(
        checkFen,
        { from: escapeMove.from, to: escapeMove.to },
        c1.fen(),
        'w',
      ),
    ).toBe(false);
  });

  it('labels Book moves cleanly, enforces drop <= 5, breaks chain on bad moves, and excludes Book from accuracy & other counts', () => {
    const shared: CachedGameAnalysisRecord = {
      url: 'https://www.chess.com/game/live/book-test',
      analysisVersion: ANALYSIS_VERSION,
      depth: 12,
      totalPlies: 4,
      isStandardStart: true,
      positions: {
        0: makeEval(0, 20, { topMoves: [{ uci: 'e2e4', cpWhite: 20 }] }), // Win% ~ 51.8%
        1: makeEval(1, 20, { topMoves: [{ uci: 'e7e5', cpWhite: 20 }] }), // White played Best & Book (drop 0 <= 5)
        2: makeEval(2, 20, { topMoves: [{ uci: 'g1f3', cpWhite: 20 }] }), // Black played Best & Book (drop 0 <= 5)
        3: makeEval(3, -180, { topMoves: [{ uci: 'b8c6', cpWhite: -180 }] }), // White blundered drop ~ 18.8 > 5 even though isBookPosition=true!
        4: makeEval(4, -180), // Black played top move b8c6, but earlier move wasn't Book!
      },
      pliesMeta: {
        1: {
          ply: 1,
          mover: 'w',
          uci: 'e2e4',
          san: 'e4',
          legalMovesBefore: 20,
          isRealSacrifice: false,
          isBookPosition: true,
        },
        2: {
          ply: 2,
          mover: 'b',
          uci: 'e7e5',
          san: 'e5',
          legalMovesBefore: 20,
          isRealSacrifice: false,
          isBookPosition: true,
        },
        3: {
          ply: 3,
          mover: 'w',
          uci: 'd1h5',
          san: 'Qh5',
          legalMovesBefore: 29,
          isRealSacrifice: false,
          isBookPosition: true, // in dataset, BUT drop > 5 -> must NOT hide bad move!
        },
        4: {
          ply: 4,
          mover: 'b',
          uci: 'b8c6',
          san: 'Nc6',
          legalMovesBefore: 20,
          isRealSacrifice: false,
          isBookPosition: true, // earlier ply 3 wasn't Book -> ply 4 cannot be Book!
        },
      },
      activeElapsedMs: 800,
      isComplete: true,
      completedAt: 1790000000000,
      updatedAt: 1790000000000,
    };

    const whiteSummary = derivePlayerGameSummary(shared, 'white');
    // Ply 1 was Book (takes priority over Best & excluded from Best count and accuracy!)
    expect(whiteSummary.plies[0]?.classification).toBe('book');
    expect(whiteSummary.plies[0]?.moveAccuracy).toBeNull();
    expect(whiteSummary.moveCounts.book).toBe(1);
    expect(whiteSummary.moveCounts.best).toBe(0);
    // Ply 3 was in named book position but drop > 5 -> classified normally as Mistake, counted in accuracy
    expect(whiteSummary.plies[2]?.classification).toBe('mistake');
    expect(whiteSummary.moveCounts.mistake).toBe(1);
    expect(whiteSummary.estimatedAccuracy).not.toBeNull();
    expect(whiteSummary.estimatedAccuracy!).toBeLessThan(70);

    // Black: Ply 2 was Book, Ply 4 lost Book status because Ply 3 broke the Book chain
    const blackSummary = derivePlayerGameSummary(shared, 'black');
    expect(blackSummary.plies[1]?.classification).toBe('book');
    expect(blackSummary.plies[3]?.classification).not.toBe('book');
    expect(blackSummary.moveCounts.book).toBe(1);
    expect(blackSummary.moveCounts.best).toBe(1);
    expect(blackSummary.estimatedAccuracy).toBeCloseTo(100, 1);
  });
});
