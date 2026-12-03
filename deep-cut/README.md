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

Node 20 or later. There's no build step. `public/` is plain HTML, CSS and ES modules, so it works from any static host, and everything in it is free to run: no API keys, no accounts, no server.

### Put it online for free (GitHub Pages)

The repository is public, so GitHub hosts it at no cost:

1. On GitHub, open the repository's **Settings → Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, pick the branch with this code and the **/ (root)** folder, and save.
3. After a minute the game is at `https://<user>.github.io/<repo>/deep-cut/public/`.

Every push to that branch updates the site.

## Modes

- **Daily**: the same seven prompts for everyone on a given date, with no two in a row from the same theme and nothing repeated from the day before. Progress is saved after every answer, so a refresh doesn't reset the day.
- **Endless**: prompts until you score 0 three times, and it never runs out. Every other prompt comes from the Wikidata packs (marked **NEW**: "Name a river in Japan", "Name a painter from France"), alternating with ours. The game remembers which packs you've played and picks fresh ones.
- **Theme packs**: the five prompts from one theme (Food, Places, Nature, Culture, Science, Everyday).

Streaks and best scores are kept in the browser's `localStorage`.

## How answers are scored

Each of the 30 hand-made prompts has a list of accepted answers, about 3,500 in total, and anything else is looked up on Wikidata (see below). Each answer has an estimated **share**, meaning how many of 100 people would give it.

- Points = `100 − 95 × share ÷ top share`, so the most common answer scores 5 and a long-tail answer scores 99 or 100.
- Matching ignores case, accents, articles, punctuation, spaces and simple plurals, and accepts listed alternative names (*pitaya* for dragon fruit, *Swaziland* for Eswatini). Words of five letters or more also tolerate one typo, and words of nine or more tolerate two.
- After each answer, the reveal shows the five most common answers on a bar chart, where your answer sits, and three deep cuts from the list.

**The shares are editorial estimates, not survey data.** The game says so on every page. They only need to be right relative to each other.

## Checking any answer, for free

Each prompt has its own list, but nobody can list every right answer. So anything that isn't on the list is looked up on **Wikidata**, the free, open database behind Wikipedia, with about 100 million items. It's public, needs no key or account, and the lookups come from each player's browser, so running the game costs nothing however many people play.

A lookup takes under a second (`public/wikidata.js`):

1. Wikidata's search finds items whose name or alternative name matches what was typed (allowing a small typo, or a missing word, as in "Irrawaddy" for "Irrawaddy River" or "Vlaminck" for "Maurice de Vlaminck").
2. One small query checks whether any of them really is the right kind of thing, such as a dog breed, a river, or a painter from France. It runs on QLever, a fast Wikidata mirror run by the University of Freiburg, with Wikidata's own query service as a backup.

An answer that passes counts. It's marked "Checked on Wikidata" with a link to the entry, and with an asterisk on the results screen. It scores by how many Wikipedias have an article on it: fewer articles means rarer, and anything that made it past our list already scores high. If Wikidata can't be reached, the answer doesn't count but doesn't cost an Endless ship either.

Seventeen of the 30 hand-made prompts have a Wikidata check (the `wd` pattern in `prompts.js`), and so does every Endless pack. The rest, such as *Name a sea animal* or *Name a tree*, don't map cleanly onto Wikidata, so only their lists count. Wikidata isn't perfect: now and then it accepts something loosely related, or misses something real.

## Endless packs

`scripts/build-packs.mjs` builds Endless prompts from 17 templates ("Name a city in {country}", "Name a band from {country}", "Name a dish from {country}" and so on) across 50 countries. That's up to 850 prompts, each with up to 200 answers, ordered by how many Wikipedias cover them. They're saved as static files in `public/packs/`, so the site needs no database at play time. For people, the surname also counts ("Monet"). If two people share a surname, the more famous one gets it.

```
node scripts/build-packs.mjs          # builds whatever is missing; safe to stop and re-run
```

The script is gentle on the free services: one request at a time, a pause between requests, and long back-offs when asked to slow down. A full build takes a few hours.

## Optional: Claude

Claude is not needed. If you run the bundled server with `ANTHROPIC_API_KEY` set (that's your own API usage), it's used as a last resort: for answers that Wikidata can't settle, and for writing new prompts if there are no packs. The same happens inside a Claude artifact, on the viewer's own account. The shared instructions are in `public/ai-prompts.js`. Answers Claude accepts are marked "Checked by Claude".

| Variable | Default | |
|---|---|---|
| `ANTHROPIC_API_KEY` | (unset) | Optional. Turns on the Claude fallback (local server only) |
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
public/wikidata.js   free answer checks and pack loading (Wikidata, QLever)
public/packs/        Endless prompts built from Wikidata, plus index.json
public/ai.js         optional Claude fallback, from the page (artifact) or the server (local)
public/ai-prompts.js what Claude is asked, and the checks on its replies
public/engine.js     matching, scoring and daily selection (no DOM; shared with tests and server)
public/prompts.js    the 30 prompts
server.mjs           static server, /api/status, /api/judge, /api/generate
judge.mjs            the Claude API calls
scripts/             build-packs.mjs
test/                node:test suite
```
