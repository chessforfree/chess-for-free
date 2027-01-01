# Chess For Free: agent rules

Read SPEC.md before any work. It is the source of truth.

## Hard rules
1. Zero cost. No paid APIs, API keys, paid hosting or backend server.
2. Build one phase from SPEC.md at a time. Show a short plan, build, test, then STOP and wait for my approval.
3. Stack: React, TypeScript (strict), Vite, chess.js, Stockfish WASM in a Web Worker, IndexedDB, PWA.
4. Chess.com data: use only the public API (https://api.chess.com/pub). Requests run one at a time, never in parallel. On HTTP 429, wait and retry. No scraping.
5. Do not copy Chess.com: no Chess.com logo, piece art, sounds, move icons, board colors, UI layout or the name "Game Review". Make our own.
6. Footer and About screen: "Not affiliated with Chess.com."
7. Stockfish is GPL: keep the repository public, include the GPL license and credit all assets.
8. Never fake data. No invented accuracy, counts or explanations. Show a loading or empty state instead.
9. The engine must never run on the UI thread.
10. Mobile first (360px wide). Respect reduced motion. Sound and voice can be muted.

## Code quality
- Keep chess logic (classification, accuracy, explanations) in pure functions, separate from UI.
- Write unit tests for all chess logic.
- Before saying a phase is done, run typecheck, tests and build, and paste the real output.
- Do not add a library without saying why and its license.
- Do not rewrite working features unless asked. Commit after each approved phase.
