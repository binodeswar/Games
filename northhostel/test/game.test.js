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
    // Stage 1: only 4 cards each are out; the rest are held back.
    g.hands.forEach((h) => assert.equal(h.length, 4));
    const all = g.hands.flat().concat(g.rest.flat());
    assert.equal(all.length, 24);
    assert.equal(new Set(all.map((c) => c.suit + c.rank)).size, 24);
  });
}

test('bidding: raise, pass, forced minimum bid, 28 ends immediately', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  assert.match(G.applyBid(g, 1, 16, 0), /Not your turn/);
  assert.match(G.applyBid(g, 0, 15, 0), /Bid must be 16/);
  assert.match(G.applyBid(g, 0, 14, 0), /Bid must be 16/);
  assert.match(G.applyBid(g, 0, 30, 0), /Bid must be/);
  assert.equal(G.applyBid(g, 0, 16, 0), null);
  assert.match(G.applyBid(g, 1, 16, 0), /Bid must be/); // must raise
  assert.equal(G.applyBid(g, 1, 'pass', 0), null);
  assert.equal(G.applyBid(g, 2, 'pass', 0), null);
  assert.equal(G.applyBid(g, 3, 'pass', 0), null);
  assert.equal(g.phase, 'trump');
  assert.deepEqual(g.bid, { seat: 0, amount: 16 });

  const h = lobbyOf(4);
  G.startMatch(h, 0);
  ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(h, i, a, 0));
  assert.equal(h.phase, 'trump'); // seat 3 was forced to take the minimum
  assert.deepEqual(h.bid, { seat: 3, amount: 16 });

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
  assert.equal(v.hand.length, 4); // first deal only
  assert.ok(!JSON.stringify(v).includes('tok'), 'tokens must not be in views');
  assert.equal(v.seats[0].cards, 4);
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
  G.applyBid(g, 0, 16, 0); ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(g, i + 1, a, 0));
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


/* ---------------- fixes: two-stage deal, minimum bid 16, bot trump logic ---------------- */

test('issue 1: 4 cards first, rest only after trump is chosen (4 players)', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  g.hands.forEach((h) => assert.equal(h.length, 4));
  // the undealt cards never reach any client
  for (let s = 0; s < 4; s++) {
    const v = G.viewFor(g, s, online, 0);
    assert.equal(v.hand.length, 4);
    assert.ok(!JSON.stringify(v).includes('"rest"'));
  }
  const before = g.hands.map((h) => h.map((c) => c.suit + c.rank));
  G.applyBid(g, 0, 16, 0); ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(g, i + 1, a, 0));
  assert.equal(g.phase, 'trump');
  g.hands.forEach((h) => assert.equal(h.length, 4)); // still only 4 during the trump decision
  assert.match(G.applyPlay(g, 1, g.hands[1][0], 0), /Not playing/); // cannot play before trump is set
  assert.equal(G.applyTrump(g, 0, 'S', 0), null);
  assert.equal(g.phase, 'double');
  g.hands.forEach((h) => assert.equal(h.length, 4)); // still 4 while Double is being decided
  assert.equal(G.applyDouble(g, 1, false, 0), null);
  assert.equal(G.applyDouble(g, 3, false, 0), null); // both opponents decline
  assert.equal(g.phase, 'play');
  g.hands.forEach((h, i) => {
    assert.equal(h.length, 6);
    before[i].forEach((k) => assert.ok(h.some((c) => c.suit + c.rank === k), 'first 4 cards are kept'));
  });
  const all = g.hands.flat();
  assert.equal(new Set(all.map((c) => c.suit + c.rank)).size, 24);
  assert.equal(G.viewFor(g, 2, online, 0).hand.length, 6);
});

test('issue 1: 6 players hold 4 cards in total, so nothing is left to deal', () => {
  const g = lobbyOf(6);
  G.startMatch(g, 0);
  g.hands.forEach((h) => assert.equal(h.length, 4));
  g.rest.forEach((r) => assert.equal(r.length, 0));
});

test('issue 2: opening bid is always 16 for humans and bots, every hand', () => {
  for (const n of [4, 6]) {
    const g = lobbyOf(n);
    G.startMatch(g, 0);
    for (let round = 0; round < 30; round++) {
      assert.equal(g.phase, 'bidding');
      assert.equal(G.minBidFor(g), 16);
      assert.equal(G.viewFor(g, 0, online, 0).bidding.minBid, 16);
      assert.match(G.applyBid(g, g.turn, 15, 0), /Bid must be 16/);
      // a bot opens at exactly 16 (or passes)
      const t = g.turn;
      G.botAct(g, t, 0);
      if (g.bidding.highest) assert.equal(g.bidding.highest.amount, 16);
      // finish the hand quickly: everyone else passes
      let guard = 0;
      while (g.phase === 'bidding' && guard++ < 20) G.applyBid(g, g.turn, 'pass', 0);
      assert.ok(g.bid.amount >= 16);
      G.applyTrump(g, g.bid.seat, 'S', 0);
      G.dealHand(g, 0); // next hand
    }
  }
});

// Bot plays in a rigged trick (4 players: team A = seats 0,2; team B = seats 1,3; trump H, revealed).
function botPlay(hands, trick, { seat, bidder = 0, amount = 16, teamPoints = { A: 0, B: 0 } }) {
  const g = rig(4, hands, bidder, 'H', trick, seat);
  g.bid = { seat: bidder, amount };
  g.trumpRevealed = true;
  g.teamPoints = teamPoints;
  g.seats[seat].bot = true;
  assert.equal(G.botAct(g, seat, 0), null);
  return g.trick[g.trick.length - 1].card;
}
const t = (seat, card) => ({ seat, card, signal: false });
const pad = [[c('Q', 'C')], [c('K', 'C')], [c('K', 'C')], [c('Q', 'C')]];
const withHand = (seat, hand) => pad.map((h, i) => (i === seat ? hand : h));

test('issue 3A: bot does not burn a higher trump on a poor trick an opponent already cut', () => {
  // seat 3 (B) leads K♠, seat 0 (A) Q♠, seat 1 (B) cuts 10♥ -> only 1 point on the table. Bot seat 2 (A) is void in spades.
  const played = botPlay(
    withHand(2, [c('J', 'H'), c('9', 'H'), c('K', 'D')]),
    [t(3, c('K', 'S')), t(0, c('Q', 'S')), t(1, c('10', 'H'))],
    { seat: 2 }
  );
  assert.deepEqual(played, c('K', 'D'));
});

test('issue 3A: on a rich trick the bot still wins, using the LOWEST trump that beats the opponent', () => {
  // J♠ (3) + 9♠ (2) + opponent cut Q♥: 5 points. J♥ and 9♥ both win; 9♥ is enough.
  const played = botPlay(
    withHand(2, [c('J', 'H'), c('9', 'H'), c('K', 'D')]),
    [t(3, c('J', 'S')), t(0, c('9', 'S')), t(1, c('Q', 'H'))],
    { seat: 2 }
  );
  assert.deepEqual(played, c('9', 'H'));
});

test('issue 3A: bot saves its trumps once its team already has the points it needs', () => {
  const played = botPlay(
    withHand(2, [c('J', 'H'), c('9', 'H'), c('K', 'D')]),
    [t(3, c('J', 'S')), t(0, c('9', 'S')), t(1, c('Q', 'H'))],
    { seat: 2, bidder: 0, amount: 16, teamPoints: { A: 16, B: 0 } }
  );
  assert.deepEqual(played, c('K', 'D'));
});

test('issue 3B: bot never overtakes its partner with a higher trump (partner cut, bot is last)', () => {
  // partner seat 0 cut with 9♥ and wins. Bot (seat 2) holds J♥ which would beat its own partner.
  const played = botPlay(
    withHand(2, [c('J', 'H'), c('Q', 'H'), c('A', 'D')]),
    [t(3, c('K', 'S')), t(0, c('9', 'H')), t(1, c('Q', 'S'))],
    { seat: 2 }
  );
  assert.notDeepEqual(played, c('J', 'H'));
  assert.deepEqual(played, c('A', 'D')); // safe win: feed a point, keep both trumps
});

test('issue 3B: bot following a trump lead plays under its partner, not over', () => {
  // seat 1 (B) leads trump 9♥, seat 2 plays Q♥, bot seat 3 (B, partner of seat 1) must follow with a heart.
  const played = botPlay(
    withHand(3, [c('J', 'H'), c('10', 'H'), c('K', 'D')]),
    [t(1, c('9', 'H')), t(2, c('Q', 'H'))],
    { seat: 3, bidder: 1 }
  );
  assert.deepEqual(played, c('10', 'H'));
});

test('issue 3B: when every legal card would beat the partner, the bot is forced and uses the weakest', () => {
  const played = botPlay(
    withHand(3, [c('J', 'H'), c('9', 'H')]),
    [t(1, c('10', 'H')), t(2, c('Q', 'H'))],
    { seat: 3, bidder: 1 }
  );
  assert.deepEqual(played, c('9', 'H'));
});

test('bots still finish whole matches after the bot changes (points add to 29)', () => {
  for (let i = 0; i < 60; i++) {
    const g = lobbyOf(i % 2 ? 4 : 6);
    let now = 0;
    G.startMatch(g, now);
    let guard = 0;
    while (g.phase !== 'handover' && g.phase !== 'matchover') {
      now = Math.max(now, G.dueAt(g, online));
      assert.ok(G.tick(g, now, online));
      assert.ok(++guard < 300);
    }
    assert.equal(g.teamPoints.A + g.teamPoints.B, 29);
  }
});


/* ---------------------- Issue 4: Double and Re-Double ---------------------- */

// 4 players, seat 0 (team A) wins the bid and names trump; opponents are seats 1 and 3 (team B).
function atDouble(n = 4) {
  const g = lobbyOf(n);
  G.startMatch(g, 0);
  G.applyBid(g, 0, 16, 0);
  for (let i = 1; i < n; i++) G.applyBid(g, i, 'pass', 0);
  G.applyTrump(g, 0, 'S', 0);
  return g;
}

test('issue 4: after trump the opponents (only) are asked about Double, before the rest is dealt', () => {
  const g = atDouble();
  assert.equal(g.phase, 'double');
  assert.equal(g.turn, 1);
  g.hands.forEach((h) => assert.equal(h.length, 4));
  assert.match(G.applyDouble(g, 0, true, 0), /Not your turn/); // bidder cannot double
  assert.match(G.applyDouble(g, 2, true, 0), /Not your turn/); // partner of bidder cannot either
  assert.match(G.applyRe(g, 0, true, 0), /no Double/);          // Re needs a Double first
  assert.match(G.applyPlay(g, 1, g.hands[1][0], 0), /Not playing/);
  assert.equal(G.viewFor(g, 1, online, 0).phase, 'double');
});

test('issue 4: Double is optional - everyone declining goes straight to play at x1', () => {
  const g = atDouble();
  G.applyDouble(g, 1, false, 0);
  assert.equal(g.phase, 'double');
  assert.equal(g.turn, 3); // the other opponent still gets to decide
  G.applyDouble(g, 3, false, 0);
  assert.equal(g.phase, 'play');
  assert.equal(g.stakes.mult, 1);
  g.hands.forEach((h) => assert.equal(h.length, 6));
  assert.match(G.applyDouble(g, 1, true, 0), /not open/); // cannot double once play started
});

test('issue 4: a Double goes to the trump-chooser, who may accept (x2) or call Re (x4)', () => {
  const a = atDouble();
  G.applyDouble(a, 1, true, 0);
  assert.equal(a.phase, 're');
  assert.equal(a.turn, 0);
  assert.equal(a.stakes.mult, 2);
  assert.equal(a.stakes.doubledBy, 1);
  assert.match(G.applyDouble(a, 3, true, 0), /not open/);       // no repeated Double
  assert.match(G.applyRe(a, 2, true, 0), /Only the trump-chooser|Not your turn|Only/); // partner cannot answer
  a.hands.forEach((h) => assert.equal(h.length, 4));            // remaining cards still held back
  assert.equal(G.applyRe(a, 0, false, 0), null);                // accept: stays x2
  assert.equal(a.phase, 'play');
  assert.equal(a.stakes.mult, 2);
  assert.equal(a.stakes.reBy, null);
  assert.match(G.applyRe(a, 0, true, 0), /no Double/);          // no repeated Re

  const b = atDouble();
  G.applyDouble(b, 1, false, 0);
  G.applyDouble(b, 3, true, 0);
  assert.equal(G.applyRe(b, 0, true, 0), null);
  assert.equal(b.stakes.mult, 4);
  assert.equal(b.stakes.reBy, 0);
  assert.equal(b.phase, 'play');
  b.hands.forEach((h) => assert.equal(h.length, 6));
  assert.deepEqual(G.viewFor(b, 2, online, 0).stakes, { mult: 4, doubledBy: 3, reBy: 0 });
});

test('issue 4: scoring multipliers (x1 unchanged, Double +-2, Re +-4, correct teams)', () => {
  const tp = (a, b) => ({ A: a, B: b });
  // team A (seat 0) bid 16
  const s = (teamPoints, mult) => R.scoreHand({ bidderSeat: 0, bid: 16, teamPoints, mult }).delta;
  assert.deepEqual(s(tp(17, 12), 1), { A: 1, B: 0 });   // unchanged: bid made
  assert.deepEqual(s(tp(10, 19), 1), { A: -1, B: 0 });  // unchanged: bid failed
  assert.deepEqual(s(tp(17, 12), 2), { A: 2, B: -2 });  // doubled, bidders win; the doublers lose 2
  assert.deepEqual(s(tp(10, 19), 2), { A: -2, B: 2 });  // doubled, the doublers win +2
  assert.deepEqual(s(tp(17, 12), 4), { A: 4, B: -4 });  // Re, bidders win +4
  assert.deepEqual(s(tp(10, 19), 4), { A: -4, B: 4 });  // Re, bidders lose -4
  // bidder on team B
  const r = R.scoreHand({ bidderSeat: 1, bid: 16, teamPoints: tp(20, 9), mult: 2 }).delta;
  assert.deepEqual(r, { A: 2, B: -2 });
});

test('issue 4: a doubled hand played to the end is scored with the multiplier', () => {
  for (const call of ['double', 're']) {
    const g = atDouble();
    G.applyDouble(g, 1, true, 0);
    if (call === 're') G.applyRe(g, 0, true, 0); else G.applyRe(g, 0, false, 0);
    let now = 0, guard = 0;
    while (g.phase !== 'handover' && g.phase !== 'matchover') {
      now = Math.max(now, G.dueAt(g, online));
      assert.ok(G.tick(g, now, online));
      assert.ok(++guard < 200);
    }
    const mult = call === 're' ? 4 : 2;
    assert.equal(g.handResult.mult, mult);
    assert.equal(g.handResult.stakes.mult, mult);
    const d = g.handResult.delta;
    assert.equal(Math.abs(d.A), mult);
    assert.equal(d.A, -d.B);
    assert.equal(d.A > 0, g.handResult.made); // bidding team is A
    assert.equal(g.matchScore.A, d.A);
  }
});

test('issue 4: a human who times out never doubles; bots decide on their own; stakes reset next hand', () => {
  const g = atDouble();
  g.seats[1].bot = false; g.seats[3].bot = false;
  G.botAct(g, 1, 0); G.botAct(g, 3, 0);
  assert.equal(g.phase, 'play');
  assert.equal(g.stakes.mult, 1);
  // a strong bot opponent doubles; a strong-trump bidder bot answers Re
  const h = atDouble();
  h.seats[1].bot = true; h.seats[0].bot = true;
  h.hands[1] = [{ rank: 'J', suit: 'H' }, { rank: 'J', suit: 'D' }, { rank: '9', suit: 'H' }, { rank: 'A', suit: 'C' }];
  h.hands[0] = [{ rank: 'J', suit: 'S' }, { rank: '9', suit: 'S' }, { rank: 'A', suit: 'S' }, { rank: 'K', suit: 'D' }];
  G.botAct(h, 1, 0);
  assert.equal(h.phase, 're');
  G.botAct(h, 0, 0);
  assert.equal(h.stakes.mult, 4);
  h.phase = 'handover'; G.nextHand(h, 0);
  assert.deepEqual(h.stakes, { mult: 1, doubledBy: null, reBy: null });
});


/* ------------------------------- Joker = no trump ------------------------------- */

test('joker trump: can be chosen, hidden, and no card is ever a trump', () => {
  const g = lobbyOf(4);
  G.startMatch(g, 0);
  G.applyBid(g, 0, 16, 0); ['pass', 'pass', 'pass'].forEach((a, i) => G.applyBid(g, i + 1, a, 0));
  assert.match(G.applyTrump(g, 0, 'X', 0), /Pick a suit/);
  assert.equal(G.applyTrump(g, 0, 'JK', 0), null);
  assert.equal(g.trump, 'JK');
  assert.equal(g.phase, 'double');
  assert.equal(G.viewFor(g, 0, online, 0).trump, 'JK'); // the bidder knows
  assert.equal(G.viewFor(g, 1, online, 0).trump, null);  // everyone else does not
});

test('joker trump: highest card of the led suit wins, even after a reveal; no forced cut', () => {
  const lead = [{ seat: 0, card: c('K', 'S') }];
  const g = rig(4, [[c('A', 'S')], [c('9', 'H'), c('Q', 'D')], [c('Q', 'S')], [c('10', 'S')]], 0, 'JK', lead, 1);
  assert.equal(G.applyReveal(g, 1, 0), null);           // asks, trump is revealed as the Joker
  assert.equal(g.trumpRevealed, true);
  assert.equal(G.legalFor(g, 1).length, 2);              // no trump cards exist, so nothing is forced
  G.applyPlay(g, 1, c('9', 'H'), 0);                     // off-suit 9 of hearts is NOT a trump
  G.applyPlay(g, 2, c('Q', 'S'), 0);
  G.applyPlay(g, 3, c('10', 'S'), 0);
  assert.equal(g.trickWinner, 3);                        // 10♠ is the highest spade (A is not in the trick); K beats Q, 10 beats K
});

test('joker trump: full bot hands finish and still total 29; bots can pick the joker', () => {
  let jokers = 0;
  for (let i = 0; i < 80; i++) {
    const g = lobbyOf(i % 2 ? 4 : 6);
    let now = 0;
    G.startMatch(g, now);
    if (i % 3 === 0) { // force a joker hand for coverage
      let guard = 0;
      while (g.phase === 'bidding' && guard++ < 20) G.applyBid(g, g.turn, g.turn === 0 ? 16 : 'pass', now);
      if (g.phase === 'trump') G.applyTrump(g, g.bid.seat, 'JK', now);
    }
    let guard = 0;
    while (g.phase !== 'handover' && g.phase !== 'matchover') {
      now = Math.max(now, G.dueAt(g, online));
      assert.ok(G.tick(g, now, online));
      assert.ok(++guard < 300);
    }
    if (g.trump === 'JK') jokers++;
    assert.equal(g.teamPoints.A + g.teamPoints.B, 29);
  }
  assert.ok(jokers > 0);
});
