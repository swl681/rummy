import type { Rng } from '../game/cards';
import type { Action, EuchreState } from './game';
import { viewFor, type EuchreView } from './view';

/**
 * Chooses an action from what the player can see. This first version is a
 * placeholder that passes when it may and otherwise picks any legal action.
 */
export function chooseAction(view: EuchreView, rng: Rng = Math.random): Action {
  const pass = view.legal.find((action) => action.type === 'pass');
  if (pass) return pass;
  const choices = view.legal.filter((action) => !('alone' in action) || !action.alone);
  const action = choices[Math.floor(rng() * choices.length)];
  if (!action) throw new Error('The bot has no legal action.');
  return action;
}

/** Chooses the next action for the player whose turn it is. */
export function euchreBotAction(state: EuchreState, rng: Rng = Math.random): Action {
  return chooseAction(viewFor(state), rng);
}
