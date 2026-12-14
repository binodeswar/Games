// Worker entry: serves the API + WebSocket routes and hands everything room-related
// to that room's Durable Object. Static files in ./public are served by Cloudflare
// directly (see [assets] in wrangler.toml).

import { Room } from './room.js';
export { Room };

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const stubFor = (code) => env.ROOMS.get(env.ROOMS.idFromName(code));

    // Create a room: find an unused code and initialise its Durable Object.
    if (url.pathname === '/api/create' && request.method === 'POST') {
      const players = url.searchParams.get('players') === '4' ? 4 : 6; // only two table sizes
      for (let i = 0; i < 8; i++) {
        const code = randomCode();
        const res = await stubFor(code).fetch(`https://room/init?code=${code}&players=${players}`);
        if (res.status === 200) return json({ code });
      }
      return json({ error: 'Could not create a room, try again' }, 503);
    }

    // Does this room exist / is it joinable? Lets the client show errors before the lobby.
    if (url.pathname === '/api/room') {
      const code = cleanCode(url.searchParams.get('code'));
      if (code.length < 4) return json({ error: 'Enter the 4-letter room code' }, 400);
      const res = await stubFor(code).fetch('https://room/info');
      return new Response(res.body, { status: res.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }

    // Realtime connection for a room.
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
      const code = cleanCode(url.searchParams.get('room'));
      if (code.length < 4) return new Response('Bad room code', { status: 400 });
      return stubFor(code).fetch(request);
    }

    return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
  },
};
