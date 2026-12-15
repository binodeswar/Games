// Game engine: pure functions that mutate a plain-JSON game object `g`.
// The Durable Object (room.js) stores `g`, feeds it player actions and clock
// ticks, and broadcasts views of it. Nothing here touches Cloudflare APIs.

import {
  SUITS, JOKER, POINTS, MIN_BID, MAX_BID, FIRST_DEAL, TOTAL_POINTS, createDeck, shuffle, sortHand, teamOf,
  legalIndexes, trickWinner, trickPoints, cardPower, rankValue, scoreHand, matchWinner, LAST_TRICK_BONUS,
} from './rules.js';

export const TURN_MS = 30000;        // time a human gets per action
export const AWAY_MS = 3000;         // disconnected humans are auto-played after this
export const TRICK_PAUSE_MS = 2000;  // how long a finished trick stays on the table
export const IDLE_CLEANUP_MS = 3 * 60 * 60 * 1000;

export const CHARACTERS = [
  { id: 'pelu', name: 'Pelu' },
  { id: 'benga', name: 'Benga' },
  { id: 'mota', name: 'Mota' },
  { id: 'chian', name: 'Chian Butti' },
  { id: 'kalu', name: 'Kalu' },
  { id: 'bisi', name: 'Bisi' },
  { id: 'bhagia', name: 'Bhagia' },
  { id: 'kau', name: 'Kau' },
  { id: 'chaman', name: 'Chaman' },
  { id: 'hesibo', name: 'Hesibo' },
  { id: 'spidy', name: 'Spidy' },
  { id: 'bibhabh', name: 'Bibhabh' },
];

export const CHAT_PHRASES = [
  'Bhak mg!', 'Wah legend!', 'Jaldi khel!', 'Kya chaal hai!', 'Oye hoye!',
  'Ek aur round?', 'Sher jab do kadam peeche jata hai…', 'GG!', 'Are baba!', 'Bhala khela!',
];

const charById = (id) => CHARACTERS.find((c) => c.id === id);

export function newGame(code, now, maxPlayers = 6) {
  return {
    code,
    created: now,
    active: now,
    maxPlayers: maxPlayers === 4 ? 4 : 6,
    phase: 'lobby', // lobby | bidding | trump | double | re | play | handover | matchover
    seats: Array(6).fill(null),
    dealer: -1,
    hands: [],
    rest: [],        // cards not dealt yet (server-only): handed out after trump is chosen
    bidding: null,
    bid: null,       // { seat, amount }
    stakes: { mult: 1, doubledBy: null, reBy: null }, // x1 normal, x2 Double, x4 Re-Double
    dblQueue: [],    // opponents still to be asked about Double
    trump: null,
    trumpRevealed: false, // trump stays secret until a player who cannot follow suit asks for it
    revealedBy: null,
    mustTrump: null,      // seat that just asked and must cut with trump if it can
    trick: [],
    trickWinner: null,
    resolveAt: null,
    lastTrick: null,
    taken: [],       // points collected per seat this hand
    teamPoints: { A: 0, B: 0 },
    turn: null,
    turnStart: 0,
    botDelay: 1000,
    matchScore: { A: 0, B: 0 },
    handResult: null,
    winner: null,
    leaderboard: {}, // characterId -> points collected over the whole room session
  };
}

/* ------------------------------ lobby ---------------------------------- */

export const humanSeats = (g) => g.seats.map((s, i) => (s && !s.bot ? i : -1)).filter((i) => i >= 0);
export const seatOfToken = (g, token) => (token ? g.seats.findIndex((s) => s && !s.bot && s.token === token) : -1);

export function hostSeat(g) {
  const h = humanSeats(g);
  return h.length ? h[0] : -1;
}

function freeCharacter(g, wanted) {
  const used = new Set(g.seats.filter(Boolean).map((s) => s.character));
  if (wanted && charById(wanted) && !used.has(wanted)) return wanted;
  const free = CHARACTERS.filter((c) => !used.has(c.id));
  return (free[0] || CHARACTERS[0]).id;
}

export function joinPlayer(g, token, character) {
  const existing = seatOfToken(g, token);
  if (existing >= 0) return { seat: existing };
  if (g.phase !== 'lobby') return { error: 'Game already started' };
  const seat = g.seats.findIndex((s, i) => i < g.maxPlayers && !s);
  if (seat < 0) return { error: 'Room is full' };
  const ch = freeCharacter(g, character);
  g.seats[seat] = { token, bot: false, character: ch, name: charById(ch).name, ready: false };
  return { seat };
}

export function addBot(g) {
  if (g.phase !== 'lobby') return 'Game already started';
  const seat = g.seats.findIndex((s, i) => i < g.maxPlayers && !s);
  if (seat < 0) return 'Room is full';
  const ch = freeCharacter(g, null);
  g.seats[seat] = { token: null, bot: true, character: ch, name: charById(ch).name, ready: true };
  return null;
}

export function removeSeat(g, seat) {
  if (g.phase === 'lobby') {
    g.seats[seat] = null;
  } else if (g.seats[seat] && !g.seats[seat].bot) {
    // Leaving mid-game: a bot takes over the seat for good.
    Object.assign(g.seats[seat], { bot: true, token: null, ready: true });
  }
}

export function moveSeat(g, from, to) {
  if (g.phase !== 'lobby') return 'Game already started';
  if (!Number.isInteger(to) || to < 0 || to >= g.maxPlayers) return 'Bad seat';
  if (g.seats[to]) return 'Seat taken';
  g.seats[to] = g.seats[from];
  g.seats[from] = null;
  return null;
}

export function setMaxPlayers(g, n) {
  if (g.phase !== 'lobby') return 'Game already started';
  if (n !== 4 && n !== 6) return 'Pick 4 or 6 players';
  const people = g.seats.filter(Boolean);
  if (people.length > n) return 'Too many players for that size';
  g.maxPlayers = n;
  g.seats = [...people, ...Array(6 - people.length).fill(null)];
  return null;
}

export function setReady(g, seat, ready) {
  if (g.phase === 'lobby' && g.seats[seat]) g.seats[seat].ready = !!ready;
}

export function canStart(g, connected) {
  const humans = humanSeats(g);
  if (!humans.length) return 'No players';
  if (g.phase !== 'lobby') return 'Already started';
  if (humans.some((i) => !g.seats[i].ready)) return 'Everyone must be ready';
  if (humans.some((i) => !connected(i))) return 'Someone is disconnected';
  return null;
}

export function startMatch(g, now) {
  // Fill remaining seats with bots, then deal.
  for (let i = 0; i < g.maxPlayers; i++) {
    if (!g.seats[i]) addBot(g);
  }
  g.seats = g.seats.slice(0, g.maxPlayers);
  g.matchScore = { A: 0, B: 0 };
  g.winner = null;
  g.dealer = g.maxPlayers - 2; // dealHand advances it, so seat 0 bids first
  dealHand(g, now);
}

/* ------------------------------ dealing -------------------------------- */

export function dealHand(g, now, rnd = Math.random) {
  const n = g.maxPlayers;
  const per = 24 / n;
  g.dealer = (g.dealer + 1) % n;
  const deck = shuffle(createDeck(), rnd);
  // Two-stage deal: everyone gets their first 4 cards now (bidding + trump happen on these);
  // the remaining cards stay in g.rest, hidden, until the trump suit has been chosen.
  const first = Math.min(FIRST_DEAL, per);
  const cut = (i) => deck.slice(i * per, (i + 1) * per);
  g.hands = Array.from({ length: n }, (_, i) => sortHand(cut(i).slice(0, first)));
  g.rest = Array.from({ length: n }, (_, i) => cut(i).slice(first));
  g.phase = 'bidding';
  g.bidding = {
    highest: null,
    passed: Array(n).fill(false),
    last: Array(n).fill(null), // last action per seat: 'pass' | number
  };
  g.bid = null;
  g.stakes = { mult: 1, doubledBy: null, reBy: null };
  g.dblQueue = [];
  g.trump = null;
  g.trumpRevealed = false;
  g.revealedBy = null;
  g.mustTrump = null;
  g.trick = [];
  g.trickWinner = null;
  g.resolveAt = null;
  g.lastTrick = null;
  g.taken = Array(n).fill(0);
  g.teamPoints = { A: 0, B: 0 };
  g.handResult = null;
  setTurn(g, (g.dealer + 1) % n, now, rnd);
}

function setTurn(g, seat, now, rnd = Math.random) {
  g.turn = seat;
  g.turnStart = now;
  g.botDelay = 900 + Math.floor(rnd() * 800);
}

const nextSeat = (g, s) => (s + 1) % g.maxPlayers;

/* ------------------------------ bidding -------------------------------- */

export function minBidFor(g) {
  return g.bidding && g.bidding.highest ? g.bidding.highest.amount + 1 : MIN_BID;
}

export function applyBid(g, seat, action, now) {
  if (g.phase !== 'bidding') return 'Not bidding now';
  if (g.turn !== seat) return 'Not your turn';
  const b = g.bidding;
  if (action === 'pass') {
    b.passed[seat] = true;
    b.last[seat] = 'pass';
  } else {
    const amount = Number(action);
    if (!Number.isInteger(amount) || amount < minBidFor(g) || amount > MAX_BID) {
      return `Bid must be ${minBidFor(g)}–${MAX_BID}`;
    }
    b.highest = { seat, amount };
    b.last[seat] = amount;
  }
  advanceBidding(g, seat, now);
  return null;
}

function advanceBidding(g, from, now) {
  const b = g.bidding;
  const active = b.passed.map((p, i) => (p ? -1 : i)).filter((i) => i >= 0);
  if (b.highest && b.highest.amount >= MAX_BID) return finishBidding(g, now);
  if (active.length === 1) {
    // Everyone else passed. If nobody bid, the last one standing is stuck with the minimum.
    if (!b.highest) b.highest = { seat: active[0], amount: MIN_BID };
    return finishBidding(g, now);
  }
  let s = nextSeat(g, from);
  while (b.passed[s]) s = nextSeat(g, s);
  setTurn(g, s, now);
}

function finishBidding(g, now) {
  g.bid = { ...g.bidding.highest };
  g.phase = 'trump';
  setTurn(g, g.bid.seat, now);
}

/* ------------------------------- trump --------------------------------- */

export function applyTrump(g, seat, suit, now) {
  if (g.phase !== 'trump') return 'Not choosing trump now';
  if (g.turn !== seat) return 'Only the bidder picks trump';
  if (!SUITS.includes(suit) && suit !== JOKER) return 'Pick a suit or the Joker';
  g.trump = suit;
  // Next: the opponents look at their first four cards and may call Double, one after another.
  const bidTeam = teamOf(g.bid.seat);
  g.dblQueue = [];
  for (let s = nextSeat(g, g.bid.seat); g.dblQueue.length < g.maxPlayers / 2; s = nextSeat(g, s)) {
    if (teamOf(s) !== bidTeam) g.dblQueue.push(s);
  }
  g.phase = 'double';
  setTurn(g, g.dblQueue[0], now);
  return null;
}

/* ---------------------------- double / re-double ----------------------- */

// An opponent of the trump-chooser calls Double (x2) or declines. Optional, once per hand.
export function applyDouble(g, seat, call, now) {
  if (g.phase !== 'double') return 'Doubling is not open now';
  if (g.turn !== seat || g.dblQueue[0] !== seat) return 'Not your turn';
  if (call) {
    g.stakes = { mult: 2, doubledBy: seat, reBy: null };
    g.dblQueue = [];
    g.phase = 're';
    setTurn(g, g.bid.seat, now); // the trump-chooser may answer with Re
    return null;
  }
  g.dblQueue.shift();
  if (g.dblQueue.length) setTurn(g, g.dblQueue[0], now);
  else startPlay(g, now);
  return null;
}

// The trump-chooser answers a Double with Re (x4), or accepts the x2 stakes.
export function applyRe(g, seat, call, now) {
  if (g.phase !== 're' || g.stakes.mult !== 2) return 'There is no Double to answer';
  if (g.turn !== seat || g.bid.seat !== seat) return 'Only the trump-chooser can answer a Double';
  if (call) g.stakes = { ...g.stakes, mult: 4, reBy: seat };
  startPlay(g, now);
  return null;
}

// Only now (after trump, Double and Re are settled) are the remaining cards dealt.
function startPlay(g, now) {
  g.hands = g.hands.map((h, i) => sortHand(h.concat(g.rest[i] || [])));
  g.rest = g.hands.map(() => []);
  g.dblQueue = [];
  g.phase = 'play';
  setTurn(g, nextSeat(g, g.dealer), now);
}

/* -------------------------------- play --------------------------------- */

// Trump only counts once it has been revealed.
export const activeTrump = (g) => (g.trumpRevealed ? g.trump : null);
// What this seat is allowed to know: the bidder always knows, everyone else after the reveal.
export const knownTrump = (g, seat) => (g.trumpRevealed || (g.bid && g.bid.seat === seat) ? g.trump : null);

export function legalFor(g, seat) {
  const hand = g.hands[seat];
  const base = legalIndexes(hand, g.trick);
  if (g.mustTrump === seat) {
    const cut = base.filter((i) => hand[i].suit === g.trump);
    if (cut.length) return cut;
  }
  return base;
}

// A player who cannot follow the suit led may ask for the trump suit to be revealed.
export function canAskTrump(g, seat) {
  if (g.phase !== 'play' || g.turn !== seat || g.trumpRevealed || !g.trick.length) return false;
  const led = g.trick[0].card.suit;
  return !g.hands[seat].some((c) => c.suit === led);
}

export function applyReveal(g, seat, now) {
  if (!canAskTrump(g, seat)) return 'You can only ask for trump when you cannot follow suit';
  g.trumpRevealed = true;
  g.revealedBy = seat;
  g.mustTrump = seat;
  setTurn(g, seat, now); // same player, fresh timer
  return null;
}

export function applyPlay(g, seat, card, now, signal = false) {
  if (g.phase !== 'play') return 'Not playing now';
  if (g.turn !== seat || g.trick.length >= g.maxPlayers) return 'Not your turn';
  const hand = g.hands[seat];
  const idx = hand.findIndex((c) => card && c.suit === card.suit && c.rank === card.rank);
  if (idx < 0) return 'You do not hold that card';
  if (!legalFor(g, seat).includes(idx)) {
    return g.mustTrump === seat ? 'You asked for trump, so you must play it' : 'You must follow suit';
  }
  const [played] = hand.splice(idx, 1);
  if (g.mustTrump === seat) g.mustTrump = null;
  // `signal` = the card was slammed down on purpose (long-press): a visible hint to your partner.
  g.trick.push({ seat, card: played, signal: signal === true });
  if (g.trick.length === g.maxPlayers) {
    g.turn = null;
    g.trickWinner = trickWinner(g.trick, activeTrump(g)).seat;
    g.resolveAt = now + TRICK_PAUSE_MS;
  } else {
    setTurn(g, nextSeat(g, seat), now);
  }
  return null;
}

export function collectTrick(g, now) {
  const win = trickWinner(g.trick, activeTrump(g));
  let pts = trickPoints(g.trick);
  const lastTrick = g.hands.every((h) => h.length === 0);
  if (lastTrick) pts += LAST_TRICK_BONUS; // the 29th point
  g.taken[win.seat] += pts;
  g.teamPoints[teamOf(win.seat)] += pts;
  g.lastTrick = { cards: g.trick, winner: win.seat, points: pts };
  g.trick = [];
  g.trickWinner = null;
  g.resolveAt = null;
  if (lastTrick) return finishHand(g);
  setTurn(g, win.seat, now);
}

function finishHand(g) {
  g.trumpRevealed = true; // everyone sees it in the result
  g.mustTrump = null;
  const res = scoreHand({ bidderSeat: g.bid.seat, bid: g.bid.amount, teamPoints: g.teamPoints, mult: (g.stakes && g.stakes.mult) || 1 });
  g.matchScore.A += res.delta.A;
  g.matchScore.B += res.delta.B;
  g.seats.forEach((s, i) => {
    if (s) g.leaderboard[s.character] = (g.leaderboard[s.character] || 0) + g.taken[i];
  });
  g.handResult = {
    ...res,
    bidder: g.bid.seat,
    bid: g.bid.amount,
    trump: g.trump,
    stakes: { ...(g.stakes || { mult: 1, doubledBy: null, reBy: null }) },
    teamPoints: { ...g.teamPoints },
    matchScore: { ...g.matchScore },
  };
  g.turn = null;
  g.winner = matchWinner(g.matchScore);
  g.phase = g.winner ? 'matchover' : 'handover';
}

export function nextHand(g, now) {
  if (g.phase === 'handover') return dealHand(g, now), null;
  if (g.phase === 'matchover') {
    g.matchScore = { A: 0, B: 0 };
    g.winner = null;
    return dealHand(g, now), null;
  }
  return 'Nothing to continue';
}

/* ------------------------------- clock --------------------------------- */

// When should the next automatic thing happen? (ms epoch, or null)
export function dueAt(g, connected) {
  if (g.phase === 'play' && g.resolveAt) return g.resolveAt;
  if (g.turn === null || g.turn === undefined) return null;
  const s = g.seats[g.turn];
  if (!s) return null;
  if (s.bot) return g.turnStart + g.botDelay;
  return g.turnStart + (connected(g.turn) ? TURN_MS : AWAY_MS);
}

// Run whatever is due. Returns true if state changed.
export function tick(g, now, connected) {
  const due = dueAt(g, connected);
  if (due === null || now < due) return false;
  if (g.phase === 'play' && g.resolveAt) {
    collectTrick(g, now);
    return true;
  }
  botAct(g, g.turn, now);
  return true;
}

/* -------------------------------- bots --------------------------------- */

function suitStats(hand) {
  const out = {};
  for (const s of SUITS) out[s] = { n: 0, pts: 0, hasJ: false };
  for (const c of hand) {
    out[c.suit].n++;
    out[c.suit].pts += POINTS[c.rank];
    if (c.rank === 'J') out[c.suit].hasJ = true;
  }
  return out;
}

function bestSuit(hand) {
  const st = suitStats(hand);
  let best = null;
  for (const s of SUITS) {
    const score = st[s].pts + st[s].n * 1.5 + (st[s].hasJ ? 2 : 0);
    if (!best || score > best.score) best = { suit: s, score };
  }
  return best;
}

// Joker (no trump) suits a hand of scattered top cards with no long, strong suit.
function botTrumpChoice(hand) {
  const best = bestSuit(hand);
  const st = suitStats(hand);
  const tops = hand.filter((c) => c.rank === 'J' || c.rank === '9' || c.rank === 'A').length;
  const longest = Math.max(...SUITS.map((x) => st[x].n));
  if (tops >= 3 && longest <= 2 && best.score < 8) return JOKER;
  return best.suit;
}

// Also used to auto-play humans whose timer ran out or who are away.
export function botAct(g, seat, now) {
  const hand = g.hands[seat];
  if (g.phase === 'bidding') {
    const { score } = bestSuit(hand);
    const cap = Math.max(MIN_BID, Math.min(21, Math.round(11 + score)));
    const want = minBidFor(g);
    const ok = score >= 5 && want <= cap;
    return applyBid(g, seat, ok ? want : 'pass', now);
  }
  if (g.phase === 'trump') {
    return applyTrump(g, seat, botTrumpChoice(hand), now);
  }
  if (g.phase === 'double') {
    // Never double on behalf of a human who timed out; only real bots decide for themselves.
    const bot = g.seats[seat].bot;
    const strong = hand.reduce((a, c) => a + POINTS[c.rank], 0);
    return applyDouble(g, seat, bot && (strong >= 7 || (strong >= 6 && g.bid.amount >= 18)), now);
  }
  if (g.phase === 're') {
    const bot = g.seats[seat].bot;
    const st = suitStats(hand)[g.trump];
    const tops = hand.filter((c) => c.rank === 'J' || c.rank === '9').length;
    const strong = st ? st.n >= 3 && (st.hasJ || st.pts >= 4) : tops >= 3; // Joker: needs top cards everywhere
    return applyRe(g, seat, bot && strong, now);
  }
  if (g.phase === 'play') {
    // Real players are never made to reveal trump by the auto-player; bots decide for themselves.
    const human = !g.seats[seat].bot;
    if (!human && canAskTrump(g, seat) && botWantsReveal(g, seat)) return applyReveal(g, seat, now);
    return applyPlay(g, seat, hand[pickCard(g, seat)], now);
  }
  return 'Nothing to do';
}

function botWantsReveal(g, seat) {
  const hand = g.hands[seat];
  const cur = trickWinner(g.trick, null);
  if (teamOf(cur.seat) === teamOf(seat)) return false; // partner is already winning
  const known = knownTrump(g, seat);
  if (known) return hand.some((c) => c.suit === known); // bidder: only ask if able to cut
  return trickPoints(g.trick) > 0 || Math.random() < 0.4; // gamble that a cut will help
}

// Points my team still needs this hand (bidders: reach the bid; defenders: set the bid).
function pointsNeeded(g, seat) {
  const mine = teamOf(seat);
  const have = g.teamPoints[mine];
  if (!g.bid) return Infinity;
  return teamOf(g.bid.seat) === mine ? g.bid.amount - have : TOTAL_POINTS - g.bid.amount + 1 - have;
}

function pickCard(g, seat) {
  const hand = g.hands[seat];
  const legal = legalFor(g, seat);
  if (legal.length === 1) return legal[0];
  const trump = knownTrump(g, seat); // what I know (bidder knows early)
  const live = activeTrump(g);       // what actually counts right now
  const pts = (i) => POINTS[hand[i].rank];
  const isTrump = (i) => !!trump && hand[i].suit === trump;
  const byPtsAsc = (a, b) => pts(a) - pts(b) || rankValue(hand[a].rank) - rankValue(hand[b].rank);
  // Cheapest throw-away: low points first, and keep trump cards back whenever possible.
  const byDiscard = (a, b) => (isTrump(a) - isTrump(b)) || byPtsAsc(a, b);

  if (!g.trick.length) {
    // Leading: cash a Jack if holding one, otherwise lead low from a non-trump suit.
    const jack = legal.find((i) => hand[i].rank === 'J');
    if (jack !== undefined && hand[jack].suit !== trump) return jack;
    const nonTrump = legal.filter((i) => hand[i].suit !== trump);
    const pool = nonTrump.length ? nonTrump : legal;
    return pool.slice().sort(byPtsAsc)[0];
  }

  const led = g.trick[0].card.suit;
  const power = (c) => cardPower(c, live, led);
  const cur = trickWinner(g.trick, live);
  const curPower = power(cur.card);
  const partnerWinning = teamOf(cur.seat) === teamOf(seat);
  const lastToPlay = g.trick.length === g.maxPlayers - 1;

  if (partnerWinning) {
    // Never overtake my own partner: only cards that do not beat him are candidates.
    // (If every legal card beats him, I am forced, so use the weakest of them.)
    const under = legal.filter((i) => power(hand[i]) < curPower);
    if (!under.length) return legal.slice().sort((a, b) => power(hand[a]) - power(hand[b]))[0];
    // Feed him points only if his win is safe; otherwise throw the cheapest card.
    const safe = lastToPlay || (cur.card.rank === 'J' && (!live || cur.card.suit === live));
    const pool = under.filter((i) => !isTrump(i));
    const cands = pool.length ? pool : under; // do not burn trump on a trick we already own
    const sorted = cands.slice().sort(byPtsAsc);
    return safe ? sorted[sorted.length - 1] : sorted[0];
  }

  const beats = legal
    .filter((i) => power(hand[i]) > curPower)
    .sort((a, b) => power(hand[a]) - power(hand[b]));
  if (!beats.length) return legal.slice().sort(byDiscard)[0];

  // Winning with a card of the led suit costs nothing special: do it, as cheaply as possible.
  const noTrumpNeeded = beats.filter((i) => !live || hand[i].suit !== live);
  if (noTrumpNeeded.length) return noTrumpNeeded[0];

  // The only way to win is with a trump. Is the trick worth a trump?
  const lastTrick = hand.length === 1;
  const trickPts = trickPoints(g.trick) + (lastTrick ? LAST_TRICK_BONUS : 0);
  const need = pointsNeeded(g, seat);
  const remaining = TOTAL_POINTS - g.teamPoints.A - g.teamPoints.B;
  const tight = need > 0 && remaining - need <= 3; // we can hardly afford to lose any more points
  const overTrump = cur.card.suit === live;        // an opponent already holds the trick with a trump
  let worth;
  if (need <= 0) worth = false; // our target is already secured: save the trumps
  else if (overTrump) worth = trickPts >= 3 || (lastToPlay && trickPts >= 2) || (tight && trickPts >= 1);
  else worth = trickPts >= 2 || (lastToPlay && trickPts >= 1) || (tight && trickPts >= 1);
  if (worth) return beats[0]; // lowest trump that actually wins
  return legal.slice().sort(byDiscard)[0];
}

/* -------------------------------- views -------------------------------- */

// Everything a client needs, with other players' hands hidden.
export function viewFor(g, seat, connected, now) {
  const you = seat;
  const myHand = you >= 0 && g.hands[you] ? g.hands[you] : [];
  const myTurn = you >= 0 && g.turn === you;
  const s = g.seats[g.turn ?? -1];
  return {
    type: 'state',
    now,
    code: g.code,
    phase: g.phase,
    you,
    host: hostSeat(g),
    maxPlayers: g.maxPlayers,
    seats: g.seats.slice(0, g.maxPlayers).map((p, i) =>
      p
        ? {
            seat: i,
            team: teamOf(i),
            name: p.name,
            character: p.character,
            ready: !!p.ready,
            bot: !!p.bot,
            connected: p.bot ? true : connected(i),
            cards: g.hands[i] ? g.hands[i].length : 0,
            taken: g.taken[i] || 0,
          }
        : null
    ),
    hand: myHand,
    legal: g.phase === 'play' && myTurn ? legalFor(g, you) : [],
    canAsk: you >= 0 && canAskTrump(g, you),
    dealer: g.dealer,
    bidding: g.bidding
      ? { highest: g.bidding.highest, passed: g.bidding.passed, last: g.bidding.last, minBid: minBidFor(g), maxBid: MAX_BID }
      : null,
    bid: g.bid,
    stakes: g.stakes,
    // The suit is secret: only the bidder sees it until it has been revealed.
    trump: g.trump && (g.trumpRevealed || (g.bid && g.bid.seat === you)) ? g.trump : null,
    trumpRevealed: g.trumpRevealed,
    revealedBy: g.revealedBy,
    trick: g.trick,
    trickWinner: g.trickWinner,
    turn: g.turn,
    // Humans get a visible countdown; bots just think for a moment.
    deadline: g.turn !== null && s && !s.bot ? g.turnStart + TURN_MS : null,
    teamPoints: g.teamPoints,
    matchScore: g.matchScore,
    handResult: g.handResult,
    winner: g.winner,
    lastTrick: g.lastTrick,
    leaderboard: Object.entries(g.leaderboard)
      .map(([character, points]) => ({ character, name: charById(character)?.name || character, points }))
      .sort((a, b) => b.points - a.points),
  };
}
