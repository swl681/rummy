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
