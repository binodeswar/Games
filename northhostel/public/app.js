/* Room No. 39 – client. Talks to the Cloudflare Worker over a WebSocket; the server
   owns all game state, this file only renders it and sends intentions. */
'use strict';

const CHARS = [
  { id: 'pelu', name: 'Pelu', ext: 'jpg' }, { id: 'benga', name: 'Benga', ext: 'jpg' }, { id: 'mota', name: 'Mota', ext: 'svg' },
  { id: 'chian', name: 'Chian Butti', ext: 'svg' }, { id: 'kalu', name: 'Kalu', ext: 'svg' }, { id: 'bisi', name: 'Bisi', ext: 'jpg' },
  { id: 'bhagia', name: 'Bhagia', ext: 'jpg' }, { id: 'kau', name: 'Kau', ext: 'jpg' }, { id: 'chaman', name: 'Chaman', ext: 'svg' },
  { id: 'hesibo', name: 'Hesibo', ext: 'svg' }, { id: 'spidy', name: 'Spidy', ext: 'svg' }, { id: 'bibhabh', name: 'Bibhabh', ext: 'svg' },
];
// lang: which language the line is in. say = how to write it for a voice of that language; hi = Odia lines written
// in Devanagari so a natural Hindi voice can say them if the phone has no Odia voice. rate/pitch = comic delivery.
const CHAT = [
  { t: 'Bhak mg!', lang: 'or', say: 'ଭକ୍ ମଗ୍!', hi: 'भक् मग!', rate: 0.85, pitch: 0.7 },
  { t: 'Wah legend!', lang: 'en', say: 'Wah legend!', rate: 1.05, pitch: 1.3 },
  { t: 'Jaldi khel!', lang: 'hi', say: 'जल्दी खेल!', rate: 1.25, pitch: 1.1 },
  { t: 'Kya chaal hai!', lang: 'hi', say: 'क्या चाल है!', rate: 0.95, pitch: 0.85 },
  { t: 'Oye hoye!', lang: 'hi', say: 'ओए होए!', rate: 1.05, pitch: 1.4 },
  { t: 'Ek aur round?', lang: 'hi', say: 'एक और राउंड?', rate: 1.0, pitch: 1.05 },
  { t: 'Sher jab do kadam peeche jata hai…', lang: 'hi', say: 'शेर जब दो कदम पीछे जाता है…', rate: 0.78, pitch: 0.7 },
  { t: 'GG!', lang: 'en', say: 'G G!', rate: 1.0, pitch: 1.2 },
  { t: 'Are baba!', lang: 'or', say: 'ଆରେ ବାବା!', hi: 'अरे बाबा!', rate: 1.0, pitch: 1.25 },
  { t: 'Bhala khela!', lang: 'or', say: 'ଭଲ ଖେଳ!', hi: 'भला खेला!', rate: 0.95, pitch: 0.9 },
];
const LANG_TAG = { or: 'ଓଡ଼ିଆ', hi: 'हिंदी', en: 'EN' };
const SUIT = { S: '♠', H: '♥', D: '♦', C: '♣', JK: '🃏' };
const POINTS = { J: 3, '9': 2, A: 1, '10': 1, K: 0, Q: 0 };

const $app = document.getElementById('app');
const S = {
  screen: 'landing', char: null, st: null, ws: null, code: null, offset: 0,
  token: null, leaving: false, tries: 0, fails: 0, opened: false, retry: null,
  codeInput: '', bidAmt: 16, trumpPick: null, chatOpen: false, menuOpen: false, setOpen: false, lb: false,
  bubbles: {}, hbTimer: null, sizeOpen: false, fx: null, longFiredAt: 0, voice: true,
};

const chr = (id) => CHARS.find((c) => c.id === id) || CHARS[0];
const img = (id, cls = '', st = '') => `<img class="av ${cls}" style="${st}" alt="" src="img/${id}.${chr(id).ext}">`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ------------------------------ helpers -------------------------------- */

function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), ms);
}
function connBadge(kind, text) {
  const c = document.getElementById('conn');
  c.className = 'conn ' + (kind ? 'show ' + kind : '');
  c.textContent = text || '';
}
function newToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}
function load() {
  try {
    S.token = localStorage.getItem('r39_token') || newToken();
    localStorage.setItem('r39_token', S.token);
    S.char = localStorage.getItem('r39_char') || null;
    S.voice = localStorage.getItem('r39_voice') !== '0';
  } catch { S.token = S.token || newToken(); }
}
const saveSession = (code) => { try { code ? localStorage.setItem('r39_session', JSON.stringify({ code, t: Date.now() })) : localStorage.removeItem('r39_session'); } catch {} };
// Pip positions (x, y as fractions of the card face) for the number cards, like a real deck.
const COLS = [0.22, 0.78];
const PIPS = {
  '9': [...[0.1, 0.37, 0.63, 0.9].flatMap((y) => COLS.map((x) => [x, y])), [0.5, 0.5]],
  '10': [...[0.1, 0.37, 0.63, 0.9].flatMap((y) => COLS.map((x) => [x, y])), [0.5, 0.235], [0.5, 0.765]],
};
function cardArt(c) {
  const sym = SUIT[c.suit];
  if (c.rank === 'A') return `<span class="ace">${sym}</span>`;
  if (c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') {
    const u = `<use href="#c${c.rank}" x="0" y="0" width="60" height="46"/>`;
    return `<svg class="court" viewBox="0 0 60 92" aria-hidden="true">${u}<g transform="rotate(180 30 46)">${u}</g><path d="M2 46 H58" stroke="#2a1608" stroke-opacity=".35" stroke-width=".6"/></svg>`;
  }
  return PIPS[c.rank].map(([x, y]) => `<span class="pip ${y > 0.5 ? 'flip' : ''}" style="left:${x * 100}%;top:${y * 100}%">${sym}</span>`).join('');
}
const cardHTML = (c, cls = '', attrs = '') => {
  const ix = `<b>${c.rank}</b><i>${SUIT[c.suit]}</i>`;
  const face = 'KQJ'.includes(c.rank) ? ' face' : '';
  return `<div class="card ${c.suit} r${c.rank.length > 1 ? 'T' : c.rank}${face} ${cls}" ${attrs}>
    <span class="ix">${ix}</span><span class="ix bot">${ix}</span><div class="art">${cardArt(c)}</div></div>`;
};
const nameOf = (seat) => (S.st && S.st.seats[seat] ? S.st.seats[seat].name : '?');

/* ------------------------- sound + voice lines -------------------------- */

let actx = null, master = null;
function audio() { // created/resumed on a tap – phones refuse to make sound before that
  if (!actx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    actx = new AC();
    const comp = actx.createDynamicsCompressor(); // lets us run loud without clipping
    master = actx.createGain(); master.gain.value = 2.2;
    master.connect(comp); comp.connect(actx.destination);
  }
  if (actx.state === 'suspended') actx.resume();
  return actx;
}
function tone(freq, start, dur, o = {}) {
  const a = audio(); if (!a || !S.voice) return;
  const t = a.currentTime + start, osc = a.createOscillator(), g = a.createGain();
  osc.type = o.type || 'square'; osc.frequency.setValueAtTime(freq, t);
  if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + dur);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(o.gain || 0.5, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g); g.connect(master); osc.start(t); osc.stop(t + dur + 0.05);
}
function noise(start, dur, gain) {
  const a = audio(); if (!a || !S.voice) return;
  const n = Math.floor(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = a.createBufferSource(), g = a.createGain(), t = a.currentTime + start;
  src.buffer = buf; g.gain.value = gain; src.connect(g); g.connect(master); src.start(t);
}
const sfx = {
  card: () => { noise(0, 0.07, 0.7); tone(240, 0, 0.07, { type: 'triangle', gain: 0.7 }); },
  slam: () => { tone(170, 0, 0.32, { type: 'sine', gain: 1, slide: 35 }); noise(0, 0.22, 1.2); tone(95, 0.02, 0.28, { type: 'square', gain: 0.6, slide: 40 }); },
  turn: () => { tone(880, 0, 0.14, { type: 'triangle', gain: 0.8 }); tone(1175, 0.15, 0.25, { type: 'triangle', gain: 0.8 }); },
  reveal: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.28, { type: 'sawtooth', gain: 0.5 })),
  chat: (id) => { // a loud air-horn "bwaaa", slightly different for every phrase
    const base = 260 + (id % 4) * 45;
    tone(base, 0, 0.28, { type: 'sawtooth', gain: 0.9 }); tone(base * 1.5, 0.26, 0.42, { type: 'sawtooth', gain: 0.9 });
    tone(base * 1.505, 0.26, 0.42, { type: 'square', gain: 0.35 });
  },
};
// unlock audio + speech on the first touch, as browsers require
let primed = false, primed2 = false;
['pointerdown', 'touchstart', 'keydown'].forEach((ev) => window.addEventListener(ev, () => {
  audio();
  if (!primed) { primed = true; fetch('audio/manifest.json').then((r) => r.json()).then((m) => { voiceManifest = m; Object.values(m).forEach((f) => loadClip(f).catch(() => {})); }).catch(() => {}); }
  if (!primed2 && 'speechSynthesis' in window) {
    primed2 = true;
    try { speechSynthesis.getVoices(); const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {}
  }
}, { passive: true }));

let voiceManifest = null;
const clipCache = {};
async function loadClip(file) { // fetch + decode once, then play through the same unlocked, loud audio path
  if (!clipCache[file]) {
    clipCache[file] = fetch('audio/' + file).then((r) => r.arrayBuffer())
      .then((ab) => new Promise((ok, no) => audio().decodeAudioData(ab, ok, no)));
  }
  return clipCache[file];
}

// Best human-sounding voice for a language: prefer neural / online / Google / Siri style voices.
function pickVoice(prefixes) {
  if (!('speechSynthesis' in window)) return null;
  const vs = speechSynthesis.getVoices();
  const rank = (v) => (/natural|neural|online|enhanced|premium|siri|google/i.test(v.name) ? 3 : 0) + (v.localService ? 0 : 1);
  for (const pre of prefixes) {
    const m = vs.filter((v) => v.lang.toLowerCase().replace('_', '-').startsWith(pre));
    if (m.length) return m.sort((a, b) => rank(b) - rank(a))[0];
  }
  return null;
}
if ('speechSynthesis' in window) { speechSynthesis.getVoices(); speechSynthesis.onvoiceschanged = () => speechSynthesis.getVoices(); }

function say(text, voice, rate, pitch) {
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice; u.lang = voice.lang; u.rate = rate; u.pitch = pitch; u.volume = 1;
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

async function speak(id) {
  if (!S.voice) return;
  const c = CHAT[id] || CHAT[0];
  tone(1320, 0, 0.09, { type: 'triangle', gain: 0.6 }); // tiny "ping" so people look up
  // 1) a natural voice in the line's own language
  let v = null;
  if (c.lang === 'or') {
    v = pickVoice(['or']);
    if (v) return say(c.say, v, c.rate, c.pitch);
    v = pickVoice(['hi']);                       // no Odia voice: a Hindi voice says the Odia words (Devanagari spelling)
    if (v) return say(c.hi, v, c.rate, c.pitch);
  } else if (c.lang === 'hi') {
    v = pickVoice(['hi']);
    if (v) return say(c.say, v, c.rate, c.pitch);
  } else {
    v = pickVoice(['en-in', 'en-gb', 'en']);
    if (v) return say(c.say, v, c.rate, c.pitch);
  }
  // 2) no suitable voice on this phone: the clip that ships with the game
  try {
    if (!voiceManifest) voiceManifest = await (await fetch('audio/manifest.json')).json();
    const file = voiceManifest[id];
    if (file) {
      const buf = await loadClip(file);
      const a = audio(), src = a.createBufferSource(), g = a.createGain();
      g.gain.value = 1.8; src.buffer = buf; src.connect(g); g.connect(master); src.start();
      return;
    }
  } catch { voiceManifest = voiceManifest || {}; }
  sfx.chat(id); // 3) last resort: the air-horn
}

/* ----------------------------- networking ------------------------------ */

async function createRoom(players) {
  try {
    const r = await fetch('/api/create?players=' + (players === 4 ? 4 : 6), { method: 'POST' });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Could not create room');
    connect(j.code);
  } catch (e) { toast(e.message || 'Could not reach the server'); }
}

async function joinRoom(code) {
  code = (code || '').trim().toUpperCase();
  if (code.length < 4) return toast('Enter the 4-letter room code');
  try {
    const r = await fetch('/api/room?code=' + encodeURIComponent(code));
    const j = await r.json();
    if (!r.ok) return toast(j.error || 'Room not found');
    connect(code);
  } catch { toast('Could not reach the server'); }
}

function connect(code) {
  clearTimeout(S.retry);
  if (S.ws) { S.leaving = true; try { S.ws.close(); } catch {} }
  S.code = code; S.leaving = false; S.opened = false;
  saveSession(code);
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}/ws?room=${encodeURIComponent(code)}`);
  S.ws = ws;
  ws.onopen = () => {
    S.opened = true; S.tries = 0; S.fails = 0;
    connBadge('', '');
    ws.send(JSON.stringify({ type: 'join', token: S.token, character: S.char }));
    clearInterval(S.hbTimer);
    S.hbTimer = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, 25000);
  };
  ws.onmessage = (ev) => {
    if (ev.data === 'pong') return;
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    onServer(m);
  };
  ws.onclose = () => {
    if (S.ws !== ws) return;
    clearInterval(S.hbTimer);
    if (S.leaving || !S.code) return;
    if (!S.opened) S.fails++;
    if (S.fails >= 3) return checkRoomAlive();
    connBadge('wait', 'Reconnecting…');
    S.tries++;
    S.retry = setTimeout(() => connect(S.code), Math.min(500 * 2 ** S.tries, 6000));
  };
}

async function checkRoomAlive() {
  try {
    const r = await fetch('/api/room?code=' + encodeURIComponent(S.code));
    if (r.status === 404) return exitRoom('That room has expired');
  } catch {}
  S.fails = 0; connBadge('bad', 'Offline – retrying…');
  S.retry = setTimeout(() => connect(S.code), 4000);
}

function send(o) { if (S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(o)); else toast('Reconnecting… try again in a second'); }

function exitRoom(msg) {
  S.leaving = true; S.code = null; S.st = null; saveSession(null);
  clearTimeout(S.retry); clearInterval(S.hbTimer);
  if (S.ws) { try { S.ws.close(); } catch {} S.ws = null; }
  connBadge('', ''); S.screen = 'room'; S.lb = S.menuOpen = S.chatOpen = S.setOpen = false;
  if (msg) toast(msg);
  render();
}

function stateEffects(prev, m) {
  if (m.you >= 0 && m.turn === m.you && (!prev || prev.turn !== m.turn || prev.phase !== m.phase)) sfx.turn();
  if (m.phase !== 'play') return;
  const before = prev && prev.phase === 'play' ? prev.trick.length : 0;
  if (m.trick.length > before) {
    const t = m.trick[m.trick.length - 1];
    S.fx = { seat: t.seat };
    if (!t.signal && t.seat !== m.you) sfx.card();
    if (t.signal) {
      sfx.slam();
      if (t.seat !== m.you && t.seat % 2 === m.you % 2) { // a hint from MY partner
        try { navigator.vibrate && navigator.vibrate([80, 50, 80]); } catch {}
        toast(`👀 ${m.seats[t.seat].name} slammed a card – a hint for you?`, 3200);
      }
    }
  }
  if (prev && !prev.trumpRevealed && m.trumpRevealed && m.revealedBy !== null && m.revealedBy !== undefined) {
    sfx.reveal();
    toast(`🎯 ${m.seats[m.revealedBy].name} asked – trump is ${SUIT[m.trump]}!`, 3500);
  }
  if (m.turn === m.you && m.phase === 'play' && !localStorage.getItem('r39_tip')) {
    try { localStorage.setItem('r39_tip', '1'); } catch {}
    setTimeout(() => toast('Tip: hold a card to slam it – a hint for your partner', 4500), 1200);
  }
}

const nameOfIn = (m, i) => (m.seats[i] ? m.seats[i].name : 'Someone');
function onServer(m) {
  if (m.type === 'state') {
    const prev = S.st;
    stateEffects(prev, m);
    const pm = (prev && prev.stakes && prev.stakes.mult) || 1, nm = (m.stakes && m.stakes.mult) || 1;
    if (nm > pm && m.phase !== 'lobby') {
      const who = nm >= 4 ? m.stakes.reBy : m.stakes.doubledBy;
      toast(`${nameOfIn(m, who)} called ${nm >= 4 ? 'RE-DOUBLE ×4!' : 'DOUBLE ×2!'}`);
      try { sfx.turn(); } catch {}
    }
    S.st = m; S.offset = m.now - Date.now();
    // A fresh bidding round (or a new turn in it) always starts the stepper at the minimum,
    // never at whatever amount was left over from the previous hand.
    if (m.phase === 'bidding' && m.bidding && (!prev || prev.phase !== 'bidding' || prev.turn !== m.turn || prev.dealer !== m.dealer)) S.bidAmt = m.bidding.minBid;
    else if (m.bidding && S.bidAmt < m.bidding.minBid) S.bidAmt = m.bidding.minBid;
    if (!prev || prev.phase !== m.phase || prev.turn !== m.turn) { S.trumpPick = null; S.chatOpen = false; }
    if (m.you >= 0) {
      const me = m.seats[m.you];
      if (me && me.character !== S.char) { S.char = me.character; try { localStorage.setItem('r39_char', S.char); } catch {} }
    }
    render();
  } else if (m.type === 'chat') {
    S.bubbles[m.seat] = { text: m.text, until: Date.now() + 3500 };
    speak(m.id);
    render(); setTimeout(render, 3600);
  } else if (m.type === 'error') {
    toast(m.message);
    if (m.fatal) exitRoom();
  } else if (m.type === 'left') {
    exitRoom();
  }
}

/* ------------------------------ rendering ------------------------------ */

function render() {
  let html;
  if (S.st && S.code) html = S.st.phase === 'lobby' ? lobbyHTML() : gameHTML();
  else if (S.screen === 'character') html = characterHTML();
  else if (S.screen === 'room') html = roomHTML();
  else html = landingHTML();
  const keep = document.activeElement && document.activeElement.id === 'codeIn';
  $app.innerHTML = html;
  S.fx = null; // one-shot animations have been drawn
  if (keep) { const i = document.getElementById('codeIn'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  tickTimers();
}

function landingHTML() {
  const suits = ['♠', '♥', '♦', '♣', '♠', '♥', '♦', '♣'].map((x, i) => `<span class="fs s${i}">${x}</span>`).join('');
  return `<div class="screen landing">
    <div class="floaty">${suits}</div>
    <div class="txt"><div class="chips"><span>🃏 29</span><span>👥 4 or 6 players</span><span>📱 any phone</span></div>
      <div class="logo">Room No. 39<small>NORTH HOSTEL</small></div><div class="tag">Cards. Chaos. Friendship.</div></div>
    <div class="hero"></div><div class="shade"></div>
    <div class="bottom"><button class="btn shine" data-act="play">Play Now</button></div>
  </div>`;
}

function characterHTML() {
  const cur = S.char ? chr(S.char) : null;
  const cells = CHARS.map((c) => `<button class="char ${S.char === c.id ? 'sel' : ''}" data-act="pick" data-id="${c.id}">
      <img alt="" src="img/${c.id}.${c.ext}"><span>${c.name}</span></button>`).join('');
  const preview = cur
    ? `<img class="av pv" alt="" src="img/${cur.id}.${cur.ext}"><div class="pvn">${esc(cur.name)}</div>`
    : '<div class="pv empty">?</div><div class="pvn" style="opacity:.7">Tap a legend</div>';
  return `<div class="screen"><div class="title" style="margin-top:6px">Choose Your Character</div>
    <div class="hand-font" style="font-size:16px">Only legends allowed in Room No. 39!</div>
    <div class="preview">${preview}</div>
    <div class="char-grid">${cells}</div>
    <button class="btn yellow" data-act="charok" ${S.char ? '' : 'disabled'}>Select &amp; Continue →</button>
  </div>`;
}

function roomHTML() {
  const c = chr(S.char);
  const fan = [-24, -8, 8, 24].map((r, i) => {
    const cs = [{ suit: 'S', rank: 'A' }, { suit: 'H', rank: 'J' }, { suit: 'D', rank: '9' }, { suit: 'C', rank: 'K' }][i];
    return `<div style="position:absolute;transform:translateX(${(i - 1.5) * 20}px) rotate(${r}deg)">${cardHTML(cs)}</div>`;
  }).join('');
  return `<div class="screen center"><div class="panel stack">
    <div class="room-logo"><div class="cardfan" style="position:relative">${fan}</div>
      <div class="title" style="font-size:32px;transform:rotate(-3deg)">Room No. 39</div>
      <div style="font-family:var(--head);font-size:22px;transform:rotate(-3deg)">North Hostel</div></div>
    <div style="display:flex;align-items:center;gap:10px;justify-content:center">${img(c.id, '', 'width:34px;height:34px;border-width:2px')}<span style="font-weight:600">${esc(c.name)}</span>
      <button class="btn ghost sm" style="font-size:13px;padding:5px 12px;border-radius:99px" data-act="play">change</button></div>
    <button class="btn green" data-act="create">＋ Create Room</button>
    <button class="btn purple" data-act="join">⇥ Join Room</button>
    <div class="or" style="margin:-4px 0">— OR —</div>
    <div class="codebox"><input id="codeIn" placeholder="Enter Room Code" maxlength="6" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(S.codeInput)}"><button class="go" data-act="join">→</button></div>
    <div class="hand-font" style="font-size:19px;line-height:1.15">Same room. Different phones.<br>One legend.</div>
  </div>${S.sizeOpen ? sizeSheet() : ''}</div>`;
}

function sizeSheet() {
  return `<div class="sheet" data-act="closesize"><div class="panel" data-stop>
    <div class="title">How many players?</div>
    <div class="sub" style="text-align:center">24 cards are dealt out, so the table is either:</div>
    <div class="stack" style="margin-top:12px">
      <button class="btn yellow big" data-act="size" data-n="4">4 Players<small>2 v 2 · 6 cards each</small></button>
      <button class="btn purple big" data-act="size" data-n="6">6 Players<small>3 v 3 · 4 cards each</small></button>
      <button class="btn ghost" data-act="closesize">Cancel</button></div></div></div>`;
}

function lobbyHTML() {
  const st = S.st, me = st.you, isHost = st.host === me;
  const humans = st.seats.filter((s) => s && !s.bot);
  const allReady = humans.every((s) => s.ready && s.connected);
  const rows = st.seats.map((s, i) => {
    const team = `<span class="team ${i % 2 ? 'B' : 'A'}" title="Team ${i % 2 ? 'B' : 'A'}">${i % 2 ? 'B' : 'A'}</span>`;
    if (!s) return `<button class="row empty" data-act="sit" data-seat="${i}"><div class="q">?</div><span class="nm">Tap to sit here</span>${team}</button>`;
    const status = s.bot ? '<span class="dot bot"></span>' : `<span class="dot ${s.connected ? '' : 'off'}"></span>`;
    const right = s.ready ? '<span class="badge">Ready ✓</span>' : '<span class="badge no">Waiting</span>';
    const kick = isHost && i !== me ? `<button class="x" data-act="kick" data-seat="${i}" aria-label="Remove">✕</button>` : '';
    return `<div class="row">${img(s.character, '', 'width:50px;height:50px')}
      <div class="nm">${status}${esc(s.name)}${i === me ? '<small>(You)</small>' : ''}${s.bot ? '<small>bot</small>' : ''}${!s.connected ? '<small>offline</small>' : ''}</div>
      ${team}${right}${kick}</div>`;
  }).join('');
  const empty = st.seats.filter((s) => !s).length;
  const meSeat = st.seats[me];
  return `<div class="screen">
    <div class="topbar"><button class="icon-btn" data-act="leave" aria-label="Back">←</button>
      <div class="code">Room #${esc(st.code)}</div>
      <div style="display:flex;gap:6px"><button class="icon-btn" data-act="share" aria-label="Share">⤴</button></div></div>
    <div class="title" style="margin-top:6px">Lobby</div>
    <div class="sub" style="text-align:center;margin:-2px 0 4px">${st.maxPlayers} players · ${st.maxPlayers / 2} v ${st.maxPlayers / 2}</div>
    <div class="rows">${rows}</div>
    <div class="wait">${empty ? `Waiting for ${empty} more player${empty > 1 ? 's' : ''}… <span style="opacity:.7">(empty seats become bots)</span>` : 'Table is full!'}</div>
    ${isHost && empty ? '<button class="btn ghost" data-act="addbot" style="margin-bottom:10px">🤖 Add a bot</button>' : ''}
    <div style="margin-top:auto" class="stack" >
      <button class="btn ${meSeat && meSeat.ready ? 'ghost' : 'yellow'}" data-act="ready">${meSeat && meSeat.ready ? 'Not ready' : 'Ready'}</button>
      ${isHost ? `<button class="btn green" data-act="start" ${allReady ? '' : 'disabled'}>Start Game ▶</button>` : '<div class="wait" style="margin:0">The host starts the game once everyone is ready.</div>'}
    </div></div>`;
}

/* seats are laid out on an ellipse with me at the bottom, others clockwise */
function pos(st, seat, rx, ry) {
  const k = (seat - st.you + st.maxPlayers) % st.maxPlayers;
  const a = (2 * Math.PI * k) / st.maxPlayers;
  return { x: 50 - rx * Math.sin(a), y: 50 + ry * Math.cos(a) };
}

function gameHTML() {
  const st = S.st, you = st.you;
  const myTurn = st.turn === you;
  const bubbles = S.bubbles;
  const chooser = st.bid && st.phase !== 'bidding' ? st.bid.seat : -1; // who named the trump suit

  const seats = st.seats.map((s, i) => {
    const p = pos(st, i, 40, 37);
    const last = st.bidding && st.phase === 'bidding' ? st.bidding.last[i] : null;
    const tag = last === 'pass' ? '<span class="tag">Pass</span>' : last ? `<span class="tag bid">${last}</span>` : '';
    const isC = i === chooser;
    const bub = bubbles[i] && bubbles[i].until > Date.now() ? `<div class="bubble">${esc(bubbles[i].text)}</div>` : '';
    const backs = i === you ? '' : `<div class="backs">${'<i></i>'.repeat(Math.min(s.cards, 6))}</div>`;
    return `<div class="seat ${s.team} ${st.turn === i ? 'turn' : ''} ${isC ? 'chooser' : ''} ${s.connected ? '' : 'off'}" style="left:${p.x}%;top:${p.y}%">
      ${bub}<div class="avw">${isC ? '<span class="crown">🎯</span>' : ''}${img(s.character)}${tag}${isC ? `<span class="tag bid">${st.bid.amount}</span>` : ''}</div>
      <div class="nm ${i === you ? 'you' : ''}">${esc(s.name)}</div>${isC ? '<div class="ctag">TRUMP</div>' : ''}${backs}</div>`;
  }).join('');

  const played = st.trick.map((t) => {
    const p = pos(st, t.seat, 17, 15);
    const rot = ((t.seat * 47) % 21) - 10;
    const fresh = S.fx && S.fx.seat === t.seat ? (t.signal ? 'slam' : 'fresh') : '';
    return `<div class="played ${st.trickWinner === t.seat ? 'win' : ''} ${t.signal ? 'sig' : ''} ${fresh}" style="left:${p.x}%;top:${p.y}%;--rot:${rot}deg;transform:translate(-50%,-50%) rotate(${rot}deg)">${cardHTML(t.card)}${t.signal ? '<span class="hint">!</span>' : ''}</div>`;
  }).join('');

  let trumpInfo;
  const bidTxt = st.bid ? `${nameOf(st.bid.seat)} bid ${st.bid.amount}` : '';
  if (st.phase === 'bidding') trumpInfo = '<div class="tsuit" style="font-size:20px;letter-spacing:2px;opacity:.8">♠♥♦♣</div>Bidding';
  else if (st.phase === 'trump') trumpInfo = '<div class="tsuit">🔒</div>Choosing trump';
  else if (st.trumpRevealed) {
    const by = st.revealedBy !== null && st.revealedBy !== undefined ? ` · asked by ${nameOf(st.revealedBy)}` : '';
    trumpInfo = st.trump === 'JK'
      ? `<div class="tsuit">🃏</div>Joker – no trump${by}<br>${esc(bidTxt)}`
      : `<div class="tsuit ${st.trump}">${SUIT[st.trump]}</div>Trump${by}<br>${esc(bidTxt)}`;
  } else if (st.trump) trumpInfo = `<div class="tsuit ${st.trump}">${SUIT[st.trump]}<small>🔒</small></div>Secret – only you see it<br>${esc(bidTxt)}`;
  else trumpInfo = `<div class="tsuit">🔒</div>Trump is hidden<br>${esc(bidTxt)}`;

  if (st.stakes && st.stakes.mult > 1) {
    const re = st.stakes.mult >= 4;
    trumpInfo += `<div class="stakes ${re ? 're' : ''}">${re ? 'RE ×4' : 'DOUBLE ×2'}</div>`;
  } else if (st.phase === 'double') trumpInfo += '<div class="stakes soft">Double round</div>';
  const ta = st.teamPoints.A, tb = st.teamPoints.B;
  const handArr = st.hand;
  const mustCut = st.revealedBy === you && myTurn && st.phase === 'play' && st.legal.length < handArr.length && st.legal.every((i) => handArr[i].suit === st.trump);

  let pill;
  if (st.phase === 'play' && st.trickWinner !== null) {
    const pts = st.trick.reduce((a, t) => a + POINTS[t.card.rank], 0);
    pill = `<div class="pill">🏆 ${esc(nameOf(st.trickWinner))} takes it${pts ? ' +' + pts : ''}</div>`;
  } else if (myTurn && st.phase === 'play' && st.canAsk) {
    pill = `<button class="btn yellow sm ask" data-act="reveal">🎯 Ask for trump</button><div class="pill me" style="font-size:14px">No ${SUIT[st.trick[0].card.suit]} – ask or discard</div>`;
  } else if (mustCut) {
    pill = `<div class="pill me">You asked – play a ${SUIT[st.trump]} trump!</div>`;
  } else if (myTurn) {
    pill = `<div class="pill me">${st.phase === 'play' ? 'Your turn – play a card' : st.phase === 'bidding' ? 'Your bid!' : st.phase === 'double' ? 'Double?' : st.phase === 're' ? 'Re-Double?' : 'Pick trump!'}</div>`;
  } else if (st.turn !== null && st.turn !== undefined) {
    const verb = st.phase === 'bidding' ? 'is bidding' : st.phase === 'trump' ? 'is choosing trump' : st.phase === 'double' ? 'is deciding on Double' : st.phase === 're' ? 'is answering the Double' : 'turn';
    pill = `<div class="pill">⏳ ${esc(nameOf(st.turn))}${st.phase === 'play' ? "'s turn…" : ' ' + verb + '…'}</div>`;
  } else pill = '<div class="pill">…</div>';

  const hand = handArr.map((c, i) => {
    const ok = st.legal.includes(i);
    const cls = myTurn && st.phase === 'play' ? (ok ? 'ok' : 'no') : '';
    return cardHTML(c, cls, `data-act="play-card" data-i="${i}"`);
  }).join('');

  const dock = dockHTML(); // sits above the hand (in the layout), so your cards stay visible while you bid
  return `<div class="screen game">
    <div class="hdr">
      <div class="tscore A"><small>Team A</small><b>${st.matchScore.A}</b>${st.phase !== 'bidding' ? `<small>${ta} pts</small>` : ''}</div>
      <div class="trumpbox">${trumpInfo}</div>
      <div class="tscore B"><small>Team B</small><b>${st.matchScore.B}</b>${st.phase !== 'bidding' ? `<small>${tb} pts</small>` : ''}</div>
      <button class="icon-btn" data-act="chat" aria-label="Chat">💬</button>
      <button class="icon-btn" data-act="menu" aria-label="Menu">☰</button>
    </div>
    <div class="table"><div class="felt"><div class="mid">Room #${esc(st.code)}</div></div>${played}${seats}</div>
    ${dock ? '' : `<div class="bar">${pill}</div>`}
    ${dock}
    <div class="hand">${hand}</div>
    ${S.chatOpen ? chatHTML() : ''}${S.menuOpen ? menuHTML() : ''}${resultHTML()}${S.lb ? leaderboardHTML() : ''}
  </div>`;
}

function timerHTML() {
  return '<div class="ring" id="ring">--</div>';
}
function dockHeader(label) {
  const me = S.st.seats[S.st.you];
  return `<div class="dh">${img(me.character)}<div><b>${esc(me.name)}</b><span>${label}</span></div>${timerHTML()}</div>`;
}

function dockHTML() {
  const st = S.st;
  if (st.turn !== st.you) return '';
  if (st.phase === 'bidding') {
    const b = st.bidding, v = Math.max(S.bidAmt, b.minBid);
    const cur = b.highest ? `${esc(nameOf(b.highest.seat))} bid ${b.highest.amount}` : 'No bids yet';
    return `<div class="dock"><div class="panel">${dockHeader('Your Turn')}
      <h3>Place your bid</h3><div class="sub" style="text-align:center;margin:-6px 0 8px">${cur} · need ${b.minBid}–${b.maxBid} points</div>
      <div class="stepper"><button data-act="bid-" aria-label="Lower">−</button><div class="v">${v}</div><button data-act="bid+" aria-label="Higher">+</button></div>
      <div class="two"><button class="btn ghost" style="font-size:20px;padding:14px" data-act="pass">Pass</button><button class="btn yellow" data-act="bid">Bid ${v}</button></div></div></div>`;
  }
  if (st.phase === 'trump') {
    const suits = ['S', 'H', 'D', 'C'].map((s) => `<button class="${s} ${S.trumpPick === s ? 'on' : ''}" data-act="suit" data-s="${s}">${SUIT[s]}</button>`).join('')
      + `<button class="JK joker ${S.trumpPick === 'JK' ? 'on' : ''}" data-act="suit" data-s="JK">🃏 Joker <small>no trump · highest card of the led suit wins</small></button>`;
    return `<div class="dock"><div class="panel">${dockHeader(`You won the bid at ${st.bid.amount}`)}
      <h3>Choose Trump</h3><div class="suits">${suits}</div>
      <button class="btn yellow" data-act="trump" ${S.trumpPick ? '' : 'disabled'}>Confirm</button></div></div>`;
  }
  if (st.phase === 'double') {
    return `<div class="dock"><div class="panel">${dockHeader('Opponents’ call')}
      <h3>Double?</h3><div class="sub" style="text-align:center;margin:-6px 0 8px">${esc(nameOf(st.bid.seat))} bid ${st.bid.amount} and named trump. Happy with your 4 cards? Double the stakes to ×2 — win +2, lose −2.</div>
      <div class="two"><button class="btn ghost" style="font-size:20px;padding:14px" data-act="nodouble">No thanks</button><button class="btn yellow" data-act="double">Double ×2</button></div></div></div>`;
  }
  if (st.phase === 're') {
    const by = st.stakes.doubledBy;
    return `<div class="dock"><div class="panel">${dockHeader('You were doubled!')}
      <h3>Re-Double?</h3><div class="sub" style="text-align:center;margin:-6px 0 8px">${esc(nameOf(by))} called Double. Call Re for ×4 — win +4, lose −4 — or accept ×2.</div>
      <div class="two"><button class="btn ghost" style="font-size:20px;padding:14px" data-act="nore">Accept ×2</button><button class="btn yellow" data-act="re">Re ×4</button></div></div></div>`;
  }
  return '';
}

function chatHTML() {
  return `<div class="chat-pop">${CHAT.map((c, i) => `<button data-act="say" data-i="${i}">🔊 ${esc(c.t)} <em class="lg ${c.lang}">${LANG_TAG[c.lang]}</em></button>`).join('')}</div>`;
}
function menuHTML() {
  return `<div class="sheet" data-act="closemenu"><div class="panel" data-stop><div class="title">Menu</div>
    <div class="stack" style="margin-top:10px"><button class="btn yellow" data-act="lb-open">🏆 Leaderboard</button>
    <button class="btn ghost" data-act="voice">${S.voice ? '🔊 Voice &amp; sounds: On' : '🔇 Voice &amp; sounds: Off'}</button>
    <button class="btn ghost" data-act="leave">Leave game (a bot takes your seat)</button>
    <button class="btn ghost" data-act="closemenu">Close</button></div></div></div>`;
}

function leaderboardHTML() {
  const rows = S.st.leaderboard.length
    ? S.st.leaderboard.map((r, i) => `<div class="r"><b>${i + 1}</b>${img(r.character)}<span class="n">${esc(r.name)}</span><span class="p">${r.points}</span></div>`).join('')
    : '<div class="sub" style="text-align:center;padding:14px">Play a round to get on the board!</div>';
  return `<div class="modal" data-act="lb-close"><div class="panel" data-stop><div class="title">🏆 Leaderboard</div>
    <div class="sub" style="text-align:center">Card points collected in this room</div><div class="lb">${rows}</div>
    <div class="hand-font" style="font-size:16px;margin:8px 0">“Sher jab do kadam peeche jata hai…”</div>
    <button class="btn yellow" data-act="lb-close">Back</button></div></div>`;
}

function resultHTML() {
  const st = S.st;
  if ((st.phase !== 'handover' && st.phase !== 'matchover') || !st.handResult || S.lb) return '';
  const r = st.handResult, over = st.phase === 'matchover';
  const fmt = (d) => (d > 0 ? '+' + d : d < 0 ? '−' + Math.abs(d) : '+0');
  let title, crown = '👑';
  const mult = r.mult || 1;
  const stakeTxt = mult >= 4 ? ' · RE-DOUBLED ×4' : mult === 2 ? ' · DOUBLED ×2' : '';
  if (over) title = `Team ${st.winner} Wins the Match!`;
  else if (r.made) title = `Team ${r.bidTeam} Wins!`;
  else { title = mult > 1 ? `Bid Failed! ×${mult}` : 'Bid Failed!'; crown = '💥'; }
  const team = (t) => {
    const avs = st.seats.filter((s) => s.team === t).map((s) => img(s.character)).join('');
    return `<div class="t ${t}"><div>${avs}</div><div class="sc">Team ${t} ${fmt(r.delta[t])}</div><div class="sub">${r.teamPoints[t]} pts · total ${st.matchScore[t]}</div></div>`;
  };
  const line = `${esc(nameOf(r.bidder))} bid ${r.bid} (${SUIT[r.trump]}) and Team ${r.bidTeam} scored ${r.teamPoints[r.bidTeam]}${stakeTxt}`;
  return `<div class="modal"><div class="panel"><span class="crown">${crown}</span><div class="banner">${title}</div>
    <div class="sub">${line}</div><div class="res">${team('A')}${team('B')}</div>
    <div class="two"><button class="btn ghost" data-act="lb-open">🏆 Board</button>
    <button class="btn yellow" data-act="next">${over ? 'Play Again' : 'Next Round'} →</button></div></div></div>`;
}

/* ------------------------------- timers -------------------------------- */

function tickTimers() {
  const el = document.getElementById('ring');
  if (!el || !S.st || !S.st.deadline) return;
  const left = Math.max(0, Math.ceil((S.st.deadline - (Date.now() + S.offset)) / 1000));
  el.textContent = left + 's';
  el.classList.toggle('low', left <= 8);
}
setInterval(tickTimers, 250);

/* ------------------------------- events -------------------------------- */

$app.addEventListener('input', (e) => { if (e.target.id === 'codeIn') S.codeInput = e.target.value.toUpperCase(); });
$app.addEventListener('keydown', (e) => { if (e.target.id === 'codeIn' && e.key === 'Enter') joinRoom(S.codeInput); });

$app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  // clicks inside a sheet panel shouldn't hit the backdrop action
  if (el.hasAttribute('data-act') && e.target.closest('[data-stop]') && el.contains(e.target.closest('[data-stop]'))) return;
  const a = el.dataset.act, d = el.dataset, st = S.st;
  switch (a) {
    case 'play': S.screen = 'character'; render(); break;
    case 'pick': S.char = d.id; try { localStorage.setItem('r39_char', S.char); } catch {} render(); break;
    case 'charok': S.screen = 'room'; render(); break;
    case 'create': S.sizeOpen = true; render(); break;
    case 'closesize': S.sizeOpen = false; render(); break;
    case 'size': S.sizeOpen = false; createRoom(+d.n); break;
    case 'reveal': send({ type: 'reveal' }); break;
    case 'double': send({ type: 'double', call: true }); break;
    case 'nodouble': send({ type: 'double', call: false }); break;
    case 're': send({ type: 're', call: true }); break;
    case 'nore': send({ type: 're', call: false }); break;
    case 'voice': S.voice = !S.voice; try { localStorage.setItem('r39_voice', S.voice ? '1' : '0'); } catch {} render(); break;
    case 'join': joinRoom(S.codeInput); break;
    case 'ready': send({ type: 'ready', ready: !st.seats[st.you].ready }); break;
    case 'start': send({ type: 'start' }); break;
    case 'addbot': send({ type: 'addbot' }); break;
    case 'kick': send({ type: 'kick', seat: +d.seat }); break;
    case 'sit': send({ type: 'sit', seat: +d.seat }); break;
    case 'share': shareRoom(); break;
    case 'leave':
      if (st && st.phase !== 'lobby' && !confirm('Leave the game? A bot will take your seat.')) break;
      S.menuOpen = false; send({ type: 'leave' }); break;
    case 'bid-': S.bidAmt = Math.max(st.bidding.minBid, S.bidAmt - 1); render(); break;
    case 'bid+': S.bidAmt = Math.min(st.bidding.maxBid, Math.max(S.bidAmt, st.bidding.minBid) + 1); render(); break;
    case 'bid': send({ type: 'bid', amount: Math.max(S.bidAmt, st.bidding.minBid) }); break;
    case 'pass': send({ type: 'bid', pass: true }); break;
    case 'suit': S.trumpPick = d.s; render(); break;
    case 'trump': if (S.trumpPick) send({ type: 'trump', suit: S.trumpPick }); break;
    case 'play-card': {
      const i = +d.i;
      if (Date.now() - S.longFiredAt < 800) break; // this tap was the end of a long-press slam
      if (st.turn !== st.you || st.phase !== 'play') break;
      if (!st.legal.includes(i)) { toast('You must follow suit'); break; }
      send({ type: 'play', card: st.hand[i] }); break;
    }
    case 'next': send({ type: 'next' }); break;
    case 'chat': S.chatOpen = !S.chatOpen; render(); break;
    case 'say': S.chatOpen = false; send({ type: 'chat', id: +d.i }); render(); break;
    case 'menu': S.menuOpen = true; render(); break;
    case 'closemenu': S.menuOpen = false; render(); break;
    case 'lb-open': S.lb = true; S.menuOpen = false; render(); break;
    case 'lb-close': S.lb = false; render(); break;
  }
});

/* long-press a card = slam it down as a visible hint for your partner */
let hold = null;
const endHold = () => {
  if (hold) { clearTimeout(hold.t); hold = null; }
  document.querySelectorAll('.card.charging').forEach((x) => x.classList.remove('charging'));
};
$app.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('.hand .card'); const st = S.st;
  if (!el || !st || st.turn !== st.you || st.phase !== 'play') return;
  const i = +el.dataset.i;
  if (!st.legal.includes(i)) return;
  el.classList.add('charging');
  hold = { t: setTimeout(() => {
    hold = null; S.longFiredAt = Date.now();
    try { navigator.vibrate && navigator.vibrate(35); } catch {}
    send({ type: 'play', card: st.hand[i], signal: true });
  }, 450) };
});
['pointerup', 'pointercancel'].forEach((ev) => $app.addEventListener(ev, endHold));
$app.addEventListener('contextmenu', (e) => { if (e.target.closest('.hand')) e.preventDefault(); });

async function shareRoom() {
  const url = `${location.origin}/?room=${S.code}`;
  const text = `Join my Room No. 39 game! Code: ${S.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Room No. 39', text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); toast('Invite link copied'); }
  } catch { /* cancelled */ }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.code && !S.leaving && (!S.ws || S.ws.readyState > 1)) { S.fails = 0; connect(S.code); }
});
window.addEventListener('online', () => { if (S.code && !S.leaving && (!S.ws || S.ws.readyState > 1)) connect(S.code); });

/* -------------------------------- boot --------------------------------- */

load();
const q = new URLSearchParams(location.search).get('room');
if (q) { S.codeInput = q.toUpperCase().slice(0, 6); history.replaceState(null, '', location.pathname); }
let resume = null;
try { resume = JSON.parse(localStorage.getItem('r39_session') || 'null'); } catch {}
if (q) { S.screen = S.char ? 'room' : 'character'; render(); }
else if (resume && Date.now() - resume.t < 3 * 3600 * 1000 && S.char) { S.screen = 'room'; render(); joinRoom(resume.code).then(() => {}); }
else render();
