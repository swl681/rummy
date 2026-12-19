import './style.css';
import { currentGame, openGame, type GameId } from './app';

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

function hasSave(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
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
            ${hasSave(game.saveKey) ? '<span class="home-saved">Game in progress</span>' : ''}
          </span>
        </button>`,
      ).join('')}
    </main>`;
  root.addEventListener('click', (event) => {
    const id = (event.target as HTMLElement).closest<HTMLElement>('[data-game]')?.dataset.game;
    const game = HOME_GAMES.find((g) => g.id === id);
    if (game) openGame(game.id);
  });
}

const root = document.querySelector<HTMLElement>('#app') as HTMLElement;
const game = currentGame();
// Each game module draws itself into #app when it loads.
if (game === 'rummy') void import('./rummy');
else if (game === 'euchre') void import('./euchre');
else showHome(root);
