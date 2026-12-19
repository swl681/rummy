# Rummy

A basic rummy game for one player against a bot called Botley, built as a web
app for phones.

## Play

- Draw from the stock or the discard pile.
- Tap cards to select them, then **Meld** a set (3 or 4 of a rank) or a run
  (3 or more in a row in one suit, aces low).
- To lay off, select cards that extend a meld on the table, then tap the meld.
- Select one card and tap **Discard** to end your turn.
- A green bar under a card means it is part of a meld you can make now; a
  blue bar means it fits a meld on the table. **Hint** suggests a move.
- Drag a card in your hand onto another to rearrange your hand. **Sort** puts
  it back in order.
- **Menu** sets the bot level (easy, medium or hard) and starts a new game.
- Empty your hand to win the round and score the bot's remaining cards.
  First to 100 points wins.

The full rules as implemented are in [docs/PLAN.md](docs/PLAN.md).
Planned improvements are in [docs/ROADMAP.md](docs/ROADMAP.md).

## Develop

Requires Node 20 or later.

```bash
npm install
npm run dev      # local dev server
npm test         # engine and bot tests
npm run build    # type-check and build to dist/
```

To try it on a phone during development, run `npm run dev -- --host` and
open the network URL it prints from a phone on the same Wi-Fi.

## Deploy

The build output in `dist/` is a static site and works from any path.
`.github/workflows/deploy.yml` publishes it to GitHub Pages on each push to
`main`, once Pages is enabled for the repository with "GitHub Actions" as the
source.

## Layout

- `src/game/`: the rules engine and the bot. Pure TypeScript, no DOM.
- `src/main.ts`, `src/style.css`: the user interface.
- `src/fx.ts`: card movement animations.
- `src/hand-order.ts`: the order of the player's hand (sorted or dragged).
