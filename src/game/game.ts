import { createDeck, handValue, shuffle, type Card, type Rng } from './cards';
import { classifyMeld, sortMeld, type MeldKind } from './melds';

export type PlayerIndex = 0 | 1;

/**
 * draw: the current player must draw.
 * play: the current player may meld and lay off, and must discard to end the turn.
 * roundOver: the round has ended; `result` is set.
 * gameOver: the round has ended and a player has reached the target score.
 */
export type Phase = 'draw' | 'play' | 'roundOver' | 'gameOver';

export interface TableMeld {
  kind: MeldKind;
  cards: Card[];
  owner: PlayerIndex;
}

export interface RoundResult {
  /** null when the round was drawn because the stock ran out. */
  winner: PlayerIndex | null;
  points: number;
}

export interface GameState {
  stock: Card[];
  /** The top of the discard pile is the last element. */
  discard: Card[];
  hands: [Card[], Card[]];
  melds: TableMeld[];
  turn: PlayerIndex;
  phase: Phase;
  /** Id of the card taken from the discard pile this turn, if any. */
  drawnFromDiscard: string | null;
  scores: [number, number];
  round: number;
  /** The player who had the first turn of this round. */
  starter: PlayerIndex;
  /** How many times the discard pile has been turned into a new stock this round. */
  recycles: number;
  result: RoundResult | null;
  targetScore: number;
  /**
   * For each player, the ids of the cards they took from the discard pile and
   * still hold. Both players saw those cards being taken, so this is public
   * knowledge. An id leaves the list when the card is melded, laid off or
   * discarded.
   */
  pickups: [string[], string[]];
}

export type Action =
  | { type: 'drawStock' }
  | { type: 'drawDiscard' }
  | { type: 'meld'; cardIds: string[] }
  | { type: 'layOff'; cardIds: string[]; meldIndex: number }
  | { type: 'discard'; cardId: string };

/** Thrown when an action breaks the rules. The message is fit to show a player. */
export class RuleError extends Error {}

export const HAND_SIZE = 10;
export const MAX_RECYCLES = 2;
export const DEFAULT_TARGET = 100;

function other(player: PlayerIndex): PlayerIndex {
  return player === 0 ? 1 : 0;
}

function deal(state: GameState, rng: Rng): void {
  const deck = shuffle(createDeck(), rng);
  state.hands = [deck.splice(0, HAND_SIZE), deck.splice(0, HAND_SIZE)];
  state.discard = deck.splice(0, 1);
  state.stock = deck;
  state.melds = [];
  state.turn = state.starter;
  state.phase = 'draw';
  state.drawnFromDiscard = null;
  state.recycles = 0;
  state.result = null;
  state.pickups = [[], []];
}

export function newGame(rng: Rng = Math.random, targetScore = DEFAULT_TARGET): GameState {
  const state: GameState = {
    stock: [],
    discard: [],
    hands: [[], []],
    melds: [],
    turn: 0,
    phase: 'draw',
    drawnFromDiscard: null,
    scores: [0, 0],
    round: 1,
    starter: 0,
    recycles: 0,
    result: null,
    targetScore,
    pickups: [[], []],
  };
  deal(state, rng);
  return state;
}

/** Deals the next round. The other player starts it. */
export function nextRound(prev: GameState, rng: Rng = Math.random): GameState {
  if (prev.phase !== 'roundOver') throw new RuleError('The round is not over.');
  const state = structuredClone(prev);
  state.round += 1;
  state.starter = other(state.starter);
  deal(state, rng);
  return state;
}

function endRound(state: GameState, winner: PlayerIndex | null): void {
  let points = 0;
  if (winner !== null) {
    points = handValue(state.hands[other(winner)]);
    state.scores[winner] += points;
  }
  state.result = { winner, points };
  state.phase = state.scores.some((s) => s >= state.targetScore) ? 'gameOver' : 'roundOver';
}

function requirePhase(state: GameState, phase: Phase): void {
  if (state.phase === phase) return;
  if (state.phase === 'draw') throw new RuleError('Draw a card first.');
  if (state.phase === 'play') throw new RuleError('You have already drawn this turn.');
  throw new RuleError('The round is over.');
}

/** Removes the named cards from the current player's hand and returns them. */
function takeFromHand(state: GameState, cardIds: readonly string[]): Card[] {
  const hand = state.hands[state.turn];
  if (new Set(cardIds).size !== cardIds.length) throw new RuleError('Duplicate card.');
  const taken: Card[] = [];
  for (const id of cardIds) {
    const index = hand.findIndex((c) => c.id === id);
    if (index < 0) throw new RuleError('That card is not in the hand.');
    taken.push(...hand.splice(index, 1));
  }
  state.pickups[state.turn] = state.pickups[state.turn].filter((id) => !cardIds.includes(id));
  return taken;
}

function endRoundIfOut(state: GameState): void {
  if (state.hands[state.turn].length === 0) endRound(state, state.turn);
}

/** Says whether the current player may discard the given card now. */
export function canDiscard(state: GameState, cardId: string): boolean {
  if (state.phase !== 'play') return false;
  const hand = state.hands[state.turn];
  if (!hand.some((c) => c.id === cardId)) return false;
  return cardId !== state.drawnFromDiscard || hand.length === 1;
}

/** Says whether the cards could be laid off together on the given table meld. */
export function canLayOff(meld: TableMeld, cards: readonly Card[]): boolean {
  return cards.length > 0 && classifyMeld([...meld.cards, ...cards]) === meld.kind;
}

/**
 * Applies an action for the current player and returns the new state.
 * The input state is not changed. Throws RuleError if the action is illegal.
 */
export function applyAction(prev: GameState, action: Action, rng: Rng = Math.random): GameState {
  const state = structuredClone(prev);
  const hand = state.hands[state.turn];

  switch (action.type) {
    case 'drawStock': {
      requirePhase(state, 'draw');
      if (state.stock.length === 0) {
        if (state.discard.length <= 1 || state.recycles >= MAX_RECYCLES) {
          endRound(state, null);
          return state;
        }
        const top = state.discard.pop() as Card;
        state.stock = shuffle(state.discard, rng);
        state.discard = [top];
        state.recycles += 1;
      }
      hand.push(state.stock.pop() as Card);
      state.drawnFromDiscard = null;
      state.phase = 'play';
      return state;
    }

    case 'drawDiscard': {
      requirePhase(state, 'draw');
      const card = state.discard.pop();
      if (!card) throw new RuleError('The discard pile is empty.');
      hand.push(card);
      state.pickups[state.turn].push(card.id);
      state.drawnFromDiscard = card.id;
      state.phase = 'play';
      return state;
    }

    case 'meld': {
      requirePhase(state, 'play');
      const cards = takeFromHand(state, action.cardIds);
      const kind = classifyMeld(cards);
      if (!kind) throw new RuleError('Those cards are not a set or a run.');
      state.melds.push({ kind, cards: sortMeld(cards), owner: state.turn });
      endRoundIfOut(state);
      return state;
    }

    case 'layOff': {
      requirePhase(state, 'play');
      const meld = state.melds[action.meldIndex];
      if (!meld) throw new RuleError('There is no such meld.');
      const cards = takeFromHand(state, action.cardIds);
      if (!canLayOff(meld, cards)) throw new RuleError('Those cards do not fit that meld.');
      meld.cards = sortMeld([...meld.cards, ...cards]);
      endRoundIfOut(state);
      return state;
    }

    case 'discard': {
      requirePhase(state, 'play');
      if (!hand.some((c) => c.id === action.cardId)) {
        throw new RuleError('That card is not in the hand.');
      }
      if (!canDiscard(state, action.cardId)) {
        throw new RuleError('You cannot discard the card you just took from the discard pile.');
      }
      state.discard.push(...takeFromHand(state, [action.cardId]));
      state.drawnFromDiscard = null;
      if (hand.length === 0) {
        endRound(state, state.turn);
      } else {
        state.turn = other(state.turn);
        state.phase = 'draw';
      }
      return state;
    }
  }
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPlayer(value: unknown): value is PlayerIndex {
  return value === 0 || value === 1;
}

/**
 * Upgrades a value read from storage that was saved by an older version of
 * the game. Saves made before `pickups` existed get an empty list for each
 * player. Anything that is not a plain object is returned unchanged.
 *
 * Callers run this first and pass its result to `isGameState`:
 * `const saved = migrateState(JSON.parse(text)); if (isGameState(saved)) ...`
 * It does not validate anything; that stays the job of `isGameState`.
 */
export function migrateState(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  if ('pickups' in value) return value;
  return { ...value, pickups: [[], []] };
}

/**
 * Checks that a value read from storage is a complete, consistent game state:
 * the right shape, exactly the 52 cards of the deck, and valid melds. Anything
 * that fails should be thrown away, not played. Run `migrateState` on the
 * value first so that saves from older versions still load.
 */
export function isGameState(value: unknown): value is GameState {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;

  const hands = s.hands;
  if (!Array.isArray(s.stock) || !Array.isArray(s.discard) || !Array.isArray(s.melds)) return false;
  if (!Array.isArray(hands) || hands.length !== 2 || !hands.every((h) => Array.isArray(h))) {
    return false;
  }

  const deck = new Map(createDeck().map((c) => [c.id, c]));
  const piles: unknown[][] = [s.stock, s.discard, hands[0] as unknown[], hands[1] as unknown[]];
  for (const meld of s.melds as unknown[]) {
    if (typeof meld !== 'object' || meld === null) return false;
    const m = meld as Record<string, unknown>;
    if (!Array.isArray(m.cards) || !isPlayer(m.owner)) return false;
    piles.push(m.cards);
  }
  const seen = new Set<string>();
  for (const card of piles.flat()) {
    if (typeof card !== 'object' || card === null) return false;
    const c = card as Record<string, unknown>;
    const real = typeof c.id === 'string' ? deck.get(c.id) : undefined;
    if (!real || real.rank !== c.rank || real.suit !== c.suit || seen.has(real.id)) return false;
    seen.add(real.id);
  }
  if (seen.size !== deck.size) return false;
  for (const meld of s.melds as TableMeld[]) {
    if (classifyMeld(meld.cards) !== meld.kind) return false;
  }

  const scores = s.scores;
  if (!Array.isArray(scores) || scores.length !== 2 || !scores.every(isCount)) return false;
  if (!isPlayer(s.turn) || !isPlayer(s.starter)) return false;
  if (!isCount(s.round) || s.round < 1 || !isCount(s.targetScore) || s.targetScore < 1) return false;
  if (!isCount(s.recycles) || s.recycles > MAX_RECYCLES) return false;
  if (s.drawnFromDiscard !== null && typeof s.drawnFromDiscard !== 'string') return false;

  const pickups = s.pickups;
  if (!Array.isArray(pickups) || pickups.length !== 2) return false;
  for (let p = 0; p < 2; p++) {
    const ids: unknown = pickups[p];
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) return false;
    const held = new Set((hands[p] as Card[]).map((c) => c.id));
    if (!ids.every((id) => typeof id === 'string' && held.has(id))) return false;
  }

  const turnHand = hands[s.turn] as unknown[];
  switch (s.phase) {
    case 'draw':
      return s.result === null && hands.every((h) => (h as unknown[]).length > 0);
    case 'play':
      return s.result === null && turnHand.length > 0;
    case 'roundOver':
    case 'gameOver': {
      if (typeof s.result !== 'object' || s.result === null) return false;
      const r = s.result as Record<string, unknown>;
      return (r.winner === null || isPlayer(r.winner)) && isCount(r.points);
    }
    default:
      return false;
  }
}
