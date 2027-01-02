import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { MoveClassification } from './classification';
import {
  COMMENTARY_LINES,
  extractMoveCommentaryFacts,
  pickCommentaryLine,
  pickKnightMascotSummaryLine,
} from './commentary';

const ALL_MOVE_TYPES: readonly MoveClassification[] = [
  'book',
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'inaccuracy',
  'mistake',
  'blunder',
];

describe('Fact-aware funny commentary bank', () => {
  it('provides at least 20 distinct, concise, family-friendly lines for every move type including Book', () => {
    for (const type of ALL_MOVE_TYPES) {
      const lines = COMMENTARY_LINES[type];
      expect(lines.length).toBeGreaterThanOrEqual(20);
      const unique = new Set(lines.map((l) => l.trim()));
      expect(unique.size).toBe(lines.length);
      for (const line of lines) {
        expect(line.trim().length).toBeGreaterThan(8);
        expect(line.trim().length).toBeLessThanOrEqual(85);
        expect(line.trim()).not.toMatch(
          /^(book|brilliant|great|best|excellent|good|inaccuracy|mistake|blunder)\b/i,
        );
      }
    }
  });

  it('never repeats any line within the same game for 20 consecutive moves of a type', () => {
    for (const type of ALL_MOVE_TYPES) {
      const usedInGame = new Set<string>();
      const seen: string[] = [];
      for (let i = 0; i < 20; i += 1) {
        // Constant randomFn tests deduplication rigorously
        const line = pickCommentaryLine(type, usedInGame, undefined, () => 0);
        expect(seen).not.toContain(line);
        seen.push(line);
      }
    }
  });

  it('reacts to real move facts (castle, hanging queen, knight blunder) without repeating', () => {
    const used = new Set<string>();

    const castleLine = pickCommentaryLine('best', used, { isCastle: 'kingside' }, () => 0);
    expect(castleLine.toLowerCase()).toContain('castl');

    const hangingQueen = pickCommentaryLine(
      'blunder',
      used,
      { hangingPiece: 'q', piece: 'q' },
      () => 0,
    );
    expect(hangingQueen.toLowerCase()).toContain('queen');

    // Verify extraction detects real hanging queen after blunder
    const beforeHangingFen = '3rk3/8/8/8/8/8/8/3QK3 w - - 0 1';
    const c2 = new Chess(beforeHangingFen);
    const mv2 = c2.move({ from: 'd1', to: 'd4' });
    const facts = extractMoveCommentaryFacts({
      beforeFen: beforeHangingFen,
      afterFen: c2.fen(),
      from: mv2.from,
      to: mv2.to,
      mover: 'w',
      classification: 'blunder',
      isCheck: false,
      isCheckmate: false,
      isCastle: false,
      isEnPassant: false,
      promotion: null,
      isCapture: false,
    });
    expect(facts.piece).toBe('q');
    expect(facts.hangingPiece).toBe('q');

    const mascot = pickKnightMascotSummaryLine({
      outcome: 'win',
      accuracy: 92,
      brilliants: 1,
      blunders: 0,
      isComplete: true,
    });
    expect(mascot.length).toBeGreaterThan(10);
  });
});
