# Room No. 39 – North Hostel 🂡

A multiplayer game of **29** for friends: 12 cartoon characters, rooms with a 4-letter code, and play across
different phones. Runs entirely on Cloudflare (Worker + one Durable Object per room).

## Rules as implemented

- **24 cards**: 9, 10, J, Q, K, A in four suits (7s and 8s removed). Card strength: **J > 9 > A > 10 > K > Q**.
- **Points**: J = 3, 9 = 2, A = 1, 10 = 1 = 28 on the cards, **+1 for winning the last trick = 29** per hand.
- **Table size is chosen when the room is created: 4 players** (2 v 2, 6 cards each) **or 6 players** (3 v 3, 4 cards each).
  Partners sit alternately. Empty seats become bots.
- **Double / Re**: after trump is named, each opponent (in turn, seeing only their first 4 cards) may call **Double** (stakes ×2). The trump-chooser may then answer **Re** (×4) or accept ×2. Both are optional and only possible before the rest of the cards are dealt. Normal hands: bidding team +1/−1. Doubled or re-doubled: the winning team gets +2 (or +4) and the losing team −2 (or −4). **Deal in two steps**: 4 cards each first; bidding and trump happen on those, then the rest are dealt. **Bidding** 16–29, a pass is final. The winner picks the **trump suit in secret** — or the **🃏 Joker** (no trump: the highest card of the suit led wins). Everyone can see *who* chose it
  (gold ring + TRUMP tag on their picture) but not the suit.
- **Hidden trump**: until it is revealed, trump has no effect – the highest card of the suit led wins.
  A player who **cannot follow suit** gets an **"Ask for trump"** button. Asking reveals the suit to everybody,
  and the asker **must play a trump card if they hold one**. From then on trump counts as normal.
- **Play**: must follow suit if you can.
- **Hint to your partner**: **hold a card for half a second** and it is slammed down with a bang, a red outline and a "!" badge.
  Everyone sees it, your partner's phone buzzes – it's up to you two to agree what it means.
- **Scoring**: bidding team reaches its bid → **+1**, otherwise **−1**. First team to **+6** wins (or the other team if one hits −6).
- 30 s per action. If time runs out, or a player's phone disconnects, a bot plays for them until they are back
  (the auto-player never asks for trump or slams for a human).
- Leaving mid-game hands your seat to a bot.

Tweak the rules in `src/rules.js` (ranks, points, bid range, match target) and `src/game.js` (timers, bots).

## Voice lines for chat

Tapping a chat phrase plays a voice for everyone at the table (Menu → *Voice & sounds* turns it off).
Out of the box it uses the phone's built-in text-to-speech (an Odia voice if installed, otherwise Hindi / Indian English).
For real Odia, record your friends saying the lines and put the files in `public/audio/` – see `public/audio/README.txt`.

## Deploy to Cloudflare (free plan is enough)

```bash
npm install
npx wrangler login      # opens a browser, log in to your free Cloudflare account
npx wrangler deploy
```

You get a URL like `https://room39.<your-name>.workers.dev`. Open it on several phones:
one taps **Create Room** and shares the code (or the ⤴ invite link), the others tap **Join Room**.

Durable Objects on the free plan must be SQLite-backed – `wrangler.toml` already uses `new_sqlite_classes`.
A custom domain can be added later under *Workers & Pages → room39 → Settings → Domains*.

## Run locally

```bash
npm run dev          # http://localhost:8787  (open on a second browser tab / your phone on the same Wi-Fi)
npm test             # rules + bot engine tests (no server needed)
BASE=http://127.0.0.1:8787 node test/e2e.mjs   # simulated phones against the running dev server
```

## Layout

```
public/            the game UI (index.html, styles.css, app.js) + public/img/ avatars
src/index.js       Worker: /api/create, /api/room, /ws, static assets
src/room.js        Durable Object: sockets, persistence, timers (alarms)
src/game.js        game engine + bots (pure functions, unit-tested)
src/rules.js       card rules and scoring
test/              unit tests + end-to-end test
```

## Avatars

`public/img/<id>.jpg|svg`. Pelu, Benga, Bisi, Bhagia and Kau are cut out of your design (sharpened).
Hesibo, Spidy, Bibhabh and the redrawn Kalu, Mota, Chian Butti and Chaman are SVG cartoons.
To use your own art, drop a 192×192 image with the same file name in `public/img/` (and change `ext` for that
character in the `CHARS` list at the top of `public/app.js`).
Adding a character = add it to `CHARS` in `app.js` and `CHARACTERS` in `src/game.js`.

## Ideas for next time

K+Q "pair" bonus, spectators, private rooms with passwords.
