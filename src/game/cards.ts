export type Suit = 'S' | 'H' | 'D' | 'C';

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C'];

export interface Card {
  /** Unique within a deck, for example "7H". */
  id: string;
  /** 1 (ace) to 13 (king). */
  rank: number;
  suit: Suit;
}

/** Returns a number in [0, 1). Injected so tests can use a seeded generator. */
export type Rng = () => number;

const RANK_LABELS = ['', 'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export const SUIT_SYMBOLS: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

export function rankLabel(rank: number): string {
  return RANK_LABELS[rank] ?? '?';
}

export function cardLabel(card: Card): string {
  return rankLabel(card.rank) + SUIT_SYMBOLS[card.suit];
}

export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({ id: rankLabel(rank) + suit, rank, suit });
    }
  }
  return deck;
}

/** Fisher-Yates shuffle. Returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

/** Penalty value of a card left in a hand: ace 1, face cards 10. */
export function cardValue(card: Card): number {
  return Math.min(card.rank, 10);
}

export function handValue(hand: readonly Card[]): number {
  return hand.reduce((sum, card) => sum + cardValue(card), 0);
}
