import { cardValue, type Card } from './cards';
import { canDiscard, canLayOff, type Action, type GameState } from './game';
import { findMelds, findMeldsWith } from './melds';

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

/**
 * Chooses the next action for the player whose turn it is. Call it again
 * after applying each action until the turn passes or the round ends.
 *
 * The strategy is simple: take the discard only when it can be melded or laid
 * off at once, put down every meld and lay-off as soon as it is available,
 * and discard the least useful card, preferring to shed high cards.
 */
export function botNextAction(state: GameState): Action {
  const hand = state.hands[state.turn];

  if (state.phase === 'draw') {
    const top = state.discard[state.discard.length - 1];
    if (top) {
      const melds = findMeldsWith(hand, top).length > 0;
      const laysOff = state.melds.some((meld) => canLayOff(meld, [top]));
      if (melds || laysOff) return { type: 'drawDiscard' };
    }
    return { type: 'drawStock' };
  }

  if (state.phase !== 'play') throw new Error('The bot has no move: the round is over.');

  // A card taken from the discard pile cannot be discarded this turn, so a
  // meld that uses it comes first. Otherwise prefer the longest meld.
  const taken = state.drawnFromDiscard;
  const usesTaken = (meld: Card[]) => (meld.some((c) => c.id === taken) ? 1 : 0);
  const melds = findMelds(hand).sort(
    (a, b) => usesTaken(b) - usesTaken(a) || b.length - a.length,
  );
  const best = melds[0];
  if (best) return { type: 'meld', cardIds: best.map((c) => c.id) };

  for (const card of hand) {
    const meldIndex = state.melds.findIndex((meld) => canLayOff(meld, [card]));
    if (meldIndex >= 0) return { type: 'layOff', cardIds: [card.id], meldIndex };
  }

  const candidates = hand.filter((c) => canDiscard(state, c.id));
  candidates.sort(
    (a, b) => usefulness(a, hand) - usefulness(b, hand) || cardValue(b) - cardValue(a),
  );
  const discard = candidates[0];
  if (!discard) throw new Error('The bot has no card to discard.');
  return { type: 'discard', cardId: discard.id };
}
