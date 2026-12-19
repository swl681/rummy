import { rankLabel, SUIT_SYMBOLS, type Card } from './game/cards';

export interface CardHtmlOptions {
  tag?: 'button' | 'div';
  /** Extra class names. */
  cls?: string;
  /** Extra attributes, already escaped. */
  attrs?: string;
  /** False leaves the card out of the movement animations. */
  fx?: boolean;
  /** Text added to the card's accessible name. */
  label?: string;
}

/** The HTML of one face-up playing card. */
export function cardHtml(card: Card, opts: CardHtmlOptions = {}): string {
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
