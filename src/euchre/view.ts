import type { Card, Suit } from '../game/cards';
import {
  legalActions,
  SEATS,
  type Action,
  type Bid,
  type EuchreState,
  type Phase,
  type Play,
  type Seat,
  type Trick,
} from './game';

/**
 * What one player can legitimately know about a hand of Euchre: everything a
 * person sitting at the table would see. It holds the player's own cards,
 * every card played face up, the bidding, and only the number of cards in
 * the other hands. The face-down cards (the three left after the deal and
 * the dealer's discard) are not in it.
 *
 * The bots decide from this view alone, so they cannot peek at hidden cards.
 */
export interface EuchreView {
  me: Seat;
  hand: Card[];
  /** How many cards each seat holds. */
  handCounts: [number, number, number, number];
  /** The card turned face up, during the first round of bidding. */
  upcard: Card | null;
  /** The turned card after everyone passed on it. */
  turnedDown: Card | null;
  /**
   * The turned card while the dealer is known to hold it. Everyone saw it
   * picked up. Null once it has been played, or if it may have been discarded.
   */
  dealerHolds: Card | null;
  dealer: Seat;
  turn: Seat;
  phase: Phase;
  trump: Suit | null;
  maker: Seat | null;
  alone: boolean;
  trick: Play[];
  completed: Trick[];
  tricksWon: [number, number];
  bids: Bid[];
  scores: [number, number];
  target: number;
  /** The actions open to this player now. Empty when it is not their turn. */
  legal: Action[];
}

/** Builds the view of the given player, by default the one whose turn it is. */
export function viewFor(state: EuchreState, me: Seat = state.turn): EuchreView {
  // The dealer's pickup is public, but what the dealer then discarded is not.
  // Other players only know the dealer still holds the card if the dealer
  // never had to discard (their partner went alone) or once they see it
  // played. The dealer themself always knows.
  let dealerHolds: Card | null = null;
  if (state.pickedUp !== null) {
    const card = state.hands[state.dealer].find((c) => c.id === state.pickedUp) ?? null;
    const noDiscard = state.alone && state.maker !== null && (state.maker + 2) % 4 === state.dealer;
    if (card && (me === state.dealer || noDiscard || state.phase === 'discard')) {
      dealerHolds = { ...card };
    }
  }

  return {
    me,
    hand: state.hands[me].map((card) => ({ ...card })),
    handCounts: SEATS.map((seat) => state.hands[seat].length) as [number, number, number, number],
    upcard: state.upcard ? { ...state.upcard } : null,
    turnedDown: state.turnedDown ? { ...state.turnedDown } : null,
    dealerHolds,
    dealer: state.dealer,
    turn: state.turn,
    phase: state.phase,
    trump: state.trump,
    maker: state.maker,
    alone: state.alone,
    trick: structuredClone(state.trick),
    completed: structuredClone(state.completed),
    tricksWon: [state.tricksWon[0], state.tricksWon[1]],
    bids: structuredClone(state.bids),
    scores: [state.scores[0], state.scores[1]],
    target: state.target,
    legal: me === state.turn ? legalActions(state) : [],
  };
}
