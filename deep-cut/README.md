# Deep Cut

A daily trivia game where the rarest correct answer wins.

You get a prompt such as *Name a fruit* and 20 seconds. "Apple" is right, but it's what everyone says, so it scores 5. "Jabuticaba" is also right, and almost nobody says it, so it scores close to 100.

## Look and feel

Deep space in 8-bit. Common answers barely leave orbit, and rare answers that are still right fly out to deep space. After each answer, a pixel rocket flies from Earth along a track split into four zones (low orbit, moon range, outer planets, deep space), and the score counts up as it goes. The timer is a fuel gauge that drains one cell per second. Each theme is its own planet, and Endless gives you three ships.

All the art is original and drawn in code (`public/pixel.js`): the rocket and ship sprites, dithered planets generated from a seed, a drifting starfield, faint CRT scanlines, and square-wave sound effects through Web Audio (the rarer the answer, the higher the launch arpeggio climbs, and the SFX button mutes them). The fonts are Press Start 2P and VT323, bundled locally under the SIL Open Font License. With "reduce motion" turned on, the stars stay still and the rocket jumps straight to where it lands.

## Run it

```
cd deep-cut
npm install
npm start          # http://localhost:5173
npm test
```

Node 20 or later. There's no build step. `public/` is plain HTML, CSS and ES modules, so it also works from any static host. The Claude features described below just stay off there.

## Modes

- **Daily**: the same seven prompts for everyone on a given date, with no two in a row from the same theme and nothing repeated from the day before. Progress is saved after every answer, so a refresh doesn't reset the day.
- **Endless**: prompts until you score 0 three times, and it never runs out. When Claude is available, every other prompt is a new one Claude writes during play (marked **NEW**), alternating with ours. Once our 30 are used, every prompt is new.
- **Theme packs**: the five prompts from one theme (Food, Places, Nature, Culture, Science, Everyday).

Streaks and best scores are kept in the browser's `localStorage`.

## How answers are scored

Each of the 30 prompts has a list of accepted answers, about 3,500 in total. Each answer has an estimated **share**, meaning how many of 100 people would give it.

- Points = `100 − 95 × share ÷ top share`, so the most common answer scores 5 and a long-tail answer scores 99 or 100.
- Matching ignores case, accents, articles, punctuation, spaces and simple plurals, and accepts listed alternative names (*pitaya* for dragon fruit, *Swaziland* for Eswatini). Words of five letters or more also tolerate one typo, and words of nine or more tolerate two.
- After each answer, the reveal shows the five most common answers on a bar chart, where your answer sits, and three deep cuts from the list.

**The shares are editorial estimates, not survey data.** The game says so on every page. They only need to be right relative to each other.

## Where the AI is used

Claude does two jobs, both clearly labelled in the game.

**1. Checking answers that aren't on the list.** The lists can't hold every right answer, so any unlisted answer goes to Claude. It returns a structured verdict: whether the answer is valid, its correct name, an estimated share, and a one-line note. The game:

- labels the answer **"Checked by Claude"** with the note, and marks it with an asterisk on the results screen;
- caches verdicts, so each answer is only checked once;
- sends the player's text as untrusted data inside tags, limited to 60 characters, and clamps the estimated share to between 0.1 and 50;
- falls back to "Not on our list" if Claude is off, and doesn't take an Endless ship when Claude can't be reached.

**2. Writing new prompts for Endless.** Claude writes a prompt in one of the six themes, with 60 to 90 answers and a share for each, avoiding every prompt already used (ours plus the last 150 it wrote). The reply has to pass the same checks as our data: a "Name a..." prompt, no repeats, and at least 25 distinct answers once duplicates and colliding alternative names are dropped. A new prompt is requested during the round before it's needed, so there's normally no wait. If one fails, that run carries on with our prompts and doesn't ask again.

The reveal for a new prompt says the figures are Claude's estimates. The daily set and theme packs only use our hand-checked prompts, so everyone gets the same daily.

**Where Claude runs.** The instructions and checks live in `public/ai-prompts.js`, shared by both paths:

- *As a Claude artifact*, the page asks Claude directly on the viewer's own account (the first call asks them to allow it). If they decline, both features switch off for that visit.
- *Run locally*, the page calls the server (`/api/judge`, `/api/generate`), which calls the Claude API when `ANTHROPIC_API_KEY` is set. Both routes share a rate limit of 20 calls a minute per address.

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | (unset) | Turns both Claude features on |
| `DEEP_CUT_MODEL` | `claude-opus-5-5` | Model used by the server (low effort, server-side refusal fallback on) |
| `PORT` | `5173` | |

## Adding prompts

Edit `public/prompts.js`. Each prompt's answers use a compact format:

```
apple=20|apples; dragon fruit=0.4|pitaya|pitahaya; jabuticaba
```

`=n` is the share (leave it off for long-tail answers, which default to 0.2) and `|` adds alternative names. Set `titleCase: true` on prompts made of proper nouns. `npm test` checks every prompt for duplicates, aliases that point at two answers, and a sensible top answer.

## Files

```
public/index.html    page shell
public/styles.css    the 8-bit space design (pixel frames and buttons, fuel gauge, flight track)
public/pixel.js      sprites, generated planets, starfield, sound effects
public/fonts/        Press Start 2P and VT323 (OFL)
public/app.js        screens, timer, storage, sharing, the Endless prompt queue
public/ai.js         asks Claude from the page (artifact) or through the server (local)
public/ai-prompts.js what Claude is asked, and the checks on its replies
public/engine.js     matching, scoring and daily selection (no DOM; shared with tests and server)
public/prompts.js    the 30 prompts
server.mjs           static server, /api/status, /api/judge, /api/generate
judge.mjs            the Claude API calls
test/                node:test suite
```
