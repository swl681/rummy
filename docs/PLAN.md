# Rummy: plan for the first version

## Goal

A web app, designed for a phone held in portrait, where one human plays basic
rummy against one bot.

## Rules implemented

- Standard 52-card deck, 2 players, 10 cards each. One card starts the discard
  pile; the rest is the stock.
- A turn is: draw one card (stock or top of the discard pile), optionally meld
  and lay off, then discard one card.
- Melds are sets (3 or 4 cards of one rank) or runs (3 or more consecutive
  cards of one suit). Aces are low only (A-2-3 is a run, Q-K-A is not).
- Lay-offs may be added to any meld on the table, yours or the bot's.
- A card taken from the discard pile cannot be discarded in the same turn,
  unless it is the only card left in the hand.
- A player goes out by emptying their hand, with or without a final discard.
- The winner of a round scores the value of the cards left in the loser's
  hand: ace 1, number cards face value, J/Q/K 10.
- If the stock runs out, the discard pile (minus its top card) is shuffled to
  form a new stock. After two such recycles the round is a draw.
- The player who starts alternates each round. First to 100 points wins.

## Structure

- `src/game/cards.ts`: cards, deck, shuffle, card values.
- `src/game/melds.ts`: meld validation and meld search.
- `src/game/game.ts`: game state and rules as pure functions. No DOM access.
- `src/game/view.ts`: what one player may know about a game. The bot decides
  from this view only.
- `src/game/bot.ts`: the bot. Given a state and a level, returns its next
  action.
- `src/main.ts`, `src/style.css`: the UI. Renders state, sends actions.

The engine takes the random number generator as a parameter so tests can run
seeded, repeatable games.

## Dependencies

Dev only: TypeScript, Vite, Vitest. No runtime dependencies.

## Acceptance criteria

1. A full game can be played to 100 points on a 360 px wide phone screen
   without horizontal scrolling.
2. Illegal moves are refused by the engine, not only hidden by the UI.
3. The bot always completes its turn and never makes an illegal move.
4. A game in progress survives a page reload.

## Tests

- Unit tests for meld validation, dealing, each action, scoring, the
  discard restriction and stock recycling.
- A simulation of several hundred seeded bot-versus-bot games that checks
  every game ends and that all 52 cards are accounted for after every action.
- `tsc --noEmit` in strict mode and a production build.
- A browser run at phone size that plays through the UI.

## Not in this version

Multiplayer, more than one bot, other rummy variants, sound, accounts.
Later work is listed in [ROADMAP.md](ROADMAP.md).

## Bot levels

`botNextAction(state, level, rng)` takes a level of `easy`, `medium` or
`hard`. The default is `medium`. `BOT_LEVELS` lists the levels for the UI.

- **easy**: plays the medium strategy with lapses. It notices a discard it
  could meld or lay off at once only 85% of the time, notices a lay-off 85%
  of the time, and one discard in four is careless: a random pick among its
  three least useful cards. It never misses a meld in its own hand and never
  makes an illegal move. It is the only level that uses `rng`.
- **medium**: the original bot, unchanged. It takes the discard only when it
  can meld it or lay it off at once, puts down every meld and lay-off as soon
  as it can, and discards the card with the fewest partners in its hand,
  shedding high cards first on ties.
- **hard**: scores each possible hand and plays for the best score.
  - It counts real outs: the unseen cards that would complete a meld or lay
    off, leaving out every card already visible in its hand, on the table, in
    the discard pile or known to be held by the opponent. A pair whose
    partners are all gone counts for nothing.
  - It weighs those outs against the points it would be caught with. Holding
    high cards costs more as the opponent's hand gets smaller.
  - A discard costs extra when the opponent can probably use it: it fits a
    meld on the table, or it would make a meld with cards the opponent took
    from the discard pile or is likely to hold.
  - When drawing, it compares the hand it would have with the top discard
    against the average over every unseen card, so it also takes a discard
    that only makes a strong pair.
  - It splits its hand into the melds that leave the least deadwood, counting
    lay-offs, where medium puts down the longest meld first.

### Fair play

No level sees hidden cards. `viewFor` reduces the state to what a person at
the table would know: the player's own hand, the table melds, the discard
pile, the number of cards in the stock and in the opponent's hand, and the
cards the opponent took from the discard pile and still holds. The level
logic receives that view and nothing else. A test deals the hidden cards
differently (it shuffles the stock and swaps the opponent's unknown cards
with stock cards) and checks that no level changes its choice.

To make the opponent's pickups known, the game state records them in
`pickups`. Saves made before that field existed are upgraded by
`migrateState`, which callers run before `isGameState`.

### Measured strength

Games to 100 points. Each seed is played twice with the seats swapped, so
every level sits in each seat equally. Seeds 10001 to 11000, 2000 games per
pairing:

| Pairing        | Wins for the stronger level | Rate  |
| -------------- | --------------------------- | ----- |
| hard v medium  | 1404 of 2000                | 70.2% |
| medium v easy  | 1578 of 2000                | 78.9% |
| hard v easy    | 1839 of 2000                | 92.0% |

The weights of the hard level were tuned on seeds 1 to 500, a separate range
from the one measured above. One hard decision takes about 0.08 ms on average
on the development machine, and about 2 ms in the worst case found (drawing
with an eleven-card run in view).

`src/game/bot.test.ts` repeats a small version of this (80 games per pairing)
with thresholds well below the measured rates, and checks for every level
that each action is legal and that all 52 cards stay accounted for.
