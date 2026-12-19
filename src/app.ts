/**
 * Which game the app is showing.
 *
 * Each game is a module that takes over the page when it loads. The app opens
 * on the game that was played last; with none chosen it shows the home
 * screen. Leaving a game for the home screen reloads the page.
 */

export type GameId = 'rummy' | 'euchre';

export const GAME_IDS: readonly GameId[] = ['rummy', 'euchre'];

const APP_KEY = 'cards-app-v1';
/** Where the rummy game keeps its state. Used to recognise earlier players. */
const RUMMY_STATE_KEY = 'rummy-state-v1';

export function currentGame(): GameId | null {
  try {
    const raw = localStorage.getItem(APP_KEY);
    if (raw === null) {
      // Before the home screen existed the app was rummy only. Someone with a
      // rummy game saved goes straight back to it.
      return localStorage.getItem(RUMMY_STATE_KEY) !== null ? 'rummy' : null;
    }
    const game = (JSON.parse(raw) as { game?: unknown } | null)?.game;
    return GAME_IDS.find((id) => id === game) ?? null;
  } catch {
    return null;
  }
}

/** Remembers the game to open next time. Storage can be unavailable; that is not an error. */
export function rememberGame(game: GameId | null): void {
  try {
    localStorage.setItem(APP_KEY, JSON.stringify({ game }));
  } catch {
    // Without storage the app simply opens on the home screen each time.
  }
}

/** Leaves the current game for the home screen. The game's own state is kept. */
export function goHome(): void {
  rememberGame(null);
  window.location.reload();
}
