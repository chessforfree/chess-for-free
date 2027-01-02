import type { MoveClassification } from './classification';

/**
 * Original, funny, family-friendly commentary bank.
 * Every move type (including Book) has at least 16 distinct lines.
 */
export const COMMENTARY_LINES: Readonly<Record<MoveClassification, readonly string[]>> = {
  book: [
    'Straight out of the chess library — no late fees required.',
    'Textbook theory! Even the bookmark is impressed.',
    'Classic opening step; grandmasters nod approvingly.',
    'Chapter one, page one: smooth opening sailing.',
    'By the book! Your pieces know this road by heart.',
    'Well-trodden opening theory — cozy like morning toast.',
    'The opening manual approves this polite handshake.',
    'Right on script! No improvisation needed just yet.',
    'Pure opening scholarship in motion.',
    'Following the classic map before the fireworks begin.',
    'Smooth theory move — the archive librarians cheer.',
    'Standard opening wisdom: develop first, snacks later.',
    'A trusty opening move straight off the top shelf.',
    'Keeping it classic while the middle game warms up.',
    'Opening theory intact! Next stop: creative territory.',
    'Written in ink by generations of chess players.',
  ],
  brilliant: [
    'Wait—did you just hand that piece a cape and send it flying?!',
    'Bold sacrifice! The chessboard just gasped out loud.',
    'Trading shiny material for pure chess magic!',
    'That move deserves its own trophy shelf!',
    'Tactical fireworks! Giving up wood to steal the show.',
    'Whoa! Fearless sacrifice with engine-approved sparkle.',
    'Who needs extra material when tactics look this good?',
    'A dazzling plot twist nobody saw coming!',
    'Leaving a piece out as bait—and the trap snaps shut!',
    'Pure wizardry on sixty-four squares!',
    'Sacrifice accepted? Probably not wisely!',
    'Now that is how you turn a quiet board into cinema.',
    'Throwing caution—and a piece—straight into the spotlight!',
    'Genius alert! Material dipped, initiative skyrocketed.',
    'Unbelievable audacity, and the math backs it up!',
    'Give that move a standing ovation from the pawn line!',
  ],
  great: [
    'Spot-on! Practically the only move holding the fort.',
    'Laser focus! Nothing else on the board came close.',
    'Thread-the-needle precision right when it mattered.',
    'Only one narrow bridge led forward—and you found it!',
    'Clutch find! Every other move was a step backward.',
    'Sharp eyes! That single move keeps everything together.',
    'Talk about a golden ticket—only move on the menu!',
    'Sniper accuracy! Second best was miles behind.',
    'Cool under pressure—you nailed the sole winning idea.',
    'Found the hidden keyhole on a locked board!',
    'Zero room for error, and you landed right on target.',
    'That move wore a superhero cape when needed most.',
    'Bravo! You picked the lone gem out of the gravel.',
    'Surgical precision—not a fraction of a square wasted.',
    'When the clock ticks loud, finding the only move feels great!',
    'Dead-center bullseye while other options missed the board.',
  ],
  best: [
    'Top shelf! The engine itself could not ask for better.',
    'Chef’s kiss—cleanest move in the whole position.',
    'Gold-medal choice! Your pieces are humming in tune.',
    'Zero complaints from the silicon brain!',
    'Crisp, clean, and right on the button.',
    'Engine number one! Your intuition brought its calculator.',
    'Maximum efficiency—no wasted tempo anywhere.',
    'That move fits the position like puzzle pieces clicking.',
    'Textbook accuracy! Smooth and decisive.',
    'First choice on the menu, served fresh.',
    'Every piece just sighed in happy agreement.',
    'Right down the fairway—nothing beats the best move.',
    'Smart, tidy, and completely on point.',
    'Top-ranked move! Keep that rhythm rolling.',
    'Clean harmony across the whole board.',
    'Engine-approved perfection—steady as a metronome.',
  ],
  excellent: [
    'Very tidy! Nearly tied with the absolute best.',
    'Strong and steady—barely a hairline off perfection.',
    'Solid craftsmanship! Nothing to worry about here.',
    'Super clean move; keeping the pressure gently turned up.',
    'Smart play! Your position stays warm and cozy.',
    'Just a tiny whisper shy of the engine’s #1 pick.',
    'Reliable, practical, and totally sound.',
    'Good hustle! That keeps every wheel turning smoothly.',
    'Crisp decision—your pieces look well-organized.',
    'Nicely handled! Zero drama, plenty of control.',
    'Dependable chess—like sturdy boots on a trail.',
    'Polished and practical; very nice work.',
    'Smooth sailing with scarcely a ripple lost.',
    'Tight control across the key squares!',
    'Almost top-tier perfection—keep steering steady.',
    'Sharp and sensible without overcomplicating things.',
  ],
  good: [
    'Totally playable—no alarms going off here.',
    'Honest, hardworking chess that keeps the game rolling.',
    'Safe enough! Not fancy, yet gets the job done.',
    'A decent step forward while keeping your balance.',
    'Steady as she goes—nothing broken on deck.',
    'Reasonable choice, though a sharper option existed.',
    'Fair play! Staying solidly in the fight.',
    'Sensible stuff—no need for fireworks on every single turn.',
    'Leaves plenty of chess left to play!',
    'Calm and steady; keeping both feet on the ground.',
    'Gets a friendly nod from the neighborhood pawns.',
    'Not flashy, just solid everyday chess.',
    'Keeps the game humming along nicely.',
    'Workmanlike move—tidy enough to keep moving forward.',
    'Modest nudge, still right in the ballpark.',
    'Reasonable detour while keeping the king safe.',
  ],
  inaccuracy: [
    'Tiny wobble! Like stepping on a loose floorboard.',
    'A minor hiccup—nothing a quick regroup cannot fix.',
    'Slightly off-key, though the song plays on.',
    'Just a small slip—your opponent gets a tiny peek.',
    'Not quite the sharpest tool in the drawer this time.',
    'A gentle eyebrow raise from the evaluation bar.',
    'Left the door cracked an inch—stay sharp!',
    'Little speed bump! Still plenty of road ahead.',
    'Close, but the pieces wished for one rank over.',
    'Mild detour—time to double-check those tactics.',
    'Just a pinch imprecise; no panic needed.',
    'Slightly softens the grip—tighten up next move!',
    'Could have squeezed a bit more out of that square.',
    'A polite favor to the other side, still recoverable.',
    'Mini slip! Brush it off and focus forward.',
    'The eval bar flinched—barely a nudge, nothing fatal.',
  ],
  mistake: [
    'Oops! That pawn just spilled its popcorn everywhere.',
    'Oof—tripped over a sneaky tactic on the way!',
    'Rough turn! Better moves were waving from next door.',
    'Whoa, careful! That leaves a big seam showing.',
    'An uninvited plot twist—time to put on the defense hat.',
    'Ouch! The advantage bar took a noticeable tumble.',
    'Left the umbrella at home right as storm clouds arrived.',
    'A costly slip, though comebacks are still legal!',
    'That move stubbed its toe on a hidden reply.',
    'Hold onto your pieces—things just got bumpy!',
    'Whoa there! That gave up real ground.',
    'Uh-oh, the engine spotted a much cleaner path.',
    'Big sigh from the back rank—focus on counterplay now!',
    'That square had a "wet paint" sign on it!',
    'Handed the steering wheel over for a moment.',
    'A stumble in the middle of the sprint—regroup fast!',
  ],
  blunder: [
    'Yikes! Alarms are ringing from a1 to h8!',
    'Uh-oh—someone left the vault door wide open!',
    'Plot twist alert! The eval bar just parachuted downward.',
    'Big ouch! Even the wooden knights are covering their eyes.',
    'Whoopsie-daisy! That piece might want a rescue helicopter.',
    'Stop the presses—gravity just hit the position hard!',
    'Wait—did we just invite a free tactical parade?!',
    'Ouch! Every chess coach just gasped in unison.',
    'Major tumble! Time to channel your inner Houdini.',
    'That move stepped straight onto a cartoon banana peel!',
    'Emergency siren! Check what is hanging before blinking.',
    'Grandmasters look away—we will pretend that was a mouse slip!',
    'Oof, that gave away the farm and the tractor too!',
    'Time to scramble—miracle defense mode activated!',
    'Well, that certainly spiced up the scoreboard dramatically!',
    'Big oops! Chalk it up to experience and keep fighting.',
  ],
};

/**
 * Selects a funny commentary line for `classification` without repeating the
 * same line back-to-back for that move type.
 */
export function pickCommentaryLine(
  classification: MoveClassification,
  lastIndexByType: Map<MoveClassification, number>,
  randomFn: () => number = Math.random,
): string {
  const bank = COMMENTARY_LINES[classification];
  if (bank.length === 0) {
    return '';
  }
  if (bank.length === 1) {
    lastIndexByType.set(classification, 0);
    return bank[0]!;
  }

  const prevIdx = lastIndexByType.get(classification);
  let idx = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * bank.length);
  if (prevIdx !== undefined && idx === prevIdx) {
    idx = (idx + 1) % bank.length;
  }
  lastIndexByType.set(classification, idx);
  return bank[idx]!;
}
