# Roadmap

Improvements to work on, ranked from most to least impact on the player.
Effort is a rough estimate: S is under an hour, M is a few hours, L is a day
or more.

Status: **Done**, **In progress**, or **Planned**.

| # | Improvement | Why it matters | Effort | Status |
|---|---|---|---|---|
| 1 | Smarter bot with difficulty levels | The first bot melded everything at once and never planned, so it became predictable. Easy, medium and hard levels keep the game worth replaying. | M | Done |
| 2 | Card animations | Cards used to jump between places. Sliding cards for draws, discards, melds and the bot's moves make it clear what just happened. | M | Done |
| 3 | Drag to rearrange your hand | Sorting by suit or rank was the only option. Most players group cards their own way while planning melds. | M | Done |
| 4 | Hints and meld highlighting | A Hint button, plus marks on cards that already form a meld or fit a meld on the table. Stops plays being missed on a small screen. | S | Done |
| 5 | Install as an app and play offline | A manifest, an icon and offline caching, so it installs to the home screen, opens full screen and works with no signal. | S | Planned |
| 6 | Undo within your turn | Take back a meld or lay-off before discarding. Mis-taps are common on a phone. | S | Planned |
| 7 | Rule options | Target score, ace high or low, 7 or 10 cards, and a bonus for going out in one turn. House rules vary. | M | Planned |
| 8 | Statistics and history | Games won and lost, win streak and best round, kept on the device. | S | Planned |
| 9 | Sound and haptics | Short card sounds and a vibration on your turn, with a mute switch. | S | Planned |
| 10 | Round recap | A score table by round on the round-over screen. | S | Planned |
| 11 | Landscape and tablet layout | The layout is portrait only. | M | Planned |
| 12 | Accessibility | Four-colour suits, larger cards, and full screen reader announcements. | S | Planned |
| 13 | Browser tests in the repository | A scripted play-through in a real browser, run in CI, to protect the UI from regressions. | S | Planned |
| 14 | More opponents or other rummy variants | Two or three bots at rummy, or Gin Rummy as another mode. | L | Planned |
| 15 | Online play against another person | Needs a server, so hosting would have to change. | L | Planned |
| 16 | Home screen and a second game, Euchre | A list of games one level above the game, and Euchre with a bot partner against two bot opponents. | L | Done |

## Notes on finished items

### 1. Bot levels
Three levels: easy, medium (the original bot) and hard, chosen from the Menu.
The Hint button suggests what the hard bot would play. The bot may only use
what a player at the table could know: its own hand, the melds, the discard
pile, card counts, and which discards the opponent picked up. See the "Bot
levels" section of [PLAN.md](PLAN.md).

### 2. Card animations
The board is redrawn on every change. Card positions are recorded before the
redraw and compared after it, and each card that moved is flown from its old
place to its new one (`src/fx.ts`). Animations are skipped when the device
asks for reduced motion.

### 4. Hints
- A green bar under a card in your hand means it is part of a set or run you
  can meld now. A blue bar means it fits a meld on the table.
- The Hint button suggests a move, selects the cards involved and highlights
  the pile or meld to tap.

### 3. Drag to rearrange
- Press a card in your hand and drag it onto another card to take its place.
  The other cards slide over. It works at any time, including the bot's turn.
- The hand is sorted automatically until you drag. After that your order is
  kept, new cards join at the end, and the order survives a reload.
- Sort goes back to automatic sorting; tapping it again switches between
  sorting by suit and by rank. A new deal also goes back to automatic sorting.
- During a drag the cards are moved in place and the board is not redrawn,
  because replacing the element under the finger makes browsers lose the
  touch (`src/main.ts`, `src/hand-order.ts`).

### 16. Home screen and Euchre
- The app opens on the game played last, or on the list of games the first
  time. Switching games reloads the page, so each game owns the page while it
  runs and keeps its own saved state.
- Euchre rules, structure and tests are described in [EUCHRE.md](EUCHRE.md).
- Not yet in Euchre: bot levels, hints, undo, and the house rules (farmer's
  hand, no-trump, joker).
