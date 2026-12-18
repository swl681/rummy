import { SUITS, cardValue, type Card, type Rng } from './cards';
import { canLayOff, MAX_RECYCLES, type Action, type GameState } from './game';
import { findMelds, findMeldsWith } from './melds';
import { viewFor, type PlayerView } from './view';

export type BotLevel = 'easy' | 'medium' | 'hard';

export const BOT_LEVELS: readonly BotLevel[] = ['easy', 'medium', 'hard'];

/**
 * Chooses the next action for the player whose turn it is. Call it again
 * after applying each action until the turn passes or the round ends.
 *
 * Every level plays fair: the state is first reduced to what that player
 * could see at a real table (see `viewFor`), and the level logic receives
 * only that view. No level reads the opponent's hand or the stock.
 *
 * - easy: the medium strategy with lapses. It sometimes overlooks a useful
 *   card on the discard pile or a lay-off, and often discards carelessly.
 * - medium: takes the discard only when it can be melded or laid off at once,
 *   puts down every meld and lay-off as soon as it is available, and discards
 *   the least useful card, preferring to shed high cards.
 * - hard: counts the unseen cards that would improve each possible hand,
 *   weighs them against the points it would be caught with and against the
 *   risk of feeding the opponent, and picks the draw, the split into melds
 *   and the discard that score best.
 *
 * `rng` is used only by the easy level. Pass a seeded generator in tests.
 */
export function botNextAction(
  state: GameState,
  level: BotLevel = 'medium',
  rng: Rng = Math.random,
): Action {
  const view = viewFor(state);
  if (view.phase !== 'draw' && view.phase !== 'play') {
    throw new Error('The bot has no move: the round is over.');
  }
  switch (level) {
    case 'easy':
      return easyAction(view, rng);
    case 'medium':
      return mediumAction(view);
    case 'hard':
      return hardAction(view);
  }
}

// ---------------------------------------------------------------------------
// Shared by easy and medium
// ---------------------------------------------------------------------------

/**
 * How much a card is worth keeping: it scores for each other card in the hand
 * that it could later form a set or a run with.
 */
function usefulness(card: Card, hand: readonly Card[]): number {
  let score = 0;
  for (const other of hand) {
    if (other.id === card.id) continue;
    if (other.rank === card.rank) score += 2;
    else if (other.suit === card.suit) {
      const gap = Math.abs(other.rank - card.rank);
      if (gap === 1) score += 2;
      else if (gap === 2) score += 1;
    }
  }
  return score;
}

/** The rule of the game: the card just taken from the discard pile must stay. */
function mayDiscard(view: PlayerView, cardId: string): boolean {
  return cardId !== view.drawnFromDiscard || view.hand.length === 1;
}

/** Says whether the top discard can be melded or laid off straight away. */
function topDiscardPlaysAtOnce(view: PlayerView): boolean {
  const top = view.discard[view.discard.length - 1];
  if (!top) return false;
  return (
    findMeldsWith(view.hand, top).length > 0 || view.melds.some((meld) => canLayOff(meld, [top]))
  );
}

/**
 * The meld to put down next, if the hand holds one. A card taken from the
 * discard pile cannot be discarded this turn, so a meld that uses it comes
 * first. Otherwise the longest meld wins.
 */
function simpleMeld(view: PlayerView): Action | null {
  const taken = view.drawnFromDiscard;
  const usesTaken = (meld: Card[]) => (meld.some((c) => c.id === taken) ? 1 : 0);
  const melds = findMelds(view.hand).sort(
    (a, b) => usesTaken(b) - usesTaken(a) || b.length - a.length,
  );
  const best = melds[0];
  return best ? { type: 'meld', cardIds: best.map((c) => c.id) } : null;
}

/** The first single card that fits a meld on the table, if any. */
function simpleLayOff(view: PlayerView): Action | null {
  for (const card of view.hand) {
    const meldIndex = view.melds.findIndex((meld) => canLayOff(meld, [card]));
    if (meldIndex >= 0) return { type: 'layOff', cardIds: [card.id], meldIndex };
  }
  return null;
}

/** The cards that may be discarded, least useful first, high cards first on ties. */
function simpleDiscardOrder(view: PlayerView): Card[] {
  const hand = view.hand;
  const candidates = hand.filter((c) => mayDiscard(view, c.id));
  candidates.sort(
    (a, b) => usefulness(a, hand) - usefulness(b, hand) || cardValue(b) - cardValue(a),
  );
  return candidates;
}

// ---------------------------------------------------------------------------
// Medium
// ---------------------------------------------------------------------------

function mediumAction(view: PlayerView): Action {
  if (view.phase === 'draw') {
    return topDiscardPlaysAtOnce(view) ? { type: 'drawDiscard' } : { type: 'drawStock' };
  }
  const play = simpleMeld(view) ?? simpleLayOff(view);
  if (play) return play;
  const discard = simpleDiscardOrder(view)[0];
  if (!discard) throw new Error('The bot has no card to discard.');
  return { type: 'discard', cardId: discard.id };
}

// ---------------------------------------------------------------------------
// Easy
// ---------------------------------------------------------------------------

/** Chance that easy notices a discard it could meld or lay off at once. */
const EASY_SPOTS_DISCARD = 0.85;
/** Chance that easy notices a lay-off, checked afresh on every call. */
const EASY_SPOTS_LAY_OFF = 0.85;
/** Chance that easy throws away a card without thinking about it. */
const EASY_CARELESS_DISCARD = 0.25;
/** A careless discard is picked from this many of the least useful cards. */
const EASY_CARELESS_RANGE = 3;

function easyAction(view: PlayerView, rng: Rng): Action {
  if (view.phase === 'draw') {
    const take = topDiscardPlaysAtOnce(view) && rng() < EASY_SPOTS_DISCARD;
    return take ? { type: 'drawDiscard' } : { type: 'drawStock' };
  }

  // A meld in the hand is never missed.
  const meld = simpleMeld(view);
  if (meld) return meld;

  const layOff = simpleLayOff(view);
  if (layOff && rng() < EASY_SPOTS_LAY_OFF) return layOff;

  const candidates = simpleDiscardOrder(view);
  // A careless discard is one of the few least useful cards, not always the
  // least useful one, and takes no account of how many points it is worth.
  const careless = rng() < EASY_CARELESS_DISCARD;
  const range = Math.min(EASY_CARELESS_RANGE, candidates.length);
  const discard = careless ? candidates[Math.floor(rng() * range)] : candidates[0];
  if (!discard) throw new Error('The bot has no card to discard.');
  return { type: 'discard', cardId: discard.id };
}

// ---------------------------------------------------------------------------
// Hard
// ---------------------------------------------------------------------------
//
// Cards are handled as numbers 0 to 51: suit index * 13 + (rank - 1). Two
// cards of one suit that are next to each other in rank differ by exactly 1.

/** Tuning of the hard level. The values were chosen by simulation. */
const HARD = {
  /** Added to a card's point value: every card held is one more to get rid of. */
  cardBase: 4,
  /** Weight of the cards left in the hand. */
  hold: 1,
  /** Extra weight of the cards left in the hand as the opponent nears going out. */
  holdUrgent: 3,
  /** Weight of the expected gain from the next unseen card. */
  outs: 6,
  /** Weight of two-card improvements, which matter early in a round. */
  slowOuts: 1.5,
  /** Value of drawing a card that can be laid off, as a share of an average card. */
  freeShed: 0.5,
  /** Cost of a discard the opponent can probably meld or lay off. */
  danger: 3,
  /** Value of going out, plus a part for each card the opponent holds. */
  out: 20,
  outPerCard: 3,
  /** How much better the discard must be than an average stock card to take it. */
  takeMargin: 0,
};

const SET = 1;
const UP = 2;
const DOWN = 3;

function indexOf(card: Card): number {
  return SUITS.indexOf(card.suit) * 13 + card.rank - 1;
}

function weight(index: number): number {
  return Math.min((index % 13) + 1, 10) + HARD.cardBase;
}

/**
 * Records which cards a meld on the table would accept as a lay-off: the
 * fourth card of a set of three, and the card at each end of a run.
 */
function addAccept(accept: Int8Array, meld: readonly number[]): void {
  const first = meld[0] as number;
  const rank = first % 13;
  if (meld.every((i) => i % 13 === rank)) {
    if (meld.length !== 3) return;
    for (let s = 0; s < 4; s++) {
      const i = s * 13 + rank;
      if (!meld.includes(i) && accept[i] === 0) accept[i] = SET;
    }
    return;
  }
  let lo = first;
  let hi = first;
  for (const i of meld) {
    if (i < lo) lo = i;
    if (i > hi) hi = i;
  }
  if (lo % 13 > 0) accept[lo - 1] = DOWN;
  if (hi % 13 < 12) accept[hi + 1] = UP;
}

/**
 * Lays off every card that fits, including chains such as 6 then 7 on a run
 * that ends in 5. Updates `accept` and returns the cards that are left.
 */
function layOffAll(cards: readonly number[], accept: Int8Array): number[] {
  let rest = cards.slice();
  for (let changed = true; changed; ) {
    changed = false;
    const kept: number[] = [];
    for (const c of rest) {
      const kind = accept[c] as number;
      if (kind === 0) {
        kept.push(c);
        continue;
      }
      changed = true;
      accept[c] = 0;
      if (kind === UP && c % 13 < 12) accept[c + 1] = UP;
      if (kind === DOWN && c % 13 > 0) accept[c - 1] = DOWN;
    }
    rest = kept;
  }
  return rest;
}

interface Plan {
  /** The melds to put down. */
  melds: number[][];
  /** The cards left after those melds and every lay-off. */
  dead: number[];
  deadWeight: number;
  /** What the table accepts once the plan has been carried out. */
  accept: Int8Array;
}

/**
 * Finds the split of the hand into melds that leaves the least deadwood,
 * counting lay-offs on the table and on the new melds. Unlike a search for
 * the longest meld, this can break a long run to free a card for a set.
 */
function bestPlan(hand: readonly number[], tableAccept: Int8Array): Plan {
  // Every candidate meld, as a list of positions in `hand`.
  const candidates: number[][] = [];

  const byRank: number[][] = [];
  for (let r = 0; r < 13; r++) byRank.push([]);
  hand.forEach((c, pos) => (byRank[c % 13] as number[]).push(pos));
  for (const group of byRank) {
    if (group.length < 3) continue;
    candidates.push(group);
    if (group.length === 4) {
      for (let skip = 0; skip < 4; skip++) candidates.push(group.filter((_, i) => i !== skip));
    }
  }

  const order = hand.map((_, pos) => pos).sort((a, b) => (hand[a] as number) - (hand[b] as number));
  for (let start = 0; start < order.length; ) {
    let end = start + 1;
    while (
      end < order.length &&
      (hand[order[end] as number] as number) === (hand[order[end - 1] as number] as number) + 1 &&
      (hand[order[end] as number] as number) % 13 !== 0
    ) {
      end++;
    }
    for (let i = start; i + 3 <= end; i++) {
      for (let j = i + 3; j <= end; j++) candidates.push(order.slice(i, j));
    }
    start = end;
  }

  let best: Plan | null = null;
  const chosen: number[][] = [];

  const evaluate = (used: number): void => {
    const accept = tableAccept.slice();
    const melds = chosen.map((positions) => positions.map((pos) => hand[pos] as number));
    for (const meld of melds) addAccept(accept, meld);
    const dead = layOffAll(
      hand.filter((_, pos) => (used & (1 << pos)) === 0),
      accept,
    );
    let deadWeight = 0;
    for (const c of dead) deadWeight += weight(c);
    if (!best || deadWeight < best.deadWeight) best = { melds, dead, deadWeight, accept };
  };

  const search = (from: number, used: number): void => {
    evaluate(used);
    for (let i = from; i < candidates.length; i++) {
      const positions = candidates[i] as number[];
      let mask = 0;
      for (const pos of positions) mask |= 1 << pos;
      if ((used & mask) !== 0) continue;
      chosen.push(positions);
      search(i + 1, used | mask);
      chosen.pop();
    }
  };
  search(0, 0);

  // The search always evaluates the empty selection, so `best` is set. The
  // cast is needed because the assignment happens inside a closure.
  return best as unknown as Plan;
}

/**
 * Adds up, over every pair of cards that would form a meld with `card`, the
 * chance that both cards of the pair are where `chance` says they might be.
 */
function pairChance(card: number, chance: Float64Array): number {
  const rank = card % 13;
  let sum = 0;

  let a = 0;
  for (let s = 0; s < 4; s++) {
    const i = s * 13 + rank;
    if (i === card) continue;
    const p = chance[i] as number;
    // Sum of products of all pairs, built up one card at a time.
    sum += p * a;
    a += p;
  }

  const down2 = rank >= 2 ? (chance[card - 2] as number) : 0;
  const down1 = rank >= 1 ? (chance[card - 1] as number) : 0;
  const up1 = rank <= 11 ? (chance[card + 1] as number) : 0;
  const up2 = rank <= 10 ? (chance[card + 2] as number) : 0;
  return sum + down2 * down1 + down1 * up1 + up1 * up2;
}

/** What the hard level knows, worked out once per decision. */
interface Knowledge {
  /** Cards that are in the stock or in the hidden part of the opponent's hand. */
  unseen: number[];
  /** 1 for each unseen card, 0 otherwise. */
  unseenFlag: Float64Array;
  /** For each card, the chance that the opponent holds it. */
  opponentChance: Float64Array;
  opponentCount: number;
  tableAccept: Int8Array;
}

function gatherKnowledge(view: PlayerView): Knowledge {
  const unseenFlag = new Float64Array(52).fill(1);
  for (const card of view.hand) unseenFlag[indexOf(card)] = 0;
  for (const card of view.discard) unseenFlag[indexOf(card)] = 0;
  for (const card of view.opponentPickups) unseenFlag[indexOf(card)] = 0;
  const tableAccept = new Int8Array(52);
  for (const meld of view.melds) {
    const indexes = meld.cards.map(indexOf);
    for (const i of indexes) unseenFlag[i] = 0;
    addAccept(tableAccept, indexes);
  }
  const unseen: number[] = [];
  for (let i = 0; i < 52; i++) if (unseenFlag[i] === 1) unseen.push(i);

  const hidden = Math.max(0, view.opponentCount - view.opponentPickups.length);
  const share = unseen.length > 0 ? Math.min(1, hidden / unseen.length) : 0;
  const opponentChance = new Float64Array(52);
  for (const i of unseen) opponentChance[i] = share;
  for (const card of view.opponentPickups) opponentChance[indexOf(card)] = 1;

  return { unseen, unseenFlag, opponentChance, opponentCount: view.opponentCount, tableAccept };
}

const inHand = new Uint8Array(52);

/**
 * Scores a hand of deadwood (no melds or lay-offs left in it) after the
 * discard: the higher, the better. `skip` names an unseen card that is
 * assumed to have been drawn already, or -1.
 */
function handScore(dead: readonly number[], accept: Int8Array, know: Knowledge, skip: number): number {
  let held = 0;
  for (const c of dead) {
    inHand[c] = 1;
    held += weight(c);
  }
  const free = dead.length > 0 ? (HARD.freeShed * held) / dead.length : 0;

  // What the next unseen card would let the hand get rid of.
  let outs = 0;
  for (const u of know.unseen) {
    if (u === skip) continue;
    const rank = u % 13;
    const suitStart = u - rank;

    let count = 0;
    let setGain = 0;
    for (let i = rank; i < 52; i += 13) {
      if (inHand[i] === 1) {
        count++;
        setGain += weight(i);
      }
    }
    let gain = count >= 2 ? setGain : 0;

    count = 0;
    let runGain = 0;
    for (let i = u - 1; i >= suitStart && inHand[i] === 1; i--) {
      count++;
      runGain += weight(i);
    }
    for (let i = u + 1; i < suitStart + 13 && inHand[i] === 1; i++) {
      count++;
      runGain += weight(i);
    }
    if (count >= 2 && runGain > gain) gain = runGain;

    const kind = accept[u] as number;
    if (kind !== 0) {
      let layGain = free;
      if (kind === UP) {
        for (let i = u + 1; i < suitStart + 13 && inHand[i] === 1; i++) layGain += weight(i);
      } else if (kind === DOWN) {
        for (let i = u - 1; i >= suitStart && inHand[i] === 1; i--) layGain += weight(i);
      }
      if (layGain > gain) gain = layGain;
    }
    outs += gain;
  }

  // Cards that need two more unseen cards: slower, but still alive.
  let slow = 0;
  for (const c of dead) slow += pairChance(c, know.unseenFlag) * weight(c);

  for (const c of dead) inHand[c] = 0;

  const n = Math.max(1, know.unseen.length);
  const hold = HARD.hold + HARD.holdUrgent / Math.max(1, know.opponentCount);
  return -hold * held + (HARD.outs * outs) / n + (HARD.slowOuts * slow) / n;
}

/** The expected cost of handing `card` to the opponent by discarding it. */
function dangerOf(card: number, accept: Int8Array, know: Knowledge): number {
  const chance = accept[card] !== 0 ? 1 : Math.min(1, pairChance(card, know.opponentChance));
  return HARD.danger * chance;
}

interface Outcome {
  score: number;
  plan: Plan;
  /** The card to discard after carrying out the plan, or -1 when none is left. */
  discard: number;
}

/**
 * Works out the best way to play a hand that has just drawn: the meld plan,
 * then the discard. `forbidden` is the card taken from the discard pile, which
 * may not be discarded unless it is the last card.
 */
function bestPlay(hand: readonly number[], forbidden: number, know: Knowledge, skip: number): Outcome {
  const plan = bestPlan(hand, know.tableAccept);
  const dead = plan.dead;
  const goingOut = HARD.out + HARD.outPerCard * know.opponentCount;
  if (dead.length === 0) return { score: goingOut, plan, discard: -1 };
  if (dead.length === 1) return { score: goingOut, plan, discard: dead[0] as number };

  let best = -Infinity;
  let discard = -1;
  for (const d of dead) {
    if (d === forbidden) continue;
    const rest = dead.filter((c) => c !== d);
    const score = handScore(rest, plan.accept, know, skip) - dangerOf(d, plan.accept, know);
    if (score > best) {
      best = score;
      discard = d;
    }
  }
  return { score: best, plan, discard };
}

function hardAction(view: PlayerView): Action {
  const know = gatherKnowledge(view);
  const cardAt = new Map<number, Card>();
  for (const card of view.hand) cardAt.set(indexOf(card), card);
  const hand = view.hand.map(indexOf);

  if (view.phase === 'draw') {
    const top = view.discard[view.discard.length - 1];
    if (!top) return { type: 'drawStock' };
    const topIndex = indexOf(top);
    const withTop = bestPlay([...hand, topIndex], topIndex, know, -1);

    // The stock is a random part of the unseen cards. When it is empty, the
    // discard pile below its top card is shuffled to replace it.
    let pool = know.unseen;
    if (view.stockCount === 0) {
      if (view.discard.length <= 1 || view.recycles >= MAX_RECYCLES) {
        // Drawing from the stock would end the round with no score.
        const take = withTop.discard === -1 || withTop.plan.dead.length <= 1;
        return take || topDiscardPlaysAtOnce(view) ? { type: 'drawDiscard' } : { type: 'drawStock' };
      }
      pool = view.discard.slice(0, -1).map(indexOf);
    }
    if (pool.length === 0) return { type: 'drawStock' };

    let fromStock = 0;
    for (const u of pool) fromStock += bestPlay([...hand, u], -1, know, u).score;
    fromStock /= pool.length;

    return withTop.score > fromStock + HARD.takeMargin ? { type: 'drawDiscard' } : { type: 'drawStock' };
  }

  const taken = view.hand.find((c) => c.id === view.drawnFromDiscard);
  const play = bestPlay(hand, taken ? indexOf(taken) : -1, know, -1);

  const meld = play.plan.melds[0];
  if (meld) return { type: 'meld', cardIds: meld.map((i) => (cardAt.get(i) as Card).id) };

  const layOff = simpleLayOff(view);
  if (layOff) return layOff;

  const discard = cardAt.get(play.discard);
  if (!discard) throw new Error('The bot has no card to discard.');
  return { type: 'discard', cardId: discard.id };
}
