import './style.css';
import { currentGame, rememberGame, type GameId } from './app';

const HOME_GAMES: { id: GameId; title: string; blurb: string; saveKey: string; suit: string }[] = [
  {
    id: 'rummy',
    title: 'Rummy',
    blurb: 'You against Botley the bot. Make sets and runs, first to 100.',
    saveKey: 'rummy-state-v1',
    suit: '♦',
  },
  {
    id: 'euchre',
    title: 'Euchre',
    blurb: 'You and Botley against Clankbot and Beepbot. Bots, all three. First to 10.',
    saveKey: 'euchre-state-v1',
    suit: '♠',
  },
];

/** Says whether a game is saved under the key and is not yet finished. */
function inProgress(key: string): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return false;
    return (JSON.parse(raw) as { phase?: unknown } | null)?.phase !== 'gameOver';
  } catch {
    return false;
  }
}

/** Loads a game's module, which draws itself into #app. */
function load(game: GameId, root: HTMLElement): void {
  const loading = game === 'rummy' ? import('./rummy') : import('./euchre');
  loading.catch(() => {
    root.innerHTML = `
      <div class="home-head">
        <h1>Card Games</h1>
        <p>The game could not be loaded. Check your connection and try again.</p>
      </div>
      <button class="btn primary" id="retry">Try again</button>`;
    root.querySelector('#retry')?.addEventListener('click', () => window.location.reload());
  });
}

function showHome(root: HTMLElement): void {
  root.classList.add('home');
  root.innerHTML = `
    <header class="home-head">
      <h1>Card Games</h1>
      <p>Pick a game. Your games are saved on this device.</p>
    </header>
    <main class="home-list">
      ${HOME_GAMES.map(
        (game) => `
        <button class="home-game" data-game="${game.id}">
          <span class="home-suit${game.suit === '♦' ? ' red' : ''}" aria-hidden="true">${game.suit}</span>
          <span class="home-text">
            <span class="home-title">${game.title}</span>
            <span class="home-blurb">${game.blurb}</span>
            ${inProgress(game.saveKey) ? '<span class="home-saved">Game in progress</span>' : ''}
          </span>
        </button>`,
      ).join('')}
    </main>`;
  // The listener is removed when a game opens, because the game then owns #app.
  const listening = new AbortController();
  root.addEventListener(
    'click',
    (event) => {
      const id = (event.target as HTMLElement).closest<HTMLElement>('[data-game]')?.dataset.game;
      const game = HOME_GAMES.find((g) => g.id === id);
      if (!game) return;
      // The game opens in place, so it works even when the choice cannot be stored.
      rememberGame(game.id);
      listening.abort();
      root.classList.remove('home');
      root.innerHTML = '';
      load(game.id, root);
    },
    { signal: listening.signal },
  );
}

const root = document.querySelector<HTMLElement>('#app') as HTMLElement;
const game = currentGame();
if (game) load(game, root);
else showHome(root);
