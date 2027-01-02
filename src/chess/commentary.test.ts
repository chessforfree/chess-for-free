import { describe, expect, it } from 'vitest';
import type { MoveClassification } from './classification';
import { COMMENTARY_LINES, pickCommentaryLine } from './commentary';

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

describe('Funny family-friendly commentary bank', () => {
  it('provides at least 15 distinct lines for every move type including Book', () => {
    for (const type of ALL_MOVE_TYPES) {
      const lines = COMMENTARY_LINES[type];
      expect(lines.length).toBeGreaterThanOrEqual(15);
      const unique = new Set(lines.map((l) => l.trim()));
      expect(unique.size).toBe(lines.length);
      for (const line of lines) {
        expect(line.trim().length).toBeGreaterThan(8);
      }
    }
  });

  it('never repeats the same line immediately in a row for a move type', () => {
    const tracker = new Map<MoveClassification, number>();
    const constantZero = () => 0;

    const first = pickCommentaryLine('book', tracker, constantZero);
    const second = pickCommentaryLine('book', tracker, constantZero);
    expect(first).not.toBe(second);

    for (const type of ALL_MOVE_TYPES) {
      let prev = pickCommentaryLine(type, tracker, () => 0.3);
      for (let i = 0; i < 10; i += 1) {
        const next = pickCommentaryLine(type, tracker, () => 0.3);
        expect(next).not.toBe(prev);
        prev = next;
      }
    }
  });
});
