import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { StoredPositionEval } from './classification';
import { parseGameReplay } from './replay';
import type { EngineAnalysis } from './uci';
import {
  applyWhatIfMove,
  attachWhatIfDepth12Evals,
  buildWhatIfUciPositionCommand,
  createWhatIfBranch,
  getActiveWhatIfPly,
  getLegalMoveTargets,
  needsPromotionChoice,
  toStoredPositionEvalAtDepth12,
  undoWhatIfStep,
} from './whatIf';

function cpEval12(ply: number, cp: number, bestMoveUci = 'e7e5'): StoredPositionEval {
  return {
    ply,
    depth: 12,
    score: { type: 'cp', value: cp },
    bestMoveUci,
    topMoves: [{ uci: bestMoveUci, score: { type: 'cp', value: cp } }],
    timedOut: false,
    terminalOutcome: null,
  };
}

describe('What-if pure state, promotion, undo, and depth-12 lock', () => {
  it('computes legal move targets, supports promotion, and builds UCI history across anchor', () => {
    const promoPgn =
      '[FEN "4k3/P7/8/8/8/8/8/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. Kd2 Kd7 *';
    const replay = parseGameReplay(promoPgn);
    const anchor = replay.plies[2]!;

    const targets = getLegalMoveTargets(anchor.fen, 'a7');
    expect(targets.get('a8')).toEqual({
      to: 'a8',
      isCapture: false,
      isPromotion: true,
    });
    expect(needsPromotionChoice(anchor.fen, 'a7', 'a8')).toBe(true);
    expect(needsPromotionChoice(anchor.fen, 'd2', 'd3')).toBe(false);

    const branch0 = createWhatIfBranch(anchor, false, cpEval12(2, 500, 'a7a8q'));
    const afterPromo = applyWhatIfMove({
      branch: branch0,
      from: 'a7',
      to: 'a8',
      promotion: 'q',
      isEngineReply: false,
      openingsBook: null,
      replayIsStandardStart: false,
    });
    expect(afterPromo).not.toBeNull();
    const activePly = getActiveWhatIfPly(afterPromo!);
    expect(activePly.san).toBe('a8=Q');
    expect(activePly.promotion).toBe('q');
    expect(activePly.soundEffect).toBe('promotion');
    const promotedPiece = activePly.pieces.find((p) => p.square === 'a8');
    expect(promotedPiece?.type).toBe('q');

    const cmd = buildWhatIfUciPositionCommand(replay, afterPromo!);
    expect(cmd).toBe(
      'position fen 4k3/P7/8/8/8/8/8/4K3 w - - 0 1 moves e1d2 e8d7 a7a8q',
    );
  });

  it('supports undo with Engine reply on/off and restores exact anchor position', () => {
    const replay = parseGameReplay('1. e4 e5 2. Nf3 *');
    const anchor = replay.plies[2]!; // after 1... e5, White to move
    let branch = createWhatIfBranch(anchor, false, cpEval12(2, 30, 'g1f3'));

    // User plays 2. Bc4, engine replies 2... Nc6
    branch = applyWhatIfMove({
      branch,
      from: 'f1',
      to: 'c4',
      isEngineReply: false,
      openingsBook: null,
      replayIsStandardStart: true,
    })!;
    branch = applyWhatIfMove({
      branch,
      from: 'b8',
      to: 'c6',
      isEngineReply: true,
      openingsBook: null,
      replayIsStandardStart: true,
    })!;
    expect(branch.moves).toHaveLength(2);

    // With engine reply ON, Undo pops engine reply + user move returning to anchor (null -> exit What-if)
    const afterPairUndo = undoWhatIfStep(branch, true);
    expect(afterPairUndo).toBeNull();

    // With engine reply OFF (moving both sides manually), Undo steps back 1 ply at a time
    const manualStepBack = undoWhatIfStep(branch, false);
    expect(manualStepBack).not.toBeNull();
    expect(manualStepBack!.moves).toHaveLength(1);
    expect(getActiveWhatIfPly(manualStepBack!).fen).toBe(branch.moves[0]!.ply.fen);

    const exitToAnchor = undoWhatIfStep(manualStepBack!, false);
    expect(exitToAnchor).toBeNull();
    expect(anchor.fen).toBe(
      new Chess('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2').fen(),
    );
  });

  it('locks What-if badges to depth 12 and never flips them from deeper live searches', () => {
    const replay = parseGameReplay('1. e4 e5 *');
    const anchor = replay.plies[1]!; // after 1. e4
    const before12 = cpEval12(1, 20, 'e7e5');
    let branch = createWhatIfBranch(anchor, false, before12);

    // User plays dubious 1... f6?
    branch = applyWhatIfMove({
      branch,
      from: 'f7',
      to: 'f6',
      isEngineReply: false,
      openingsBook: null,
      replayIsStandardStart: true,
    })!;

    // Depth-18 deeper live update MUST be rejected by toStoredPositionEvalAtDepth12
    const deep18Analysis: EngineAnalysis = {
      depth: 18,
      lines: [
        {
          multipv: 1,
          depth: 18,
          score: { type: 'cp', value: 220 },
          uciMoves: ['d2d4'],
          sanMoves: ['2. d4'],
          bestMoveUci: 'd2d4',
          bestMoveFrom: 'd2',
          bestMoveTo: 'd4',
        },
      ],
      bestMoveUci: 'd2d4',
      bestMoveFrom: 'd2',
      bestMoveTo: 'd4',
      isFinal: true,
    };
    expect(toStoredPositionEvalAtDepth12(2, deep18Analysis, null)).toBeNull();

    // Depth-12 snapshot classifies the move (Blunder/Mistake)
    const depth12Analysis: EngineAnalysis = {
      depth: 12,
      lines: [
        {
          multipv: 1,
          depth: 12,
          score: { type: 'cp', value: 180 },
          uciMoves: ['d2d4'],
          sanMoves: ['2. d4'],
          bestMoveUci: 'd2d4',
          bestMoveFrom: 'd2',
          bestMoveTo: 'd4',
        },
      ],
      bestMoveUci: 'd2d4',
      bestMoveFrom: 'd2',
      bestMoveTo: 'd4',
      isFinal: false,
    };
    const after12 = toStoredPositionEvalAtDepth12(2, depth12Analysis, null);
    expect(after12).not.toBeNull();
    branch = attachWhatIfDepth12Evals(branch, 0, {
      evalBefore12: before12,
      evalAfter12: after12,
    });
    const firstClass = branch.moves[0]!.classification;
    expect(firstClass).toBe('mistake');

    // Even if someone later passes another eval that would have flipped it to 'best', lock holds!
    const fakeFlip = cpEval12(2, -100, 'd2d4');
    const afterAttemptedFlip = attachWhatIfDepth12Evals(branch, 0, {
      evalBefore12: before12,
      evalAfter12: fakeFlip,
    });
    expect(afterAttemptedFlip.moves[0]!.classification).toBe(firstClass);
  });
});
