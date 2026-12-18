import { describe, expect, it } from 'vitest';
import { botNextAction } from './bot';
import { createDeck, handValue, type Card, type Rng, type Suit } from './cards';
import {
  applyAction,
  canDiscard,
  isGameState,
  MAX_RECYCLES,
  newGame,
  nextRound,
  RuleError,
  type GameState,
} from './game';
import { stockDrawEndsRound, suggestMove } from './hint';
import { classifyMeld, findMelds, findMeldsWith } from './melds';

/** Small seeded generator (mulberry32) so tests are repeatable. */
function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RANKS: Record<string, number> = { A: 1, J: 11, Q: 12, K: 13 };

/** Builds cards from labels such as "7H" or "10S". */
function cards(...labels: string[]): Card[] {
  return labels.map((label) => {
    const suit = label.slice(-1) as Suit;
    const r = label.slice(0, -1);
    return { id: label, rank: RANKS[r] ?? Number(r), suit };
  });
}

/** A state in the play phase for player 0 with the given hand. */
function playState(hand: Card[], extra: Partial<GameState> = {}): GameState {
  const state = newGame(seeded(1));
  state.hands = [hand, cards('2C', '9D', 'KS')];
  state.phase = 'play';
  state.turn = 0;
  return { ...state, ...extra };
}

function allCardIds(state: GameState): string[] {
  return [
    ...state.stock,
    ...state.discard,
    ...state.hands[0],
    ...state.hands[1],
    ...state.melds.flatMap((m) => m.cards),
  ].map((c) => c.id);
}

describe('classifyMeld', () => {
  it('accepts sets of three and four', () => {
    expect(classifyMeld(cards('7H', '7S', '7D'))).toBe('set');
    expect(classifyMeld(cards('7H', '7S', '7D', '7C'))).toBe('set');
  });

  it('accepts runs in any order, ace low', () => {
    expect(classifyMeld(cards('5H', '3H', '4H'))).toBe('run');
    expect(classifyMeld(cards('AS', '2S', '3S', '4S'))).toBe('run');
  });

  it('rejects everything else', () => {
    expect(classifyMeld(cards('7H', '7S'))).toBeNull();
    expect(classifyMeld(cards('QS', 'KS', 'AS'))).toBeNull();
    expect(classifyMeld(cards('3H', '4H', '6H'))).toBeNull();
    expect(classifyMeld(cards('3H', '4S', '5H'))).toBeNull();
    expect(classifyMeld(cards('7H', '7S', '8D'))).toBeNull();
    expect(classifyMeld(cards('7H', '7H', '7S'))).toBeNull();
  });
});

describe('findMelds', () => {
  it('finds sets and maximal runs', () => {
    const hand = cards('7H', '7S', '7D', '3C', '4C', '5C', '6C', 'KD', '9C');
    const found = findMelds(hand).map((m) => m.map((c) => c.id).join(' '));
    expect(found).toContain('7H 7S 7D');
    expect(found).toContain('3C 4C 5C 6C');
    expect(found).toHaveLength(2);
  });

  it('finds the melds a new card would complete', () => {
    const hand = cards('7H', '7S', '3C', '5C');
    expect(findMeldsWith(hand, cards('7D')[0] as Card)).toHaveLength(1);
    expect(findMeldsWith(hand, cards('4C')[0] as Card)).toHaveLength(1);
    expect(findMeldsWith(hand, cards('KD')[0] as Card)).toHaveLength(0);
  });
});

describe('dealing', () => {
  it('deals 10 cards each, one discard and a 31-card stock', () => {
    const state = newGame(seeded(42));
    expect(state.hands[0]).toHaveLength(10);
    expect(state.hands[1]).toHaveLength(10);
    expect(state.discard).toHaveLength(1);
    expect(state.stock).toHaveLength(31);
    expect(new Set(allCardIds(state)).size).toBe(52);
    expect(state.phase).toBe('draw');
    expect(state.turn).toBe(0);
  });
});

describe('turn flow', () => {
  it('draws from the stock, then discards to pass the turn', () => {
    let state = newGame(seeded(3));
    state = applyAction(state, { type: 'drawStock' });
    expect(state.hands[0]).toHaveLength(11);
    expect(state.stock).toHaveLength(30);
    expect(state.phase).toBe('play');

    const cardId = (state.hands[0][0] as Card).id;
    state = applyAction(state, { type: 'discard', cardId });
    expect(state.hands[0]).toHaveLength(10);
    expect(state.discard.at(-1)?.id).toBe(cardId);
    expect(state.turn).toBe(1);
    expect(state.phase).toBe('draw');
  });

  it('does not change the state it is given', () => {
    const state = newGame(seeded(3));
    const before = JSON.stringify(state);
    applyAction(state, { type: 'drawStock' });
    expect(JSON.stringify(state)).toBe(before);
  });

  it('refuses actions in the wrong phase', () => {
    const state = newGame(seeded(3));
    const cardId = (state.hands[0][0] as Card).id;
    expect(() => applyAction(state, { type: 'discard', cardId })).toThrow(RuleError);
    expect(() => applyAction(state, { type: 'meld', cardIds: [cardId] })).toThrow(RuleError);
    const drawn = applyAction(state, { type: 'drawStock' });
    expect(() => applyAction(drawn, { type: 'drawStock' })).toThrow(RuleError);
    expect(() => applyAction(drawn, { type: 'drawDiscard' })).toThrow(RuleError);
  });

  it('refuses to discard the card just taken from the discard pile', () => {
    let state = newGame(seeded(3));
    const top = state.discard.at(-1) as Card;
    state = applyAction(state, { type: 'drawDiscard' });
    expect(state.hands[0].some((c) => c.id === top.id)).toBe(true);
    expect(canDiscard(state, top.id)).toBe(false);
    expect(() => applyAction(state, { type: 'discard', cardId: top.id })).toThrow(RuleError);
  });

  it('allows that discard when it is the only card left', () => {
    const state = playState(cards('5D'), { drawnFromDiscard: '5D' });
    const after = applyAction(state, { type: 'discard', cardId: '5D' });
    expect(after.result?.winner).toBe(0);
  });
});

describe('melding and laying off', () => {
  it('moves a valid meld to the table', () => {
    const state = playState(cards('7H', '7S', '7D', 'KC', '2D'));
    const after = applyAction(state, { type: 'meld', cardIds: ['7H', '7S', '7D'] });
    expect(after.hands[0].map((c) => c.id)).toEqual(['KC', '2D']);
    expect(after.melds).toHaveLength(1);
    expect(after.melds[0]?.kind).toBe('set');
    expect(after.melds[0]?.owner).toBe(0);
  });

  it('refuses invalid melds and cards that are not in the hand', () => {
    const state = playState(cards('7H', '7S', '8D', 'KC'));
    expect(() => applyAction(state, { type: 'meld', cardIds: ['7H', '7S', '8D'] })).toThrow(
      RuleError,
    );
    expect(() => applyAction(state, { type: 'meld', cardIds: ['7H', '7S', '7C'] })).toThrow(
      RuleError,
    );
    expect(() => applyAction(state, { type: 'meld', cardIds: ['7H', '7H', '7S'] })).toThrow(
      RuleError,
    );
  });

  it('lays off on a run and on a set, and refuses cards that do not fit', () => {
    const state = playState(cards('6C', '7C', '9H', 'KD', '2D'), {
      melds: [
        { kind: 'run', cards: cards('3C', '4C', '5C'), owner: 1 },
        { kind: 'set', cards: cards('9S', '9D', '9C'), owner: 1 },
      ],
    });
    let after = applyAction(state, { type: 'layOff', cardIds: ['7C', '6C'], meldIndex: 0 });
    expect(after.melds[0]?.cards.map((c) => c.id)).toEqual(['3C', '4C', '5C', '6C', '7C']);
    after = applyAction(after, { type: 'layOff', cardIds: ['9H'], meldIndex: 1 });
    expect(after.melds[1]?.cards).toHaveLength(4);
    expect(() => applyAction(after, { type: 'layOff', cardIds: ['KD'], meldIndex: 0 })).toThrow(
      RuleError,
    );
    expect(() => applyAction(state, { type: 'layOff', cardIds: ['7C'], meldIndex: 0 })).toThrow(
      RuleError,
    );
    expect(() => applyAction(state, { type: 'layOff', cardIds: ['6C'], meldIndex: 5 })).toThrow(
      RuleError,
    );
  });
});

describe('going out and scoring', () => {
  it('ends the round when a meld empties the hand', () => {
    const state = playState(cards('7H', '7S', '7D'));
    const after = applyAction(state, { type: 'meld', cardIds: ['7H', '7S', '7D'] });
    expect(after.phase).toBe('roundOver');
    // The loser holds 2C, 9D and KS: 2 + 9 + 10.
    expect(after.result).toEqual({ winner: 0, points: 21 });
    expect(after.scores).toEqual([21, 0]);
  });

  it('ends the round when the last card is discarded', () => {
    const state = playState(cards('4D'));
    const after = applyAction(state, { type: 'discard', cardId: '4D' });
    expect(after.phase).toBe('roundOver');
    expect(after.scores).toEqual([21, 0]);
  });

  it('ends the game when the target score is reached', () => {
    const state = playState(cards('4D'), { scores: [85, 40] });
    const after = applyAction(state, { type: 'discard', cardId: '4D' });
    expect(after.phase).toBe('gameOver');
    expect(after.scores).toEqual([106, 40]);
    expect(() => nextRound(after)).toThrow(RuleError);
  });

  it('counts aces as 1 and face cards as 10', () => {
    expect(handValue(cards('AS', '5H', '10D', 'JC', 'QS', 'KH'))).toBe(46);
  });

  it('starts the next round with the other player and keeps the scores', () => {
    const state = playState(cards('4D'));
    const over = applyAction(state, { type: 'discard', cardId: '4D' });
    const next = nextRound(over, seeded(9));
    expect(next.round).toBe(2);
    expect(next.starter).toBe(1);
    expect(next.turn).toBe(1);
    expect(next.scores).toEqual([21, 0]);
    expect(next.melds).toHaveLength(0);
    expect(new Set(allCardIds(next)).size).toBe(52);
  });
});

describe('running out of stock', () => {
  it('turns the discard pile into a new stock and keeps its top card', () => {
    const state = newGame(seeded(5));
    state.discard = [...state.discard, ...state.stock];
    state.stock = [];
    const top = state.discard.at(-1) as Card;
    const after = applyAction(state, { type: 'drawStock' }, seeded(6));
    expect(after.discard.map((c) => c.id)).toEqual([top.id]);
    expect(after.stock).toHaveLength(30);
    expect(after.hands[0]).toHaveLength(11);
    expect(after.recycles).toBe(1);
    expect(new Set(allCardIds(after)).size).toBe(52);
  });

  it('draws the round when the stock cannot be refilled again', () => {
    const state = newGame(seeded(5));
    state.discard = [...state.discard, ...state.stock];
    state.stock = [];
    state.recycles = MAX_RECYCLES;
    const after = applyAction(state, { type: 'drawStock' });
    expect(after.phase).toBe('roundOver');
    expect(after.result).toEqual({ winner: null, points: 0 });
    expect(after.scores).toEqual([0, 0]);
  });
});

describe('bot', () => {
  it('takes the discard when it completes a meld', () => {
    const state = newGame(seeded(1));
    state.hands[0] = cards('7H', '7S', '2C', '9D');
    state.discard = cards('7D');
    expect(botNextAction(state)).toEqual({ type: 'drawDiscard' });
  });

  it('draws from the stock when the discard is no use', () => {
    const state = newGame(seeded(1));
    state.hands[0] = cards('7H', '7S', '2C', '9D');
    state.discard = cards('KD');
    expect(botNextAction(state)).toEqual({ type: 'drawStock' });
  });

  it('melds, lays off, then discards its least useful high card', () => {
    let state = playState(cards('7H', '7S', '7D', '6C', '2D', '3D', 'KH'), {
      melds: [{ kind: 'run', cards: cards('3C', '4C', '5C'), owner: 1 }],
    });
    let action = botNextAction(state);
    expect(action.type).toBe('meld');
    state = applyAction(state, action);
    action = botNextAction(state);
    expect(action).toEqual({ type: 'layOff', cardIds: ['6C'], meldIndex: 0 });
    state = applyAction(state, action);
    expect(botNextAction(state)).toEqual({ type: 'discard', cardId: 'KH' });
  });

  it('melds the card it took from the discard pile before a longer meld', () => {
    let state = newGame(seeded(1));
    state.hands[0] = cards('5S', '6S', '7S', '8S', '7H', 'KD');
    state.discard = cards('7D');
    let action = botNextAction(state);
    expect(action).toEqual({ type: 'drawDiscard' });
    state = applyAction(state, action);
    action = botNextAction(state);
    expect(action.type).toBe('meld');
    expect(action.type === 'meld' && action.cardIds.includes('7D')).toBe(true);
  });

  it('plays whole games against itself legally, with every card accounted for', () => {
    const deckIds = new Set(createDeck().map((c) => c.id));
    let rounds = 0;
    let drawnRounds = 0;

    for (let seed = 1; seed <= 300; seed++) {
      const rng = seeded(seed);
      let state = newGame(rng);
      let actions = 0;

      while (state.phase !== 'gameOver') {
        if (state.phase === 'roundOver') {
          rounds++;
          if (state.result?.winner === null) drawnRounds++;
          state = nextRound(state, rng);
          continue;
        }
        // applyAction throws on any illegal move, which fails the test.
        state = applyAction(state, botNextAction(state), rng);
        const ids = allCardIds(state);
        if (ids.length !== 52 || !ids.every((id) => deckIds.has(id)) || new Set(ids).size !== 52) {
          throw new Error(`Cards were lost or duplicated in the game with seed ${seed}.`);
        }
        if (++actions > 20000) throw new Error(`Game with seed ${seed} did not end.`);
      }

      expect(Math.max(...state.scores)).toBeGreaterThanOrEqual(state.targetScore);
    }

    // Drawn rounds should be the exception, not the rule.
    expect(drawnRounds).toBeLessThan(rounds / 4);
  }, 30000);
});

describe('lay-offs at both ends of a run', () => {
  it('extends a run downwards and at both ends at once, but not across a gap', () => {
    const state = playState(cards('3C', '7C', '9C', 'KD'), {
      melds: [{ kind: 'run', cards: cards('4C', '5C', '6C'), owner: 1 }],
    });
    const low = applyAction(state, { type: 'layOff', cardIds: ['3C'], meldIndex: 0 });
    expect(low.melds[0]?.cards.map((c) => c.id)).toEqual(['3C', '4C', '5C', '6C']);
    const both = applyAction(state, { type: 'layOff', cardIds: ['7C', '3C'], meldIndex: 0 });
    expect(both.melds[0]?.cards).toHaveLength(5);
    expect(() => applyAction(state, { type: 'layOff', cardIds: ['9C'], meldIndex: 0 })).toThrow(
      RuleError,
    );
  });
});

describe('stock exhaustion over a whole round', () => {
  it('recycles twice, then draws the round on the third empty stock', () => {
    const rng = seeded(11);
    let state = newGame(rng);
    // Both players draw from the stock and throw the same card straight back.
    for (let i = 0; state.phase === 'draw' && i < 1000; i++) {
      state = applyAction(state, { type: 'drawStock' }, rng);
      if (state.phase !== 'play') break;
      const hand = state.hands[state.turn];
      state = applyAction(state, { type: 'discard', cardId: (hand.at(-1) as Card).id }, rng);
    }
    expect(state.phase).toBe('roundOver');
    expect(state.result).toEqual({ winner: null, points: 0 });
    expect(state.recycles).toBe(MAX_RECYCLES);
    expect(new Set(allCardIds(state)).size).toBe(52);
  });
});

describe('isGameState', () => {
  it('accepts real states, including after a JSON round trip', () => {
    const rng = seeded(21);
    let state = newGame(rng);
    for (let i = 0; i < 400 && state.phase !== 'gameOver'; i++) {
      state = state.phase === 'roundOver' ? nextRound(state, rng) : applyAction(state, botNextAction(state), rng);
      expect(isGameState(JSON.parse(JSON.stringify(state)))).toBe(true);
    }
  });

  it('rejects damaged or hostile data', () => {
    const good = () => JSON.parse(JSON.stringify(newGame(seeded(2)))) as Record<string, any>;
    const bad: unknown[] = [null, 'x', 42, [], {}, { hands: [], stock: [] }];

    let s = good();
    s.stock.pop();
    bad.push(s); // a card is missing
    s = good();
    s.stock[0] = s.stock[1];
    bad.push(s); // a card is duplicated
    s = good();
    s.stock[0].id = '<img src=x onerror=alert(1)>';
    bad.push(s);
    s = good();
    s.stock[0].rank = 99;
    bad.push(s);
    s = good();
    s.targetScore = '<b>100</b>';
    bad.push(s);
    s = good();
    s.scores = [0, 'many'];
    bad.push(s);
    s = good();
    s.phase = 'paused';
    bad.push(s);
    s = good();
    s.turn = 2;
    bad.push(s);
    s = good();
    s.phase = 'roundOver';
    bad.push(s); // round over without a result
    s = good();
    s.melds = [{ kind: 'set', owner: 0, cards: s.hands[0].splice(0, 3) }];
    bad.push(s); // three arbitrary cards are not a set

    for (const value of bad) expect(isGameState(value)).toBe(false);
  });
});

describe('hints', () => {
  it('suggests the same move the bot would make', () => {
    const state = playState(cards('7H', '7S', '7D', 'KC', '2D'));
    expect(suggestMove(state)).toEqual(botNextAction(state));
  });

  it('never suggests a stock draw that would end the round', () => {
    const state = newGame(seeded(5));
    state.discard = [...state.discard, ...state.stock];
    state.stock = [];
    state.recycles = MAX_RECYCLES;
    expect(stockDrawEndsRound(state)).toBe(true);
    expect(botNextAction(state)).toEqual({ type: 'drawStock' });
    expect(suggestMove(state)).toEqual({ type: 'drawDiscard' });
  });

  it('still suggests a stock draw that only reshuffles', () => {
    const state = newGame(seeded(5));
    state.discard = [...state.discard, ...state.stock];
    state.stock = [];
    expect(stockDrawEndsRound(state)).toBe(false);
    expect(suggestMove(state).type).toBe(botNextAction(state).type);
  });

  it('only ever suggests legal moves over whole games', () => {
    const rng = seeded(77);
    let state = newGame(rng);
    for (let i = 0; i < 3000 && state.phase !== 'gameOver'; i++) {
      state = state.phase === 'roundOver' ? nextRound(state, rng) : applyAction(state, suggestMove(state), rng);
    }
    expect(state.phase).toBe('gameOver');
  });
});
