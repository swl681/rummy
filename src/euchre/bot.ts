import { SUITS, type Card, type Rng, type Suit } from '../game/cards';
import {
  cardPower,
  createEuchreDeck,
  effectiveSuit,
  isTrump,
  nextSeat,
  partnerOf,
  sameColour,
  teamOf,
  winningPlay,
  type Action,
  type EuchreState,
  type Play,
  type Seat,
} from './game';
import { viewFor, type EuchreView } from './view';

/**
 * The numbers the bot bids by. Hand strength is an estimate of the tricks
 * the hand should take, so the thresholds read as "tricks I expect to take
 * myself before I count on my partner".
 */
const TUNING = {
  /** Strength needed to order up, by seats after the dealer (0 is the dealer). */
  order: [2.1, 2.35, 2.25, 2.45],
  /** Strength needed to name a suit in round two, by seats after the dealer. */
  call: [0, 2.0, 2.15, 2.1],
  /** How much of the turned card's worth counts for us when partner picks it up. */
  partnerUp: 0.5,
  /** How much of the turned card's worth counts against us when an opponent picks it up. */
  opponentUp: 0.6,
  /** Round two: bonus for the suit of the same colour as the turned-down card, for the dealer's opponents. */
  next: 0.2,
  /** Strength needed to go alone. */
  alone: 4.2,
} as const;

const DECK: readonly Card[] = createEuchreDeck();

/** A card's rank within its own suit in play. Higher wins. */
function power(card: Card, trump: Suit): number {
  return cardPower(card, trump, effectiveSuit(card, trump));
}

/** Rough chance that a trump takes a trick, by its power. */
function trumpWorth(card: Card, trump: Suit): number {
  const p = power(card, trump);
  if (p === 300) return 1;
  if (p === 299) return 0.9;
  return [0.45, 0.5, 0.5, 0.55, 0.65, 0.75][p - 200] ?? 0.5;
}

/**
 * Estimates how many tricks five cards should take with the given trump:
 * trumps by rank, a bonus for length in trump, off-suit aces and guarded
 * kings, and a little for each void that the trumps can ruff.
 */
export function handStrength(hand: readonly Card[], trump: Suit): number {
  let total = 0;
  let trumps = 0;
  let hasRight = false;
  const length: Record<Suit, number> = { S: 0, H: 0, D: 0, C: 0 };
  for (const card of hand) length[effectiveSuit(card, trump)] += 1;
  for (const card of hand) {
    if (isTrump(card, trump)) {
      trumps += 1;
      total += trumpWorth(card, trump);
      if (power(card, trump) === 300) hasRight = true;
      continue;
    }
    if (card.rank === 1) {
      total += length[card.suit] <= 2 ? 0.65 : 0.4;
    } else if (card.rank === 13) {
      const withAce = hand.some((other) => other.rank === 1 && other.suit === card.suit);
      total += withAce ? 0.3 : length[card.suit] <= 2 ? 0.2 : 0.1;
    }
  }
  if (trumps === 1 && !hasRight) total -= 0.25;
  if (trumps >= 3) total += 0.3 * (trumps - 2);
  if (trumps >= 2) {
    const voids = SUITS.filter((suit) => suit !== trump && length[suit] === 0).length;
    total += 0.2 * Math.min(voids, 2);
  }
  return total;
}

/** Picks the card that leaves the strongest hand, never a trump if it can be helped. */
function bestDiscard(hand: readonly Card[], trump: Suit): { card: Card; strength: number } {
  const offSuit = hand.filter((card) => !isTrump(card, trump));
  const pool = offSuit.length > 0 ? offSuit : hand;
  let best: { card: Card; strength: number } | null = null;
  for (const card of pool) {
    const rest = hand.filter((other) => other.id !== card.id);
    const strength = handStrength(rest, trump);
    if (
      best === null ||
      strength > best.strength + 1e-9 ||
      (Math.abs(strength - best.strength) <= 1e-9 && power(card, trump) < power(best.card, trump))
    ) {
      best = { card, strength };
    }
  }
  if (best === null) throw new Error('The bot has no card to discard.');
  return best;
}

function find(view: EuchreView, wanted: Action): Action {
  const found = view.legal.find((action) => {
    if (action.type !== wanted.type) return false;
    if (action.type === 'pass') return true;
    if (action.type === 'orderUp' && wanted.type === 'orderUp') return action.alone === wanted.alone;
    if (action.type === 'call' && wanted.type === 'call') {
      return action.alone === wanted.alone && action.suit === wanted.suit;
    }
    if ((action.type === 'discard' || action.type === 'play') && 'cardId' in wanted) {
      return action.cardId === wanted.cardId;
    }
    return false;
  });
  if (!found) throw new Error('The bot chose an action that is not legal.');
  return found;
}

function bidFirstRound(view: EuchreView): Action {
  const up = view.upcard;
  if (!up) return find(view, { type: 'pass' });
  const trump = up.suit;
  const seatsAfterDealer = (view.me - view.dealer + 4) % 4;
  const own = handStrength(view.hand, trump);
  const upWorth = trumpWorth(up, trump);
  let strength: number;
  let aloneStrength: number;
  if (view.me === view.dealer) {
    strength = bestDiscard([...view.hand, up], trump).strength;
    aloneStrength = strength;
  } else if (partnerOf(view.me) === view.dealer) {
    strength = own + TUNING.partnerUp * upWorth;
    // Alone, the partner's pickup is out of play and helps nobody.
    aloneStrength = own;
  } else {
    strength = own - TUNING.opponentUp * upWorth;
    aloneStrength = strength;
  }
  if (aloneStrength >= TUNING.alone) return find(view, { type: 'orderUp', alone: true });
  if (strength >= (TUNING.order[seatsAfterDealer] ?? 9)) {
    return find(view, { type: 'orderUp', alone: false });
  }
  return find(view, { type: 'pass' });
}

function bidSecondRound(view: EuchreView): Action {
  const seatsAfterDealer = (view.me - view.dealer + 4) % 4;
  const turned = view.turnedDown?.suit ?? null;
  let bestSuit: Suit | null = null;
  let bestStrength = -Infinity;
  for (const suit of SUITS) {
    if (!view.legal.some((action) => action.type === 'call' && action.suit === suit)) continue;
    let strength = handStrength(view.hand, suit);
    // The dealer's side turned that colour down, so its jacks are less likely to be there.
    if (turned !== null && suit === sameColour(turned) && seatsAfterDealer % 2 === 1) {
      strength += TUNING.next;
    }
    if (strength > bestStrength) {
      bestStrength = strength;
      bestSuit = suit;
    }
  }
  const mayPass = view.legal.some((action) => action.type === 'pass');
  if (bestSuit === null) return find(view, { type: 'pass' });
  if (handStrength(view.hand, bestSuit) >= TUNING.alone) {
    return find(view, { type: 'call', suit: bestSuit, alone: true });
  }
  if (!mayPass || bestStrength >= (TUNING.call[seatsAfterDealer] ?? 9)) {
    return find(view, { type: 'call', suit: bestSuit, alone: false });
  }
  return find(view, { type: 'pass' });
}

/** What the bot has worked out about the hand in play, all from the view. */
interface Table {
  view: EuchreView;
  me: Seat;
  trump: Suit;
  hand: Card[];
  /** Cards not yet seen: in another hand or face down. */
  unseen: Card[];
  /** Suits each seat has shown it does not hold, by failing to follow. */
  voids: [Set<Suit>, Set<Suit>, Set<Suit>, Set<Suit>];
  /** The seat sitting out, if someone went alone. */
  out: Seat | null;
  /** My partner, if they are playing this hand. */
  partner: Seat | null;
  opponents: Seat[];
  onMakersSide: boolean;
}

function readTable(view: EuchreView, trump: Suit): Table {
  const seen = new Set<string>(view.hand.map((card) => card.id));
  if (view.turnedDown) seen.add(view.turnedDown.id);
  const voids: Table['voids'] = [new Set(), new Set(), new Set(), new Set()];
  const tricks: Play[][] = [...view.completed.map((trick) => trick.plays), view.trick];
  for (const plays of tricks) {
    const first = plays[0];
    if (!first) continue;
    const led = effectiveSuit(first.card, trump);
    for (const play of plays) {
      seen.add(play.card.id);
      if (effectiveSuit(play.card, trump) !== led) voids[play.seat].add(led);
    }
  }
  const out = view.alone && view.maker !== null ? partnerOf(view.maker) : null;
  const partnerSeat = partnerOf(view.me);
  const opponents = [nextSeat(view.me), nextSeat(partnerSeat)].filter((seat) => seat !== out);
  return {
    view,
    me: view.me,
    trump,
    hand: view.hand,
    unseen: DECK.filter((card) => !seen.has(card.id)),
    voids,
    out,
    partner: partnerSeat === out ? null : partnerSeat,
    opponents,
    onMakersSide: view.maker !== null && teamOf(view.maker) === teamOf(view.me),
  };
}

function suitOf(table: Table, card: Card): Suit {
  return effectiveSuit(card, table.trump);
}

/** True if no unseen card of the same suit outranks this one. */
function isBoss(table: Table, card: Card): boolean {
  const suit = suitOf(table, card);
  const p = power(card, table.trump);
  return !table.unseen.some((other) => suitOf(table, other) === suit && power(other, table.trump) > p);
}

/** True if the seat could still hold a card of the suit, as far as anyone can tell. */
function mayHold(table: Table, seat: Seat, suit: Suit): boolean {
  if (table.voids[seat].has(suit)) return false;
  return table.unseen.some((card) => suitOf(table, card) === suit);
}

function byPowerAscending(table: Table, cards: readonly Card[]): Card[] {
  return cards.slice().sort((a, b) => power(a, table.trump) - power(b, table.trump) || (a.id < b.id ? -1 : 1));
}

/**
 * How much the hand would miss a card, for choosing what to throw away or
 * lead when nothing better offers. Trumps and winners cost most; emptying a
 * suit while holding trump is worth a little.
 */
function keepValue(table: Table, card: Card): number {
  const trump = table.trump;
  if (isTrump(card, trump)) return 100 + power(card, trump);
  const suit = suitOf(table, card);
  const inSuit = table.hand.filter((other) => suitOf(table, other) === suit);
  let value = power(card, trump) - 100;
  if (isBoss(table, card)) value += 20;
  const holdsTrump = table.hand.some((other) => isTrump(other, trump));
  if (inSuit.length === 1 && holdsTrump) value -= 1.5;
  // Do not strip the guard from a king that might yet win.
  if (inSuit.length === 2 && card.rank !== 13 && inSuit.some((other) => other.rank === 13)) {
    const aceGone = !table.unseen.some((other) => other.suit === suit && other.rank === 1);
    if (!aceGone) value += 2;
  }
  return value;
}

function leastUseful(table: Table, cards: readonly Card[]): Card {
  let best: Card | null = null;
  let bestValue = Infinity;
  for (const card of byPowerAscending(table, cards)) {
    const value = keepValue(table, card);
    if (value < bestValue) {
      bestValue = value;
      best = card;
    }
  }
  if (best === null) throw new Error('The bot has no card to play.');
  return best;
}

function chooseLead(table: Table, legal: readonly Card[]): Card {
  const { trump, view } = table;
  const trumps = byPowerAscending(table, legal.filter((card) => isTrump(card, trump))).reverse();
  const offSuit = legal.filter((card) => !isTrump(card, trump));
  const opponentsMayHaveTrump = table.opponents.some((seat) => mayHold(table, seat, trump));
  const topTrump = trumps[0];

  if (!opponentsMayHaveTrump) {
    // Nobody can ruff: cash the winners, off-suit first so partner keeps their trumps.
    const winners = byPowerAscending(table, offSuit.filter((card) => isBoss(table, card))).reverse();
    if (winners[0]) return winners[0];
    if (topTrump && offSuit.length === 0) return topTrump;
  } else if (table.onMakersSide && topTrump) {
    // Draw trumps with the top one. The maker's partner leads trump to the maker early on.
    if (isBoss(table, topTrump)) return topTrump;
    if (view.maker === table.me && trumps.length >= 3) return topTrump;
    if (view.maker !== table.me && view.completed.length === 0 && trumps.length <= 2) return topTrump;
  }

  // Off-suit winners that are likely to go round without being ruffed.
  let ace: Card | null = null;
  let aceChance = -Infinity;
  for (const card of offSuit) {
    if (!isBoss(table, card)) continue;
    const suit = suitOf(table, card);
    const left = table.unseen.filter((other) => suitOf(table, other) === suit).length;
    const ruffers = table.opponents.filter(
      (seat) => table.voids[seat].has(suit) && mayHold(table, seat, trump),
    ).length;
    if (ruffers > 0 || left < 2) continue;
    const chance = left + power(card, trump) / 1000;
    if (chance > aceChance) {
      aceChance = chance;
      ace = card;
    }
  }
  if (ace) return ace;

  if (offSuit.length === 0) {
    const lowest = trumps[trumps.length - 1];
    if (!topTrump || !lowest) throw new Error('The bot has no card to lead.');
    return table.onMakersSide ? topTrump : lowest;
  }

  // Otherwise something safe: low, away from suits the opponents can ruff,
  // towards suits partner can ruff, and not a king under an unplayed ace.
  let best: Card | null = null;
  let bestCost = Infinity;
  for (const card of byPowerAscending(table, offSuit)) {
    const suit = suitOf(table, card);
    let cost = keepValue(table, card);
    if (!isBoss(table, card) && card.rank === 13) cost += 3;
    if (table.opponents.some((seat) => table.voids[seat].has(suit) && mayHold(table, seat, trump))) {
      cost += 4;
    }
    if (table.partner !== null && table.voids[table.partner].has(suit) && mayHold(table, table.partner, trump)) {
      cost -= 4;
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = card;
    }
  }
  if (best === null) throw new Error('The bot has no card to lead.');
  return best;
}

/** The seats that play to this trick after me. */
function seatsAfterMe(table: Table): Seat[] {
  const size = table.view.alone ? 3 : 4;
  const left = size - table.view.trick.length - 1;
  const seats: Seat[] = [];
  let seat = table.me;
  while (seats.length < left) {
    seat = nextSeat(seat);
    if (seat !== table.out) seats.push(seat);
  }
  return seats;
}

function chooseFollow(table: Table, legal: readonly Card[]): Card {
  const { trump, view } = table;
  const first = view.trick[0];
  const winning = winningPlay(view.trick, trump);
  if (!first || !winning) return chooseLead(table, legal);
  const led = effectiveSuit(first.card, trump);
  const winningPower = cardPower(winning.card, trump, led);
  const later = seatsAfterMe(table);
  const opponentsLater = later.filter((seat) => table.opponents.includes(seat));
  const following = legal.some((card) => suitOf(table, card) === led);
  const winners = legal
    .filter((card) => cardPower(card, trump, led) > winningPower)
    .sort((a, b) => cardPower(a, trump, led) - cardPower(b, trump, led));
  const cheapest = winners[0];
  const low = following ? (byPowerAscending(table, legal)[0] as Card) : leastUseful(table, legal);

  /** Could a later opponent beat a card that is winning with this power? */
  const beatable = (card: Card): boolean => {
    const p = cardPower(card, trump, led);
    const cardIsTrump = isTrump(card, trump);
    return opponentsLater.some((seat) => {
      const higher = table.unseen.some(
        (other) =>
          cardPower(other, trump, led) > p &&
          suitOf(table, other) === (cardIsTrump ? trump : led),
      );
      if (higher && !table.voids[seat].has(cardIsTrump ? trump : led)) return true;
      // An off-suit winner can be ruffed by a player who has run out of the suit.
      if (!cardIsTrump && led !== trump && mayHold(table, seat, trump)) {
        return table.voids[seat].has(led) || !isBossInLed(card);
      }
      return false;
    });
  };
  /** True if no unseen card of the suit led outranks this card of that suit. */
  const isBossInLed = (card: Card): boolean => {
    const p = cardPower(card, trump, led);
    return !table.unseen.some((other) => suitOf(table, other) === led && cardPower(other, trump, led) > p);
  };

  if (table.partner !== null && winning.seat === table.partner) {
    if (opponentsLater.length === 0 || !cheapest) return low;
    if (!beatable(winning.card)) return low;
    if (following) {
      // Take over only with a card that is safer than partner's.
      const safer = winners.find((card) => isBossInLed(card));
      return safer && !isBossInLed(winning.card) ? safer : low;
    }
    // Void in the suit: ruff a shaky winner cheaply, leave a good one alone.
    if (isTrump(winning.card, trump) || isBossInLed(winning.card)) return low;
    return isTrump(cheapest, trump) ? cheapest : low;
  }

  if (!cheapest) return low;
  if (opponentsLater.length === 0 || following) {
    if (following && opponentsLater.length > 0 && led !== trump) {
      // Second or third to play: prefer a winner that cannot be beaten in the suit.
      const safe = winners.find((card) => isBossInLed(card));
      if (safe) return safe;
    }
    return cheapest;
  }
  // Ruffing with players still to come: the cheapest trump does, unless the
  // next opponent is known to be out of the suit too and could overruff.
  const overruffers = opponentsLater.filter(
    (seat) => table.voids[seat].has(led) && mayHold(table, seat, trump),
  );
  if (overruffers.length > 0) {
    const boss = winners.find((card) => isBoss(table, card));
    if (boss) return boss;
  }
  return cheapest;
}

function choosePlay(view: EuchreView): Action {
  const trump = view.trump;
  const legal: Card[] = [];
  for (const action of view.legal) {
    if (action.type !== 'play') continue;
    const card = view.hand.find((c) => c.id === action.cardId);
    if (card) legal.push(card);
  }
  const only = legal[0];
  if (trump === null || !only) throw new Error('The bot has no card to play.');
  if (legal.length === 1) return find(view, { type: 'play', cardId: only.id });
  const table = readTable(view, trump);
  const card = view.trick.length === 0 ? chooseLead(table, legal) : chooseFollow(table, legal);
  return find(view, { type: 'play', cardId: card.id });
}

/**
 * Chooses an action from what the player can see: the view and nothing
 * else. The choice is fully determined by the view; `rng` is accepted so
 * callers can pass one, but no decision is left to chance.
 */
export function chooseAction(view: EuchreView, rng: Rng = Math.random): Action {
  void rng;
  if (view.legal.length === 0) throw new Error('The bot has no legal action.');
  switch (view.phase) {
    case 'bid1':
      return bidFirstRound(view);
    case 'bid2':
      return bidSecondRound(view);
    case 'discard': {
      if (view.trump === null) throw new Error('There is no trump to discard by.');
      return find(view, { type: 'discard', cardId: bestDiscard(view.hand, view.trump).card.id });
    }
    case 'play':
      return choosePlay(view);
    default:
      throw new Error('The bot has no legal action.');
  }
}

/** Chooses the next action for the player whose turn it is. */
export function euchreBotAction(state: EuchreState, rng: Rng = Math.random): Action {
  return chooseAction(viewFor(state), rng);
}
