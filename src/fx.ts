/**
 * Card movement animations.
 *
 * The UI redraws the whole board on every change. To animate, the positions
 * of all visible cards are recorded before the redraw (snapshotCards) and
 * compared with their positions after it (animateRender). A card that moved
 * is flown from its old place to its new one as a copy in a fixed layer above
 * the board, so it is never clipped by a scrolling area; the real card is
 * transparent until the copy lands.
 */

import type { Action, PlayerIndex } from './game/game';

/**
 * What caused a redraw: a player's action, a fresh deal, or the hand being
 * re-sorted. Redraws with no cause (null) are not animated.
 */
export type Move =
  | { actor: PlayerIndex; type: Action['type'] }
  | { type: 'deal' }
  | { type: 'sort' }
  | null;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Snapshot {
  rects: Map<string, Box>;
  nodes: Map<string, HTMLElement>;
  stock: Box | null;
  topDiscardId: string | null;
  /** Cards on the table that were scrolled out of view. */
  clipped: Set<string>;
}

const DURATION_MS = 320;
const DEAL_STAGGER_MS = 35;
const EASING = 'cubic-bezier(0.2, 0.7, 0.3, 1)';

export function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

export function layer(): HTMLElement {
  let el = document.getElementById('fx');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fx';
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
  }
  return el;
}

export function box(el: Element | null): Box | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** Where a card entering or leaving the bot's hand should fly to or from. */
function botBox(root: HTMLElement): Box | null {
  const cards = box(root.querySelector('.bot-cards'));
  if (!cards) return null;
  return { left: Math.max(cards.left, cards.left + cards.width - 20), top: cards.top, width: 20, height: 28 };
}

/** Says whether a card inside the scrolling table area is scrolled out of view. */
function isClipped(el: HTMLElement, b: Box): boolean {
  const table = box(el.closest('.table'));
  if (!table) return false;
  const middle = b.top + b.height / 2;
  return middle < table.top || middle > table.top + table.height;
}

export function snapshotCards(root: HTMLElement): Snapshot {
  const rects = new Map<string, Box>();
  const nodes = new Map<string, HTMLElement>();
  const clipped = new Set<string>();
  for (const el of root.querySelectorAll<HTMLElement>('[data-cid]')) {
    const id = el.dataset.cid as string;
    const b = box(el);
    if (b) {
      rects.set(id, b);
      if (isClipped(el, b)) clipped.add(id);
    }
    nodes.set(id, el);
  }
  const top = root.querySelector<HTMLElement>('[data-act="discard-pile"] [data-cid]');
  return {
    rects,
    nodes,
    stock: box(root.querySelector('[data-act="stock"] .card')),
    topDiscardId: top?.dataset.cid ?? null,
    clipped,
  };
}

/** A copy of a card that can live in the animation layer. */
export function copyOf(el: HTMLElement): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  copy.classList.remove('selected', 'new', 'in-meld', 'fits-table', 'hand-card');
  copy.removeAttribute('data-cid');
  copy.removeAttribute('data-act');
  copy.removeAttribute('data-id');
  copy.setAttribute('tabindex', '-1');
  copy.style.opacity = '';
  return copy;
}

function transformFor(target: Box, base: Box): string {
  const dx = target.left - base.left;
  const dy = target.top - base.top;
  const sx = base.width > 0 ? target.width / base.width : 1;
  const sy = base.height > 0 ? target.height / base.height : 1;
  return `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
}

/**
 * Flies `node` from one box to another. The node is laid out at `base` (the
 * box where it has its natural size) and moved with transforms only.
 */
export function fly(
  node: HTMLElement,
  base: Box,
  from: Box,
  to: Box,
  opts: { delay?: number; fade?: boolean; appear?: boolean; done?: () => void } = {},
): void {
  const finish = () => {
    node.remove();
    opts.done?.();
  };
  node.style.left = `${base.left}px`;
  node.style.top = `${base.top}px`;
  node.style.width = `${base.width}px`;
  node.style.height = `${base.height}px`;
  layer().append(node);
  if (typeof node.animate !== 'function') {
    finish();
    return;
  }
  const animation = node.animate(
    [
      // A dealt card stays invisible until it leaves the stock.
      { transform: transformFor(from, base), opacity: opts.appear ? 0 : 1 },
      { opacity: 1, offset: 0.15 },
      { transform: transformFor(to, base), opacity: opts.fade ? 0.3 : 1 },
    ],
    { duration: DURATION_MS, delay: opts.delay ?? 0, easing: EASING, fill: 'both' },
  );
  animation.finished.then(finish, finish);
}

/**
 * Animates the difference between the board as it was (`before`) and as it is
 * now. Call it right after redrawing.
 */
export function animateRender(root: HTMLElement, before: Snapshot, move: Move, bot: PlayerIndex): void {
  const fx = layer();
  // Drop anything still in flight from the previous redraw.
  fx.replaceChildren();
  if (move === null || reducedMotion()) return;

  const stockNow = box(root.querySelector('[data-act="stock"] .card'));
  const stock = before.stock ?? stockNow;
  const botNow = botBox(root);
  const byBot = 'actor' in move && move.actor === bot;
  const byHuman = 'actor' in move && move.actor !== bot;
  const topNow = root.querySelector<HTMLElement>('[data-act="discard-pile"] [data-cid]');
  let dealt = 0;

  for (const el of root.querySelectorAll<HTMLElement>('[data-cid]')) {
    const id = el.dataset.cid as string;
    const to = box(el);
    // Cards scrolled out of view on the table are left alone.
    if (!to || isClipped(el, to) || before.clipped.has(id)) continue;
    let from = before.rects.get(id) ?? null;
    let delay = 0;

    if (move.type === 'deal') {
      // A new deal: every card comes off the stock, one after another.
      from = stockNow;
      delay = dealt++ * DEAL_STAGGER_MS;
    } else if (!from) {
      // The card was not visible before: it came from the stock or the bot's hand.
      if (byHuman && move.type === 'drawStock') from = stock;
      else if (byBot && move.type !== 'drawStock' && move.type !== 'drawDiscard') from = botNow;
    }
    if (!from) continue;
    if (Math.abs(from.left - to.left) < 2 && Math.abs(from.top - to.top) < 2) continue;

    // While a card flies onto the discard pile, keep showing the card it will cover.
    let under: HTMLElement | null = null;
    const oldTop = before.topDiscardId ? before.nodes.get(before.topDiscardId) : undefined;
    if (el === topNow && oldTop && before.topDiscardId !== id && move.type === 'discard') {
      under = copyOf(oldTop);
      under.style.left = `${to.left}px`;
      under.style.top = `${to.top}px`;
      fx.append(under);
    }

    // Transparent, not hidden, so a tap on the card still lands during the flight.
    el.style.opacity = '0';
    fly(copyOf(el), to, from, to, {
      delay,
      appear: move.type === 'deal',
      done: () => {
        under?.remove();
        el.style.opacity = '';
      },
    });
  }

  if (!byBot || !botNow) return;

  if (move.type === 'drawStock' && stock) {
    const back = document.createElement('span');
    back.className = 'card back';
    fly(back, stock, stock, botNow, { fade: true });
  }
  if (move.type === 'drawDiscard' && before.topDiscardId) {
    const taken = before.nodes.get(before.topDiscardId);
    const from = before.rects.get(before.topDiscardId);
    if (taken && from) fly(copyOf(taken), from, from, botNow, { fade: true });
  }
}
