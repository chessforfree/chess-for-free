import { describe, expect, it } from 'vitest';
import { clampPly, parseGameReplay, squareToCoords, type ReplayPly } from './replay';

function pieceAt(ply: ReplayPly, square: string) {
  return ply.pieces.find((p) => p.square === square);
}

describe('parseGameReplay — castling, en passant, promotion', () => {
  it('replays kingside and queenside castling with stable king and rook IDs', () => {
    const pgn = [
      '[Event "Test Castling"]',
      '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O d6 5. d3 Bg4 6. Nc3 Qd7 7. Be3 O-O-O 1/2-1/2',
    ].join('\n');

    const replay = parseGameReplay(pgn);
    expect(replay.error).toBeNull();
    expect(replay.totalPlies).toBe(14);

    // Ply 7: 4. O-O (White kingside castle)
    const beforeWhiteCastle = replay.plies[6]!;
    const afterWhiteCastle = replay.plies[7]!;
    const wKingBefore = pieceAt(beforeWhiteCastle, 'e1')!;
    const wRookBefore = pieceAt(beforeWhiteCastle, 'h1')!;

    expect(afterWhiteCastle.san).toBe('O-O');
    expect(afterWhiteCastle.isCastle).toBe('kingside');
    expect(afterWhiteCastle.soundEffect).toBe('castle');
    expect(pieceAt(afterWhiteCastle, 'g1')?.id).toBe(wKingBefore.id);
    expect(pieceAt(afterWhiteCastle, 'f1')?.id).toBe(wRookBefore.id);
    expect(pieceAt(afterWhiteCastle, 'e1')).toBeUndefined();
    expect(pieceAt(afterWhiteCastle, 'h1')).toBeUndefined();

    // Stepping back to ply 6 restores both king and rook
    expect(pieceAt(beforeWhiteCastle, 'e1')?.type).toBe('k');
    expect(pieceAt(beforeWhiteCastle, 'h1')?.type).toBe('r');

    // Ply 14: 7... O-O-O (Black queenside castle)
    const beforeBlackCastle = replay.plies[13]!;
    const afterBlackCastle = replay.plies[14]!;
    const bKingBefore = pieceAt(beforeBlackCastle, 'e8')!;
    const bRookBefore = pieceAt(beforeBlackCastle, 'a8')!;

    expect(afterBlackCastle.san).toBe('O-O-O');
    expect(afterBlackCastle.isCastle).toBe('queenside');
    expect(pieceAt(afterBlackCastle, 'c8')?.id).toBe(bKingBefore.id);
    expect(pieceAt(afterBlackCastle, 'd8')?.id).toBe(bRookBefore.id);
    expect(pieceAt(afterBlackCastle, 'e8')).toBeUndefined();
    expect(pieceAt(afterBlackCastle, 'a8')).toBeUndefined();
  });

  it('replays en passant capture and restores captured pawn on backward step', () => {
    const pgn = '1. e4 a6 2. e5 d5 3. exd6 *';
    const replay = parseGameReplay(pgn);
    expect(replay.error).toBeNull();
    expect(replay.totalPlies).toBe(5);

    const beforeEp = replay.plies[4]!;
    const afterEp = replay.plies[5]!;

    expect(pieceAt(beforeEp, 'e5')?.type).toBe('p');
    expect(pieceAt(beforeEp, 'd5')?.type).toBe('p');
    expect(beforeEp.pieces).toHaveLength(32);

    expect(afterEp.san).toBe('exd6');
    expect(afterEp.isEnPassant).toBe(true);
    expect(afterEp.isCapture).toBe(true);
    expect(afterEp.soundEffect).toBe('capture');
    expect(pieceAt(afterEp, 'd6')?.color).toBe('w');
    expect(pieceAt(afterEp, 'd6')?.type).toBe('p');
    expect(pieceAt(afterEp, 'd5')).toBeUndefined();
    expect(pieceAt(afterEp, 'e5')).toBeUndefined();
    expect(afterEp.pieces).toHaveLength(31);
  });

  it('replays queen promotion, underpromotion, and capture-promotion', () => {
    const pgn = [
      '[SetUp "1"]',
      '[FEN "3r4/4P3/8/8/8/5K2/p7/7k w - - 0 1"]',
      '1. exd8=Q a1=N 2. Qh4+ Kg1 3. Qg3+ Kh1 4. Qg2# 1-0',
    ].join('\n');

    const replay = parseGameReplay(pgn);
    expect(replay.error).toBeNull();
    expect(replay.totalPlies).toBe(7);

    // Ply 1: exd8=Q (capture promotion)
    const ply1 = replay.plies[1]!;
    expect(ply1.san).toBe('exd8=Q');
    expect(ply1.promotion).toBe('q');
    expect(ply1.isCapture).toBe(true);
    expect(ply1.soundEffect).toBe('promotion');
    expect(pieceAt(ply1, 'd8')?.type).toBe('q');
    expect(pieceAt(ply1, 'd8')?.color).toBe('w');

    // Ply 2: a1=N (underpromotion to knight)
    const ply2 = replay.plies[2]!;
    expect(ply2.san).toBe('a1=N');
    expect(ply2.promotion).toBe('n');
    expect(ply2.soundEffect).toBe('promotion');
    expect(pieceAt(ply2, 'a1')?.type).toBe('n');
    expect(pieceAt(ply2, 'a1')?.color).toBe('b');

    // Ply 3: Qh4+ (check)
    const ply3 = replay.plies[3]!;
    expect(ply3.isCheck).toBe(true);
    expect(ply3.soundEffect).toBe('check');

    // Ply 7: Qg2# (checkmate gameEnd)
    const ply7 = replay.plies[7]!;
    expect(ply7.isCheckmate).toBe(true);
    expect(ply7.soundEffect).toBe('gameEnd');

    // Backward to ply 0 restores original pawn on e7 and rook on d8
    const ply0 = replay.plies[0]!;
    expect(pieceAt(ply0, 'e7')?.type).toBe('p');
    expect(pieceAt(ply0, 'd8')?.type).toBe('r');
  });

  it('parses Chess.com clock comments inside PGN', () => {
    const pgn = '1. e4 {[%clk 0:02:59.9]} 1... c5 {[%clk 0:02:59.8]} 2. Nf3 {[%clk 0:02:58.1]} *';
    const replay = parseGameReplay(pgn);
    expect(replay.error).toBeNull();
    expect(replay.totalPlies).toBe(3);
    expect(replay.plies[3]?.san).toBe('Nf3');
  });

  it('clamps ply bounds cleanly and maps board coordinates for flipped orientation', () => {
    expect(clampPly(-5, 10)).toBe(0);
    expect(clampPly(99, 10)).toBe(10);
    expect(clampPly(4, 10)).toBe(4);

    expect(squareToCoords('a1', false)).toEqual({ col: 0, row: 7 });
    expect(squareToCoords('h8', false)).toEqual({ col: 7, row: 0 });
    expect(squareToCoords('a1', true)).toEqual({ col: 7, row: 0 });
    expect(squareToCoords('h8', true)).toEqual({ col: 0, row: 7 });
  });
});
