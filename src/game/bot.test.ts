import { describe, expect, it } from 'vitest';
import { BOT_LEVELS, botNextAction, type BotLevel } from './bot';
import { createDeck, shuffle, type Card, type Rng, type Suit } from './cards';
import {
  applyAction,
  isGameState,
  migrateState,
  newGame,
  nextRound,
  type GameState,
  type PlayerIndex,
} from './game';
import { viewFor } from './view';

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

/**
 * A complete, valid state with the given hands and discard pile (top last).
 * Every other card goes to the stock.
 */
function stateWith(
  hand0: string[],
  hand1: string[],
  discard: string[],
  extra: Partial<GameState> = {},
): GameState {
  const state = newGame(seeded(1));
  const used = new Set([...hand0, ...hand1, ...discard]);
  state.hands = [cards(...hand0), cards(...hand1)];
  state.discard = cards(...discard);
  state.stock = createDeck().filter((c) => !used.has(c.id));
  return { ...state, ...extra };
}

const DECK_IDS = new Set(createDeck().map((c) => c.id));

function checkCards(state: GameState, label: string): void {
  const ids = [
    ...state.stock,
    ...state.discard,
    ...state.hands[0],
    ...state.hands[1],
    ...state.melds.flatMap((m) => m.cards),
  ].map((c) => c.id);
  if (ids.length !== 52 || new Set(ids).size !== 52 || !ids.every((id) => DECK_IDS.has(id))) {
    throw new Error(`Cards were lost or duplicated in ${label}.`);
  }
  for (const player of [0, 1] as const) {
    const held = new Set(state.hands[player].map((c) => c.id));
    if (!state.pickups[player].every((id) => held.has(id))) {
      throw new Error(`A pickup is no longer in the hand in ${label}.`);
    }
  }
}

/**
 * Plays one whole game and returns the winner. applyAction throws on any
 * illegal move, so a finished game means every action was legal.
 */
function playGame(levels: [BotLevel, BotLevel], seed: number, visit?: (s: GameState) => void): PlayerIndex {
  const rng = seeded(seed);
  const botRng = [seeded(seed * 7919 + 1), seeded(seed * 7919 + 2)] as const;
  let state = newGame(rng);
  for (let actions = 0; state.phase !== 'gameOver'; actions++) {
    if (actions > 20000) throw new Error(`Game with seed ${seed} did not end.`);
    if (state.phase === 'roundOver') {
      state = nextRound(state, rng);
      continue;
    }
    visit?.(state);
    state = applyAction(state, botNextAction(state, levels[state.turn], botRng[state.turn]), rng);
    checkCards(state, `the ${levels.join(' v ')} game with seed ${seed}`);
  }
  return state.scores[0] > state.scores[1] ? 0 : 1;
}

describe('pickups', () => {
  it('records a card taken from the discard pile until it leaves the hand', () => {
    let state = stateWith(['7H', '7S', '2C', '9D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    expect(state.pickups).toEqual([[], []]);

    state = applyAction(state, { type: 'drawDiscard' });
    expect(state.pickups).toEqual([['7D'], []]);
    state = applyAction(state, { type: 'discard', cardId: '9D' });
    expect(state.pickups).toEqual([['7D'], []]);

    // The other player takes one too.
    state = applyAction(state, { type: 'drawDiscard' });
    expect(state.pickups).toEqual([['7D'], ['9D']]);
    state = applyAction(state, { type: 'discard', cardId: 'KS' });

    state = applyAction(state, { type: 'drawStock' });
    state = applyAction(state, { type: 'meld', cardIds: ['7H', '7S', '7D'] });
    expect(state.pickups).toEqual([[], ['9D']]);
  });

  it('forgets a pickup that is discarded on a later turn or laid off', () => {
    let state = stateWith(['2C', '9D', 'JS'], ['3C', 'KS'], ['QD', '7D']);
    state = applyAction(state, { type: 'drawDiscard' });
    state = applyAction(state, { type: 'discard', cardId: '9D' });
    state = applyAction(state, { type: 'drawStock' });
    state = applyAction(state, { type: 'discard', cardId: 'KS' });
    state = applyAction(state, { type: 'drawStock' });
    state = applyAction(state, { type: 'discard', cardId: '7D' });
    expect(state.pickups).toEqual([[], []]);

    state = stateWith(['2C', '9D', 'JS'], ['3C', 'KS'], ['QD', '6H']);
    state.melds = [{ kind: 'run', cards: cards('3H', '4H', '5H'), owner: 1 }];
    state.stock = state.stock.filter((c) => !['3H', '4H', '5H'].includes(c.id));
    state = applyAction(state, { type: 'drawDiscard' });
    expect(state.pickups[0]).toEqual(['6H']);
    state = applyAction(state, { type: 'layOff', cardIds: ['6H'], meldIndex: 0 });
    expect(state.pickups[0]).toEqual([]);
  });

  it('starts empty again in the next round', () => {
    const state = stateWith(['7D', '2C'], ['KS'], ['QD'], {
      turn: 1,
      phase: 'play',
      pickups: [['7D'], []],
    });
    const over = applyAction(state, { type: 'discard', cardId: 'KS' });
    expect(over.phase).toBe('roundOver');
    expect(over.pickups).toEqual([['7D'], []]);
    expect(nextRound(over, seeded(4)).pickups).toEqual([[], []]);
  });
});

describe('saved games and pickups', () => {
  const saved = () => {
    let state = stateWith(['7H', '7S', '2C', '9D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    state = applyAction(state, { type: 'drawDiscard' });
    return JSON.parse(JSON.stringify(state)) as Record<string, any>;
  };

  it('accepts a state whose pickups are in the right hand', () => {
    expect(isGameState(saved())).toBe(true);
  });

  it('rejects missing, misplaced or malformed pickups', () => {
    const bad: Record<string, any>[] = [];
    let s = saved();
    delete s.pickups;
    bad.push(s);
    s = saved();
    s.pickups = [['7D']];
    bad.push(s);
    s = saved();
    s.pickups = [[], ['7D']]; // held by the other player
    bad.push(s);
    s = saved();
    s.pickups = [['QD'], []]; // on the discard pile, not in a hand
    bad.push(s);
    s = saved();
    s.pickups = [['7D', '7D'], []];
    bad.push(s);
    s = saved();
    s.pickups = [[7], []];
    bad.push(s);
    s = saved();
    s.pickups = ['7D', []];
    bad.push(s);
    s = saved();
    s.pickups = [['<img src=x onerror=alert(1)>'], []];
    bad.push(s);
    for (const value of bad) expect(isGameState(value)).toBe(false);
  });

  it('migrates a save made before pickups existed', () => {
    const old = saved();
    delete old.pickups;
    expect(isGameState(old)).toBe(false);
    const migrated = migrateState(old);
    expect(isGameState(migrated)).toBe(true);
    expect((migrated as GameState).pickups).toEqual([[], []]);
    // The saved value itself is left alone.
    expect('pickups' in old).toBe(false);
  });

  it('leaves current saves and non-objects unchanged, and does not validate', () => {
    const current = saved();
    expect(migrateState(current)).toBe(current);
    for (const value of [null, undefined, 'x', 42, true]) expect(migrateState(value)).toBe(value);
    const list: unknown[] = [];
    expect(migrateState(list)).toBe(list);
    expect(isGameState(migrateState({ hands: [] }))).toBe(false);
    const wrong = saved();
    wrong.pickups = 'none';
    expect(isGameState(migrateState(wrong))).toBe(false);
  });
});

describe('bot levels', () => {
  it('lists the three levels and defaults to medium', () => {
    expect(BOT_LEVELS).toEqual(['easy', 'medium', 'hard']);
    const state = stateWith(['7H', '7S', '2C', '9D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    expect(botNextAction(state)).toEqual(botNextAction(state, 'medium'));
  });

  it('melds at every level when the hand holds a meld', () => {
    const state = stateWith(['7H', '7S', '7D', 'KC', '2D'], ['3C', '4C', 'KS'], ['QD'], {
      phase: 'play',
    });
    for (const level of BOT_LEVELS) {
      for (let seed = 1; seed <= 20; seed++) {
        expect(botNextAction(state, level, seeded(seed))).toEqual({
          type: 'meld',
          cardIds: ['7H', '7S', '7D'],
        });
      }
    }
  });

  it('easy sometimes misses a useful discard, medium never does', () => {
    const state = stateWith(['7H', '7S', '2C', '9D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    const taken = { easy: 0, medium: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      for (const level of ['easy', 'medium'] as const) {
        if (botNextAction(state, level, seeded(seed)).type === 'drawDiscard') taken[level]++;
      }
    }
    expect(taken.medium).toBe(200);
    expect(taken.easy).toBeGreaterThan(100);
    expect(taken.easy).toBeLessThan(200);
  });

  it('easy gives the same answer for the same seed', () => {
    const state = stateWith(['7H', '8S', '2C', '9D', 'KD', '4H'], ['3C', '4C', 'KS'], ['QD'], {
      phase: 'play',
    });
    for (let seed = 1; seed <= 50; seed++) {
      expect(botNextAction(state, 'easy', seeded(seed))).toEqual(
        botNextAction(state, 'easy', seeded(seed)),
      );
    }
  });

  it('hard splits a hand so that the least deadwood is left', () => {
    // The longest meld is the run 5-6-7-8 of hearts, which strands both
    // other eights. The run 5-6-7 and the set of eights use all seven cards.
    let state = stateWith(['5H', '6H', '7H', '8H', '8S', '8D', '2C'], ['3C', '4C', 'KS'], ['QD'], {
      phase: 'play',
    });
    const melded: string[][] = [];
    for (;;) {
      const action = botNextAction(state, 'hard');
      if (action.type !== 'meld') break;
      melded.push(action.cardIds.slice().sort());
      state = applyAction(state, action);
    }
    expect(melded).toHaveLength(2);
    expect(melded).toContainEqual(['5H', '6H', '7H']);
    expect(melded).toContainEqual(['8D', '8H', '8S']);
    expect(state.hands[0].map((c) => c.id)).toEqual(['2C']);
  });

  it('hard keeps a pair that can still be completed over one that cannot', () => {
    // Both other kings are on the discard pile, so the pair of kings is dead.
    // The pair of fours is alive.
    const state = stateWith(
      ['KH', 'KS', '4H', '4S', '9C'],
      ['3C', '2C', 'JS'],
      ['KD', 'KC', '9D', '9H', '9S', '8C', '10C', '7C', 'JC', 'QD'],
      { phase: 'play' },
    );
    const action = botNextAction(state, 'hard');
    expect(action.type).toBe('discard');
    expect(action.type === 'discard' && ['KH', 'KS'].includes(action.cardId)).toBe(true);
  });

  it('hard goes out when it can', () => {
    const state = stateWith(['7H', '7S', '4D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    let s = state;
    for (let i = 0; i < 5 && s.phase !== 'roundOver'; i++) {
      s = applyAction(s, botNextAction(s, 'hard'));
    }
    expect(s.result?.winner).toBe(0);
  });
});

describe('fair play', () => {
  /** The same position as the player to move sees it, with the hidden cards dealt differently. */
  function reshuffleHidden(state: GameState, rng: Rng): GameState {
    const copy = structuredClone(state);
    const opponent: PlayerIndex = copy.turn === 0 ? 1 : 0;
    const known = new Set(copy.pickups[opponent]);
    const hand = copy.hands[opponent];
    const hiddenSlots = hand.map((c, i) => (known.has(c.id) ? -1 : i)).filter((i) => i >= 0);
    const pool = shuffle([...hiddenSlots.map((i) => hand[i] as Card), ...copy.stock], rng);
    for (const slot of hiddenSlots) hand[slot] = pool.pop() as Card;
    copy.stock = pool;
    return copy;
  }

  it('gives every level the same view and the same choice however the hidden cards lie', () => {
    let positions = 0;
    let changed = 0;
    const mixes: [BotLevel, BotLevel][] = [
      ['hard', 'easy'],
      ['medium', 'hard'],
      ['easy', 'medium'],
    ];
    mixes.forEach((levels, game) => {
      const hiddenRng = seeded(900 + game);
      let step = 0;
      playGame(levels, 500 + game, (state) => {
        // Every third position keeps the test quick and still covers hundreds.
        if (step++ % 3 !== 0) return;
        const other = reshuffleHidden(state, hiddenRng);
        expect(isGameState(other)).toBe(true);
        expect(viewFor(other)).toEqual(viewFor(state));
        const before = (s: GameState) =>
          JSON.stringify([s.stock, s.hands[s.turn === 0 ? 1 : 0]].map((p) => p.map((c) => c.id)));
        if (before(other) !== before(state)) changed++;
        for (const level of BOT_LEVELS) {
          const seed = 31 * step + game;
          expect(botNextAction(other, level, seeded(seed))).toEqual(
            botNextAction(state, level, seeded(seed)),
          );
        }
        positions++;
      });
    });
    expect(positions).toBeGreaterThan(200);
    // The hidden cards really were moved in nearly every position.
    expect(changed).toBeGreaterThan(positions * 0.9);
  });

  it('shows the opponent only as a count and their public pickups', () => {
    let state = stateWith(['7H', '7S', '2C', '9D'], ['3C', '4C', 'KS'], ['QD', '7D']);
    state = applyAction(state, { type: 'drawDiscard' });
    state = applyAction(state, { type: 'discard', cardId: '9D' });
    const view = viewFor(state);
    expect(view.me).toBe(1);
    expect(view.hand.map((c) => c.id)).toEqual(['3C', '4C', 'KS']);
    expect(view.opponentCount).toBe(4);
    expect(view.opponentPickups.map((c) => c.id)).toEqual(['7D']);
    expect(view.stockCount).toBe(state.stock.length);
    const text = JSON.stringify(view);
    for (const hidden of ['7H', '7S', '2C', ...state.stock.map((c) => c.id)]) {
      expect(text.includes(`"${hidden}"`)).toBe(false);
    }
  });
});

describe('strength', () => {
  // Each pair plays every seed twice with the seats swapped. The full
  // measurement (2000 games per pair) is in docs/PLAN.md: hard beats medium
  // in about 70% of games, medium beats easy in about 79%, hard beats easy in
  // about 92%. The thresholds here sit well below those rates.
  const SEEDS = 40;

  function winRate(strong: BotLevel, weak: BotLevel): number {
    let wins = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      if (playGame([strong, weak], seed) === 0) wins++;
      if (playGame([weak, strong], seed) === 1) wins++;
    }
    return wins / (2 * SEEDS);
  }

  it('hard beats medium', () => {
    expect(winRate('hard', 'medium')).toBeGreaterThan(0.55);
  }, 30000);

  it('medium beats easy', () => {
    expect(winRate('medium', 'easy')).toBeGreaterThan(0.6);
  }, 30000);

  it('hard beats easy', () => {
    expect(winRate('hard', 'easy')).toBeGreaterThan(0.8);
  }, 30000);
});
