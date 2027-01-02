import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import {
  evaluateSquareExchangeNetLoss,
  type MoveClassification,
} from './classification';

export interface MoveCommentaryFacts {
  readonly classification: MoveClassification;
  readonly piece: PieceSymbol | null;
  readonly captured: PieceSymbol | null;
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly isEnPassant: boolean;
  readonly promotion: PieceSymbol | null;
  readonly hangingPiece: PieceSymbol | null;
}

const PIECE_WORDS: Readonly<Record<PieceSymbol, string>> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/**
 * Short, playful, family-friendly jokes per move type (22 unique lines each, never truncated).
 */
export const COMMENTARY_LINES: Readonly<Record<MoveClassification, readonly string[]>> = {
  book: [
    'Straight from the chess library—zero late fees.',
    'Textbook theory! Even the bookmark cheered.',
    'Classic opening step; grandmasters tip their hats.',
    'Chapter one, page one: smooth sailing.',
    'By the book! Your pieces know this road by heart.',
    'Warm toast and opening theory—cozy stuff.',
    'The opening manual stamps that move approved.',
    'Right on script! No plot twists needed yet.',
    'Pure scholarship in wooden boots.',
    'Cruising down Theory Avenue with green lights.',
    'Archive librarians everywhere just high-fived.',
    'Develop first, order snacks later.',
    'Pulled cleanly off the top theory shelf.',
    'Keeping it classic while the middlegame warms up.',
    'Opening theory intact! Fireworks queued next.',
    'Written in bold ink by centuries of players.',
    'Smooth autopilot while everybody wakes up.',
    'No map required—your pieces memorized this street.',
    'Polite opening handshake across the board.',
    'Every square rehearsed before breakfast.',
    'Following the golden chessboard recipe.',
    'Neat theory step—not a pawn out of place.',
  ],
  brilliant: [
    'Did that piece just put on a superhero cape?!',
    'Bold sacrifice! The chessboard gasped out loud.',
    'Trading shiny wood for pure fireworks!',
    'Tactical sorcery! Put that move in a frame.',
    'Dazzling plot twist nobody saw coming!',
    'Left it out as bait—and the trap clicked shut!',
    'Sacrifice mode: math approves the sparkle!',
    'Turning a quiet board into full cinema!',
    'Fearless brilliance—even the pawns applauded!',
    'Pure wizardry on sixty-four squares!',
    'Who needs spare pieces when tactics sing?',
    'Audacious gift with an alarm bell hidden inside!',
    'Throwing a piece straight into legend territory!',
    'Standing ovation from the back rank!',
    'Material dipped, chaos skyrocketed—genius!',
    'That move just broke the scoreboard with style!',
    'A magician never reveals the tactical fork!',
    'Bold beyond belief—and dead right!',
    'Sparkles confirmed by the silicon brain!',
    'The defense did not see that plot twist!',
    'Gifted on a silver platter with strings attached!',
    'Peak chessboard acrobatics right there!',
  ],
  great: [
    'Only one narrow bridge existed—and you nailed it!',
    'Clutch precision! Nothing else even came close.',
    'Laser focus right when the clock got loud.',
    'Found the single golden key in a locked room!',
    'Thread-the-needle accuracy under pressure!',
    'Second best was miles behind that strike!',
    'One tiny lifeline on the board—grabbed cleanly!',
    'Sniper accuracy! Straight through the keyhole.',
    'Cool nerves! The sole winning idea on menu.',
    'You spotted the needle in a tactical haystack!',
    'Zero room for wobble, landed dead center!',
    'Hero move when no backup plan existed!',
    'Picked the lone diamond out of the gravel.',
    'No other move held the fort—clutch!',
    'Surgical find! Not a single tempo wasted.',
    'Everyone else missed that door—you kicked it open.',
    'Pure grit and sharp calculation right there!',
    'That single move flipped the script cleanly!',
    'Only green light on a crowded highway!',
    'Bullseye while the rest of the board panicked!',
    'Spot-on find under heavy traffic!',
    'Hold the trophy—that was the only way!',
  ],
  best: [
    'Top shelf! The engine has zero complaints.',
    'Gold-medal move! Pieces humming in harmony.',
    'Chef’s kiss—cleanest choice on the board.',
    'Engine number one, served piping hot!',
    'Right on the button—no wasted steps.',
    'Clean as a whistle and twice as sharp.',
    'Puzzle pieces clicking straight into place!',
    'Maximum hustle across every single square.',
    'Every piece just nodded in happy agreement.',
    'Straight down the fairway—can’t beat #1!',
    'Steady as a Swiss watch and twice as slick.',
    'First choice on the menu, zero crumbs left.',
    'Tidy, smart, and completely on target.',
    'Your pieces brought their calculators today!',
    'Smooth precision—the advantage bar smiled.',
    'Top-ranked move! Keep that rhythm rolling.',
    'Not an ounce of fat on that decision.',
    'Clean control from corner to corner.',
    'Engine-approved perfection—smooth sailing!',
    'Spotless play! Even the rooks look impressed.',
    'Exact change—not a centipawn wasted.',
    'Zero drama, total control on the board.',
  ],
  excellent: [
    'Super tidy—barely a whisker off #1.',
    'Strong craftsmanship! Smooth and dependable.',
    'Very crisp! Keeping the pressure gently simmering.',
    'Sturdy boots on a clean mountain trail.',
    'Sharp, sensible, and practically flawless.',
    'Smart choice—your pieces stay cozy and active.',
    'Barely a hairline shy of total perfection.',
    'Reliable chess with zero messy drama.',
    'Nicely steered! Plenty of bite in this spot.',
    'Solid grip across the important squares!',
    'Polished and practical—clean work.',
    'Almost top-tier gold, still glowing bright!',
    'Smart hustle without overcomplicating things.',
    'Everything bolted down nice and tight.',
    'Balanced, brisk, and very hard to crack.',
    'Tiny fraction shy of best, still rock solid.',
    'Smooth sailing with scarcely a ripple lost.',
    'Calm pressure turning the screws gently.',
    'Smart coordination across the whole army!',
    'Tidy touch keeping the king comfortable.',
    'Strong practical chess—keep steering steady.',
    'Nice form! Ready for whatever comes next.',
  ],
  good: [
    'Totally playable—no alarms ringing today.',
    'Honest, hardworking chess moving the plot along.',
    'Calm and steady; both feet on the ground.',
    'Reasonable choice, though a spicier line existed.',
    'Safe enough—keeps the wheels rolling smoothly.',
    'Friendly nod from the neighborhood pawns.',
    'Gets the job done without fancy fireworks.',
    'Steady as she goes—nothing broken on deck.',
    'Solid everyday move keeping the king cozy.',
    'Leaves plenty of exciting chess ahead!',
    'Modest nudge forward—right in the ballpark.',
    'Sensible housekeeping before the real battle.',
    'Not flashy, just sturdy and dependable.',
    'Reasonable detour while keeping balance.',
    'No spills on the tablecloth—clean enough.',
    'Keeps the momentum humming gently along.',
    'Practical step without taking wild risks.',
    'Safe harbor move—ready for the next wave.',
    'Workmanlike progress toward better squares.',
    'Keeping your pieces polite and well-fed.',
    'Measured move—steady pressure ahead.',
    'Simple, safe, and totally fine by us.',
  ],
  inaccuracy: [
    'Tiny wobble—like stepping on a squeaky plank.',
    'Minor hiccup! Nothing a quick regroup won’t fix.',
    'Slightly off-key, though the band plays on.',
    'A tiny door left cracked just one inch.',
    'Gentle eyebrow raise from the evaluation bar.',
    'Close, though the pieces wanted one square over.',
    'Mini detour on an otherwise clean highway.',
    'Mild speed bump—plenty of road left ahead!',
    'Softened the grip slightly; tighten up next!',
    'Small slip, zero panic needed.',
    'Little favour to the other side—still fine!',
    'Almost right, just a pinch sleepy on timing.',
    'A polite cough from the silicon coach.',
    'Not bad, just missed a slightly sharper bite.',
    'Tiny tug on the steering wheel—keep eyes open!',
    'Left a corner slightly breezy—grab a sweater.',
    'One tempo snooze, plenty of fight left.',
    'Bar flinched an eyebrow—shake it off!',
    'Close enough for horseshoes, slightly shy for chess.',
    'A modest wobble before the real sprint.',
    'Tiny slip on a tidy board—regroup fast!',
    'Just a pinch loose; next move fixes everything.',
  ],
  mistake: [
    'Oops! That pawn spilled popcorn over the rank.',
    'Oof—stubbed a toe on a sneaky reply!',
    'Rough turn! Better moves were waving next door.',
    'An uninvited plot twist—time to defend sharp!',
    'Left the umbrella home as storm clouds arrived.',
    'Ouch! The advantage bar took a tumble.',
    'Stepped right onto a squeaky squeal tile!',
    'Handed the steering wheel over for a spin!',
    'Big sigh from the back rank—hunt counterplay!',
    'Costly slip, though miracles are still legal!',
    'Whoops! That square had a wet-paint sign.',
    'Dropped real ground—put the helmet on!',
    'Missed a cleaner road right beside that one.',
    'Oopsie! A grumpy knight saw that gap.',
    'Stumbled mid-sprint—tie those shoelaces fast!',
    'That move forgot to lock the patio door!',
    'Uh-oh, tactics just started knocking loudly!',
    'Ouch! Better keep your chin up and hustle.',
    'Wobbled at the hurdle—time to scramble!',
    'Gave up a chunk of momentum on sale!',
    'Tactical breeze blowing straight through town.',
    'Slippery square! Hold onto your pieces tight!',
  ],
  blunder: [
    'Yikes! Alarms are ringing from a1 to h8!',
    'Someone left the bank vault wide open!',
    'Eval bar just pulled the parachute cord!',
    'Even the wooden knights covered their eyes!',
    'Call a rescue helicopter for that piece!',
    'Stepped straight onto a cartoon banana peel!',
    'Gravity just hit the chessboard at full speed!',
    'Every coach in the room just gasped aloud!',
    'Gave away the farm, barn, and tractor too!',
    'Wait—did we just host a free giveaway parade?!',
    'Emergency siren! Channel your inner Houdini!',
    'We’ll politely blame that on a bumpy bus ride!',
    'Major plot twist—grab your defense cape fast!',
    'Well, that certainly spiced up the scoreboard!',
    'Ouch! Forgot to look both ways before leaping!',
    'Hold the phone—somebody dropped the luggage!',
    'Instant comedy hour on sixty-four squares!',
    'Miracle defense mode officially activated!',
    'Big oops! Chalk it up and fight on bravely!',
    'The chessboard just dropped its monocle!',
    'Whoa! Free-sample table opened prematurely!',
    'Time to turn disaster into a wild comeback!',
  ],
};

function getContextualJokes(facts: MoveCommentaryFacts): string[] {
  const lines: string[] = [];
  const { classification, piece, captured, isCheck, isCheckmate, isCastle, isEnPassant, promotion, hangingPiece } = facts;
  const isError = classification === 'blunder' || classification === 'mistake';
  const isPositive =
    classification === 'brilliant' ||
    classification === 'great' ||
    classification === 'best' ||
    classification === 'excellent';

  if (isCheckmate) {
    lines.push('Lights out! Checkmate closes the curtain cleanly.');
    lines.push('King cornered, crown tipped—game over!');
  }

  if (isCastle) {
    lines.push('Castled! The king has moved into a gated community.');
    lines.push('VIP bunker activated—the rook gets fresh air too!');
    if (isError) {
      lines.push('Castled straight toward trouble—check the security locks!');
    }
  }

  if (isEnPassant) {
    lines.push('En passant! That pawn got sneak-taxed mid-sprint.');
    lines.push('Surprise toll booth! En passant takes the pawn cleanly.');
  }

  if (promotion) {
    const newName = PIECE_WORDS[promotion];
    lines.push(`Pawn graduated with honors—say hello to a new ${newName}!`);
    lines.push(`Glow-up complete! The little pawn became a ${newName}.`);
  }

  if (hangingPiece) {
    if (hangingPiece === 'q') {
      lines.push('You left the queen out like free samples.');
      lines.push('Queen alert! She is standing outdoors without an umbrella.');
    } else if (hangingPiece === 'r') {
      lines.push('Left a rook unattended—hope nobody brings a shopping cart!');
      lines.push('The rook is waving for help from an undefended square.');
    } else if (hangingPiece === 'n') {
      lines.push('The knight went sightseeing. Bring snacks, it isn’t coming back.');
      lines.push('Knight parked in a tow-away zone with zero backup!');
    } else if (hangingPiece === 'b') {
      lines.push('That bishop wandered off the diagonal without a map!');
      lines.push('Bishop left dangling like keys in an unlocked door.');
    } else {
      lines.push('Dropped a free pawn right onto the snack tray.');
    }
  }

  if (isError && piece === 'n' && !hangingPiece) {
    lines.push('The knight went sightseeing. Bring snacks, it isn’t coming back.');
  }
  if (isError && piece === 'q' && !hangingPiece) {
    lines.push('You left the queen out like free samples.');
  }
  if (isError && piece === 'k' && !isCastle) {
    lines.push('The king took an unscheduled stroll into heavy traffic!');
  }

  if (isCheck && !isCheckmate) {
    if (isError) {
      lines.push('Loud check, risky landing—careful on the rebound!');
    } else {
      lines.push('Check! Somebody just rang the king’s doorbell loudly.');
      lines.push('Peekaboo check—making the king dance on command!');
    }
  }

  if (captured && !isEnPassant) {
    const victim = PIECE_WORDS[captured];
    if (isError) {
      lines.push(`Grabbed a ${victim}, yet walked into a nasty counter-bill!`);
    } else if (isPositive) {
      lines.push(`Clean snack! Scooped up that ${victim} without spilling a drop.`);
      lines.push(`Exit stage left for the ${victim}—very tidy capture!`);
    }
  }

  if (isPositive && piece === 'n' && !captured && !isCheck) {
    lines.push('Hop, hop, hooray—that knight landed like an acrobat!');
  }

  return lines;
}

export function extractMoveCommentaryFacts(params: {
  readonly beforeFen: string;
  readonly afterFen: string;
  readonly from: Square | null;
  readonly to: Square | null;
  readonly mover: Color;
  readonly classification: MoveClassification;
  readonly isCheck: boolean;
  readonly isCheckmate: boolean;
  readonly isCastle: 'kingside' | 'queenside' | false;
  readonly isEnPassant: boolean;
  readonly promotion: PieceSymbol | null;
  readonly isCapture: boolean;
}): MoveCommentaryFacts {
  let piece: PieceSymbol | null = null;
  let captured: PieceSymbol | null = null;
  let hangingPiece: PieceSymbol | null = null;

  try {
    const chessBefore = new Chess(params.beforeFen);
    if (params.from) {
      piece = chessBefore.get(params.from)?.type ?? null;
    }
    if (params.isCapture && params.to) {
      if (params.isEnPassant) {
        captured = 'p';
      } else {
        captured = chessBefore.get(params.to)?.type ?? 'p';
      }
    }

    if (
      params.classification === 'blunder' ||
      params.classification === 'mistake' ||
      params.classification === 'inaccuracy'
    ) {
      const chessAfter = new Chess(params.afterFen);
      const board = chessAfter.board();
      let worstVal = 0;
      const valMap: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
      for (let r = 0; r < 8; r += 1) {
        const row = board[r];
        if (!row) continue;
        for (let c = 0; c < 8; c += 1) {
          const cell = row[c];
          if (!cell || cell.color !== params.mover || cell.type === 'k') continue;
          const loss = evaluateSquareExchangeNetLoss(params.afterFen, cell.square, params.mover);
          if (loss >= (cell.type === 'p' ? 1 : 3) && valMap[cell.type] > worstVal) {
            worstVal = valMap[cell.type];
            hangingPiece = cell.type;
          }
        }
      }
    }
  } catch {
    // Gracefully fall back to classification lines
  }

  return {
    classification: params.classification,
    piece,
    captured,
    isCheck: params.isCheck,
    isCheckmate: params.isCheckmate,
    isCastle: params.isCastle,
    isEnPassant: params.isEnPassant,
    promotion: params.promotion,
    hangingPiece,
  };
}

/**
 * Selects a funny, fact-aware line that never repeats any previously used line
 * during the same game.
 */
export function pickCommentaryLine(
  classification: MoveClassification,
  usedLinesInGame: Set<string>,
  facts?: Partial<MoveCommentaryFacts>,
  randomFn: () => number = Math.random,
): string {
  const fullFacts: MoveCommentaryFacts = {
    classification,
    piece: facts?.piece ?? null,
    captured: facts?.captured ?? null,
    isCheck: Boolean(facts?.isCheck),
    isCheckmate: Boolean(facts?.isCheckmate),
    isCastle: facts?.isCastle ?? false,
    isEnPassant: Boolean(facts?.isEnPassant),
    promotion: facts?.promotion ?? null,
    hangingPiece: facts?.hangingPiece ?? null,
  };

  const contextLines = getContextualJokes(fullFacts).filter(
    (line) => !usedLinesInGame.has(line),
  );
  if (contextLines.length > 0) {
    const idx = Math.floor(
      Math.max(0, Math.min(0.999999, randomFn())) * contextLines.length,
    );
    const chosen = contextLines[idx]!;
    usedLinesInGame.add(chosen);
    return chosen;
  }

  const bank = COMMENTARY_LINES[classification];
  if (bank.length === 0) {
    return '';
  }

  const unused = bank.filter((line) => !usedLinesInGame.has(line));
  const pool = unused.length > 0 ? unused : bank;
  const idx = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * pool.length);
  const chosen = pool[idx]!;
  usedLinesInGame.add(chosen);
  return chosen;
}

export function pickKnightMascotSummaryLine(params: {
  readonly outcome: 'win' | 'loss' | 'draw' | 'unknown';
  readonly accuracy: number | null;
  readonly brilliants: number;
  readonly blunders: number;
  readonly isComplete: boolean;
}): string {
  if (!params.isComplete) {
    return 'Warming up my hooves—crunching depth-12 moves in the background!';
  }
  if (params.brilliants > 0 && params.outcome === 'win') {
    return `Neigh! ${params.brilliants} brilliant sparkler${params.brilliants > 1 ? 's' : ''} and a victory carrot to celebrate!`;
  }
  if (params.outcome === 'win' && params.blunders === 0) {
    return 'Clean gallop to victory! Zero blunders—my saddle stays spotless.';
  }
  if (params.outcome === 'win') {
    return `Won with ${params.blunders} dramatic plot twist${params.blunders > 1 ? 's' : ''}—style points for entertainment!`;
  }
  if (params.outcome === 'draw') {
    return 'Honors even! Both sides shared the carrot patch politely.';
  }
  if (params.blunders >= 2) {
    return 'Tough rodeo! A couple pieces went sightseeing—let’s saddle up and review why.';
  }
  if (params.accuracy !== null && params.accuracy >= 80) {
    return 'Strong accuracy even in a tough loss—sharp fight right to the stable!';
  }
  return 'Every tough game teaches a new knight fork. Let’s inspect the turning points!';
}
