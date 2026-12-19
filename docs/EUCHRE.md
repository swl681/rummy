# Euchre: plan

## Goal

Add Euchre as a second game, chosen from a home screen. One human plays with
a bot partner against two bot opponents.

## Rules implemented

- Four players in two partnerships. The human sits at the bottom (seat 0),
  the partner opposite (seat 2), the opponents left (seat 1) and right
  (seat 3). Play goes clockwise: 0, 1, 2, 3.
- 24 cards: 9, 10, J, Q, K, A in each suit. Five cards each. The next card is
  turned face up; the last three stay hidden.
- **First round of bidding.** Starting left of the dealer, each player may
  order the dealer to pick up the turned card, which makes its suit trump, or
  pass. The dealer then discards one card face down.
- **Second round.** If all four pass, the turned card is turned down. Each
  player in turn may name any other suit as trump, or pass. Stick the dealer:
  the dealer may not pass.
- **Bowers.** The jack of trump (right bower) is the highest card. The other
  jack of the same colour (left bower) is second highest and counts as a
  trump, not as a card of its own suit.
- **Going alone.** The player who makes trump may play alone. Their partner
  sits out the hand. If that partner is the dealer, the turned card goes to
  the dealer's hand and is simply out of play.
- **Play.** The player left of the dealer leads (skipping a partner who sits
  out). Players must follow the suit led if they can. The highest trump wins
  the trick, or the highest card of the suit led if no trump was played. The
  winner leads the next trick.
- **Scoring.** The side that made trump scores 1 for three or four tricks, 2
  for all five, and 4 for all five when alone. With fewer than three tricks
  they are euchred and the other side scores 2. First side to 10 wins.
- No house rules (no farmer's hand, no-trump or joker) in this version.

## Bot

One bot plays seats 1, 2 and 3. It decides from the `EuchreView` alone, so it
knows only what a player at the table could know, and the same view always
gives the same action.

- **Bidding.** A hand is rated as the tricks it should take with a given
  trump: each trump by rank, a bonus for three or more trumps, off-suit aces
  and guarded kings, and a little for each void. In the first round the
  turned card counts in full for the dealer (after the best discard), partly
  for the dealer's partner and against the dealer's opponents. The bot orders
  up or names its best suit when the rating passes a threshold that depends
  on its seat, and passes otherwise. Stuck as dealer, it names its best suit.
- **Going alone.** Only with a rating above 4.2 tricks, such as both bowers
  with the ace and king of trump and an off-suit ace.
- **Discard.** The card whose loss leaves the best-rated hand. That keeps
  trumps and aces and makes a void where it can.
- **Play.** The bot tracks the cards played and the suits each player has
  failed to follow. On the makers' side it leads its top trump to draw
  trumps. Otherwise it leads off-suit winners that are likely to go round,
  then something low and safe. It plays low under a partner whose card
  should hold, wins as cheaply as it can when the opponents are winning,
  ruffs when void, and otherwise throws away its least useful card.

Measured over games with seeds 1 to 1000, in both seatings (2000 games per
opponent):

| Opponent | Bot's side wins |
| --- | --- |
| Random legal play (passes 75% of the time, never alone) | 99.3% |
| Simple baseline (bids on three trumps, plays high to win, else low) | 89.3% |

With four bots at the table (seeds 1 to 1000, 11,636 hands): 84.4% of hands
are ordered up in the first round, 15.3% are named in the second and 0.3%
are stuck on the dealer. The makers are euchred in 15.9% of hands. Someone
goes alone in 3.7% of hands and takes all five tricks in 68% of those. One
decision takes about 0.004 ms.

## Structure

- `src/main.ts`: the app shell. It shows the home screen or loads the game
  last played. Switching games reloads the page, so each game owns the page
  while it runs.
- `src/rummy.ts`: the rummy UI (the former `src/main.ts`).
- `src/euchre/game.ts`: Euchre state and rules as pure functions.
- `src/euchre/view.ts`: what one player may know. The bots decide from it.
- `src/euchre/bot.ts`: the bot.
- `src/euchre.ts`, `src/euchre.css`: the Euchre UI.

## Acceptance criteria

1. The app opens on the home screen the first time, and afterwards on the
   game last played. Each game's menu has a way back to the home screen.
2. A full game of Euchre can be played to 10 points on a 320 px wide screen.
3. The engine refuses illegal moves: bidding out of turn or phase, naming the
   turned-down suit, a dealer pass in the second round, and failing to follow
   suit.
4. The bots never make an illegal move and only use what a player at the
   table could know.
5. A Euchre game in progress survives a reload. The rummy game and its saved
   state are unaffected.

## Tests

- Unit tests for card ranking with bowers, following suit, each bidding
  path, the dealer's discard, going alone, trick winners and scoring.
- Simulations of whole games with random legal moves and with the bots,
  checking that every game ends, every action is legal and all 24 cards stay
  accounted for.
- A browser run at phone size that plays through the home screen and a full
  game of Euchre, plus the existing rummy runs.
