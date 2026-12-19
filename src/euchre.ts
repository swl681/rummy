import './style.css';
import './euchre.css';
import { goHome } from './app';
import { cardHtml } from './card-html';
import { euchreBotAction } from './euchre/bot';
import {
  applyAction,
  cardPower,
  effectiveSuit,
  isEuchreState,
  legalPlays,
  newEuchre,
  nextHand,
  RuleError,
  SEATS,
  sittingOut,
  teamOf,
  type Action,
  type EuchreState,
  type Seat,
  type Trick,
} from './euchre/game';
import { box, copyOf, fly, layer, reducedMotion } from './fx';
import { SUITS, SUIT_SYMBOLS, type Card, type Suit } from './game/cards';

const HUMAN: Seat = 0;
const STORAGE_KEY = 'euchre-state-v1';
const BOT_DELAY_MS = 850;
/** How long a finished trick stays on the table before it is collected. */
const TRICK_PAUSE_MS = 1300;

/** Seat 2 is the human's partner. All three are bots, and their names say so. */
const NAMES: Record<Seat, string> = { 0: 'You', 1: 'Clankbot', 2: 'Botley', 3: 'Beepbot' };
const SIDE: Record<Seat, 'south' | 'west' | 'north' | 'east'> = {
  0: 'south',
  1: 'west',
  2: 'north',
  3: 'east',
};
const SUIT_NAMES: Record<Suit, string> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };

/** What caused a redraw, so it can be animated. */
type Anim =
  | { type: 'deal' }
  | { type: 'play'; seat: Seat }
  | { type: 'pickup'; seat: Seat }
  | { type: 'collect'; winner: Seat }
  | null;

const root = document.querySelector<HTMLDivElement>('#app') as HTMLDivElement;

let state: EuchreState = loadState() ?? newEuchre();
/** The latest thing that happened, shown above the hand. */
let note = '';
/** What each player last said in the bidding, shown by their seat. */
let says: Partial<Record<Seat, string>> = {};
/** The player has ticked "go alone" for their next bid. */
let wantAlone = false;
/** A finished trick that is still lying on the table. */
let showing: Trick | null = null;
let showRules = false;
let showMenu = false;
let anim: Anim = null;
let hasRendered = false;
let timer: number | null = null;

// ---------- persistence ----------

function loadState(): EuchreState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved: unknown = JSON.parse(raw);
    return isEuchreState(saved) ? saved : null;
  } catch {
    return null;
  }
}

function saveState(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable. The game still works; it just will not
    // survive a reload.
  }
}

// ---------- words ----------

function suitWord(suit: Suit): string {
  return `${SUIT_NAMES[suit]} ${SUIT_SYMBOLS[suit]}`;
}

/** "You" or the bot's name, with the right verb form: "You take", "Botley takes". */
function subject(seat: Seat, youVerb: string, botVerb: string): string {
  return seat === HUMAN ? `You ${youVerb}` : `${NAMES[seat]} ${botVerb}`;
}

function teamName(team: 0 | 1): string {
  return team === 0 ? 'You and Botley' : 'Clankbot and Beepbot';
}

/** Records what an action looked like to the table: a note and a bid bubble. */
function announce(action: Action, seat: Seat, before: EuchreState): void {
  switch (action.type) {
    case 'pass':
      says[seat] = 'Pass';
      note = subject(seat, 'pass', 'passes') + '.';
      break;
    case 'orderUp': {
      const suit = (before.upcard as Card).suit;
      const self = seat === before.dealer;
      says[seat] = (self ? 'Pick up' : 'Order up') + (action.alone ? ', alone' : '');
      note =
        subject(seat, self ? 'pick it up' : 'order it up', self ? 'picks it up' : 'orders it up') +
        `: ${suitWord(suit)} are trump${action.alone ? ', going alone' : ''}.`;
      break;
    }
    case 'call':
      says[seat] = SUIT_SYMBOLS[action.suit] + (action.alone ? ' alone' : '');
      note =
        subject(seat, 'name', 'names') +
        ` ${suitWord(action.suit)} as trump${action.alone ? ', going alone' : ''}.`;
      break;
    case 'discard':
      note = subject(seat, 'discard', 'discards') + ' a card.';
      break;
    case 'play':
      note = '';
      break;
  }
}

function statusText(): string {
  if (showing) return subject(showing.winner, 'take', 'takes') + ' the trick.';
  if (state.phase === 'handOver' || state.phase === 'gameOver') return '';
  if (sittingOut(state) === HUMAN && state.phase !== 'discard') {
    return `Botley is playing alone, so you sit out this hand. ${NAMES[state.turn]} to play…`;
  }
  if (state.turn !== HUMAN) {
    if (state.phase === 'discard') return `${NAMES[state.turn]} is choosing a discard…`;
    return `${NAMES[state.turn]} is ${state.phase === 'play' ? 'playing' : 'thinking'}…`;
  }
  switch (state.phase) {
    case 'bid1': {
      const up = state.upcard as Card;
      const dealer =
        state.dealer === HUMAN ? 'You would pick it up.' : `${NAMES[state.dealer]} would pick it up.`;
      return `Make ${suitWord(up.suit)} trump? ${dealer}`;
    }
    case 'bid2':
      return state.dealer === HUMAN
        ? 'Everyone passed. As dealer you must name trump.'
        : 'Name a suit as trump, or pass.';
    case 'discard':
      return 'You picked up the turned card. Tap a card to discard.';
    case 'play':
      return state.trick.length === 0 ? 'Your lead. Tap a card.' : 'Your turn. Tap a card.';
    default:
      return '';
  }
}

// ---------- actions ----------

function isLive(): boolean {
  return state.phase !== 'handOver' && state.phase !== 'gameOver';
}

function humanCanAct(): boolean {
  return isLive() && state.turn === HUMAN && showing === null;
}

function commit(next: EuchreState, action: Action | null, seat: Seat | null): void {
  const before = state;
  state = next;
  saveState();

  if (action?.type === 'play' && seat !== null) anim = { type: 'play', seat };
  if (action?.type === 'orderUp') anim = { type: 'pickup', seat: before.dealer };
  // Once cards are on the table the bidding bubbles have done their job.
  if (action?.type === 'play') says = {};

  // A trick that has just been finished stays in view for a moment.
  const finished = next.completed.length > before.completed.length ? next.completed.at(-1) : null;
  if (finished && next.hand === before.hand) {
    showing = finished;
    render();
    timer = window.setTimeout(() => {
      timer = null;
      const winner = finished.winner;
      showing = null;
      anim = { type: 'collect', winner };
      render();
      schedule();
    }, TRICK_PAUSE_MS);
    return;
  }
  render();
  schedule();
}

function humanAct(action: Action): void {
  if (!humanCanAct()) return;
  try {
    const next = applyAction(state, action);
    announce(action, HUMAN, state);
    wantAlone = false;
    commit(next, action, HUMAN);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    note = error.message;
    render();
  }
}

/** Plays the bots' turns one action at a time, with a pause between actions. */
function schedule(): void {
  if (timer !== null || showing || !isLive() || state.turn === HUMAN) return;
  timer = window.setTimeout(() => {
    timer = null;
    if (!isLive() || state.turn === HUMAN) return;
    try {
      const seat = state.turn;
      const action = euchreBotAction(state);
      const next = applyAction(state, action);
      announce(action, seat, state);
      commit(next, action, seat);
    } catch (error) {
      // Should not happen. Deal a fresh game so the player is never left stuck.
      console.error(error);
      startNewGame();
      note = 'Something went wrong, so a new game was dealt.';
      render();
    }
  }, BOT_DELAY_MS);
}

function resetTable(): void {
  if (timer !== null) {
    window.clearTimeout(timer);
    timer = null;
  }
  note = '';
  says = {};
  wantAlone = false;
  showing = null;
  showMenu = false;
  anim = { type: 'deal' };
}

function startNewGame(): void {
  resetTable();
  commit(newEuchre(), null, null);
}

// ---------- rendering ----------

/** The hand in display order: trump first, then the other suits, high to low. */
function sortedHand(): Card[] {
  const trump = state.trump;
  // Alternate colours, starting with trump when there is one.
  const order: Suit[] = ['S', 'H', 'C', 'D'];
  if (trump) {
    while (order[0] !== trump) order.push(order.shift() as Suit);
  }
  const suitOf = (card: Card) => order.indexOf(effectiveSuit(card, trump));
  const strength = (card: Card) => cardPower(card, trump, effectiveSuit(card, trump));
  return state.hands[HUMAN].slice().sort((a, b) => suitOf(a) - suitOf(b) || strength(b) - strength(a));
}

function seatBadges(seat: Seat): string {
  let html = '';
  if (seat === state.dealer) html += '<span class="chip dealer" title="Dealer">D</span>';
  if (seat === state.maker && state.trump) {
    const red = state.trump === 'H' || state.trump === 'D' ? ' red' : '';
    html += `<span class="chip maker${red}" title="Made trump">${SUIT_SYMBOLS[state.trump]}</span>`;
  }
  return html;
}

function renderSeat(seat: Seat): string {
  const count = state.hands[seat].length;
  const out = sittingOut(state) === seat;
  const active = isLive() && !showing && state.turn === seat;
  const said = says[seat];
  const backs = out ? '' : '<span class="card back mini"></span>'.repeat(count);
  return `
    <div class="seat ${SIDE[seat]}${active ? ' active' : ''}${out ? ' out' : ''}" data-seat="${seat}"
      aria-label="${NAMES[seat]} the bot, ${out ? 'sitting out' : `${count} card${count === 1 ? '' : 's'}`}">
      <span class="seat-name"><span aria-hidden="true">🤖</span> ${NAMES[seat]}</span>
      <span class="seat-cards">${out ? 'sits out' : backs}${seatBadges(seat)}</span>
      ${said ? `<span class="says">${said}</span>` : ''}
    </div>`;
}

function renderTrick(): string {
  const plays = showing ? showing.plays : state.trick;
  const winner = showing?.winner;
  return SEATS.map((seat) => {
    const play = plays.find((p) => p.seat === seat);
    const cls = `slot ${SIDE[seat]}${play && winner === seat ? ' winner' : ''}`;
    return `<div class="${cls}" data-slot="${seat}">${play ? cardHtml(play.card) : ''}</div>`;
  }).join('');
}

function renderCentre(): string {
  if (state.phase === 'bid1' && state.upcard) {
    return `<div class="centre"><span class="centre-label">Turned up</span>${cardHtml(state.upcard, { cls: 'upcard' })}</div>`;
  }
  if (state.phase === 'bid2' && state.turnedDown) {
    const suit = state.turnedDown.suit;
    return `<div class="centre"><span class="centre-label">Turned down</span>
      <span class="card back"></span>
      <span class="centre-label">Not ${SUIT_NAMES[suit]} ${SUIT_SYMBOLS[suit]}</span></div>`;
  }
  if (state.trump) {
    const red = state.trump === 'H' || state.trump === 'D' ? ' red' : '';
    return `<div class="centre trump" aria-label="Trump is ${SUIT_NAMES[state.trump]}">
      <span class="centre-label">${state.alone && state.maker !== null ? `${NAMES[state.maker]} alone` : 'Trump'}</span>
      <span class="trump-suit${red}">${SUIT_SYMBOLS[state.trump]}</span>
      <span class="centre-label">Tricks ${state.tricksWon[0]} · ${state.tricksWon[1]}</span></div>`;
  }
  return '';
}

function renderHand(): string {
  const mine = humanCanAct();
  const out = sittingOut(state) === HUMAN;
  const legal = new Set(
    mine && state.phase === 'play' ? legalPlays(state, HUMAN).map((c) => c.id) : [],
  );
  return sortedHand()
    .map((card) => {
      const usable = mine && (state.phase === 'discard' || legal.has(card.id));
      const dim = out || (mine && state.phase === 'play' && !legal.has(card.id));
      const trump = state.trump && effectiveSuit(card, state.trump) === state.trump;
      return cardHtml(card, {
        tag: 'button',
        cls: `e-card${usable ? ' usable' : ''}${dim ? ' dim' : ''}${trump ? ' is-trump' : ''}`,
        attrs: `data-act="card" data-id="${card.id}" aria-disabled="${!usable}"`,
        label: trump ? ', trump' : '',
      });
    })
    .join('');
}

function renderActions(): string {
  if (!humanCanAct() || (state.phase !== 'bid1' && state.phase !== 'bid2')) {
    return '<div class="actions e-actions idle"></div>';
  }
  const alone = `<button class="btn toggle${wantAlone ? ' on' : ''}" data-act="alone" aria-pressed="${wantAlone}">Alone</button>`;
  if (state.phase === 'bid1') {
    const label = state.dealer === HUMAN ? 'Pick it up' : 'Order up';
    return `<div class="actions e-actions">
      <button class="btn" data-act="pass">Pass</button>
      ${alone}
      <button class="btn primary" data-act="order">${label}</button>
    </div>`;
  }
  const suits = SUITS.filter((suit) => suit !== state.turnedDown?.suit)
    .map((suit) => {
      const red = suit === 'H' || suit === 'D' ? ' red' : '';
      return `<button class="btn suit${red}" data-act="call" data-suit="${suit}" aria-label="${SUIT_NAMES[suit]}">${SUIT_SYMBOLS[suit]}</button>`;
    })
    .join('');
  const pass = state.dealer === HUMAN ? '' : '<button class="btn" data-act="pass">Pass</button>';
  return `<div class="actions e-actions">${pass}${alone}${suits}</div>`;
}

function renderOverlay(): string {
  if (showRules) {
    return `
      <div class="overlay">
        <div class="dialog">
          <h2>How to play Euchre</h2>
          <ul class="rules">
            <li>You and Botley are partners against Clankbot and Beepbot. All three are bots.
              First side to ${state.target} points wins.</li>
            <li>Each hand, one card is turned up. In turn, each player may <b>order it up</b>,
              which makes its suit trump and gives the card to the dealer, or pass.</li>
            <li>If everyone passes, each player may name another suit as trump. The dealer
              cannot pass the second time.</li>
            <li>The jack of trump is the highest card. The other jack of the same colour is
              second highest and counts as a trump.</li>
            <li>Tap a card to play it. You must follow the suit led if you can. The highest
              trump wins the trick, or the highest card of the suit led.</li>
            <li>The side that made trump scores 1 for three or four tricks and 2 for all five.
              With fewer than three they are euchred and the other side scores 2.</li>
            <li>Tick <b>Alone</b> before bidding to play without your partner: all five tricks
              then score 4.</li>
          </ul>
          <button class="btn primary" data-act="close-rules">Close</button>
        </div>
      </div>`;
  }

  if (showMenu) {
    return `
      <div class="overlay">
        <div class="dialog">
          <h2>Menu</h2>
          <div class="dialog-actions">
            <button class="btn" data-act="home">All games</button>
            <button class="btn" data-act="new-game">New game</button>
          </div>
          <button class="btn primary" data-act="close-menu">Back to game</button>
        </div>
      </div>`;
  }

  if (isLive() || showing || !state.result || state.maker === null || !state.trump) return '';
  const result = state.result;
  const gameOver = state.phase === 'gameOver';
  const makerTricks = result.tricks[result.makers];
  const maker = state.maker;
  let detail =
    subject(maker, 'made', 'made') +
    ` ${suitWord(state.trump)} trump${result.alone ? ' alone' : ''} and ` +
    `${teamOf(maker) === 0 ? 'your side' : 'their side'} took ${makerTricks} of 5 tricks.`;
  if (result.euchred) detail += ' Euchred!';
  const title = gameOver
    ? result.winner === 0
      ? 'You and Botley win the game!'
      : 'Clankbot and Beepbot win the game'
    : `${teamName(result.winner)} score ${result.points}`;
  return `
    <div class="overlay">
      <div class="dialog">
        <h2>${title}</h2>
        <p>${detail}</p>
        ${gameOver ? `<p>${teamName(result.winner)} score ${result.points} on the last hand.</p>` : ''}
        <p class="final-score">Us ${state.scores[0]} · Them ${state.scores[1]}</p>
        <button class="btn primary" data-act="${gameOver ? 'new-game' : 'next-hand'}">
          ${gameOver ? 'New game' : 'Next hand'}
        </button>
      </div>
    </div>`;
}

function render(): void {
  const before = hasRendered ? snapshot() : null;
  const cause = anim;
  anim = null;
  const myTurn = humanCanAct();

  root.innerHTML = `
    <header class="topbar">
      <div class="scores">
        <span class="score" aria-label="You and Botley: ${state.scores[0]}">Us <b>${state.scores[0]}</b></span>
        <span class="score" aria-label="Clankbot and Beepbot: ${state.scores[1]}">Them <b>${state.scores[1]}</b></span>
      </div>
      <span class="round" aria-label="Hand ${state.hand}, playing to ${state.target}"><span
        class="long">Hand </span><span class="short">H</span>${state.hand}<span class="target"> · to ${state.target}</span></span>
      <div class="top-actions">
        <button class="icon-btn" data-act="rules" aria-label="How to play">?</button>
        <button class="icon-btn wide" data-act="menu">Menu</button>
      </div>
    </header>

    <section class="e-table">
      ${renderSeat(2)}${renderSeat(1)}${renderSeat(3)}
      ${renderCentre()}
      ${renderTrick()}
    </section>

    <p class="status" aria-live="polite">
      ${note ? `<span class="note">${note}</span>` : ''}
      <span>${statusText()}</span>
    </p>

    <section class="e-you${myTurn ? ' active' : ''}" data-seat="0">
      <span class="seat-name">You${sittingOut(state) === HUMAN ? ' · sitting out' : ''}${seatBadges(HUMAN)}${says[HUMAN] ? `<span class="says">${says[HUMAN]}</span>` : ''}</span>
      <div class="e-hand">${renderHand()}</div>
    </section>

    ${renderActions()}
    ${renderOverlay()}
  `;

  if (before) animate(before, cause);
  hasRendered = true;
}

// ---------- animation ----------

interface Snapshot {
  rects: Map<string, NonNullable<ReturnType<typeof box>>>;
  nodes: Map<string, HTMLElement>;
}

function snapshot(): Snapshot {
  const rects: Snapshot['rects'] = new Map();
  const nodes: Snapshot['nodes'] = new Map();
  for (const el of root.querySelectorAll<HTMLElement>('[data-cid]')) {
    const id = el.dataset.cid as string;
    const b = box(el);
    if (b) rects.set(id, b);
    nodes.set(id, el);
  }
  return { rects, nodes };
}

/** Where cards go to and come from for a seat: its name plate, or the hand for the human. */
function seatBox(seat: Seat): ReturnType<typeof box> {
  const el = root.querySelector(seat === HUMAN ? '.e-hand' : `.seat[data-seat="${seat}"] .seat-name`);
  const b = box(el);
  if (!b) return null;
  // A card-shaped box in the middle of the element.
  return { left: b.left + b.width / 2 - 10, top: b.top + b.height / 2 - 14, width: 20, height: 28 };
}

function animate(before: Snapshot, cause: Anim): void {
  const fx = layer();
  fx.replaceChildren();
  if (cause === null || reducedMotion()) return;

  const table = box(root.querySelector('.e-table'));
  const centre = table
    ? { left: table.left + table.width / 2 - 26, top: table.top + table.height / 2 - 37, width: 52, height: 74 }
    : null;
  let dealt = 0;
  const now = new Set<string>();

  for (const el of root.querySelectorAll<HTMLElement>('[data-cid]')) {
    const id = el.dataset.cid as string;
    now.add(id);
    const to = box(el);
    if (!to) continue;
    let from = before.rects.get(id) ?? null;
    let delay = 0;
    if (cause.type === 'deal') {
      from = centre;
      delay = dealt++ * 40;
    } else if (!from && cause.type === 'play') {
      // A bot's card appears on the table: it comes from that bot's seat.
      from = seatBox(cause.seat);
    }
    if (!from) continue;
    if (Math.abs(from.left - to.left) < 2 && Math.abs(from.top - to.top) < 2) continue;
    el.style.opacity = '0';
    fly(copyOf(el), to, from, to, {
      delay,
      appear: cause.type === 'deal',
      done: () => {
        el.style.opacity = '';
      },
    });
  }

  // Cards that have left the table fly to whoever took them.
  const target =
    cause.type === 'collect' ? seatBox(cause.winner) : cause.type === 'pickup' ? seatBox(cause.seat) : null;
  if (!target) return;
  for (const [id, node] of before.nodes) {
    const from = before.rects.get(id);
    if (now.has(id) || !from) continue;
    if (cause.type === 'collect' && !node.closest('.slot')) continue;
    if (cause.type === 'pickup' && !node.classList.contains('upcard')) continue;
    fly(copyOf(node), from, from, target, { fade: true });
  }
}

// ---------- events ----------

root.addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;

  switch (el.dataset.act) {
    case 'card': {
      if (!humanCanAct()) break;
      const cardId = el.dataset.id as string;
      if (state.phase === 'discard') humanAct({ type: 'discard', cardId });
      else if (state.phase === 'play') humanAct({ type: 'play', cardId });
      break;
    }
    case 'pass':
      humanAct({ type: 'pass' });
      break;
    case 'alone':
      wantAlone = !wantAlone;
      render();
      break;
    case 'order':
      humanAct({ type: 'orderUp', alone: wantAlone });
      break;
    case 'call': {
      const suit = SUITS.find((s) => s === el.dataset.suit);
      if (suit) humanAct({ type: 'call', suit, alone: wantAlone });
      break;
    }
    case 'next-hand':
      resetTable();
      commit(nextHand(state), null, null);
      break;
    case 'new-game':
      startNewGame();
      break;
    case 'home':
      goHome();
      break;
    case 'menu':
      showMenu = true;
      render();
      break;
    case 'close-menu':
      showMenu = false;
      render();
      break;
    case 'rules':
      showRules = true;
      render();
      break;
    case 'close-rules':
      showRules = false;
      render();
      break;
  }
});

saveState();
render();
schedule();
