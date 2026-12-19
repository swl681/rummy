import { createDeck, shuffle, SUITS, type Card, type Rng, type Suit } from '../game/cards';

/** Seats go clockwise: 0 is the human, 1 is on their left, 2 is their partner, 3 is on their right. */
export type Seat = 0 | 1 | 2 | 3;
/** Team 0 is seats 0 and 2. Team 1 is seats 1 and 3. */
export type Team = 0 | 1;

export const SEATS: readonly Seat[] = [0, 1, 2, 3];

export function teamOf(seat: Seat): Team {
  return (seat % 2) as Team;
}

export function partnerOf(seat: Seat): Seat {
  return ((seat + 2) % 4) as Seat;
}

export function nextSeat(seat: Seat): Seat {
  return ((seat + 1) % 4) as Seat;
}

/**
 * bid1: players may order up the turned card or pass.
 * bid2: the card was turned down; players may name another suit or pass.
 * discard: the dealer has picked up the turned card and must discard.
 * play: tricks are being played.
 * handOver: the hand has been scored; `result` is set.
 * gameOver: the hand has been scored and a side has reached the target.
 */
export type Phase = 'bid1' | 'bid2' | 'discard' | 'play' | 'handOver' | 'gameOver';

export interface Play {
  seat: Seat;
  card: Card;
}

export interface Trick {
  plays: Play[];
  winner: Seat;
}

/** One entry in the public record of the bidding. */
export type Bid =
  | { seat: Seat; type: 'pass' }
  | { seat: Seat; type: 'orderUp'; alone: boolean }
  | { seat: Seat; type: 'call'; suit: Suit; alone: boolean };

export interface HandResult {
  /** The team that made trump. */
  makers: Team;
  /** Tricks taken by each team. */
  tricks: [number, number];
  /** The team that scored, and how much. */
  winner: Team;
  points: number;
  euchred: boolean;
  alone: boolean;
}

export interface EuchreState {
  hands: [Card[], Card[], Card[], Card[]];
  /** The card turned face up, while the first round of bidding lasts. */
  upcard: Card | null;
  /** The turned card after everyone passed on it. Its suit may not be named. */
  turnedDown: Card | null;
  /** Face-down cards out of play: the three left after the deal and the dealer's discard. */
  buried: Card[];
  /**
   * Id of the turned card while the dealer holds it. Everyone saw the dealer
   * pick it up, so it stays public until it is played or discarded.
   */
  pickedUp: string | null;
  dealer: Seat;
  turn: Seat;
  phase: Phase;
  trump: Suit | null;
  /** The player who ordered up or named trump. */
  maker: Seat | null;
  /** The maker plays without their partner, who sits out. */
  alone: boolean;
  /** Cards played to the trick in progress. */
  trick: Play[];
  /** Finished tricks of this hand, oldest first. */
  completed: Trick[];
  tricksWon: [number, number];
  /** The bidding of this hand, in order. */
  bids: Bid[];
  scores: [number, number];
  /** Hand number, from 1. */
  hand: number;
  result: HandResult | null;
  target: number;
}

export type Action =
  | { type: 'pass' }
  | { type: 'orderUp'; alone: boolean }
  | { type: 'call'; suit: Suit; alone: boolean }
  | { type: 'discard'; cardId: string }
  | { type: 'play'; cardId: string };

/** Thrown when an action breaks the rules. The message is fit to show a player. */
export class RuleError extends Error {}

export const HAND_SIZE = 5;
export const TRICKS_PER_HAND = 5;
export const DEFAULT_TARGET = 10;
const EUCHRE_RANKS = [9, 10, 11, 12, 13, 1];
const JACK = 11;

export function createEuchreDeck(): Card[] {
  return createDeck().filter((card) => EUCHRE_RANKS.includes(card.rank));
}

/** The other suit of the same colour. */
export function sameColour(suit: Suit): Suit {
  return ({ S: 'C', C: 'S', H: 'D', D: 'H' } as const)[suit];
}

export function isRightBower(card: Card, trump: Suit | null): boolean {
  return trump !== null && card.rank === JACK && card.suit === trump;
}

export function isLeftBower(card: Card, trump: Suit | null): boolean {
  return trump !== null && card.rank === JACK && card.suit === sameColour(trump);
}

/** The suit a card belongs to in play: the left bower is a trump. */
export function effectiveSuit(card: Card, trump: Suit | null): Suit {
  return trump !== null && isLeftBower(card, trump) ? trump : card.suit;
}

export function isTrump(card: Card, trump: Suit | null): boolean {
  return trump !== null && effectiveSuit(card, trump) === trump;
}

/** 9 is lowest (0) and the ace highest (5), ignoring bowers. */
function plainOrder(card: Card): number {
  return EUCHRE_RANKS.indexOf(card.rank);
}

/**
 * How strong a card is in a trick where `led` was the suit led. A higher
 * number wins. Cards that are neither trump nor of the suit led score below
 * every card that is, so they can never win.
 */
export function cardPower(card: Card, trump: Suit | null, led: Suit): number {
  if (isRightBower(card, trump)) return 300;
  if (isLeftBower(card, trump)) return 299;
  const suit = effectiveSuit(card, trump);
  if (suit === trump) return 200 + plainOrder(card);
  if (suit === led) return 100 + plainOrder(card);
  return plainOrder(card);
}

/** The seat that sits out this hand, if the maker is going alone. */
export function sittingOut(state: EuchreState): Seat | null {
  return state.alone && state.maker !== null ? partnerOf(state.maker) : null;
}

function nextActive(state: EuchreState, seat: Seat): Seat {
  const out = sittingOut(state);
  let next = nextSeat(seat);
  if (next === out) next = nextSeat(next);
  return next;
}

/** The suit led to the trick in progress, or null if nothing has been led. */
export function ledSuit(state: EuchreState): Suit | null {
  const first = state.trick[0];
  return first ? effectiveSuit(first.card, state.trump) : null;
}

/** The cards the given player may play now: they must follow suit if they can. */
export function legalPlays(state: EuchreState, seat: Seat = state.turn): Card[] {
  const hand = state.hands[seat];
  const led = ledSuit(state);
  if (led === null) return hand.slice();
  const follow = hand.filter((card) => effectiveSuit(card, state.trump) === led);
  return follow.length > 0 ? follow : hand.slice();
}

/** The play that is winning the given cards, in the order they were played. */
export function winningPlay(plays: readonly Play[], trump: Suit | null): Play | null {
  const first = plays[0];
  if (!first) return null;
  const led = effectiveSuit(first.card, trump);
  let best = first;
  for (const play of plays) {
    if (cardPower(play.card, trump, led) > cardPower(best.card, trump, led)) best = play;
  }
  return best;
}

/** Every action the player whose turn it is may take. */
export function legalActions(state: EuchreState): Action[] {
  switch (state.phase) {
    case 'bid1':
      return [{ type: 'pass' }, { type: 'orderUp', alone: false }, { type: 'orderUp', alone: true }];
    case 'bid2': {
      const actions: Action[] = state.turn === state.dealer ? [] : [{ type: 'pass' }];
      for (const suit of SUITS) {
        if (suit === state.turnedDown?.suit) continue;
        actions.push({ type: 'call', suit, alone: false }, { type: 'call', suit, alone: true });
      }
      return actions;
    }
    case 'discard':
      return state.hands[state.turn].map((card) => ({ type: 'discard', cardId: card.id }));
    case 'play':
      return legalPlays(state).map((card) => ({ type: 'play', cardId: card.id }));
    default:
      return [];
  }
}

function deal(state: EuchreState, rng: Rng): void {
  const deck = shuffle(createEuchreDeck(), rng);
  state.hands = [
    deck.splice(0, HAND_SIZE),
    deck.splice(0, HAND_SIZE),
    deck.splice(0, HAND_SIZE),
    deck.splice(0, HAND_SIZE),
  ];
  state.upcard = deck.shift() as Card;
  state.buried = deck;
  state.turnedDown = null;
  state.pickedUp = null;
  state.turn = nextSeat(state.dealer);
  state.phase = 'bid1';
  state.trump = null;
  state.maker = null;
  state.alone = false;
  state.trick = [];
  state.completed = [];
  state.tricksWon = [0, 0];
  state.bids = [];
  state.result = null;
}

export function newEuchre(rng: Rng = Math.random, target = DEFAULT_TARGET): EuchreState {
  const state: EuchreState = {
    hands: [[], [], [], []],
    upcard: null,
    turnedDown: null,
    buried: [],
    pickedUp: null,
    dealer: Math.floor(rng() * 4) as Seat,
    turn: 0,
    phase: 'bid1',
    trump: null,
    maker: null,
    alone: false,
    trick: [],
    completed: [],
    tricksWon: [0, 0],
    bids: [],
    scores: [0, 0],
    hand: 1,
    result: null,
    target,
  };
  deal(state, rng);
  return state;
}

/** Deals the next hand. The deal passes to the left. */
export function nextHand(prev: EuchreState, rng: Rng = Math.random): EuchreState {
  if (prev.phase !== 'handOver') throw new RuleError('The hand is not over.');
  const state = structuredClone(prev);
  state.hand += 1;
  state.dealer = nextSeat(state.dealer);
  deal(state, rng);
  return state;
}

function startPlay(state: EuchreState): void {
  state.phase = 'play';
  state.turn = nextActive(state, state.dealer);
}

function finishHand(state: EuchreState): void {
  const makers = teamOf(state.maker as Seat);
  const defenders = (1 - makers) as Team;
  const taken = state.tricksWon[makers];
  let winner: Team;
  let points: number;
  if (taken >= 3) {
    winner = makers;
    points = taken === TRICKS_PER_HAND ? (state.alone ? 4 : 2) : 1;
  } else {
    winner = defenders;
    points = 2;
  }
  state.scores[winner] += points;
  state.result = {
    makers,
    tricks: [state.tricksWon[0], state.tricksWon[1]],
    winner,
    points,
    euchred: winner !== makers,
    alone: state.alone,
  };
  state.phase = state.scores[winner] >= state.target ? 'gameOver' : 'handOver';
}

function takeFromHand(state: EuchreState, seat: Seat, cardId: string): Card {
  const hand = state.hands[seat];
  const index = hand.findIndex((card) => card.id === cardId);
  if (index < 0) throw new RuleError('That card is not in the hand.');
  if (state.pickedUp === cardId) state.pickedUp = null;
  return hand.splice(index, 1)[0] as Card;
}

function requirePhase(state: EuchreState, ...phases: Phase[]): void {
  if (phases.includes(state.phase)) return;
  if (state.phase === 'handOver' || state.phase === 'gameOver') {
    throw new RuleError('The hand is over.');
  }
  throw new RuleError('You cannot do that now.');
}

/**
 * Applies an action for the player whose turn it is and returns the new
 * state. The input state is not changed. Throws RuleError if the action is
 * illegal.
 */
export function applyAction(prev: EuchreState, action: Action): EuchreState {
  const state = structuredClone(prev);
  const seat = state.turn;

  switch (action.type) {
    case 'pass': {
      requirePhase(state, 'bid1', 'bid2');
      if (state.phase === 'bid2' && seat === state.dealer) {
        throw new RuleError('The dealer must name trump.');
      }
      state.bids.push({ seat, type: 'pass' });
      if (state.phase === 'bid1' && seat === state.dealer) {
        // Everyone passed on the turned card.
        state.turnedDown = state.upcard;
        state.upcard = null;
        state.phase = 'bid2';
      }
      state.turn = nextSeat(seat);
      return state;
    }

    case 'orderUp': {
      requirePhase(state, 'bid1');
      const upcard = state.upcard as Card;
      state.trump = upcard.suit;
      state.maker = seat;
      state.alone = action.alone;
      state.bids.push({ seat, type: 'orderUp', alone: action.alone });
      state.hands[state.dealer].push(upcard);
      state.pickedUp = upcard.id;
      state.upcard = null;
      if (sittingOut(state) === state.dealer) {
        // The dealer sits out, so there is no discard: their cards are out of play.
        startPlay(state);
      } else {
        state.phase = 'discard';
        state.turn = state.dealer;
      }
      return state;
    }

    case 'call': {
      requirePhase(state, 'bid2');
      if (!SUITS.includes(action.suit)) throw new RuleError('That is not a suit.');
      if (action.suit === state.turnedDown?.suit) {
        throw new RuleError('That suit was turned down.');
      }
      state.trump = action.suit;
      state.maker = seat;
      state.alone = action.alone;
      state.bids.push({ seat, type: 'call', suit: action.suit, alone: action.alone });
      startPlay(state);
      return state;
    }

    case 'discard': {
      requirePhase(state, 'discard');
      state.buried.push(takeFromHand(state, seat, action.cardId));
      startPlay(state);
      return state;
    }

    case 'play': {
      requirePhase(state, 'play');
      if (!state.hands[seat].some((card) => card.id === action.cardId)) {
        throw new RuleError('That card is not in the hand.');
      }
      if (!legalPlays(state).some((card) => card.id === action.cardId)) {
        throw new RuleError('You must follow suit.');
      }
      state.trick.push({ seat, card: takeFromHand(state, seat, action.cardId) });

      if (state.trick.length < (state.alone ? 3 : 4)) {
        state.turn = nextActive(state, seat);
        return state;
      }
      const winner = (winningPlay(state.trick, state.trump) as Play).seat;
      state.completed.push({ plays: state.trick, winner });
      state.trick = [];
      state.tricksWon[teamOf(winner)] += 1;
      if (state.completed.length === TRICKS_PER_HAND) finishHand(state);
      else state.turn = winner;
      return state;
    }
  }
}

// ---------- validation of saved games ----------

function isSeat(value: unknown): value is Seat {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isSuit(value: unknown): value is Suit {
  return SUITS.includes(value as Suit);
}

/**
 * Checks that a value read from storage is a complete, consistent Euchre
 * state: the right shape and exactly the 24 cards of the deck. Anything that
 * fails should be thrown away, not played.
 */
export function isEuchreState(value: unknown): value is EuchreState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;

  const hands = s.hands;
  if (!Array.isArray(hands) || hands.length !== 4 || !hands.every((h) => Array.isArray(h))) {
    return false;
  }
  if (!Array.isArray(s.buried) || !Array.isArray(s.trick) || !Array.isArray(s.completed)) {
    return false;
  }
  if (!Array.isArray(s.bids)) return false;

  const plays: unknown[] = [...s.trick];
  for (const trick of s.completed as unknown[]) {
    if (typeof trick !== 'object' || trick === null) return false;
    const t = trick as Record<string, unknown>;
    if (!Array.isArray(t.plays) || !isSeat(t.winner)) return false;
    plays.push(...t.plays);
  }
  const played: unknown[] = [];
  for (const play of plays) {
    if (typeof play !== 'object' || play === null) return false;
    const p = play as Record<string, unknown>;
    if (!isSeat(p.seat)) return false;
    played.push(p.card);
  }

  // Every card of the deck must be somewhere, exactly once.
  const deck = new Map(createEuchreDeck().map((card) => [card.id, card]));
  const everywhere: unknown[] = [...(hands as unknown[][]).flat(), ...s.buried, ...played];
  if (s.upcard !== null) everywhere.push(s.upcard);
  if (s.turnedDown !== null) everywhere.push(s.turnedDown);
  const seen = new Set<string>();
  for (const card of everywhere) {
    if (typeof card !== 'object' || card === null) return false;
    const c = card as Record<string, unknown>;
    const real = typeof c.id === 'string' ? deck.get(c.id) : undefined;
    if (!real || real.rank !== c.rank || real.suit !== c.suit || seen.has(real.id)) return false;
    seen.add(real.id);
  }
  if (seen.size !== deck.size) return false;

  if (!isSeat(s.dealer) || !isSeat(s.turn)) return false;
  if (s.trump !== null && !isSuit(s.trump)) return false;
  if (s.maker !== null && !isSeat(s.maker)) return false;
  if (typeof s.alone !== 'boolean') return false;
  if (s.pickedUp !== null && typeof s.pickedUp !== 'string') return false;
  for (const pair of [s.tricksWon, s.scores]) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(isCount)) return false;
  }
  if (!isCount(s.hand) || s.hand < 1 || !isCount(s.target) || s.target < 1) return false;
  for (const bid of s.bids as unknown[]) {
    if (typeof bid !== 'object' || bid === null) return false;
    const b = bid as Record<string, unknown>;
    if (!isSeat(b.seat)) return false;
    if (b.type === 'call' ? !isSuit(b.suit) : b.type !== 'pass' && b.type !== 'orderUp') return false;
  }

  const hs = hands as Card[][];
  const made = s.trump !== null && s.maker !== null;
  const unmade = s.trump === null && s.maker === null && s.alone === false;
  if (!made && !unmade) return false;
  const out = made && s.alone ? partnerOf(s.maker as Seat) : null;

  // The record of tricks must agree with the counts and with the hands.
  const done = s.completed as Trick[];
  const won = s.tricksWon as number[];
  if (done.length > TRICKS_PER_HAND || (won[0] as number) + (won[1] as number) !== done.length) {
    return false;
  }
  if ((s.scores as number[]).some((score) => score > (s.target as number) + 4)) return false;
  if (s.pickedUp !== null && !hs[s.dealer]?.some((card) => card.id === s.pickedUp)) return false;

  const live = s.phase === 'bid1' || s.phase === 'bid2' || s.phase === 'discard' || s.phase === 'play';
  if (live && (s.result !== null || s.turn === out)) return false;
  const full = (seat: Seat) => (hs[seat] as Card[]).length === HAND_SIZE;

  switch (s.phase) {
    case 'bid1':
      return unmade && s.upcard !== null && s.turnedDown === null && done.length === 0 && SEATS.every(full);
    case 'bid2':
      return unmade && s.upcard === null && s.turnedDown !== null && done.length === 0 && SEATS.every(full);
    case 'discard':
      return (
        made &&
        s.turn === s.dealer &&
        s.pickedUp !== null &&
        (hs[s.dealer] as Card[]).length === HAND_SIZE + 1
      );
    case 'play':
      return made && s.upcard === null && (hs[s.turn] as Card[]).length > 0;
    case 'handOver':
    case 'gameOver': {
      if (!made || done.length !== TRICKS_PER_HAND) return false;
      if (typeof s.result !== 'object' || s.result === null) return false;
      const r = s.result as Record<string, unknown>;
      const tricks = r.tricks;
      return (
        (r.winner === 0 || r.winner === 1) &&
        (r.makers === 0 || r.makers === 1) &&
        isCount(r.points) &&
        r.points <= 4 &&
        typeof r.euchred === 'boolean' &&
        typeof r.alone === 'boolean' &&
        Array.isArray(tricks) &&
        tricks.length === 2 &&
        tricks.every(isCount) &&
        (tricks[0] as number) + (tricks[1] as number) === TRICKS_PER_HAND
      );
    }
    default:
      return false;
  }
}
