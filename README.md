# Living Room Live

Party games on camera for the family game launcher. One launcher game with a hub inside: pick a party game, sit at a
table with family and friends (cameras and voice through the launcher's LiveKit server), and play on your own screen
while the whole table watches the stage.

- **Quip Clash**: answer two prompts; each answer goes head to head with someone else's and the table votes. Sweeps
  earn a bonus. The finale has everyone answer one prompt and pick three favourites.
- **Fake Out**: write a fake answer to a true fact with a blank, then find the truth among everyone's fakes.
- **Full show**: two rounds of Quip Clash, two of Fake Out, then the Quip Clash finale.
- **Doodle Dupe**: draw a secret prompt on your own screen; everyone writes a fake title for each drawing, then hunts for
  the real one. Bots write titles but don't draw.
- **Camera Charades**: take turns acting out a word on camera (the actor's camera fills the stage); type guesses, faster
  correct guesses score more. Always casual: no ladder, so video lag never decides a rating.
- **Odd One Out**: everyone gets the same secret word except one player; two rounds of one-word clues, then vote. A
  caught odd one can steal the round by naming the table's word. Needs 4 players.
- **Family Poll**: answer a yes-or-no question in secret, then guess how many said yes. Exact guesses score 1,000.

Rules that matter:

- 2 to 8 seats (most games need 3, Odd One Out needs 4), bots to fill in, up to 30 in the audience. Audience votes add a small
  bonus in Quip Clash and are only shown in Fake Out.
- Prompts come in Kids, Family and Teen packs (all original). The big packs are plain text, one
  line per question, in `packages/rules/src/packs`; add a line and run the tests. A table doesn't see the same question
  again in its next games until that pack runs out. If a kid account sits at the table, the show uses Kids
  prompts. A word filter swaps blocked answers for the prompt's safe answer and blocks fake answers and chat lines.
- Ranked when the host picks Ranked and 4 or more people sit (bots never count). Ladders: `quip-clash`, `fake-out`,
  `doodle-dupe`, `odd-one-out`, `family-poll` and `night` (the Full show, the launcher's primary ladder). The launcher rates with OpenSkill; leaving early ranks you last.
- Answers are anonymous until the reveal, nobody votes on their own answer, and every player can report another
  (POST /v1/reports on the launcher).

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
