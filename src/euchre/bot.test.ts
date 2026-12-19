import { describe, expect, it } from 'vitest';
import { SUITS, type Card, type Rng, type Suit } from '../game/cards';
import { chooseAction, euchreBotAction, handStrength } from './bot';
import {
  applyAction,
  cardPower,
  createEuchreDeck,
  effectiveSuit,
  isTrump,
  legalActions,
  newEuchre,
  nextHand,
  winningPlay,
  type Action,
  type EuchreState,
  type Seat,
} from './game';
import { viewFor, type EuchreView } from './view';

// ---------- helpers: seeded games, two opponents to measure against ----------

type Player = (view: EuchreView, rng: Rng) => Action;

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

const randomLegal: Player = (view, rng) => {
  const pass = view.legal.find((a) => a.type === 'pass');
  if (pass && rng() < 0.75) return pass;
  const choices = view.legal.filter((a) => a.type !== 'pass' && !('alone' in a && a.alone));
  const pool = choices.length > 0 ? choices : view.legal;
  return pool[Math.floor(rng() * pool.length)] as Action;
};

function trumpCount(hand: readonly Card[], suit: Suit): number {
  return hand.filter((c) => isTrump(c, suit)).length;
}

const baseline: Player = (view) => {
  const hand = view.hand;
  const has = (a: Action) => view.legal.find((b) => JSON.stringify(a) === JSON.stringify(b));
  if (view.phase === 'bid1') {
    const up = view.upcard as Card;
    if (trumpCount(hand, up.suit) >= 3) return has({ type: 'orderUp', alone: false }) as Action;
    return has({ type: 'pass' }) as Action;
  }
  if (view.phase === 'bid2') {
    const suits = SUITS.filter((s) => s !== view.turnedDown?.suit);
    for (const suit of suits) {
      if (trumpCount(hand, suit) >= 3) return has({ type: 'call', suit, alone: false }) as Action;
    }
    const pass = has({ type: 'pass' });
    if (pass) return pass;
    let best = suits[0] as Suit;
    for (const suit of suits) if (trumpCount(hand, suit) > trumpCount(hand, best)) best = suit;
    return has({ type: 'call', suit: best, alone: false }) as Action;
  }
  const trump = view.trump as Suit;
  const own = (c: Card) => cardPower(c, trump, effectiveSuit(c, trump));
  if (view.phase === 'discard') {
    const off = hand.filter((c) => !isTrump(c, trump));
    const pool = (off.length > 0 ? off : hand).slice().sort((a, b) => own(a) - own(b));
    return { type: 'discard', cardId: (pool[0] as Card).id };
  }
  const legal = view.legal.map((a) => hand.find((c) => a.type === 'play' && c.id === a.cardId) as Card);
  const first = view.trick[0];
  if (!first) {
    const sorted = legal.slice().sort((a, b) => own(b) - own(a));
    return { type: 'play', cardId: (sorted[0] as Card).id };
  }
  const led = effectiveSuit(first.card, trump);
  const p = (c: Card) => cardPower(c, trump, led);
  const sorted = legal.slice().sort((a, b) => p(a) - p(b));
  const top = sorted[sorted.length - 1] as Card;
  const winning = winningPlay(view.trick, trump);
  const card = winning && p(top) > p(winning.card) ? top : (sorted[0] as Card);
  return { type: 'play', cardId: card.id };
};

interface Stats {
  games: number; wins: [number, number]; hands: number; ordered: number; named: number; stuck: number;
  euchred: number; alone: number; aloneSweep: number; decisions: number; ms: number;
  byTeam: [{ made: number; euchred: number; points: number }, { made: number; euchred: number; points: number }];
}

function newStats(): Stats {
  return { games: 0, wins: [0, 0], hands: 0, ordered: 0, named: 0, stuck: 0, euchred: 0, alone: 0, aloneSweep: 0,
    decisions: 0, ms: 0, byTeam: [{ made: 0, euchred: 0, points: 0 }, { made: 0, euchred: 0, points: 0 }] };
}

function playGame(seed: number, players: [Player, Player, Player, Player], stats: Stats,
  check?: (state: EuchreState, action: Action) => void, timed?: Player): EuchreState {
  const rng = seeded(seed);
  let state = newEuchre(rng);
  for (let steps = 0; ; steps++) {
    if (steps > 20000) throw new Error(`Game with seed ${seed} did not end.`);
    if (state.phase === 'handOver' || state.phase === 'gameOver') {
      const r = state.result!;
      stats.hands++;
      const last = state.bids[state.bids.length - 1]!;
      if (last.type === 'orderUp') stats.ordered++;
      else if (last.seat === state.dealer && state.bids.length === 8) stats.stuck++;
      else stats.named++;
      if (r.euchred) stats.euchred++;
      if (r.alone) { stats.alone++; if (r.points === 4) stats.aloneSweep++; }
      const t = stats.byTeam[r.makers]; t.made++; if (r.euchred) t.euchred++;
      stats.byTeam[r.winner].points += r.points;
      if (state.phase === 'gameOver') break;
      state = nextHand(state, rng);
      continue;
    }
    const player = players[state.turn as Seat];
    const view = viewFor(state);
    let action: Action;
    if (player === timed) {
      const t0 = performance.now();
      action = player(view, rng);
      stats.ms += performance.now() - t0; stats.decisions++;
    } else action = player(view, rng);
    if (check) check(state, action);
    state = applyAction(state, action);
  }
  stats.games++;
  stats.wins[state.scores[0] > state.scores[1] ? 0 : 1]++;
  return state;
}

function match(a: Player, b: Player, from: number, to: number, timed?: Player) {
  const s1 = newStats(); const s2 = newStats();
  for (let seed = from; seed <= to; seed++) playGame(seed, [a, b, a, b], s1, undefined, timed);
  for (let seed = from; seed <= to; seed++) playGame(seed, [b, a, b, a], s2, undefined, timed);
  return { aTeam0: s1, aTeam1: s2, aWinRate: (s1.wins[0] + s2.wins[1]) / (s1.games + s2.games) };
}

// ---------- helpers: hand-built positions ----------

const RANKS: Record<string, number> = { A: 1, J: 11, Q: 12, K: 13 };

function card(label: string): Card {
  const r = label.slice(0, -1);
  return { id: label, rank: RANKS[r] ?? Number(r), suit: label.slice(-1) as Suit };
}

type Hands = [string[], string[], string[], string[]];

/** A fresh deal with known cards, in the first round of bidding. */
function setUp(hands: Hands, upcard: string, dealer: Seat, turn: Seat): EuchreState {
  const state = newEuchre(seeded(1));
  state.hands = hands.map((h) => h.map(card)) as EuchreState['hands'];
  state.upcard = card(upcard);
  const used = new Set([...hands.flat(), upcard]);
  state.buried = createEuchreDeck().filter((c) => !used.has(c.id));
  state.dealer = dealer;
  state.turn = turn;
  return state;
}

/** The same deal after everyone passed on the turned card. */
function secondRound(hands: Hands, upcard: string, dealer: Seat, turn: Seat): EuchreState {
  const state = setUp(hands, upcard, dealer, turn);
  state.turnedDown = state.upcard;
  state.upcard = null;
  state.phase = 'bid2';
  return state;
}

/** A hand in play with the given trump and maker, `turn` to lead. */
function inPlay(hands: Hands, trump: Suit, maker: Seat, turn: Seat): EuchreState {
  const state = setUp(hands, '9C', 3, turn);
  state.upcard = null;
  const used = new Set(hands.flat());
  state.buried = createEuchreDeck().filter((c) => !used.has(c.id));
  state.turnedDown = state.buried.pop() as Card;
  state.phase = 'play';
  state.trump = trump;
  state.maker = maker;
  return state;
}

function play(state: EuchreState, ...ids: string[]): EuchreState {
  for (const cardId of ids) state = applyAction(state, { type: 'play', cardId });
  return state;
}

function chosenCard(state: EuchreState): string {
  const action = euchreBotAction(state);
  if (action.type !== 'play' && action.type !== 'discard') throw new Error(`Unexpected ${action.type}.`);
  return action.cardId;
}

const JUNK = ['9S', '10S', '9C', '10D', 'QD'];
const FILL_1 = ['9D', 'QC', 'KC', '10C', 'KD'];
const FILL_2 = ['QS', 'KS', 'AC', 'JC', 'AD'];

describe('bidding', () => {
  it('orders up with a strong hand', () => {
    const state = setUp([['JH', 'AH', '9H', 'AS', '9C'], FILL_1, JUNK, FILL_2], 'QH', 2, 0);
    expect(euchreBotAction(state)).toEqual({ type: 'orderUp', alone: false });
  });

  it('passes a junk hand in both rounds', () => {
    const hands: Hands = [JUNK, FILL_1, ['JH', 'AH', '9H', 'AS', 'JS'], FILL_2];
    expect(euchreBotAction(setUp(hands, 'KH', 3, 0))).toEqual({ type: 'pass' });
    expect(euchreBotAction(secondRound(hands, 'KH', 3, 0))).toEqual({ type: 'pass' });
  });

  it('counts the turned card for or against it', () => {
    const hand = ['AH', 'QH', '10H', 'KS', '9C'];
    const others: [string[], string[], string[]] = [FILL_1, ['9S', '10S', 'JC', '10D', 'QD'], ['QS', 'AS', 'AC', 'JS', 'AD']];
    // The right bower goes to the partner in one deal and to an opponent in the other.
    const friendly = setUp([hand, ...others], 'JH', 2, 0);
    const hostile = setUp([hand, ...others], 'JH', 3, 0);
    expect(euchreBotAction(friendly).type).toBe('orderUp');
    expect(euchreBotAction(hostile).type).toBe('pass');
  });

  it('as dealer counts the turned card as its own', () => {
    const state = setUp([['AH', '9H', 'AS', '9C', '10D'], FILL_1, ['9S', '10S', 'JC', 'JD', 'QD'], FILL_2], 'JH', 0, 0);
    expect(euchreBotAction(state).type).toBe('orderUp');
  });

  it('never names the suit that was turned down', () => {
    const state = secondRound([['JH', 'JD', 'AH', 'KH', 'QH'], FILL_1, JUNK, FILL_2], '9H', 3, 0);
    const action = euchreBotAction(state);
    expect(action.type).toBe('call');
    if (action.type === 'call') expect(action.suit).toBe('D');
  });

  it('names its best suit in the second round', () => {
    const state = secondRound([['JS', 'AS', '9S', '9D', 'AD'], FILL_1, ['JC', '10S', '9C', '10D', 'QD'], ['QS', 'KS', 'AC', 'KH', 'AH']], '9H', 3, 0);
    expect(euchreBotAction(state)).toEqual({ type: 'call', suit: 'S', alone: false });
  });

  it('always names a suit when stuck as dealer', () => {
    const state = secondRound([JUNK, FILL_1, ['JH', 'AH', '9H', 'AS', 'JS'], FILL_2], 'KH', 0, 0);
    const action = euchreBotAction(state);
    expect(action.type).toBe('call');
    if (action.type === 'call') {
      expect(action.suit).not.toBe('H');
      expect(action.alone).toBe(false);
    }
  });

  it('goes alone with both bowers, ace and king of trump and an off-suit ace', () => {
    const hand = ['JH', 'JD', 'AH', 'KH', 'AS'];
    expect(euchreBotAction(setUp([hand, FILL_1, JUNK, ['QS', 'KS', 'AC', 'JC', 'AD']], '9H', 3, 0))).toEqual({
      type: 'orderUp',
      alone: true,
    });
    expect(euchreBotAction(secondRound([hand, FILL_1, JUNK, ['QS', 'KS', 'AC', 'JC', 'AD']], '9D', 3, 0))).toEqual({
      type: 'call',
      suit: 'H',
      alone: true,
    });
  });

  it('does not go alone with a merely good hand', () => {
    const state = setUp([['JH', 'KH', 'AS', '9C', '10D'], ['9D', 'QC', 'KC', '10C', 'KD'], ['9S', '10S', '9H', 'AH', 'QD'], FILL_2], 'QH', 0, 0);
    expect(euchreBotAction(state)).toEqual({ type: 'orderUp', alone: false });
  });

  it('rates a strong hand above a weak one', () => {
    expect(handStrength(['JH', 'JD', 'AH', 'KH', 'AS'].map(card), 'H')).toBeGreaterThan(4);
    expect(handStrength(JUNK.map(card), 'H')).toBeLessThan(1);
  });
});

describe('the dealer discard', () => {
  function discardFor(hand: string[], upcard: string): string {
    let state = setUp([hand, ['9D', 'QC', 'KC', '10C', 'KD'], ['QS', '10S', '9C', '10D', 'QD'], ['AD', 'JC', 'AC', 'JS', 'JD']], upcard, 0, 1);
    state = applyAction(state, { type: 'orderUp', alone: false });
    expect(state.phase).toBe('discard');
    return chosenCard(state);
  }

  it('keeps its trumps and off-suit aces and makes a void', () => {
    expect(discardFor(['JH', '10H', 'AS', 'KS', '9D'], '9H')).toBe('9D');
    expect(discardFor(['JH', '10H', 'AS', '9S', 'AD'], '9H')).toBe('9S');
  });

  it('discards its lowest trump only when it holds nothing else', () => {
    let state = setUp([['JH', 'AH', 'KH', 'QH', '10H'], FILL_1, JUNK, FILL_2], '9H', 0, 1);
    state = applyAction(state, { type: 'orderUp', alone: false });
    expect(chosenCard(state)).toBe('9H');
  });
});

describe('play', () => {
  it('follows suit', () => {
    let state = inPlay([['AS', '9S', 'JH', 'AH', 'AD'], ['KS', '9D', 'QC', 'KC', '10C'], JUNK, ['QS', 'AC', 'JC', 'KD', 'JD']], 'H', 2, 3);
    state = play(state, 'QS');
    expect(['AS', '9S']).toContain(chosenCard(state));
  });

  it('does not trump its partner winning ace', () => {
    let state = inPlay([['9H', '10H', '9C', '10C', 'QD'], ['KS', '9D', 'QC', 'KC', 'KD'], ['AS', '10S', 'JC', '10D', 'AD'], ['QS', 'AC', 'JS', 'JD', 'KH']], 'H', 2, 2);
    state = play(state, 'AS', 'QS');
    expect(chosenCard(state)).toBe('9C');
  });

  it('plays low under a partner who is winning when last to act', () => {
    let state = inPlay([['AS', '9S', '9C', '10C', 'QD'], ['10S', '9D', 'QC', 'KC', 'KD'], ['KS', '10H', 'JC', '10D', 'AD'], ['QS', 'AC', 'JS', 'JD', 'KH']], 'H', 2, 1);
    state = play(state, '10S', 'KS', 'QS');
    expect(chosenCard(state)).toBe('9S');
  });

  it('plays its lowest winner when last to act', () => {
    let state = inPlay([['AS', 'KS', '9S', '10C', 'QD'], ['QS', '9D', 'QC', 'KC', 'KD'], ['10S', '10H', 'JC', '10D', 'AD'], ['JS', 'AC', '9C', 'JD', 'KH']], 'H', 2, 1);
    state = play(state, 'QS', '10S', 'JS');
    expect(chosenCard(state)).toBe('KS');
  });

  it('ruffs with its lowest trump when void and an opponent is winning', () => {
    let state = inPlay([['AH', '9H', '9C', '10C', 'QD'], ['AS', '9D', 'QC', 'KC', 'KD'], ['10S', '10H', 'JC', '10D', 'AD'], ['JS', 'AC', '9S', 'JD', 'KH']], 'H', 2, 1);
    state = play(state, 'AS', '10S', '9S');
    expect(chosenCard(state)).toBe('9H');
  });

  it('throws off a low card, not an ace, when it cannot win', () => {
    let state = inPlay([['AD', '9D', '9C', 'AC', 'QD'], ['AS', 'KD', 'QC', 'KC', '9H'], ['10S', '10H', 'JC', '10D', '10C'], ['JS', 'AH', '9S', 'JD', 'KH']], 'H', 1, 1);
    state = play(state, 'AS', '10S', '9S');
    expect(chosenCard(state)).toBe('9C');
  });

  it('leads the right bower to draw trumps as the maker', () => {
    const state = inPlay([['JH', 'AH', '9H', 'AS', '9C'], FILL_1, JUNK, ['QS', 'KS', 'AC', 'JC', 'AD']], 'H', 0, 0);
    expect(chosenCard(state)).toBe('JH');
  });

  it('leads an off-suit ace as a defender', () => {
    const state = inPlay([['9H', 'AS', '9C', '10D', 'QD'], FILL_1, ['9S', '10S', 'JS', 'JD', 'QH'], ['QS', 'KS', 'AC', 'JC', 'AD']], 'H', 1, 0);
    expect(chosenCard(state)).toBe('AS');
  });

  it('does not lead a king into an unplayed ace when it can avoid it', () => {
    const state = inPlay([['KS', '10C', 'QC', '10D', 'QD'], ['9D', 'AC', 'KC', '9C', 'KD'], ['9S', '10S', 'JS', 'JD', 'QH'], ['QS', 'AS', 'AH', 'JC', 'AD']], 'H', 1, 0);
    expect(chosenCard(state)).not.toBe('KS');
  });

  it('cashes a king once the ace has gone', () => {
    let state = inPlay([['AD', 'KS', '10C', 'QC', '9C'], ['9D', 'AC', 'KC', 'KD', 'QD'], ['10D', '9S', 'QH', '9H', '10H'], ['AS', 'QS', 'JC', '10S', 'JS']], 'H', 1, 0);
    // Seat 3 cannot follow the diamond and throws the ace of spades away.
    state = play(state, 'AD', '9D', '10D', 'AS');
    expect(state.turn).toBe(0);
    expect(chosenCard(state)).toBe('KS');
  });

  it('plays a hand alone and against a lone maker', () => {
    let state = setUp([['JH', 'JD', 'AH', 'KH', 'AS'], FILL_1, JUNK, ['QS', 'KS', 'AC', 'JC', 'AD']], '9H', 3, 0);
    state = applyAction(state, euchreBotAction(state));
    expect(state.alone).toBe(true);
    while (state.phase !== 'handOver' && state.phase !== 'gameOver') {
      expect(state.turn).not.toBe(2);
      const action = euchreBotAction(state);
      expect(legalActions(state)).toContainEqual(action);
      state = applyAction(state, action);
    }
    expect(state.completed.every((trick) => trick.plays.length === 3)).toBe(true);
    expect(state.result).toMatchObject({ makers: 0, alone: true, points: 4 });
  });
});

// ---------- whole games ----------

function allIds(state: EuchreState): string[] {
  const out = [...state.hands.flat(), ...state.buried, ...state.trick.map((p) => p.card)];
  for (const trick of state.completed) out.push(...trick.plays.map((p) => p.card));
  if (state.upcard) out.push(state.upcard);
  if (state.turnedDown) out.push(state.turnedDown);
  return out.map((c) => c.id);
}

const bot: Player = (view, rng) => chooseAction(view, rng);

describe('whole games with the bot', () => {
  it('only ever plays legal actions, keeps all 24 cards and finishes', () => {
    const deck = new Set(createEuchreDeck().map((c) => c.id));
    const check = (state: EuchreState, action: Action): void => {
      expect(legalActions(state)).toContainEqual(action);
      if (action.type === 'call') expect(action.suit).not.toBe(state.turnedDown?.suit);
      const ids = allIds(state);
      if (ids.length !== 24 || new Set(ids).size !== 24 || !ids.every((id) => deck.has(id))) {
        throw new Error('Cards were lost or duplicated.');
      }
    };
    const stats = newStats();
    const tables: [Player, Player, Player, Player][] = [
      [bot, bot, bot, bot],
      [bot, randomLegal, bot, randomLegal],
      [randomLegal, bot, baseline, bot],
    ];
    for (let seed = 1; seed <= 240; seed++) {
      const end = playGame(seed, tables[seed % 3] as [Player, Player, Player, Player], stats, check);
      expect(end.phase).toBe('gameOver');
      expect(Math.max(...end.scores)).toBeGreaterThanOrEqual(10);
      expect(Math.min(...end.scores)).toBeLessThan(10);
    }
    expect(stats.games).toBe(240);
    expect(stats.alone).toBeGreaterThan(0);
  }, 30000);

  it('gives the same answer every time for the same view', () => {
    let state = newEuchre(seeded(7));
    for (let i = 0; i < 40 && state.phase !== 'handOver' && state.phase !== 'gameOver'; i++) {
      const view = viewFor(state);
      const before = structuredClone(view);
      const action = chooseAction(view, seeded(1));
      expect(chooseAction(view, seeded(2))).toEqual(action);
      expect(view).toEqual(before);
      state = applyAction(state, action);
    }
  });
});

// ---------- fairness ----------

/**
 * Rearranges every card the acting player cannot see: the other three hands
 * and the face-down cards swap cards at random. Everything public stays as
 * it is: the cards played, the turned card, the hand sizes, and the picked-up
 * card where the table knows the dealer still holds it.
 */
function reshuffleHidden(state: EuchreState, rng: Rng): EuchreState {
  const alt = structuredClone(state);
  const me = alt.turn;
  const pinned = viewFor(state).dealerHolds?.id ?? null;
  const pool: Card[] = [];
  const slots: { cards: Card[]; index: number }[] = [];
  const groups = [...SEATS_ALL.filter((seat) => seat !== me).map((seat) => alt.hands[seat]), alt.buried];
  for (const cards of groups) {
    cards.forEach((c, index) => {
      if (c.id === pinned) return;
      pool.push(c);
      slots.push({ cards, index });
    });
  }
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = pool[i] as Card;
    pool[i] = pool[j] as Card;
    pool[j] = a;
  }
  slots.forEach((slot, i) => {
    slot.cards[slot.index] = pool[i] as Card;
  });
  return alt;
}

const SEATS_ALL: Seat[] = [0, 1, 2, 3];

describe('fair play', () => {
  it('decides the same whatever the hidden cards are', () => {
    const shuffleRng = seeded(99);
    let positions = 0;
    let changed = 0;
    const check = (state: EuchreState): void => {
      const mine = chooseAction(viewFor(state));
      for (let k = 0; k < 2; k++) {
        const alt = reshuffleHidden(state, shuffleRng);
        if (JSON.stringify(alt.hands) !== JSON.stringify(state.hands)) changed++;
        expect(alt.hands[state.turn]).toEqual(state.hands[state.turn]);
        expect(viewFor(alt)).toEqual(viewFor(state));
        expect(chooseAction(viewFor(alt))).toEqual(mine);
      }
      positions++;
    };
    const stats = newStats();
    for (let seed = 1; seed <= 40; seed++) {
      const table: [Player, Player, Player, Player] = seed % 2 === 0 ? [bot, bot, bot, bot] : [bot, randomLegal, baseline, bot];
      playGame(seed, table, stats, check);
    }
    expect(positions).toBeGreaterThan(5000);
    expect(changed).toBeGreaterThan(positions);
  }, 30000);
});

// ---------- strength ----------

describe('strength', () => {
  // Measured over seeds 1 to 1000, each way: 99.3% of games against random
  // players and 89.3% against the baseline. The thresholds leave room for
  // the smaller sample here.
  it('beats random legal players nearly always', () => {
    const result = match(bot, randomLegal, 1, 150);
    expect(result.aWinRate).toBeGreaterThan(0.93);
  }, 30000);

  it('beats the simple baseline clearly', () => {
    const result = match(bot, baseline, 1, 150);
    expect(result.aWinRate).toBeGreaterThan(0.75);
  }, 30000);

  it('bids at a healthy rate against itself', () => {
    const stats = newStats();
    for (let seed = 1; seed <= 150; seed++) playGame(seed, [bot, bot, bot, bot], stats, undefined, bot);
    const euchred = stats.euchred / stats.hands;
    const alone = stats.alone / stats.hands;
    expect(euchred).toBeGreaterThan(0.08);
    expect(euchred).toBeLessThan(0.3);
    expect(alone).toBeGreaterThan(0.005);
    expect(alone).toBeLessThan(0.12);
    // One decision takes microseconds; this only guards against something far slower.
    expect(stats.ms / stats.decisions).toBeLessThan(1);
  }, 30000);
});
