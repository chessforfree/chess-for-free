# Chess For Free: specification

A free web app (installable on phones) that loads any Chess.com player's public games and analyses them in the browser.

## Brand
- Logos: `public/logo-mark.png` (knight with bars) and `public/logo-wordmark.png`.
- Colors: green #089A6C, deep teal #127271, navy #10172A, white. Make a dark mode too.

## Navigation
- Header: "Chess For Free" on the left. On the right, a profile button showing the player's avatar (our knight if none). It opens: switch account, add account, log out.
- "Log in" means choosing a public username. Never ask for a password. Log out clears the active user and offers to delete saved data.
- Bottom bar: Home, Games, Analyse, Insights, Settings.

## Screens

### Start
Username field, "Fetch games" button. Handle: user not found, no games, offline, rate limit.

### Home
- All-time accuracy and games played.
- Rating change card: Week (last 7 days) / Month (last 30 days) and Rapid / Blitz / Bullet / Daily selectors. Uses rated games only, never mixes time controls, compares against the last rated game before the period, and shows games played and W/L/D.
- Rating progress chart beneath the rating change card for the same selected period and time control.
- Background analysis progress bar with pause/resume.
- Tappable cards: Brilliant, Best, Excellent (total move counts).
- Tapping a card lists the games containing that move type. Tapping a game opens Analyse directly at the first such move.
- While analysis is incomplete, show "Based on X of Y analysed games".

### Games & Game Summary
- Newest first. Filters: result, color, time control, date.
- Each row: opponent, result, date, time control, accuracy, and three move counts:
  1. Brilliant (if zero, show Great instead)
  2. Best
  3. Blunder (if zero, show Excellent instead)
- Tapping a game opens our own Game Summary page first (no ads): who won and how, both players, accuracy and move-type counts for both White and Black, user's rating and change, live analysis progress while running, a funny line from our knight mascot, and a big "Review game" button that opens the board.

### Analyse (rows from top to bottom, no outer page scroll)
1. Toolbar: flip board, sound, voice, show/hide best move, show top 3 lines, depth.
2. Commentary bubble with opening name, Explain button, and non-truncated text.
3. Advantage bar with non-overlapping evaluation number and depth readout.
4. Board (`>= 300px` wide at `360x670`) with legal-move dots and capture rings when a piece is touched/selected.
5. Navigation: first, previous, play/pause, next, last, undo, back to game.

- **Move badge:** appears on the top corner of the moved piece, with a different animation per type.
- **Opening book:** bundled `lichess-org/chess-openings` dataset (`CC0-1.0`), loaded lazily on demand with no runtime external API calls, showing the opening name in Analyse.
- **Best move:** arrow always shown for the side to move after each move (toolbar button toggles hiding it).
- **Top 3 lines:** hidden until requested.
- **What-if mode:** drag or tap any legal move for both White and Black (engine never moves pieces automatically). Evaluation bar and best-move arrow update for each side to move; undo steps back one move at a time; "back to game" returns to the real game.
- **Explain:** for Brilliant, Great, Mistake, Blunder and Best. Build the reason from real engine and board facts: material sacrificed, piece left hanging, fork, pin, missed mate, mate threat, the better move and its line (confirming tactical gains/losses via the engine line, and stating second-best margin for Great). If no clear reason is found, show the line and the evaluation change. Do not guess.
- **Commentary:** short, genuinely funny, family-friendly jokes referencing what actually happened (piece, capture, check, castle, hanging piece, blunder), at least 20 lines per move type, no repeats within a game, and never truncated. Voice uses the browser's free SpeechSynthesis, waiting for `voiceschanged` on mobile.
- **Sounds:** move, capture, castle, check, promotion, game end. Generate with Web Audio.
- **Pieces:** an attractive original or openly licensed set (not Chess.com's), credited.

### Animations
- Check: the checked king shakes until the check is gone.
- Win: the winning king does a triumph animation (crown, confetti).
- Loss: the losing king tips over.
- Draw: both kings nod.
- Result banner: who won and how (checkmate, resignation, timeout, abandonment, stalemate, repetition, agreement, insufficient material, 50-move rule). Take this from the game data. Resignation and timeout show the same king animations.

### Insights
Accuracy over time, results by color, most played openings, blunders by game phase.

### Settings
Sound, voice, commentary, theme, analysis depth, clear data, About and credits (including `lichess-org/chess-openings` CC0).

## Data
- Profile: /pub/player/{username}
- Month list: /pub/player/{username}/games/archives, then each month URL.
- Standard chess only in version 1. Skip variants.
- Cache finished months in IndexedDB. Refresh only the current month.

## Analysis
- Engine: Stockfish lite, single-threaded WASM.
- Background queue, newest first, with pause and progress. Analyse on opening a game if not done. Save results so no game is analysed twice.
- Saved move labels and accuracy always use depth 12, MultiPV 3 (whether from the queue or Analyse). Live display in Analyse may search deeper (default depth 18) without changing saved labels.

### Move types (our own approximation)
Win% = 50 + 50 * (2 / (1 + exp(-0.00368208 * centipawns)) - 1), from the mover's side. Mate = 100 or 0.
Drop = Win% before minus Win% after.

| Type | Rule |
|---|---|
| Book | Standard starting position, position after move (4-part FEN: pieces, side, castling, en passant) is in `lichess-org/chess-openings`, every earlier move was Book, and Drop <= 5 |
| Brilliant | Drop <= 2, newly offers at least a minor piece in material that the opponent can really take, Win% before < 90, Win% after >= 45 |
| Great | Engine's top move, and second best is at least 10 points worse |
| Best | Engine's top move |
| Excellent | Drop <= 2 |
| Good | Drop <= 5 |
| Inaccuracy | Drop <= 10 |
| Mistake | Drop <= 20 |
| Blunder | Drop > 20 |

Check in the order shown. A forced move (only one legal) is Best (unless Book).

### Accuracy
Per move: 103.1668 * exp(-0.04354 * drop) - 3.1669, limited to 0..100. Book moves are excluded from accuracy and other move counts.
Game accuracy: average of the arithmetic and harmonic means of the player's non-Book moves.
All-time accuracy: mean of analysed game accuracies.
Label it "estimated": it will differ from Chess.com's numbers.

## Phases (stop after each)
| # | Build | Done when |
|---|---|---|
| 1 | Project, theme, header, bottom bar, username fetch | A real username lists games; a wrong one shows an error |
| 2 | Games list, Games filters (result, color, time control, date), caching, Analyse board with navigation and sounds | A game replays correctly including castling, en passant, promotion |
| 3 | Engine, advantage bar, best move, top 3 | UI stays smooth during analysis |
| 4 | Move types, accuracy, badges, queue, Home cards | Unit tests pass for every move type |
| 5 | What-if mode, Explain, commentary, voice | Undo and back to game always restore the right position |
| 6 | King animations, result banner, Insights, Settings | Every result type shows correctly |
| 7 | PWA, credits, deploy on GitHub Pages free tier | Installs on an Android phone |
