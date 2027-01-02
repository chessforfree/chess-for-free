import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const srcDir = path.join(projectRoot, 'src', 'data', 'openings');
const outDir = path.join(projectRoot, 'public', 'openings');
const outJsonPath = path.join(outDir, 'openings.json');
const outCopyingPath = path.join(outDir, 'COPYING.txt');
const outSourcePath = path.join(outDir, 'SOURCE.txt');

const tsvFiles = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'].map((f) =>
  path.join(srcDir, f),
);

function isUpToDate() {
  if (
    !fs.existsSync(outJsonPath) ||
    !fs.existsSync(outCopyingPath) ||
    !fs.existsSync(outSourcePath)
  ) {
    return false;
  }
  const outMtime = fs.statSync(outJsonPath).mtimeMs;
  for (const file of tsvFiles) {
    if (!fs.existsSync(file)) {
      throw new Error(`Missing openings TSV file: ${file}`);
    }
    if (fs.statSync(file).mtimeMs > outMtime) {
      return false;
    }
  }
  return true;
}

if (!process.argv.includes('--force') && isUpToDate()) {
  console.log('Openings dataset up-to-date in public/openings/');
  process.exit(0);
}

const dict = {};
let rowCount = 0;

for (const file of tsvFiles) {
  const raw = fs.readFileSync(file, 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  // Skip header: eco\tname\tpgn
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const eco = parts[0].trim();
    const name = parts[1].trim();
    const pgn = parts[2].trim();
    if (!eco || !name || !pgn) continue;

    const fullGame = new Chess();
    fullGame.loadPgn(pgn);
    const history = fullGame.history();
    if (history.length === 0) continue;

    const walker = new Chess();
    for (const san of history) {
      walker.move(san);
      const key = walker.fen().split(' ').slice(0, 4).join(' ');
      if (!(key in dict)) {
        dict[key] = '';
      }
    }

    const endpointKey = fullGame.fen().split(' ').slice(0, 4).join(' ');
    dict[endpointKey] = `${eco}|${name}`;
    rowCount += 1;
  }
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outJsonPath, JSON.stringify(dict), 'utf8');
fs.copyFileSync(path.join(srcDir, 'COPYING.txt'), outCopyingPath);
fs.copyFileSync(path.join(srcDir, 'SOURCE.txt'), outSourcePath);

console.log(
  `Built ${Object.keys(dict).length} opening positions from ${rowCount} lines into public/openings/`,
);
