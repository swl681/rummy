import { describe, expect, it } from 'vitest';
import type { Card, Suit } from './game/cards';
import { arrangeHand, moveCard, sortHand } from './hand-order';

const RANKS: Record<string, number> = { A: 1, J: 11, Q: 12, K: 13 };

function cards(...labels: string[]): Card[] {
  return labels.map((label) => {
    const r = label.slice(0, -1);
    return { id: label, rank: RANKS[r] ?? Number(r), suit: label.slice(-1) as Suit };
  });
}

const ids = (hand: Card[]) => hand.map((c) => c.id).join(' ');

describe('sortHand', () => {
  const hand = cards('KD', '3S', '7H', '3H', 'AS');

  it('sorts by suit, then rank', () => {
    expect(ids(sortHand(hand, 'suit'))).toBe('AS 3S 3H 7H KD');
  });

  it('sorts by rank, then suit', () => {
    expect(ids(sortHand(hand, 'rank'))).toBe('AS 3S 3H 7H KD');
    expect(ids(sortHand(cards('5D', '5S', '2C'), 'rank'))).toBe('2C 5S 5D');
  });

  it('does not change the hand it is given', () => {
    sortHand(hand, 'suit');
    expect(ids(hand)).toBe('KD 3S 7H 3H AS');
  });
});

describe('arrangeHand', () => {
  const hand = cards('KD', '3S', '7H');

  it('sorts when there is no saved order', () => {
    expect(ids(arrangeHand(hand, null, 'suit'))).toBe('3S 7H KD');
  });

  it('follows a saved order', () => {
    expect(ids(arrangeHand(hand, ['7H', 'KD', '3S'], 'suit'))).toBe('7H KD 3S');
  });

  it('puts cards the order does not mention at the end', () => {
    expect(ids(arrangeHand(cards('KD', '3S', '7H', '2C'), ['7H', 'KD', '3S'], 'suit'))).toBe(
      '7H KD 3S 2C',
    );
  });

  it('ignores ids that have left the hand, and repeated ids', () => {
    expect(ids(arrangeHand(hand, ['QC', '7H', '7H', 'KD', '3S'], 'suit'))).toBe('7H KD 3S');
    expect(arrangeHand(hand, ['QC'], 'suit')).toHaveLength(3);
  });
});

describe('moveCard', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('moves a card right, landing after the target', () => {
    expect(moveCard(order, 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveCard(order, 'a', 'd')).toEqual(['b', 'c', 'd', 'a']);
  });

  it('moves a card left, landing before the target', () => {
    expect(moveCard(order, 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveCard(order, 'd', 'a')).toEqual(['d', 'a', 'b', 'c']);
  });

  it('swaps neighbours', () => {
    expect(moveCard(order, 'b', 'c')).toEqual(['a', 'c', 'b', 'd']);
    expect(moveCard(order, 'c', 'b')).toEqual(['a', 'c', 'b', 'd']);
  });

  it('changes nothing for the same or an unknown card', () => {
    expect(moveCard(order, 'b', 'b')).toEqual(order);
    expect(moveCard(order, 'x', 'b')).toEqual(order);
    expect(moveCard(order, 'b', 'x')).toEqual(order);
  });

  it('keeps every card exactly once', () => {
    for (const from of order) {
      for (const to of order) {
        expect(moveCard(order, from, to).slice().sort()).toEqual(order);
      }
    }
  });
});
