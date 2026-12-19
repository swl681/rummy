import { describe, expect, it } from 'vitest';
import type { Card, Rng, Suit } from '../game/cards';
import { euchreBotAction } from './bot';
import {
  applyAction,
  cardPower,
  createEuchreDeck,
  effectiveSuit,
  isEuchreState,
  legalActions,
  legalPlays,
  newEuchre,
  nextHand,
  RuleError,
  sittingOut,
  winningPlay,
  type EuchreState,
  type Seat,
} from './game';
import { viewFor } from './view';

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

function card(label: string): Card {
  const r = label.slice(0, -1);
  return { id: label, rank: RANKS[r] ?? Number(r), suit: label.slice(-1) as Suit };
}

function cards(...labels: string[]): Card[] {
  return labels.map(card);
}

/**
 * Builds a hand of Euchre with known cards. Each seat gets the cards named;
 * the turned card is named too; the rest of the deck is buried.
 */
function setUp(hands: [string[], string[], string[], string[]], upcard: string, dealer: Seat): EuchreState {
  const state = newEuchre(seeded(1));
  state.hands = hands.map((h) => cards(...h)) as EuchreState['hands'];
  state.upcard = card(upcard);
  const used = new Set([...hands.flat(), upcard]);
  state.buried = createEuchreDeck().filter((c) => !used.has(c.id));
  state.dealer = dealer;
  state.turn = ((dealer + 1) % 4) as Seat;
  return state;
}

const HANDS: [string[], string[], string[], string[]] = [
  ['JH', 'AH', 'KH', '9S', '10S'],
  ['JD', 'QH', 'AS', 'KS', '9C'],
  ['10H', '9H', 'AC', 'KC', 'QC'],
  ['AD', 'KD', 'QD', '10D', 'QS'],
];

function allIds(state: EuchreState): string[] {
  const out = [...state.hands.flat(), ...state.buried, ...state.trick.map((p) => p.card)];
  for (const trick of state.completed) out.push(...trick.plays.map((p) => p.card));
  if (state.upcard) out.push(state.upcard);
  if (state.turnedDown) out.push(state.turnedDown);
  return out.map((c) => c.id);
}

function play(state: EuchreState, ...ids: string[]): EuchreState {
  for (const cardId of ids) state = applyAction(state, { type: 'play', cardId });
  return state;
}

describe('cards', () => {
  it('uses 24 cards', () => {
    expect(createEuchreDeck()).toHaveLength(24);
  });

  it('treats the left bower as a trump', () => {
    expect(effectiveSuit(card('JD'), 'H')).toBe('H');
    expect(effectiveSuit(card('JD'), 'S')).toBe('D');
    expect(effectiveSuit(card('JD'), null)).toBe('D');
  });

  it('ranks right bower, left bower, then trump from ace down', () => {
    const order = ['JH', 'JD', 'AH', 'KH', 'QH', '10H', '9H'].map((l) => cardPower(card(l), 'H', 'S'));
    expect(order).toEqual(order.slice().sort((a, b) => b - a));
    expect(new Set(order).size).toBe(order.length);
  });

  it('ranks any trump above the suit led, and that above other suits', () => {
    expect(cardPower(card('9H'), 'H', 'S')).toBeGreaterThan(cardPower(card('AS'), 'H', 'S'));
    expect(cardPower(card('9S'), 'H', 'S')).toBeGreaterThan(cardPower(card('AC'), 'H', 'S'));
    expect(cardPower(card('AS'), 'H', 'S')).toBeGreaterThan(cardPower(card('KS'), 'H', 'S'));
  });

  it('finds the winner of a trick', () => {
    const trick = [
      { seat: 0 as Seat, card: card('AS') },
      { seat: 1 as Seat, card: card('KS') },
      { seat: 2 as Seat, card: card('9H') },
      { seat: 3 as Seat, card: card('JD') },
    ];
    expect(winningPlay(trick, 'H')?.seat).toBe(3);
    expect(winningPlay(trick, 'C')?.seat).toBe(0);
    expect(winningPlay(trick.slice(0, 3), 'H')?.seat).toBe(2);
  });
});

describe('dealing', () => {
  it('deals five cards each, a turned card and three buried', () => {
    const state = newEuchre(seeded(7));
    expect(state.hands.map((h) => h.length)).toEqual([5, 5, 5, 5]);
    expect(state.upcard).not.toBeNull();
    expect(state.buried).toHaveLength(3);
    expect(new Set(allIds(state)).size).toBe(24);
    expect(state.phase).toBe('bid1');
    expect(state.turn).toBe((state.dealer + 1) % 4);
    expect(isEuchreState(state)).toBe(true);
  });
});

describe('bidding', () => {
  it('ordering up makes the turned suit trump and gives the dealer the card', () => {
    let state = setUp(HANDS, '9D', 3);
    state = applyAction(state, { type: 'orderUp', alone: false });
    expect(state.trump).toBe('D');
    expect(state.maker).toBe(0);
    expect(state.phase).toBe('discard');
    expect(state.turn).toBe(3);
    expect(state.hands[3]).toHaveLength(6);
    expect(state.pickedUp).toBe('9D');
    expect(state.upcard).toBeNull();

    state = applyAction(state, { type: 'discard', cardId: 'QS' });
    expect(state.hands[3]).toHaveLength(5);
    expect(state.buried).toHaveLength(4);
    expect(state.phase).toBe('play');
    expect(state.turn).toBe(0);
    expect(state.pickedUp).toBe('9D');
  });

  it('forgets the pickup when the dealer discards that very card', () => {
    let state = setUp(HANDS, '9D', 3);
    state = applyAction(state, { type: 'orderUp', alone: false });
    state = applyAction(state, { type: 'discard', cardId: '9D' });
    expect(state.pickedUp).toBeNull();
  });

  it('moves to the second round when all four pass', () => {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    expect(state.phase).toBe('bid2');
    expect(state.upcard).toBeNull();
    expect(state.turnedDown?.id).toBe('9D');
    expect(state.turn).toBe(0);
    expect(state.bids).toHaveLength(4);
  });

  it('lets a player name another suit, but not the one turned down', () => {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    expect(() => applyAction(state, { type: 'call', suit: 'D', alone: false })).toThrow(RuleError);
    expect(() => applyAction(state, { type: 'orderUp', alone: false })).toThrow(RuleError);
    state = applyAction(state, { type: 'call', suit: 'H', alone: false });
    expect(state.trump).toBe('H');
    expect(state.maker).toBe(0);
    expect(state.phase).toBe('play');
    expect(state.turn).toBe(0);
    expect(state.hands[3]).toHaveLength(5);
  });

  it('sticks the dealer: the dealer cannot pass in the second round', () => {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 7; i++) state = applyAction(state, { type: 'pass' });
    expect(state.turn).toBe(3);
    expect(() => applyAction(state, { type: 'pass' })).toThrow(RuleError);
    expect(legalActions(state).some((a) => a.type === 'pass')).toBe(false);
    expect(legalActions(state).some((a) => a.type === 'call' && a.suit === 'D')).toBe(false);
    state = applyAction(state, { type: 'call', suit: 'S', alone: false });
    expect(state.maker).toBe(3);
  });

  it('refuses bids and discards in the wrong phase', () => {
    const state = setUp(HANDS, '9D', 3);
    expect(() => applyAction(state, { type: 'call', suit: 'H', alone: false })).toThrow(RuleError);
    expect(() => applyAction(state, { type: 'discard', cardId: 'JH' })).toThrow(RuleError);
    expect(() => applyAction(state, { type: 'play', cardId: 'JH' })).toThrow(RuleError);
    const playing = applyAction(
      applyAction(state, { type: 'orderUp', alone: false }),
      { type: 'discard', cardId: 'QS' },
    );
    expect(() => applyAction(playing, { type: 'pass' })).toThrow(RuleError);
    expect(() => applyAction(playing, { type: 'orderUp', alone: false })).toThrow(RuleError);
  });

  it('does not change the state it is given', () => {
    const state = setUp(HANDS, '9D', 3);
    const before = JSON.stringify(state);
    applyAction(state, { type: 'orderUp', alone: false });
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('going alone', () => {
  it('sits the partner out and skips them in play', () => {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'call', suit: 'H', alone: true });
    expect(sittingOut(state)).toBe(2);
    state = play(state, 'JH', 'QH');
    expect(state.turn).toBe(3);
    state = play(state, 'QS');
    expect(state.completed).toHaveLength(1);
    expect(state.completed[0]?.plays).toHaveLength(3);
    expect(state.completed[0]?.winner).toBe(0);
  });

  it('starts with the next player when the one left of the dealer sits out', () => {
    let state = setUp(HANDS, '9D', 1);
    // Seat 2 is first to bid; pass round to seat 0, who goes alone.
    state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'orderUp', alone: true });
    expect(state.maker).toBe(0);
    state = applyAction(state, { type: 'discard', cardId: '9C' });
    expect(sittingOut(state)).toBe(2);
    expect(state.turn).toBe(3);
  });

  it('needs no discard when the dealer is the partner who sits out', () => {
    let state = setUp(HANDS, '9D', 2);
    state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'orderUp', alone: true });
    expect(state.maker).toBe(0);
    expect(state.phase).toBe('play');
    expect(state.hands[2]).toHaveLength(6);
    expect(state.turn).toBe(3);
    expect(isEuchreState(state)).toBe(true);
  });
});

describe('play', () => {
  function heartsByZero(): EuchreState {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    return applyAction(state, { type: 'call', suit: 'H', alone: false });
  }

  it('makes players follow suit, counting the left bower as trump', () => {
    let state = heartsByZero();
    state = play(state, 'AH');
    // Seat 1 holds QH and the left bower JD: both are hearts now.
    expect(legalPlays(state).map((c) => c.id).sort()).toEqual(['JD', 'QH']);
    expect(() => applyAction(state, { type: 'play', cardId: 'AS' })).toThrow(RuleError);
    expect(() => applyAction(state, { type: 'play', cardId: 'ZZ' })).toThrow(RuleError);
  });

  it('lets a player with none of the suit play anything', () => {
    let state = heartsByZero();
    state = play(state, 'AH', 'QH', '9H');
    expect(legalPlays(state)).toHaveLength(5);
  });

  it('does not let the left bower follow its printed suit', () => {
    let state = heartsByZero();
    state = play(state, '9S', 'AS', 'AC');
    // Seat 3 has a spade and must play it.
    expect(legalPlays(state).map((c) => c.id)).toEqual(['QS']);
  });

  it('gives the trick and the lead to the winner', () => {
    let state = heartsByZero();
    state = play(state, 'AH', 'JD', '9H', 'AD');
    expect(state.completed[0]?.winner).toBe(1);
    expect(state.tricksWon).toEqual([0, 1]);
    expect(state.turn).toBe(1);
    expect(state.trick).toHaveLength(0);
  });
});

describe('scoring', () => {
  /** Plays a hand with random legal cards until it ends, with fixed makers. */
  function finish(state: EuchreState, wanted: [number, number]): EuchreState {
    // Force the trick count instead of playing it out.
    const done = structuredClone(state);
    done.tricksWon = [wanted[0] - 0, wanted[1] - 0];
    done.completed = [];
    return done;
  }

  function score(makerSeat: Seat, alone: boolean, makerTricks: number): EuchreState {
    let state = setUp(HANDS, '9D', 3);
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    while (state.turn !== makerSeat) state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'call', suit: 'H', alone });
    // Play four tricks legally, then fix the count and play the last trick.
    while (state.completed.length < 4) {
      state = applyAction(state, legalActions(state)[0] as never);
    }
    const team = makerSeat % 2;
    const lastWinner = (() => {
      let probe = state;
      while (probe.phase === 'play') probe = applyAction(probe, legalActions(probe)[0] as never);
      return (probe.completed[4]?.winner as Seat) % 2;
    })();
    const before = makerTricks - (lastWinner === team ? 1 : 0);
    const fixed = finish(state, team === 0 ? [before, 4 - before] : [4 - before, before]);
    fixed.completed = state.completed;
    let end = fixed;
    while (end.phase === 'play') end = applyAction(end, legalActions(end)[0] as never);
    return end;
  }

  it('gives the makers 1 point for three or four tricks', () => {
    expect(score(0, false, 3).result).toMatchObject({ winner: 0, points: 1, euchred: false });
    expect(score(0, false, 4).result).toMatchObject({ winner: 0, points: 1 });
    expect(score(1, false, 3).scores).toEqual([0, 1]);
  });

  it('gives the makers 2 points for all five tricks, and 4 when alone', () => {
    expect(score(0, false, 5).result).toMatchObject({ winner: 0, points: 2 });
    expect(score(0, true, 5).result).toMatchObject({ winner: 0, points: 4, alone: true });
  });

  it('gives 1 point for three or four tricks alone', () => {
    expect(score(0, true, 4).result).toMatchObject({ winner: 0, points: 1 });
  });

  it('gives the defenders 2 points when the makers are euchred', () => {
    expect(score(0, false, 2).result).toMatchObject({ winner: 1, points: 2, euchred: true });
    expect(score(1, true, 1).result).toMatchObject({ winner: 0, points: 2, euchred: true });
  });

  it('ends the game at the target and passes the deal otherwise', () => {
    const over = score(0, false, 3);
    expect(over.phase).toBe('handOver');
    const next = nextHand(over, seeded(3));
    expect(next.dealer).toBe(0);
    expect(next.hand).toBe(2);
    expect(next.scores).toEqual([1, 0]);
    expect(next.phase).toBe('bid1');
    expect(new Set(allIds(next)).size).toBe(24);

    const nearly = setUp(HANDS, '9D', 3);
    nearly.scores = [9, 9];
    let state = nearly;
    for (let i = 0; i < 4; i++) state = applyAction(state, { type: 'pass' });
    state = applyAction(state, { type: 'call', suit: 'H', alone: false });
    while (state.phase === 'play') state = applyAction(state, legalActions(state)[0] as never);
    expect(state.phase).toBe('gameOver');
    expect(Math.max(...state.scores)).toBeGreaterThanOrEqual(10);
    expect(() => nextHand(state)).toThrow(RuleError);
  });
});

describe('view', () => {
  it('shows a player their own hand and only counts for the others', () => {
    const state = setUp(HANDS, '9D', 3);
    const view = viewFor(state, 1);
    expect(view.hand.map((c) => c.id)).toEqual(HANDS[1]);
    expect(view.handCounts).toEqual([5, 5, 5, 5]);
    expect(view.upcard?.id).toBe('9D');
    expect(view.legal).toHaveLength(0);
    expect(viewFor(state, 0).legal).toHaveLength(3);
    expect(JSON.stringify(view)).not.toContain('"JH"');
    expect(JSON.stringify(view)).not.toContain(state.buried[0]?.id);
  });

  it('tells only the dealer what they hold after the discard', () => {
    let state = setUp(HANDS, '9D', 3);
    state = applyAction(state, { type: 'orderUp', alone: false });
    expect(viewFor(state, 0).dealerHolds?.id).toBe('9D');
    state = applyAction(state, { type: 'discard', cardId: 'QS' });
    expect(viewFor(state, 3).dealerHolds?.id).toBe('9D');
    expect(viewFor(state, 0).dealerHolds).toBeNull();
  });
});

describe('saved games', () => {
  it('accepts every state of real games after a JSON round trip', () => {
    const rng = seeded(21);
    let state = newEuchre(rng);
    for (let i = 0; i < 600 && state.phase !== 'gameOver'; i++) {
      state = state.phase === 'handOver' ? nextHand(state, rng) : applyAction(state, euchreBotAction(state, rng));
      expect(isEuchreState(JSON.parse(JSON.stringify(state)))).toBe(true);
    }
  });

  it('rejects damaged or hostile data', () => {
    const good = () => JSON.parse(JSON.stringify(newEuchre(seeded(2)))) as Record<string, any>;
    const bad: unknown[] = [null, 'x', 42, [], {}, { hands: [[], [], [], []] }];
    let s = good();
    s.buried.pop();
    bad.push(s);
    s = good();
    s.buried[0] = s.buried[1];
    bad.push(s);
    s = good();
    s.buried[0].id = '<img src=x onerror=alert(1)>';
    bad.push(s);
    s = good();
    s.upcard = { id: '2S', rank: 2, suit: 'S' };
    bad.push(s);
    s = good();
    s.dealer = 4;
    bad.push(s);
    s = good();
    s.scores = [0, '<b>'];
    bad.push(s);
    s = good();
    s.phase = 'play';
    bad.push(s);
    s = good();
    s.trump = 'X';
    bad.push(s);
    s = good();
    s.target = '<i>10</i>';
    bad.push(s);
    s = good();
    s.trump = 'H'; // trump without a maker
    bad.push(s);
    s = good();
    s.turnedDown = s.buried.pop();
    bad.push(s);
    s = good();
    s.buried.push(s.hands[0].pop()); // a short hand during the bidding
    bad.push(s);
    s = good();
    s.pickedUp = 'ZZ';
    bad.push(s);
    s = good();
    s.scores = [0, 9999];
    bad.push(s);
    s = good();
    s.tricksWon = [2, 0]; // no tricks have been played
    bad.push(s);
    for (const value of bad) expect(isEuchreState(value)).toBe(false);
  });

  it('checks every part of a finished hand that the screen shows', () => {
    const rng = seeded(4);
    let state = newEuchre(rng);
    while (state.phase !== 'handOver' && state.phase !== 'gameOver') {
      state = applyAction(state, euchreBotAction(state, rng));
    }
    const good = () => JSON.parse(JSON.stringify(state)) as Record<string, any>;
    expect(isEuchreState(good())).toBe(true);
    const bad: unknown[] = [];
    let s = good();
    s.result.tricks = ['<img src=x onerror=alert(1)>', 0];
    bad.push(s);
    s = good();
    delete s.result.tricks;
    bad.push(s);
    s = good();
    s.result.makers = 2;
    bad.push(s);
    s = good();
    s.result.points = '<b>2</b>';
    bad.push(s);
    s = good();
    s.result.euchred = 'yes';
    bad.push(s);
    s = good();
    s.result = null;
    bad.push(s);
    s = good();
    s.completed.pop();
    bad.push(s);
    for (const value of bad) expect(isEuchreState(value)).toBe(false);
  });
});

describe('whole games with random legal moves', () => {
  it('always end, with every card accounted for and no illegal state', () => {
    const deck = new Set(createEuchreDeck().map((c) => c.id));
    let hands = 0;
    let alone = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const rng = seeded(seed);
      let state = newEuchre(rng);
      for (let steps = 0; state.phase !== 'gameOver'; steps++) {
        if (steps > 20000) throw new Error(`Game with seed ${seed} did not end.`);
        if (state.phase === 'handOver') {
          hands++;
          if (state.result?.alone) alone++;
          expect(state.tricksWon[0] + state.tricksWon[1]).toBe(5);
          state = nextHand(state, rng);
          continue;
        }
        const actions = legalActions(state);
        expect(actions.length).toBeGreaterThan(0);
        state = applyAction(state, actions[Math.floor(rng() * actions.length)] as never);
        const ids = allIds(state);
        if (ids.length !== 24 || new Set(ids).size !== 24 || !ids.every((id) => deck.has(id))) {
          throw new Error(`Cards were lost or duplicated in the game with seed ${seed}.`);
        }
      }
      expect(Math.max(...state.scores)).toBeGreaterThanOrEqual(10);
      expect(Math.min(...state.scores)).toBeLessThan(10);
    }
    expect(hands).toBeGreaterThan(1000);
    expect(alone).toBeGreaterThan(100);
  }, 30000);
});
