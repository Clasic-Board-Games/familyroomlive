# Living Room Live

Party games on camera for the family game launcher. One launcher game with a hub inside: pick a party game, sit at a
table with family and friends (cameras and voice through the launcher's LiveKit server), and play on your own screen
while the whole table watches the stage.

- **Quip Clash**: answer two prompts; each answer goes head to head with someone else's and the table votes. Sweeps
  earn a bonus. The finale has everyone answer one prompt and pick three favorites.
- **Fake Out**: write a fake answer to a true fact with a blank, then find the truth among everyone's fakes.
- **Full show**: two rounds of Quip Clash, two of Fake Out, then the Quip Clash finale.
- **Doodle Dupe**: draw a secret prompt on your own screen; everyone writes a fake title for each drawing, then hunts for
  the real one. Bots write titles but don't draw.
- **Camera Charades**: take turns acting out a word on camera (the actor's camera fills the stage); type guesses, faster
  correct guesses score more. Always casual: no ladder, so video lag never decides a rating.
- **Odd One Out**: everyone gets the same secret word except one player; two rounds of one-word clues, then vote. A
  caught odd one can steal the round by naming the table's word. Needs 4 players.
- **Family Poll**: answer a yes-or-no question in secret, then guess how many said yes. Exact guesses score 1,000.
- **Piggy Panic**: the family dice game Bank. Everyone feeds one pig: two dice go around the table and add to one pot.
  Tap Bank to take the whole pot and sit out the round. Rolls 1 to 3 are safe (a 7 is worth 70, doubles count what they
  show). From roll 4, doubles double the pot and a 7 smashes the pig: everyone still in gets nothing. 10, 15 or 20 rounds.

Rules that matter:

- 2 to 20 seats (most games need 3, Odd One Out needs 4), bots to fill in, up to 30 in the audience. Everyone sits
  down before the show starts. Anyone who comes in while it's on only watches, and gets a seat at the next one. Audience votes add a small
  bonus in Quip Clash and are only shown in Fake Out.
- Prompts come in Kids, Family and Teen packs (all original). The big packs are plain text, one
  line per question, in `packages/rules/src/packs`; add a line and run the tests. A table doesn't see the same question
  again in its next games until that pack runs out. If a kid account sits at the table, the show uses Kids
  prompts. A word filter swaps blocked answers for the prompt's safe answer and blocks fake answers and chat lines.
- Ranked when the host picks Ranked and 4 or more people sit (bots never count). Ladders: `quip-clash`, `fake-out`,
  `doodle-dupe`, `odd-one-out`, `family-poll`, `piggy-panic` and `night` (the Full show, the launcher's primary ladder). The launcher rates with OpenSkill; leaving early ranks you last.
- Answers are anonymous until the reveal, nobody votes on their own answer, and every player can report another
  (POST /v1/reports on the launcher).

## Big groups

Tables of 9 to 20 play shorter rounds (`isBig` in `packages/rules/src/engine.ts`):

| Game | What changes over 8 people |
| --- | --- |
| Quip Clash | One prompt each, shared by three or four people; everyone else votes on all the answers at once |
| Fake Out | Each phone gets the truth and five of the fakes, dealt evenly; the reveal shows the fakes that fooled the most people |
| Doodle Dupe | Everyone draws; six drawings are guessed (answers dealt as in Fake Out), the rest go to a gallery vote, 100 points a pick |
| Camera Charades | Two crews, three actors each, acted out in the room (or on camera by a remote player); the actor's crew shares a bonus; "Everyone's got it" ends a turn |
| Odd One Out | Two odd ones from 10 people, three from 15; everyone picks that many suspects |
| Family Poll | A slider, and points that fade out over a quarter of the table |
| Codeword Crew | A word turns over once more than half the crew votes for it |
| Buzz Off! | Nothing |
| Piggy Panic | Nothing. Everyone gets 3 seconds to bank after each risky roll, then the next person has 10 seconds to throw (4 if they let the clock do it last time) |

A TV (launcher token role `tv`) only shows the table: it isn't in the audience list and can't vote. The stage on a TV
scales itself to the biggest size that fits.

Phones get their own table screens (`packages/client/src/phone.ts` and `phone.css`), upright, sideways and on an opened
fold phone: one slim bar with everyone in it, and the rest of the screen for the game. Computers and TVs use `style.css`
alone. A Doodle Dupe drawing takes the shape of the screen it was drawn on, so `shapes` travels with the drawings.

Tables with more than 8 people, tables on a TV, and phones that scanned the TV's code (`#quiet=1`) ask each player
"Where are you playing from?". **In the room** means no mic, no camera, no camera button and no camera tile, just a small
name row. **Somewhere else** joins the call with mic and camera. The TV plays the remote players' video and sound. Players
can change their answer with the button in the top bar (`place` in `TableView.seats`).

Piggy Panic's stage and buttons (`packages/client/src/piggy.ts`) stay in the page between updates, so the dice animation and
a tap on Bank are never cut off. The dice (`dice3d.ts`, three.js and
cannon-es) are a real physics throw worked out before it plays, turned so the server's numbers land on top. Screens
without 3D get flat dice. The server rolls the dice and closes banking the moment they're thrown. A player who
drops banks like a bot until they're back.

## Layout

| Package | What it is |
| --- | --- |
| `packages/rules` | The show engine (phases, timers, scoring, bots), prompt and fact packs, word filter, shared types |
| `packages/server` | Colyseus server: `hub` room (live tables, Quick show, Host a table) and `show` rooms; voice tokens, results outbox, reports |
| `packages/client` | Vite + TypeScript client: hub, waiting room, stage, controller, camera tiles, results; phones and computers |
| `packages/launcher-mock` | Dev stand-in for the launcher (tokens, settings, a simple rating, leaderboards, reports) |

## Develop

```sh
npm install
npm run dev        # dev launcher :4000, game server :2567, client :5173
npm test
```

Open http://localhost:5173 in a few windows and sign in with different names (put "kid" in a name for a kid account).
`TABLE_PACE=0.25 npm run dev` runs the timers four times faster.

## Deploy

The launcher builds and runs it from `games/living-room-live/compose.yml` in Game-Launcher (profile `living-room-live`,
served at `/play/living-room-live/`). One container: the server also serves the built client. See `deploy/Dockerfile`
and `packages/server/.env.example` for settings. Keep one copy running: tables live in memory.

The launcher contract (player tokens, settings, `POST /v1/matches` schema 1, reports, the frame bridge and audio/video
settings) is Game-Launcher's `docs/LAUNCHER_SYNC.md`.
