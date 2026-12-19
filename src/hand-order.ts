/**
 * The order in which the player's hand is shown.
 *
 * The hand is sorted automatically until the player drags a card. From then
 * on their own order is kept, and newly drawn cards are added at the end,
 * until they tap Sort again.
 */

import { SUITS, type Card } from './game/cards';

export type SortMode = 'suit' | 'rank';

export function sortHand(hand: readonly Card[], mode: SortMode): Card[] {
  const suit = (c: Card) => SUITS.indexOf(c.suit);
  return hand
    .slice()
    .sort((a, b) =>
      mode === 'suit' ? suit(a) - suit(b) || a.rank - b.rank : a.rank - b.rank || suit(a) - suit(b),
    );
}

/**
 * Returns the hand in display order. With no saved order it is sorted. With a
 * saved order, cards follow it; cards it does not mention (just drawn) come
 * last, and ids it mentions that have left the hand are ignored.
 */
export function arrangeHand(
  hand: readonly Card[],
  order: readonly string[] | null,
  mode: SortMode,
): Card[] {
  if (!order) return sortHand(hand, mode);
  const byId = new Map(hand.map((c) => [c.id, c]));
  const out: Card[] = [];
  for (const id of order) {
    const card = byId.get(id);
    if (card) {
      out.push(card);
      byId.delete(id);
    }
  }
  return [...out, ...byId.values()];
}

/**
 * Moves one card to the place of another: dragged onto a card to its right it
 * lands after that card, dragged onto a card to its left it lands before it.
 * Returns the ids unchanged if either id is missing or they are the same.
 */
export function moveCard(ids: readonly string[], id: string, targetId: string): string[] {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids.slice();
  const out = ids.slice();
  out.splice(from, 1);
  out.splice(to, 0, id);
  return out;
}
