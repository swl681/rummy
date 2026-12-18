import { botNextAction } from './bot';
import { MAX_RECYCLES, type Action, type GameState } from './game';

/** Says whether drawing from the stock now would end the round as a draw. */
export function stockDrawEndsRound(state: GameState): boolean {
  return (
    state.phase === 'draw' &&
    state.stock.length === 0 &&
    (state.discard.length <= 1 || state.recycles >= MAX_RECYCLES)
  );
}

/**
 * Suggests a move for the player whose turn it is. It is the bot's own choice,
 * except that it never suggests a stock draw that would end the round while
 * a discard is there to take instead.
 */
export function suggestMove(state: GameState): Action {
  const action = botNextAction(state);
  if (action.type === 'drawStock' && stockDrawEndsRound(state) && state.discard.length > 0) {
    return { type: 'drawDiscard' };
  }
  return action;
}
