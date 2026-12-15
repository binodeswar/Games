// Pure card rules for the 24-card (7s and 8s removed) game of 29.
// No Cloudflare APIs in here so it can be unit-tested with plain Node.

export const SUITS = ['S', 'H', 'D', 'C'];
// The bidder may also name the Joker as trump = no trump suit at all: the highest card of the suit led wins.
export const JOKER = 'JK';

// Strongest first. In 29 the order is J, 9, A, 10, K, Q.
export const RANK_ORDER = ['J', '9', 'A', '10', 'K', 'Q'];
export const POINTS = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0 };
export const TOTAL_CARD_POINTS = 28;
export const LAST_TRICK_BONUS = 1; // the extra point that makes it 29
export const TOTAL_POINTS = TOTAL_CARD_POINTS + LAST_TRICK_BONUS;

export const MIN_BID = 16;
export const FIRST_DEAL = 4; // cards each player gets before bidding / trump; the rest follow once trump is chosen
export const MAX_BID = 29;
export const MATCH_TARGET = 6;

export function createDeck() {
  const deck = [];
  for (const suit of SUITS) for (const rank of RANK_ORDER) deck.push({ suit, rank });
  return deck;
}

export function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Higher = stronger within a suit.
export function rankValue(rank) {
  return RANK_ORDER.length - RANK_ORDER.indexOf(rank);
}

export function sortHand(hand) {
  return hand.slice().sort(
    (a, b) => SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit) || rankValue(b.rank) - rankValue(a.rank)
  );
}

export function teamOf(seat) {
  return seat % 2 === 0 ? 'A' : 'B';
}

// Must follow the suit led if you can. Otherwise anything goes.
export function legalIndexes(hand, trick) {
  const all = hand.map((_, i) => i);
  if (!trick.length) return all;
  const led = trick[0].card.suit;
  const follow = all.filter((i) => hand[i].suit === led);
  return follow.length ? follow : all;
}

// Power of a card inside a trick: trump beats led suit beats everything else.
export function cardPower(card, trump, ledSuit) {
  if (trump && card.suit === trump) return 100 + rankValue(card.rank);
  if (card.suit === ledSuit) return rankValue(card.rank);
  return 0;
}

// trick = [{seat, card}, ...] in play order. Returns the winning entry.
export function trickWinner(trick, trump) {
  const led = trick[0].card.suit;
  let best = trick[0];
  for (const t of trick) {
    if (cardPower(t.card, trump, led) > cardPower(best.card, trump, led)) best = t;
  }
  return best;
}

export function trickPoints(trick) {
  return trick.reduce((s, t) => s + (POINTS[t.card.rank] || 0), 0);
}

// Normally the bidding team scores +1 if it reaches its bid, otherwise -1 (the other team is untouched).
// After a Double (x2) or Re-Double (x4) both sides are at stake: the winning team gets +mult and the
// losing team -mult, where "winning" still means the bidding team reached its bid or did not.
export function scoreHand({ bidderSeat, bid, teamPoints, mult = 1 }) {
  const bidTeam = teamOf(bidderSeat);
  const made = teamPoints[bidTeam] >= bid;
  const delta = { A: 0, B: 0 };
  if (mult <= 1) {
    delta[bidTeam] = made ? 1 : -1;
  } else {
    const other = bidTeam === 'A' ? 'B' : 'A';
    delta[made ? bidTeam : other] = mult;
    delta[made ? other : bidTeam] = -mult;
  }
  return { bidTeam, made, delta, mult };
}

// First team to +6 wins; a team at -6 loses (other team wins).
export function matchWinner(score, target = MATCH_TARGET) {
  if (score.A >= target || score.B <= -target) return 'A';
  if (score.B >= target || score.A <= -target) return 'B';
  return null;
}
