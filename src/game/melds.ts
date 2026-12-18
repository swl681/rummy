import { SUITS, type Card } from './cards';

export type MeldKind = 'set' | 'run';

/**
 * Says whether the cards form a valid meld, and of which kind.
 * A set is 3 or 4 cards of one rank. A run is 3 or more consecutive cards of
 * one suit, with the ace low only.
 */
export function classifyMeld(cards: readonly Card[]): MeldKind | null {
  if (cards.length < 3) return null;
  const first = cards[0] as Card;

  if (cards.every((c) => c.rank === first.rank)) {
    const suits = new Set(cards.map((c) => c.suit));
    return suits.size === cards.length && cards.length <= 4 ? 'set' : null;
  }

  if (cards.every((c) => c.suit === first.suit)) {
    const ranks = cards.map((c) => c.rank).sort((a, b) => a - b);
    for (let i = 1; i < ranks.length; i++) {
      if (ranks[i] !== (ranks[i - 1] as number) + 1) return null;
    }
    return 'run';
  }

  return null;
}

/** Orders a meld for display: runs by rank, sets by suit. */
export function sortMeld(cards: readonly Card[]): Card[] {
  return cards
    .slice()
    .sort((a, b) => a.rank - b.rank || SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit));
}

/**
 * Finds the melds available in a hand: every full set and every maximal run.
 * The results may overlap (a card can appear in a set and in a run).
 */
export function findMelds(hand: readonly Card[]): Card[][] {
  const melds: Card[][] = [];

  const byRank = new Map<number, Card[]>();
  for (const card of hand) {
    const group = byRank.get(card.rank) ?? [];
    group.push(card);
    byRank.set(card.rank, group);
  }
  for (const group of byRank.values()) {
    if (group.length >= 3) melds.push(group);
  }

  for (const suit of SUITS) {
    const suited = hand.filter((c) => c.suit === suit).sort((a, b) => a.rank - b.rank);
    let run: Card[] = [];
    for (const card of suited) {
      const last = run[run.length - 1];
      if (last && card.rank === last.rank + 1) {
        run.push(card);
      } else {
        if (run.length >= 3) melds.push(run);
        run = [card];
      }
    }
    if (run.length >= 3) melds.push(run);
  }

  return melds;
}

/** Finds the melds that the hand could make if it also held `card`. */
export function findMeldsWith(hand: readonly Card[], card: Card): Card[][] {
  return findMelds([...hand, card]).filter((meld) => meld.some((c) => c.id === card.id));
}
