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
- `src/game/bot.ts`: the bot. Given a state, returns its next action.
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

Multiplayer, more than one bot, difficulty levels, other rummy variants,
animations beyond simple highlights, sound, accounts.
