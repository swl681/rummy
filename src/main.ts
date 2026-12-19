import './style.css';
import { BOT_LEVELS, botNextAction, type BotLevel } from './game/bot';
import { cardLabel, handValue, rankLabel, SUIT_SYMBOLS, type Card } from './game/cards';
import {
  applyAction,
  canDiscard,
  canLayOff,
  isGameState,
  MAX_RECYCLES,
  migrateState,
  newGame,
  nextRound,
  RuleError,
  type Action,
  type GameState,
} from './game/game';
import { animateRender, snapshotCards, type Move } from './fx';
import { arrangeHand, moveCard, type SortMode } from './hand-order';
import { stockDrawEndsRound, suggestMove } from './game/hint';
import { classifyMeld, findMelds } from './game/melds';

const HUMAN = 0;
const BOT = 1;
/** The bot's name. It contains "bot" so nobody takes it for a person. */
const BOT_NAME = 'Botley';
const STORAGE_KEY = 'rummy-state-v1';
const SETTINGS_KEY = 'rummy-settings-v1';
const BOT_DELAY_MS = 900;

/** A finger must move this far before a press on a card becomes a drag. */
const DRAG_THRESHOLD_PX = 8;

const root = document.querySelector<HTMLDivElement>('#app') as HTMLDivElement;

const savedState = loadState();
let state: GameState = savedState ?? newGame();
let selected = new Set<string>();
/** The latest thing that happened, shown above the hand. */
let note = '';
/** The card the human drew most recently, highlighted until the turn ends. */
let newCardId: string | null = null;
let showRules = false;
let showMenu = false;
const settings = loadSettings();
let botLevel: BotLevel = settings.level;
let sortMode: SortMode = settings.sortMode;
/**
 * The player's own order for their hand, set by dragging. Null means the hand
 * is sorted automatically.
 */
let handOrder: string[] | null = settings.handOrder;
/** A press on a hand card that may become, or has become, a drag. */
let drag: {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  /** Where inside the card it was grabbed. */
  grabX: number;
  grabY: number;
  /** Where the finger is now. */
  x: number;
  y: number;
  ghost: HTMLElement | null;
} | null = null;
/**
 * Clicks on hand cards are ignored until this time: a press has just been
 * handled as a tap or a drag, and the browser may send a click for it too.
 */
let ignoreCardClicksUntil = 0;
/** The move suggested by the Hint button, until the player acts. */
let hint: Action | null = null;
/** What caused the next render, so it can be animated. */
let lastMove: Move = null;
let hasRendered = false;
let botTimer: number | null = null;

// ---------- persistence ----------

function loadState(): GameState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = migrateState(JSON.parse(raw));
    return isGameState(saved) ? saved : null;
  } catch {
    return null;
  }
}

function saveState(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable (private mode, embedded frames). The game
    // still works; it just will not survive a reload.
  }
}

interface Settings {
  level: BotLevel;
  sortMode: SortMode;
  handOrder: string[] | null;
}

function loadSettings(): Settings {
  const defaults: Settings = { level: 'medium', sortMode: 'suit', handOrder: null };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    if (typeof saved !== 'object' || saved === null) return defaults;
    const s = saved as Record<string, unknown>;
    const order = s.handOrder;
    return {
      level: BOT_LEVELS.find((l) => l === s.level) ?? defaults.level,
      sortMode: s.sortMode === 'rank' ? 'rank' : 'suit',
      handOrder:
        Array.isArray(order) && order.every((id) => typeof id === 'string') ? order : null,
    };
  } catch {
    return defaults;
  }
}

function saveSettings(): void {
  try {
    const saved: Settings = { level: botLevel, sortMode, handOrder };
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(saved));
  } catch {
    // See saveState.
  }
}

// ---------- actions ----------

function humanCanAct(): boolean {
  return state.turn === HUMAN && (state.phase === 'draw' || state.phase === 'play');
}

function selectedCards(): Card[] {
  return state.hands[HUMAN].filter((c) => selected.has(c.id));
}

function commit(next: GameState): void {
  state = next;
  saveState();
  pruneHandOrder();
  render();
  scheduleBot();
}

function humanAct(action: Action): void {
  if (!humanCanAct()) return;
  try {
    const before = state.hands[HUMAN].map((c) => c.id);
    const next = applyAction(state, action);
    if (action.type === 'drawStock' || action.type === 'drawDiscard') {
      const drawn = next.hands[HUMAN].find((c) => !before.includes(c.id));
      newCardId = drawn?.id ?? null;
      note = drawn ? `You drew the ${cardLabel(drawn)}.` : '';
    } else {
      note = '';
    }
    if (action.type === 'discard') newCardId = null;
    selected = new Set();
    hint = null;
    lastMove = { actor: HUMAN, type: action.type };
    commit(next);
  } catch (error) {
    if (!(error instanceof RuleError)) throw error;
    note = error.message;
    render();
  }
}

function describeBotAction(action: Action, before: GameState): string {
  const hand = before.hands[BOT];
  const labels = (ids: string[]) =>
    ids
      .map((id) => hand.find((c) => c.id === id))
      .filter((c): c is Card => c !== undefined)
      .map(cardLabel)
      .join(' ');
  switch (action.type) {
    case 'drawStock':
      return `${BOT_NAME} drew from the stock.`;
    case 'drawDiscard': {
      const top = before.discard[before.discard.length - 1];
      return `${BOT_NAME} took the ${top ? cardLabel(top) : 'top card'} from the discard pile.`;
    }
    case 'meld':
      return `${BOT_NAME} melded ${labels(action.cardIds)}.`;
    case 'layOff':
      return `${BOT_NAME} laid off ${labels(action.cardIds)}.`;
    case 'discard':
      return `${BOT_NAME} discarded the ${labels([action.cardId])}.`;
  }
}

/** Plays the bot's turn one action at a time, with a pause between actions. */
function scheduleBot(): void {
  if (botTimer !== null) return;
  if (state.turn !== BOT || (state.phase !== 'draw' && state.phase !== 'play')) return;
  botTimer = window.setTimeout(() => {
    botTimer = null;
    if (state.turn !== BOT || (state.phase !== 'draw' && state.phase !== 'play')) return;
    try {
      const action = botNextAction(state, botLevel);
      const text = describeBotAction(action, state);
      const next = applyAction(state, action);
      note = text;
      lastMove = { actor: BOT, type: action.type };
      commit(next);
    } catch (error) {
      // Should not happen. Deal a fresh game so the player is never left stuck.
      console.error(error);
      startNewGame();
      note = 'Something went wrong, so a new game was dealt.';
      render();
    }
  }, BOT_DELAY_MS);
}

/** Suggests a move for the human and selects the cards it involves. */
function showHint(): void {
  if (!humanCanAct()) return;
  const hand = state.hands[HUMAN];
  const labels = (ids: string[]) =>
    hand
      .filter((c) => ids.includes(c.id))
      .map(cardLabel)
      .join(' ');
  const action = suggestMove(state);
  hint = action;
  switch (action.type) {
    case 'drawStock':
      note = 'Hint: draw from the stock.';
      break;
    case 'drawDiscard': {
      const top = state.discard[state.discard.length - 1];
      note = `Hint: take the ${top ? cardLabel(top) : 'top card'} from the discard pile.`;
      if (stockDrawEndsRound(state)) note += ' Drawing from the stock would end the round.';
      break;
    }
    case 'meld':
      selected = new Set(action.cardIds);
      note = `Hint: meld ${labels(action.cardIds)}.`;
      break;
    case 'layOff':
      selected = new Set(action.cardIds);
      note = `Hint: lay off the ${labels(action.cardIds)} on the highlighted meld.`;
      break;
    case 'discard':
      selected = new Set([action.cardId]);
      note = `Hint: discard the ${labels([action.cardId])}.`;
      break;
  }
  render();
}

function startNewGame(): void {
  if (botTimer !== null) {
    window.clearTimeout(botTimer);
    botTimer = null;
  }
  selected = new Set();
  newCardId = null;
  note = '';
  hint = null;
  showMenu = false;
  resetHandOrder();
  lastMove = { type: 'deal' };
  commit(newGame());
}

// ---------- rendering ----------

function sortedHand(): Card[] {
  return arrangeHand(state.hands[HUMAN], handOrder, sortMode);
}

/**
 * Drops cards that have left the hand from the saved order, so a card that
 * comes back later joins at the end like any other drawn card.
 */
function pruneHandOrder(): void {
  if (!handOrder) return;
  const held = new Set(state.hands[HUMAN].map((c) => c.id));
  const kept = handOrder.filter((id, i, all) => held.has(id) && all.indexOf(id) === i);
  if (kept.length === handOrder.length) return;
  handOrder = kept.length > 0 ? kept : null;
  saveSettings();
}

/** A new deal goes back to automatic sorting. */
function resetHandOrder(): void {
  handOrder = null;
  saveSettings();
}

function cardHtml(
  card: Card,
  opts: { tag?: 'button' | 'div'; cls?: string; attrs?: string; fx?: boolean; label?: string } = {},
): string {
  const tag = opts.tag ?? 'div';
  const red = card.suit === 'H' || card.suit === 'D' ? ' red' : '';
  const rank = rankLabel(card.rank);
  const suit = SUIT_SYMBOLS[card.suit];
  return (
    `<${tag} class="card${red} ${opts.cls ?? ''}" ${opts.fx === false ? '' : `data-cid="${card.id}"`} ` +
    `${opts.attrs ?? ''} aria-label="${rank}${suit}${opts.label ?? ''}">` +
    `<span class="corner"><span class="rank">${rank}</span><span class="pip">${suit}</span></span>` +
    `<span class="center">${suit}</span></${tag}>`
  );
}

function statusText(): string {
  if (state.phase === 'roundOver' || state.phase === 'gameOver') return '';
  if (state.turn === BOT) return `${BOT_NAME} is playing…`;
  if (state.phase === 'draw') {
    if (state.stock.length === 0) {
      return state.discard.length <= 1 || state.recycles >= MAX_RECYCLES
        ? 'The stock has run out. Take the discard, or tap the stock to end the round as a draw.'
        : 'The stock is empty. Tap it to reshuffle the discards, or take the top discard.';
    }
    return 'Your turn. Tap the stock or the discard pile to draw.';
  }
  return 'Meld or lay off if you can, then discard a card to end your turn.';
}

function renderHand(): string {
  const hand = sortedHand();
  const canSelect = humanCanAct() && state.phase === 'play';
  // Mark cards that already form a meld, and cards that fit a meld on the table.
  const inMeld = new Set(findMelds(hand).flat().map((c) => c.id));
  const fitsTable = new Set(
    hand.filter((c) => state.melds.some((meld) => canLayOff(meld, [c]))).map((c) => c.id),
  );
  // Up to 6 cards fit in one row on a narrow phone; more are split over two rows.
  const perRow = hand.length > 6 ? Math.ceil(hand.length / 2) : hand.length;
  const rows = [hand.slice(0, perRow), hand.slice(perRow)].filter((row) => row.length > 0);
  return rows
    .map(
      (row) =>
        `<div class="hand-row">${row
          .map((card) => {
            const cls = [
              'hand-card',
              selected.has(card.id) ? 'selected' : '',
              card.id === newCardId ? 'new' : '',
              inMeld.has(card.id) ? 'in-meld' : fitsTable.has(card.id) ? 'fits-table' : '',
            ].join(' ');
            return cardHtml(card, {
              tag: 'button',
              cls,
              label: inMeld.has(card.id)
                ? ', part of a meld you can make'
                : fitsTable.has(card.id)
                  ? ', fits a meld on the table'
                  : '',
              // Not the disabled attribute: a disabled button gets no pointer events,
              // and cards can be dragged at any time.
              attrs: `data-act="card" data-id="${card.id}" aria-disabled="${!canSelect}"`,
            });
          })
          .join('')}</div>`,
    )
    .join('');
}

function renderMelds(): string {
  if (state.melds.length === 0) {
    return '<p class="empty">No melds on the table yet.</p>';
  }
  const picked = selectedCards();
  const playing = humanCanAct() && state.phase === 'play';
  return state.melds
    .map((meld, i) => {
      const target = playing && canLayOff(meld, picked);
      const hinted = target && hint?.type === 'layOff' && hint.meldIndex === i;
      const owner = meld.owner === HUMAN ? 'You' : BOT_NAME;
      return (
        `<button class="meld${target ? ' target' : ''}${hinted ? ' hinted' : ''}" data-act="table-meld" data-i="${i}" ` +
        `${target ? '' : 'disabled'} aria-label="${owner}: ${meld.cards.map(cardLabel).join(' ')}">` +
        `<span class="meld-owner">${owner}</span>` +
        `<span class="meld-cards">${meld.cards.map((c) => cardHtml(c, { cls: 'small' })).join('')}</span>` +
        `</button>`
      );
    })
    .join('');
}

function renderOverlay(): string {
  if (showRules) {
    return `
      <div class="overlay">
        <div class="dialog">
          <h2>How to play</h2>
          <ul class="rules">
            <li>On your turn, draw one card from the stock or the discard pile.</li>
            <li>Drag a card onto another to rearrange your hand. <b>Sort</b> puts it back
              in order.</li>
            <li>Tap cards in your hand to select them. A <b>set</b> is 3 or 4 cards of one rank.
              A <b>run</b> is 3 or more cards in a row in one suit. Aces are low.</li>
            <li>Tap <b>Meld</b> to put a selected set or run on the table.</li>
            <li>To lay off, select cards that extend a meld on the table, then tap that meld.</li>
            <li>A green bar under a card means it is in a meld you can make now. A blue bar
              means it fits a meld on the table. <b>Hint</b> suggests a move.</li>
            <li>Select one card and tap <b>Discard</b> to end your turn. You cannot discard
              a card you just took from the discard pile.</li>
            <li>Empty your hand to win the round. You score the value of the cards ${BOT_NAME},
              the bot, still holds: aces 1, face cards 10, others their number.</li>
            <li>First to ${state.targetScore} points wins the game.</li>
          </ul>
          <button class="btn primary" data-act="close-rules">Close</button>
        </div>
      </div>`;
  }

  if (showMenu) {
    const levels = BOT_LEVELS.map(
      (level) =>
        `<button class="seg${level === botLevel ? ' on' : ''}" data-act="set-level" data-level="${level}" ` +
        `aria-pressed="${level === botLevel}">${level}</button>`,
    ).join('');
    return `
      <div class="overlay">
        <div class="dialog">
          <h2>Menu</h2>
          <p class="label">${BOT_NAME} the bot plays at level</p>
          <div class="segments">${levels}</div>
          <p class="label">The level applies from ${BOT_NAME}'s next move.</p>
          <div class="dialog-actions">
            <button class="btn" data-act="new-game">New game</button>
            <button class="btn primary" data-act="close-menu">Back to game</button>
          </div>
        </div>
      </div>`;
  }

  if (state.phase !== 'roundOver' && state.phase !== 'gameOver') return '';
  const result = state.result;
  const gameOver = state.phase === 'gameOver';
  let title: string;
  let detail: string;
  if (!result || result.winner === null) {
    title = 'Round drawn';
    detail = 'The stock ran out. Nobody scores.';
  } else if (result.winner === HUMAN) {
    title = gameOver ? 'You win the game!' : 'You win the round!';
    detail = `You score ${result.points} for ${BOT_NAME}'s cards.`;
  } else {
    title = gameOver ? `${BOT_NAME} wins the game` : `${BOT_NAME} wins the round`;
    detail = `${BOT_NAME} scores ${result.points} for your cards.`;
  }
  const botHand = state.hands[BOT];
  const botCards =
    botHand.length > 0
      ? `<p class="label">${BOT_NAME} was holding (${handValue(botHand)} points)</p>
         <div class="reveal">${botHand.map((c) => cardHtml(c, { cls: 'small', fx: false })).join('')}</div>`
      : '';
  return `
    <div class="overlay">
      <div class="dialog">
        <h2>${title}</h2>
        <p>${detail}</p>
        ${botCards}
        <p class="final-score">You ${state.scores[HUMAN]} · ${BOT_NAME} ${state.scores[BOT]}</p>
        <button class="btn primary" data-act="${gameOver ? 'new-game' : 'next-round'}">
          ${gameOver ? 'New game' : 'Next round'}
        </button>
      </div>
    </div>`;
}

function render(): void {
  // A redraw replaces every element, so it waits until a drag has ended;
  // endDrag always redraws.
  if (drag?.ghost) return;
  const drawing = humanCanAct() && state.phase === 'draw';
  const playing = humanCanAct() && state.phase === 'play';
  const picked = selectedCards();
  const top = state.discard[state.discard.length - 1];
  const canMeld = playing && classifyMeld(picked) !== null;
  const onlyPicked = picked.length === 1 ? picked[0] : undefined;
  const canDrop = playing && onlyPicked !== undefined && canDiscard(state, onlyPicked.id);
  const botCount = state.hands[BOT].length;

  const before = hasRendered ? snapshotCards(root) : null;
  const tableScroll = root.querySelector('.table')?.scrollTop ?? 0;
  const move = lastMove;
  lastMove = null;

  root.innerHTML = `
    <header class="topbar">
      <div class="scores">
        <span class="score${state.turn === HUMAN ? ' active' : ''}">You <b>${state.scores[HUMAN]}</b></span>
        <span class="score${state.turn === BOT ? ' active' : ''}">${BOT_NAME} <b>${state.scores[BOT]}</b></span>
      </div>
      <span class="round" aria-label="Round ${state.round}, playing to ${state.targetScore}"><span
        class="long">Round </span><span class="short">R</span>${state.round}<span class="target"> · to ${state.targetScore}</span></span>
      <div class="top-actions">
        <button class="icon-btn" data-act="rules" aria-label="How to play">?</button>
        <button class="icon-btn wide" data-act="menu">Menu</button>
      </div>
    </header>

    <section class="bot-area" aria-label="Hand of ${BOT_NAME} the bot: ${botCount} cards">
      <div class="bot-cards">${'<span class="card back mini"></span>'.repeat(botCount)}</div>
      <span class="bot-count"><span aria-hidden="true">🤖</span> ${BOT_NAME} (${botLevel}) · ${botCount}<span class="unit"> card${botCount === 1 ? '' : 's'}</span></span>
    </section>

    <section class="table">${renderMelds()}</section>

    <section class="piles">
      <button class="pile${drawing ? ' pulse' : ''}${hint?.type === 'drawStock' ? ' hinted' : ''}" data-act="stock" ${drawing ? '' : 'disabled'}
        aria-label="Stock, ${state.stock.length} cards">
        <span class="card back"></span>
        <span class="pile-label">Stock · ${state.stock.length}</span>
      </button>
      <button class="pile${drawing && top ? ' pulse' : ''}${canDrop ? ' drop' : ''}${hint?.type === 'drawDiscard' ? ' hinted' : ''}" data-act="discard-pile"
        ${(drawing && top) || canDrop ? '' : 'disabled'} aria-label="Discard pile">
        ${top ? cardHtml(top) : '<span class="card empty-slot"></span>'}
        <span class="pile-label">Discard</span>
      </button>
    </section>

    <p class="status" aria-live="polite">
      ${note ? `<span class="note">${note}</span>` : ''}
      <span>${statusText()}</span>
    </p>

    <section class="hand">${renderHand()}</section>

    <footer class="actions">
      <button class="btn" data-act="sort"
        aria-label="Sort hand, now ${handOrder ? 'in your own order' : `by ${sortMode}`}">Sort</button>
      <button class="btn" data-act="hint" ${humanCanAct() ? '' : 'disabled'}>Hint</button>
      <button class="btn primary" data-act="meld" ${canMeld ? '' : 'disabled'}>Meld</button>
      <button class="btn primary" data-act="discard" ${canDrop ? '' : 'disabled'}>Discard</button>
    </footer>

    ${renderOverlay()}
  `;

  const table = root.querySelector('.table');
  if (table) table.scrollTop = tableScroll;
  if (before) animateRender(root, before, move, BOT);
  hasRendered = true;
}

// ---------- events ----------

/** Selects or deselects a hand card, when the player may. */
function toggleCard(id: string): void {
  if (!humanCanAct() || state.phase !== 'play') return;
  if (selected.has(id)) selected.delete(id);
  else selected.add(id);
  if (hint) note = '';
  hint = null;
  render();
}

root.addEventListener('click', (event) => {
  const el = (event.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!el || (el as HTMLButtonElement).disabled) return;
  const picked = selectedCards();

  switch (el.dataset.act) {
    case 'card':
      // Taps by finger or mouse are handled on pointerup, below. This is for
      // clicks that come without a press: the keyboard and assistive tools.
      if (performance.now() >= ignoreCardClicksUntil) toggleCard(el.dataset.id as string);
      break;
    case 'stock':
      humanAct({ type: 'drawStock' });
      break;
    case 'discard-pile':
      if (state.phase === 'draw') humanAct({ type: 'drawDiscard' });
      else if (picked.length === 1) humanAct({ type: 'discard', cardId: (picked[0] as Card).id });
      break;
    case 'meld':
      humanAct({ type: 'meld', cardIds: picked.map((c) => c.id) });
      break;
    case 'discard':
      if (picked.length === 1) humanAct({ type: 'discard', cardId: (picked[0] as Card).id });
      break;
    case 'table-meld':
      humanAct({ type: 'layOff', cardIds: picked.map((c) => c.id), meldIndex: Number(el.dataset.i) });
      break;
    case 'hint':
      showHint();
      break;
    case 'sort':
      // After dragging, the first tap goes back to the current sort order.
      // Otherwise it switches between sorting by suit and by rank.
      if (handOrder) handOrder = null;
      else sortMode = sortMode === 'suit' ? 'rank' : 'suit';
      saveSettings();
      lastMove = { type: 'sort' };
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
    case 'next-round':
      selected = new Set();
      newCardId = null;
      note = '';
      hint = null;
      resetHandOrder();
      lastMove = { type: 'deal' };
      commit(nextRound(state));
      break;
    case 'new-game':
      startNewGame();
      break;
    case 'menu':
      showMenu = true;
      render();
      break;
    case 'close-menu':
      showMenu = false;
      render();
      break;
    case 'set-level': {
      const level = BOT_LEVELS.find((l) => l === el.dataset.level);
      if (level) {
        botLevel = level;
        saveSettings();
      }
      render();
      break;
    }
  }
});

// A saved hand order belongs to the saved game; without one it is dropped.
if (savedState) pruneHandOrder();
else resetHandOrder();
saveState();

// ---------- dragging cards to rearrange the hand ----------

function dragLayer(): HTMLElement {
  let el = document.getElementById('drag');
  if (!el) {
    el = document.createElement('div');
    el.id = 'drag';
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
  }
  return el;
}

/**
 * Puts the hand's existing card elements into a new order and slides them to
 * their new places. The board is not redrawn during a drag, because replacing
 * the element under the finger makes browsers lose track of the touch.
 */
function reorderHandInPlace(ids: readonly string[], draggedId: string): void {
  const cards = new Map<string, HTMLElement>();
  const before = new Map<string, DOMRect>();
  for (const el of root.querySelectorAll<HTMLElement>('.hand-card')) {
    const id = el.dataset.id as string;
    cards.set(id, el);
    before.set(id, el.getBoundingClientRect());
  }
  if (ids.length !== cards.size || !ids.every((id) => cards.has(id))) return;

  // Rows keep their sizes; only which card sits where changes.
  // The sizes are read first, because moving cards changes them as it goes.
  const rows = [...root.querySelectorAll<HTMLElement>('.hand-row')];
  const sizes = rows.map((row) => row.children.length);
  let next = 0;
  rows.forEach((row, r) => {
    const size = sizes[r] as number;
    const els = ids.slice(next, next + size).map((id) => cards.get(id) as HTMLElement);
    next += size;
    row.replaceChildren(...els);
  });

  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  for (const [id, el] of cards) {
    if (id === draggedId || typeof el.animate !== 'function') continue;
    const was = before.get(id) as DOMRect;
    const now = el.getBoundingClientRect();
    const dx = was.left - now.left;
    const dy = was.top - now.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate(
      [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
      { duration: SLIDE_MS, easing: 'ease-out', composite: 'add' },
    );
  }
}

const SLIDE_MS = 160;

/** Moves the dragged card to the place of whichever card is under the finger. */
function updateDragTarget(): void {
  if (!drag?.ghost || !handOrder) return;
  const under = document.elementFromPoint(drag.x, drag.y)?.closest<HTMLElement>('.hand-card');
  const targetId = under?.dataset.id;
  if (!under || !targetId || targetId === drag.id) return;
  // A card that is still sliding to its new place is skipped for now.
  // Otherwise it would pass back under the finger and swap straight back.
  if (under.getAnimations().length > 0) {
    window.setTimeout(updateDragTarget, SLIDE_MS);
    return;
  }
  handOrder = moveCard(sortedHand().map((c) => c.id), drag.id, targetId);
  reorderHandInPlace(handOrder, drag.id);
}

function endDrag(): void {
  if (!drag) return;
  const wasDragging = drag.ghost !== null;
  drag.ghost?.remove();
  drag = null;
  if (!wasDragging) return;
  ignoreCardClicksUntil = performance.now() + 400;
  saveSettings();
  // Redraw: this shows anything that happened meanwhile (the bot moving) and
  // brings the Sort button's label up to date.
  render();
}

root.addEventListener('pointerdown', (event) => {
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (drag) {
    // A second finger is ignored. A new primary pointer means the end of the
    // last press was never reported, so that drag is closed first.
    if (!event.isPrimary) return;
    endDrag();
  }
  const card = (event.target as HTMLElement).closest<HTMLElement>('.hand-card');
  const id = card?.dataset.id;
  if (!card || !id) return;
  const rect = card.getBoundingClientRect();
  drag = {
    id,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    grabX: event.clientX - rect.left,
    grabY: event.clientY - rect.top,
    x: event.clientX,
    y: event.clientY,
    ghost: null,
  };
});

window.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  // The mouse button was released somewhere that did not report it.
  if (event.pointerType === 'mouse' && event.buttons === 0) {
    endDrag();
    return;
  }

  if (!drag.ghost) {
    const moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    if (moved < DRAG_THRESHOLD_PX) return;
    const card = root.querySelector<HTMLElement>(`.hand-card[data-id="${drag.id}"]`);
    if (!card) {
      drag = null;
      return;
    }
    // Start dragging: a copy of the card follows the finger.
    const rect = card.getBoundingClientRect();
    const ghost = card.cloneNode(true) as HTMLElement;
    ghost.classList.remove('selected', 'new', 'in-meld', 'fits-table', 'hand-card');
    for (const name of ['data-id', 'data-cid', 'data-act']) ghost.removeAttribute(name);
    ghost.setAttribute('tabindex', '-1');
    // The card may be transparent while an animation flies its copy in.
    ghost.style.opacity = '';
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    dragLayer().append(ghost);
    drag.ghost = ghost;
    card.classList.add('dragging');
    // Freeze the order as it is shown now, so later draws go to the end.
    handOrder = sortedHand().map((c) => c.id);
  }

  drag.ghost.style.transform =
    `translate(${event.clientX - drag.grabX}px, ${event.clientY - drag.grabY}px) scale(1.08)`;

  drag.x = event.clientX;
  drag.y = event.clientY;
  updateDragTarget();
});

window.addEventListener('pointerup', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (drag.ghost) {
    endDrag();
    return;
  }
  // The press never became a drag, so it is a tap. It is handled here and
  // not on the click, because browsers can withhold the click from a tap
  // that closely follows a moving touch.
  const id = drag.id;
  drag = null;
  ignoreCardClicksUntil = performance.now() + 400;
  toggleCard(id);
});
window.addEventListener('pointercancel', (event) => {
  if (drag && event.pointerId === drag.pointerId) endDrag();
});
// Leaving the page can swallow the end of a press, so a drag ends with it.
window.addEventListener('blur', endDrag);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) endDrag();
});

render();
scheduleBot();
