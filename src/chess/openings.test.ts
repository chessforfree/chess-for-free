import { describe, expect, it } from 'vitest';
import { parseGameReplay } from './replay';
import {
  createOpeningsBook,
  getGameOpeningAtPly,
  toPositionKey4,
} from './openings';

describe('Openings dataset & transposition matching', () => {
  it('recognizes real CC0 openings, handles transpositions, and skips custom FEN games', async () => {
    const fsModuleName = ['node', 'fs'].join(':');
    const fs = (await import(/* @vite-ignore */ fsModuleName)) as {
      readFileSync(path: URL, encoding: string): string;
    };
    const jsonUrl = new URL('../../public/openings/openings.json', import.meta.url);
    const raw = JSON.parse(fs.readFileSync(jsonUrl, 'utf8')) as Record<
      string,
      string
    >;
    const book = createOpeningsBook(raw);
    expect(book.size).toBeGreaterThan(5000);

    // Transposition: Queen's Gambit Declined reached via 1. Nf3 Nf6 2. c4 e6 3. d4 d5
    const transposed = parseGameReplay(
      '1. Nf3 Nf6 2. c4 e6 3. d4 d5 4. Nc3 Be7 *',
    );
    const standard = parseGameReplay(
      '1. d4 d5 2. c4 e6 3. Nf3 Nf6 4. Nc3 Be7 *',
    );

    expect(toPositionKey4(transposed.plies[6]!.fen)).toBe(
      toPositionKey4(standard.plies[6]!.fen),
    );
    expect(book.hasPosition(transposed.plies[6]!.fen)).toBe(true);

    const info = getGameOpeningAtPly(transposed, 6, book);
    expect(info).not.toBeNull();
    expect(info!.eco).toMatch(/^[DE]/);
    expect(info!.name.length).toBeGreaterThan(3);

    // Custom FEN start has NO Book moves or opening match
    const custom = parseGameReplay(
      '[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n[SetUp "1"]\n\n1... e5 2. Nf3 Nc6 *',
    );
    expect(getGameOpeningAtPly(custom, 2, book)).toBeNull();
  });
});
