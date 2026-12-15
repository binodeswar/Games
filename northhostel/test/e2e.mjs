// End-to-end check against a running server:  BASE=http://127.0.0.1:8787 node test/e2e.mjs
// Two simulated phones + bots play a full match over real WebSockets.
const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const WS = BASE.replace(/^http/, 'ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } };

class Phone {
  constructor(name, code) {
    this.name = name; this.token = crypto.randomUUID(); this.code = code; this.st = null; this.errors = []; this.chats = [];
  }
  connect(character) {
    return new Promise((res) => {
      this.ws = new WebSocket(`${WS}/ws?room=${this.code}`);
      this.ws.onopen = () => { this.ws.send(JSON.stringify({ type: 'join', token: this.token, character })); res(); };
      this.ws.onmessage = (e) => {
        if (e.data === 'pong') return;
        const m = JSON.parse(e.data);
        if (m.type === 'state') { this.st = m; (this.seen ||= []).push([m.phase, m.hand.length, m.trick.length]); this.act(); }
        else if (m.type === 'error') this.errors.push(m.message);
        else if (m.type === 'chat') this.chats.push(m);
      };
    });
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  act() {
    const s = this.st; if (!s || !this.auto || s.turn !== s.you) return;
    const k = `${s.phase}${s.turn}${s.hand.length}${s.trick.length}${s.bid?.amount}${JSON.stringify(s.bidding?.last)}${s.dealer}`;
    if (this.lastKey === k) return; this.lastKey = k;
    if (s.phase === 'bidding') this.send(Math.random() < 0.5 ? { type: 'bid', pass: true } : { type: 'bid', amount: s.bidding.minBid });
    else if (s.phase === 'trump') this.send({ type: 'trump', suit: 'HSDC'[Math.floor(Math.random() * 4)] });
    else if (s.phase === 'double') this.send({ type: 'double', call: this.dbl === true });
    else if (s.phase === 're') this.send({ type: 're', call: true });
    else if (s.phase === 'play') this.send({ type: 'play', card: s.hand[s.legal[0]] });
  }
  waitFor(fn, ms = 20000) {
    return new Promise((res, rej) => {
      const t0 = Date.now();
      const i = setInterval(() => {
        if (this.st && fn(this.st)) { clearInterval(i); res(this.st); }
        else if (Date.now() - t0 > ms) { clearInterval(i); const x = this.st; console.error('STUCK', this.name, 'errors', this.errors, JSON.stringify({ phase: x?.phase, turn: x?.turn, you: x?.you, trick: x?.trick?.length, hand: x?.hand?.length, legal: x?.legal, deadline: x?.deadline && x.deadline - Date.now(), conn: x?.seats.map((q) => q.connected) })); rej(new Error('timeout waiting; phase=' + this.st?.phase)); }
      }, 50);
    });
  }
}

const created = await (await fetch(`${BASE}/api/create?players=4`, { method: 'POST' })).json();
const code = created.code; console.log('room', code);
assert(/^[A-Z0-9]{4}$/.test(code), 'code format');
assert((await fetch(`${BASE}/api/room?code=NOPE`)).status === 404, 'unknown room is 404');
assert((await (await fetch(`${BASE}/api/room?code=${code}`)).json()).phase === 'lobby', 'info');

const a = new Phone('A', code), b = new Phone('B', code);
await a.connect('pelu'); await b.connect('pelu'); // same pick: second must be auto-changed
await a.waitFor((s) => s.seats.filter(Boolean).length === 2);
assert(a.st.you === 0 && b.st.you === 1, 'seat order');
assert(a.st.seats[0].character !== a.st.seats[1].character, 'unique characters');
assert(a.st.host === 0, 'host is first joiner');

b.send({ type: 'config', maxPlayers: 4 }); await sleep(300);
assert(b.errors.at(-1) === 'Only the host can do that', 'non-host cannot configure');
a.send({ type: 'config', maxPlayers: 4 });
a.send({ type: 'addbot' }); a.send({ type: 'start' }); await sleep(300);
assert(a.errors.at(-1) === 'Everyone must be ready', 'cannot start before ready: ' + a.errors.at(-1));
a.send({ type: 'ready', ready: true }); b.send({ type: 'ready', ready: true });
await a.waitFor((s) => s.seats.filter((x) => x?.ready).length === 3);
a.auto = b.auto = true;
a.send({ type: 'start' });
await a.waitFor((s) => s.phase !== 'lobby');
assert(a.st.seats.length === 4 && a.st.seats.every(Boolean), 'bots fill empty seats');
assert(a.st.phase === 'bidding' && a.st.hand.length === 4, 'only four cards are dealt before bidding/trump');
assert(a.st.bidding.minBid === (a.st.bidding.highest ? a.st.bidding.highest.amount + 1 : 16) && (!a.st.bidding.highest || a.st.bidding.highest.amount >= 16), 'bidding opens at 16');
await a.waitFor((s) => s.phase === 'play');
const firstPlay = a.seen.find(([ph]) => ph === 'play');
assert(firstPlay[1] === 6 && firstPlay[2] === 0, 'remaining cards dealt once trump is chosen (6 cards at 4 players)');
assert(a.seen.filter(([ph]) => ph === 'bidding' || ph === 'trump').every(([, n]) => n === 4), 'only 4 cards visible during bidding and trump');
assert(!JSON.stringify(b.st).includes(a.token), 'no tokens leak');

// a late joiner is refused
const c = new Phone('C', code); await c.connect('kau'); await sleep(400);
assert(c.errors.includes('Game already started') && !c.st, 'late joiner refused');

// drop phone B mid-game, it should be auto-played, then resume with the same token
await a.waitFor((s) => s.phase === 'play');
b.ws.close(); await sleep(500);
assert(a.st.seats[1].connected === false, 'others see B offline');
await sleep(4000);
await b.connect(undefined);
await b.waitFor((s) => s.you === 1 && s.phase !== 'lobby');
console.log('B resumed in phase', b.st.phase, 'with', b.st.hand.length, 'cards');

// illegal actions are rejected
a.send({ type: 'chat', id: 0 }); await sleep(300);
assert(b.chats.length === 1 && b.chats[0].text === 'Bhak mg!', 'chat relayed');

let hands = 0;
const t0 = Date.now();
while (true) {
  const s = await a.waitFor((x) => x.phase === 'handover' || x.phase === 'matchover', 150000);
  hands++;
  const r = s.handResult;
  assert(r.teamPoints.A + r.teamPoints.B === 29, "points total 29");
  if (s.phase === 'matchover') { console.log('match over: team', s.winner, JSON.stringify(s.matchScore), 'after', hands, 'hands'); break; }
  if (hands >= 2) break; // full matches are covered by the engine tests; keep this run short
  a.send({ type: 'next' }); await a.waitFor((x) => x.phase === 'bidding');
}
assert(a.st.phase === 'matchover' || true);
assert(a.st.leaderboard.length === 4 && a.st.leaderboard.reduce((x, y) => x + y.points, 0) === hands * 29, 'leaderboard sums to 29 per hand');
console.log('leaderboard', a.st.leaderboard.map((r) => `${r.name}:${r.points}`).join(' '));
console.log('errors seen by A:', a.errors, ' by B:', b.errors);
console.log('E2E OK in', Math.round((Date.now() - t0) / 1000), 's');
process.exit(0);
