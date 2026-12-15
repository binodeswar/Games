// One Durable Object per room. Holds the whole game in `this.g`, persists it to
// storage after every change (so it survives eviction/restarts), uses hibernatable
// WebSockets (cheap when idle) and an alarm for turn timers, bots and trick pauses.

import { DurableObject } from 'cloudflare:workers';
import * as G from './game.js';

const MAX_MSG = 2000;

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.g = null;
    this.lastChat = new Map(); // token -> ms of last chat, simple rate limit
    // Answer client heartbeats without waking the object.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    this.ctx.blockConcurrencyWhile(async () => {
      this.g = (await this.ctx.storage.get('g')) || null;
      // Re-arm the turn/bot timer every time the object wakes up (eviction, restart, redeploy).
      if (this.g) await this.schedule();
    });
  }

  /* ---------------------------- HTTP / upgrade --------------------------- */

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/init') {
      if (this.g) return new Response('exists', { status: 409 });
      this.g = G.newGame(url.searchParams.get('code'), Date.now(), Number(url.searchParams.get('players')) === 4 ? 4 : 6);
      await this.commit();
      return new Response('ok');
    }

    if (url.pathname === '/info') {
      if (!this.g) return Response.json({ error: 'Room not found. Check the code.' }, { status: 404 });
      const people = this.g.seats.slice(0, this.g.maxPlayers).filter(Boolean).length;
      return Response.json({ code: this.g.code, phase: this.g.phase, players: people, max: this.g.maxPlayers });
    }

    if (request.headers.get('Upgrade') === 'websocket') {
      if (!this.g) return new Response('Room not found', { status: 404 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ token: null });
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response('Not found', { status: 404 });
  }

  /* ------------------------------ sockets -------------------------------- */

  tokenOf(ws) {
    try { return ws.deserializeAttachment()?.token || null; } catch { return null; }
  }

  // Tokens that currently have an open socket (optionally ignoring one that is closing).
  liveTokens(except) {
    const set = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const t = this.tokenOf(ws);
      if (t) set.add(t);
    }
    return set;
  }

  connectedFn(except) {
    const live = this.liveTokens(except);
    return (seat) => {
      const s = this.g.seats[seat];
      return !!s && (s.bot || live.has(s.token));
    };
  }

  send(ws, obj) {
    try { ws.send(JSON.stringify(obj)); } catch { /* socket gone */ }
  }

  err(ws, message) {
    this.send(ws, { type: 'error', message });
  }

  broadcast(except) {
    const now = Date.now();
    const connected = this.connectedFn(except);
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const token = this.tokenOf(ws);
      if (!token) continue;
      this.send(ws, G.viewFor(this.g, G.seatOfToken(this.g, token), connected, now));
    }
  }

  // Save, schedule the next automatic step, and tell everyone.
  async commit(except) {
    if (!this.g) return;
    this.g.active = Date.now();
    await this.ctx.storage.put('g', this.g);
    await this.schedule(except);
    this.broadcast(except);
  }

  async schedule(except) {
    const due = G.dueAt(this.g, this.connectedFn(except));
    const when = due ?? this.g.active + G.IDLE_CLEANUP_MS;
    await this.ctx.storage.setAlarm(Math.max(when, Date.now() + 50));
  }

  /* ------------------------------ messages ------------------------------- */

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_MSG || !this.g) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.type !== 'string') return;
    const now = Date.now();
    const g = this.g;

    if (m.type === 'join') {
      const token = typeof m.token === 'string' && m.token.length >= 8 && m.token.length <= 64 ? m.token : null;
      if (!token) return this.err(ws, 'Bad session');
      const res = G.joinPlayer(g, token, m.character);
      if (res.error) {
        this.send(ws, { type: 'error', message: res.error, fatal: true });
        return;
      }
      ws.serializeAttachment({ token });
      // Replace any older socket of the same player (e.g. a stale tab).
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws && this.tokenOf(other) === token) {
          try { other.close(4000, 'Opened elsewhere'); } catch { /* ignore */ }
        }
      }
      return this.commit();
    }

    const token = this.tokenOf(ws);
    const seat = G.seatOfToken(g, token);
    if (seat < 0) return this.err(ws, 'Join the room first');

    let error = null;
    switch (m.type) {
      case 'ready':
        G.setReady(g, seat, m.ready);
        break;
      case 'sit':
        error = G.moveSeat(g, seat, m.seat);
        break;
      case 'config':
        if (seat !== G.hostSeat(g)) error = 'Only the host can do that';
        else error = G.setMaxPlayers(g, m.maxPlayers);
        break;
      case 'addbot':
        if (seat !== G.hostSeat(g)) error = 'Only the host can do that';
        else error = G.addBot(g);
        break;
      case 'kick':
        if (seat !== G.hostSeat(g)) error = 'Only the host can do that';
        else if (g.phase !== 'lobby' || !g.seats[m.seat] || m.seat === seat) error = 'Cannot remove that seat';
        else {
          const victim = g.seats[m.seat];
          G.removeSeat(g, m.seat);
          if (victim && !victim.bot) {
            for (const w of this.ctx.getWebSockets()) {
              if (this.tokenOf(w) === victim.token) {
                this.send(w, { type: 'error', message: 'The host removed you from the room', fatal: true });
                try { w.close(4001, 'Removed'); } catch { /* ignore */ }
              }
            }
          }
        }
        break;
      case 'start': {
        if (seat !== G.hostSeat(g)) { error = 'Only the host can start'; break; }
        error = G.canStart(g, this.connectedFn());
        if (!error) G.startMatch(g, now);
        break;
      }
      case 'bid':
        error = G.applyBid(g, seat, m.pass ? 'pass' : m.amount, now);
        break;
      case 'trump':
        error = G.applyTrump(g, seat, m.suit, now);
        break;
      case 'double':
        error = G.applyDouble(g, seat, m.call === true, now);
        break;
      case 're':
        error = G.applyRe(g, seat, m.call === true, now);
        break;
      case 'play':
        error = G.applyPlay(g, seat, m.card, now, m.signal === true);
        break;
      case 'reveal':
        error = G.applyReveal(g, seat, now);
        break;
      case 'next':
        error = G.nextHand(g, now);
        break;
      case 'chat': {
        const phrase = G.CHAT_PHRASES[m.id];
        const last = this.lastChat.get(token) || 0;
        if (phrase && now - last > 800) {
          this.lastChat.set(token, now);
          const out = JSON.stringify({ type: 'chat', seat, text: phrase, id: m.id });
          for (const w of this.ctx.getWebSockets()) { try { w.send(out); } catch { /* ignore */ } }
        }
        return;
      }
      case 'leave':
        G.removeSeat(g, seat);
        ws.serializeAttachment({ token: null });
        this.send(ws, { type: 'left' });
        return this.commit(ws);
      default:
        return;
    }
    if (error) return this.err(ws, error);
    return this.commit();
  }

  async webSocketClose(ws) {
    try { ws.close(); } catch { /* already closed */ }
    if (this.g) await this.commit(ws); // others see "disconnected"; away-timer re-evaluated
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws);
  }

  /* -------------------------------- alarm -------------------------------- */

  async alarm() {
    if (!this.g) return;
    const now = Date.now();
    const connected = this.connectedFn();
    let changed = false;
    for (let i = 0; i < 20 && G.tick(this.g, now, connected); i++) changed = true;

    // Nothing to do and nobody around for hours: free the storage.
    if (!changed && G.dueAt(this.g, connected) === null && now - this.g.active > G.IDLE_CLEANUP_MS - 1000) {
      for (const ws of this.ctx.getWebSockets()) { try { ws.close(1000, 'Room expired'); } catch { /* ignore */ } }
      await this.ctx.storage.deleteAll();
      this.g = null;
      return;
    }
    if (changed) await this.commit();
    else await this.schedule();
  }
}
