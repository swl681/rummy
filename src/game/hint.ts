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
 * Suggests a move for the player whose turn it is: the move the hard bot
 * would make in their place, from what that player can see. It never suggests
 * a stock draw that would end the round while a discard is there to take.
 */
export function suggestMove(state: GameState): Action {
  const action = botNextAction(state, 'hard');
  if (action.type === 'drawStock' && stockDrawEndsRound(state) && state.discard.length > 0) {
    return { type: 'drawDiscard' };
  }
  return action;
}
