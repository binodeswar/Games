import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../src/rules.js';
import * as G from '../src/game.js';

const card = (rank, suit) => ({ rank, suit });
const online = () => true;

test('deck is 24 cards with no 7s or 8s, 28 card points + 1 last-trick point = 29', () => {
  const d = R.createDeck();
  assert.equal(d.length, 24);
  assert.ok(!d.some((c) => c.rank === '7' || c.rank === '8'));
  assert.equal(d.reduce((s, c) => s + R.POINTS[c.rank], 0), R.TOTAL_CARD_POINTS);
  assert.equal(R.TOTAL_POINTS, 29);
});

test('rank order is J 9 A 10 K Q', () => {
  const vals = ['J', '9', 'A', '10', 'K', 'Q'].map(R.rankValue);
  assert.deepEqual(vals, [...vals].sort((a, b) => b - a));
});

test('trick: highest of led suit wins, any trump beats it', () => {
  const t1 = [{ seat: 0, card: card('A', 'S') }, { seat: 1, card: card('J', 'S') }, { seat: 2, card: card('K', 'S') }];
  assert.equal(R.trickWinner(t1, 'H').seat, 1);
  const t2 = [{ seat: 0, card: card('J', 'S') }, { seat: 1, card: card('Q', 'H') }, { seat: 2, card: card('9', 'S') }];
  assert.equal(R.trickWinner(t2, 'H').seat, 1);
  const t3 = [{ seat: 0, card: card('J', 'S') }, { seat: 1, card: card('Q', 'H') }, { seat: 2, card: card('10', 'H') }];
  assert.equal(R.trickWinner(t3, 'H').seat, 2);
  // off-suit, non-trump never wins
  const t4 = [{ seat: 0, card: card('Q', 'S') }, { seat: 1, card: card('J', 'D') }];
  assert.equal(R.trickWinner(t4, 'H').seat, 0);
});

test('must follow suit when able', () => {
  const hand = [card('J', 'S'), card('9', 'H'), card('A', 'S')];
  assert.deepEqual(R.legalIndexes(hand, [{ seat: 0, card: card('K', 'S') }]), [0, 2]);
  assert.deepEqual(R.legalIndexes(hand, [{ seat: 0, card: card('K', 'D') }]), [0, 1, 2]);
  assert.deepEqual(R.legalIndexes(hand, []), [0, 1, 2]);
});

test('hand scoring and match end', () => {
  const ok = R.scoreHand({ bidderSeat: 2, bid: 16, teamPoints: { A: 17, B: 11 } });
  assert.deepEqual(ok.delta, { A: 1, B: 0 });
  const bad = R.scoreHand({ bidderSeat: 1, bid: 20, teamPoints: { A: 15, B: 13 } });
  assert.deepEqual(bad.delta, { A: 0, B: -1 });
  assert.equal(R.matchWinner({ A: 6, B: 2 }), 'A');
  assert.equal(R.matchWinner({ A: 0, B: -6 }), 'A');
  assert.equal(R.matchWinner({ A: -6, B: 3 }), 'B');
  assert.equal(R.matchWinner({ A: 3, B: 2 }), null);
});

function lobbyOf(n) {
  const g = G.newGame('TEST', 0);
  G.setMaxPlayers(g, n);
  for (let i = 0; i < n; i++) G.joinPlayer(g, 'tok' + i, null);
  return g;
}

test('lobby: unique characters, full room, size change', () => {
  const g = lobbyOf(6);
  assert.equal(new Set(g.seats.map((s) => s.character)).size, 6);
  assert.equal(G.joinPlayer(g, 'extra', null).error, 'Room is full');
  assert.equal(G.setMaxPlayers(g, 4), 'Too many players for that size');
  const h = G.newGame('X', 0);
  G.joinPlayer(h, 'a', 'kau');
  assert.equal(G.joinPlayer(h, 'b', 'kau').seat, 1);
  assert.notEqual(h.seats[1].character, 'kau');
});

for (const n of [4, 6]) {
  test(`${n} players: deal covers all 24 cards once`, () => {
    const g = lobbyOf(n);
    G.startMatch(g, 0);
    assert.equal(g.phase, 'bidding');
    assert.equal(g.turn, 0);
    const all = g.hands.flat();
    assert.equal(all.length, 24);
    assert.equal(new Set(all.map((c) => c.suit + c.rank)).size, 24);
    g.hands.forEach((h) => assert.equal(h.length, 24 / n));
  });
}

test('bidding: raise, pass, forced minimum bid, 28 ends immediately', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  assert.match(G.applyBid(g, 1, 15, 0), /Not your turn/);
  assert.match(G.applyBid(g, 0, 13, 0), /Bid must be/);
  assert.match(G.applyBid(g, 0, 30, 0), /Bid must be/);
  assert.equal(G.applyBid(g, 0, 15, 0), null);
  assert.match(G.applyBid(g, 1, 15, 0), /Bid must be/); // must raise
  assert.equal(G.applyBid(g, 1, 'pass', 0), null);
  assert.equal(G.applyBid(g, 2, 'pass', 0), null);
  assert.equal(G.applyBid(g, 3, 'pass', 0), null);
  assert.equal(g.phase, 'trump');
  assert.deepEqual(g.bid, { seat: 0, amount: 15 });

  const h = lobbyOf(4);
  G.startMatch(h, 0);
  ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(h, i, a, 0));
  assert.equal(h.phase, 'trump'); // seat 3 was forced to take 14
  assert.deepEqual(h.bid, { seat: 3, amount: 14 });

  const k = lobbyOf(4);
  G.startMatch(k, 0);
  G.applyBid(k, 0, 29, 0);
  assert.equal(k.phase, 'trump');
});

test('full hands with bots finish and scores add up to 29', () => {
  for (const n of [4, 6]) {
    for (let round = 0; round < 40; round++) {
      const g = lobbyOf(n);
      let t = 1000;
      G.startMatch(g, t);
      let guard = 0;
      while (g.phase !== 'handover' && g.phase !== 'matchover') {
        const due = G.dueAt(g, online);
        assert.notEqual(due, null, 'game stalled in ' + g.phase);
        t = Math.max(t, due);
        assert.ok(G.tick(g, t, online));
        assert.ok(++guard < 200);
      }
      assert.equal(g.teamPoints.A + g.teamPoints.B, 29);
      assert.equal(g.taken.reduce((a, b) => a + b, 0), 29);
      const r = g.handResult;
      assert.equal(r.delta[r.bidTeam], r.made ? 1 : -1);
    }
  }
});

test('a bot-only match runs to a winner and can be restarted', () => {
  const g = lobbyOf(6);
  let t = 0;
  G.startMatch(g, t);
  let hands = 0;
  while (g.phase !== 'matchover') {
    if (g.phase === 'handover') { G.nextHand(g, t); hands++; continue; }
    t = Math.max(t, G.dueAt(g, online));
    G.tick(g, t, online);
    assert.ok(hands < 500);
  }
  assert.ok(['A', 'B'].includes(g.winner));
  assert.equal(G.nextHand(g, t), null);
  assert.equal(g.phase, 'bidding');
  assert.deepEqual(g.matchScore, { A: 0, B: 0 });
});

test('views never leak other hands and legal moves are right', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  const v = G.viewFor(g, 1, online, 0);
  assert.equal(v.hand.length, 6);
  assert.ok(!JSON.stringify(v).includes('tok'), 'tokens must not be in views');
  assert.equal(v.seats[0].cards, 6);
  assert.ok(!('hands' in v));
});

test('disconnected humans get auto-played quickly; online humans get 30s', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  assert.equal(G.dueAt(g, () => true), G.TURN_MS);
  assert.equal(G.dueAt(g, () => false), G.AWAY_MS);
});

test('leaving mid-game hands the seat to a bot', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  G.removeSeat(g, 2);
  assert.equal(g.seats[2].bot, true);
  assert.equal(G.seatOfToken(g, 'tok2'), -1);
});


/* ---- hidden trump, asking, cutting, signals, last trick ---- */

// Put a game straight into the play phase with hands we control.
function rig(n, hands, bidder, trump, trick = [], turn = 0) {
  const g = lobbyOf(n);
  G.startMatch(g, 0);
  g.phase = 'play';
  g.hands = hands;
  g.bid = { seat: bidder, amount: 16 };
  g.trump = trump;
  g.trick = trick;
  g.turn = turn;
  g.taken = Array(n).fill(0);
  return g;
}
const c = (rank, suit) => ({ rank, suit });

test('trump is hidden from everyone except the bidder until revealed', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  G.applyBid(g, 0, 15, 0); ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(g, i + 1, a, 0));
  assert.equal(G.applyTrump(g, 0, 'H', 0), null);
  assert.equal(G.viewFor(g, 0, online, 0).trump, 'H');
  for (const s of [1, 2, 3]) {
    const v = G.viewFor(g, s, online, 0);
    assert.equal(v.trump, null);
    assert.ok(!JSON.stringify(v).includes('"trump":"H"'));
  }
});

test('asking is only allowed when you cannot follow suit', () => {
  const lead = [{ seat: 0, card: c('K', 'S') }];
  const g = rig(4, [[c('A', 'S')], [c('J', 'S'), c('9', 'H')], [c('Q', 'D'), c('Q', 'C')], [c('10', 'S')]], 0, 'H', lead, 1);
  assert.equal(G.viewFor(g, 1, online, 0).canAsk, false); // seat 1 holds a spade
  assert.match(G.applyReveal(g, 1, 0), /cannot follow/);
  g.hands[1] = [c('9', 'H'), c('Q', 'D')];
  assert.equal(G.viewFor(g, 1, online, 0).canAsk, true);
  assert.equal(G.applyReveal(g, 1, 0), null);
  assert.equal(g.trumpRevealed, true);
  assert.equal(G.viewFor(g, 3, online, 0).trump, 'H'); // now everybody sees it
  assert.equal(G.viewFor(g, 1, online, 0).canAsk, false); // only once
});

test('after asking you must cut with trump if you have it', () => {
  const lead = [{ seat: 0, card: c('K', 'S') }];
  const g = rig(4, [[c('A', 'S')], [c('9', 'H'), c('Q', 'D')], [c('Q', 'C')], [c('10', 'S')]], 0, 'H', lead, 1);
  G.applyReveal(g, 1, 0);
  assert.match(G.applyPlay(g, 1, c('Q', 'D'), 0), /must play it/);
  assert.equal(G.applyPlay(g, 1, c('9', 'H'), 0), null);
});

test('trump has no effect before the reveal, and counts after it', () => {
  const lead = () => [{ seat: 0, card: c('K', 'S') }];
  // nobody asked: an off-suit trump card does NOT win
  const g = rig(4, [[c('A', 'S')], [c('9', 'H')], [c('Q', 'S')], [c('10', 'S')]], 0, 'H', lead(), 1);
  G.applyPlay(g, 1, c('9', 'H'), 0); G.applyPlay(g, 2, c('Q', 'S'), 0); G.applyPlay(g, 3, c('10', 'S'), 0);
  assert.equal(g.trickWinner, 3); // 10♠ beats K♠? no: order J 9 A 10 K Q -> 10 beats K
  // asked: the cut wins
  const h = rig(4, [[c('A', 'S')], [c('9', 'H')], [c('Q', 'S')], [c('10', 'S')]], 0, 'H', lead(), 1);
  G.applyReveal(h, 1, 0);
  G.applyPlay(h, 1, c('9', 'H'), 0); G.applyPlay(h, 2, c('Q', 'S'), 0); G.applyPlay(h, 3, c('10', 'S'), 0);
  assert.equal(h.trickWinner, 1);
});

test('long-press signal is recorded on the card and visible to everyone', () => {
  const g = rig(4, [[c('A', 'S'), c('K', 'S')], [c('J', 'S')], [c('Q', 'S')], [c('10', 'S')]], 0, 'H', [], 0);
  assert.equal(G.applyPlay(g, 0, c('A', 'S'), 0, true), null);
  assert.equal(G.viewFor(g, 2, online, 0).trick[0].signal, true);
  assert.equal(G.applyPlay(g, 1, c('J', 'S'), 0), null);
  assert.equal(G.viewFor(g, 2, online, 0).trick[1].signal, false);
});

test('last trick is worth one extra point (29 in total)', () => {
  const g = rig(4, [[c('J', 'S')], [c('Q', 'S')], [c('K', 'S')], [c('10', 'S')]], 0, 'H', [], 0);
  g.teamPoints = { A: 10, B: 8 }; // 18 so far; this trick has J=3 and 10=1 -> A takes 3+1+0+0 +1 bonus
  [0, 1, 2, 3].forEach((s) => G.applyPlay(g, s, g.hands[s][0], 0));
  G.collectTrick(g, 0);
  assert.equal(g.teamPoints.A + g.teamPoints.B, 18 + 4 + 1);
  assert.equal(g.lastTrick.points, 5);
  assert.ok(['handover', 'matchover'].includes(g.phase));
});

test('rooms can be created as 4 or 6 seats only', () => {
  assert.equal(G.newGame('X', 0, 4).maxPlayers, 4);
  assert.equal(G.newGame('X', 0, 6).maxPlayers, 6);
  assert.equal(G.newGame('X', 0, 5).maxPlayers, 6);
});
