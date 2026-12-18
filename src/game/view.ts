import { createDeck, type Card } from './cards';
import type { GameState, Phase, PlayerIndex, TableMeld } from './game';

/**
 * What one player can legitimately know about a game: everything a person
 * sitting at the table would see. It holds the player's own hand, the table
 * melds, the whole discard pile, and only the sizes of the stock and of the
 * opponent's hand. The one thing known about the opponent's hand is which
 * cards they took from the discard pile and still hold, because that happened
 * face up.
 *
 * The bot decides from this view alone, so it cannot peek at hidden cards.
 */
export interface PlayerView {
  me: PlayerIndex;
  phase: Phase;
  /** True when it is this player's turn. */
  myTurn: boolean;
  hand: Card[];
  melds: TableMeld[];
  /** The top of the discard pile is the last element. */
  discard: Card[];
  stockCount: number;
  opponentCount: number;
  /** Cards the opponent took from the discard pile and has not played since. */
  opponentPickups: Card[];
  /** Id of the card taken from the discard pile this turn, if any. */
  drawnFromDiscard: string | null;
  recycles: number;
  scores: [number, number];
  targetScore: number;
}

const DECK = new Map(createDeck().map((card) => [card.id, card]));

/** Builds the view of the given player, by default the one whose turn it is. */
export function viewFor(state: GameState, player: PlayerIndex = state.turn): PlayerView {
  const opponent: PlayerIndex = player === 0 ? 1 : 0;
  const opponentPickups: Card[] = [];
  // The cards are looked up by id in a fresh deck, not in the opponent's hand.
  for (const id of state.pickups[opponent]) {
    const card = DECK.get(id);
    if (card) opponentPickups.push(card);
  }
  return {
    me: player,
    phase: state.phase,
    myTurn: state.turn === player,
    hand: state.hands[player].slice(),
    melds: state.melds.map((meld) => ({ ...meld, cards: meld.cards.slice() })),
    discard: state.discard.slice(),
    stockCount: state.stock.length,
    opponentCount: state.hands[opponent].length,
    opponentPickups,
    drawnFromDiscard: state.drawnFromDiscard,
    recycles: state.recycles,
    scores: [state.scores[0], state.scores[1]],
    targetScore: state.targetScore,
  };
}
