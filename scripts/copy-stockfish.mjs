import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const srcDir = resolve(rootDir, 'node_modules/stockfish');
const outDir = resolve(rootDir, 'public/stockfish');

const filesToCopy = [
  { from: resolve(srcDir, 'bin/stockfish-19-lite-single.js'), to: resolve(outDir, 'stockfish-19-lite-single.js') },
  { from: resolve(srcDir, 'bin/stockfish-19-lite-single.wasm'), to: resolve(outDir, 'stockfish-19-lite-single.wasm') },
  { from: resolve(srcDir, 'Copying.txt'), to: resolve(outDir, 'Copying.txt') },
];

for (const item of filesToCopy) {
  if (!existsSync(item.from)) {
    throw new Error(`Missing Stockfish asset: ${item.from}. Run npm install first.`);
  }
}

mkdirSync(outDir, { recursive: true });

for (const item of filesToCopy) {
  copyFileSync(item.from, item.to);
}

const sourceNotice = `Stockfish 19 (lite single-threaded WebAssembly build)
Package: stockfish@19.0.2 (unmodified binary files from npm package stockfish@19.0.2)
Copyright (C) The Stockfish developers (see AUTHORS) and Nathan Rugg / Chess.com contributors
License: GNU General Public License, version 3 (GPL-3.0) — see Copying.txt in this directory.

Corresponding Source Links:
- stockfish.js v19.0.2 release & tag: https://github.com/nmrugg/stockfish.js/tree/v19.0.2
- npm package v19.0.2: https://www.npmjs.com/package/stockfish/v/19.0.2
- Upstream Stockfish C++ source: https://github.com/official-stockfish/Stockfish
`;

writeFileSync(resolve(outDir, 'SOURCE.txt'), sourceNotice, 'utf8');
console.log('Copied stockfish@19.0.2 lite-single engine, Copying.txt, and SOURCE.txt to public/stockfish/');
