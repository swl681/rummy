# Card Games

Card games for one player against bots, built as a web app for phones. The
app opens on the game you played last; each game's Menu has an **All games**
button that goes back to the list.

The bots are called Botley, Clankbot and Beepbot, so that nobody takes them
for people.

## Rummy

You against Botley. First to 100 points.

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

The full rules as implemented are in [docs/PLAN.md](docs/PLAN.md).

## Euchre

You and Botley against Clankbot and Beepbot. First side to 10 points.

- One card is turned up. **Order up** makes its suit trump and gives the card
  to the dealer; **Pass** leaves it to the next player.
- If everyone passes, name another suit with the suit buttons. The dealer
  cannot pass the second time.
- Tick **Alone** before you bid to play the hand without your partner.
- Tap a card to play it. Cards that cannot follow suit are dimmed. A gold bar
  under a card marks a trump.
- The jack of trump is the highest card; the other jack of the same colour is
  second highest and counts as a trump.

The full rules as implemented are in [docs/EUCHRE.md](docs/EUCHRE.md).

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

- `src/main.ts`, `src/app.ts`: the shell. It shows the list of games or loads
  the game played last.
- `src/game/`: the rummy rules engine and bot. Pure TypeScript, no DOM.
- `src/rummy.ts`: the rummy screen. `src/hand-order.ts` holds the order of
  the player's hand.
- `src/euchre/`: the Euchre rules engine, player view and bot. No DOM.
- `src/euchre.ts`, `src/euchre.css`: the Euchre screen.
- `src/card-html.ts`, `src/fx.ts`, `src/style.css`: cards, card movement
  animations and styles shared by the games.
