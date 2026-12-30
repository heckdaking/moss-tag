// Moss Tag relay server: serves the game and passes player positions around each room
const http = require('http'), fs = require('fs'), path = require('path'), { WebSocketServer } = require('ws');
const page = path.join(__dirname, 'public', 'index.html');
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  fs.createReadStream(page).pipe(res);
});
// the server runs the round: it picks who is "it", decides tags and owns the clock
const all = (room, data) => room.forEach(o => o.readyState === 1 && o.send(JSON.stringify(data)));
setInterval(() => {
  const now = Date.now();
  rooms.forEach(room => {
    const r = room.round, players = [...room];
    if (!r) {
      if (players.length < 2) { room.wait = 0; return; }
      room.wait = room.wait || now + 10000;
      if (now < room.wait) return all(room, { t: 'hud', s: 'Round starts in ' + Math.ceil((room.wait - now) / 1000) });
      room.wait = 0;
      const first = players[Math.random() * players.length | 0];
      room.round = { end: now + 90000, safe: now + 5000, it: new Set([first.id]) };
      return;
    }
    for (const a of players) for (const b of players)
      if (now > r.safe && r.it.has(a.id) && !r.it.has(b.id) && a.p && b.p && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) < 1.2) {
        r.it.add(b.id); r.safe = now + 1500;
      }
    const free = players.filter(o => !r.it.has(o.id)).length, left = Math.ceil((r.end - now) / 1000);
    const over = !free || left <= 0 || !r.it.size || !players.some(o => r.it.has(o.id)) || players.length < 2;
    all(room, { t: 'round', it: over ? [] : [...r.it], s: over ? (free ? 'Survivors win!' : 'Everyone got tagged!') : left + ' s, ' + free + ' not tagged' });
    if (over) { room.round = null; room.wait = now + 15000; }
  });
}, 100);
const host = room => [...room][0];
const wss = new WebSocketServer({ server, maxPayload: 65536 });
const rooms = new Map();
let nextId = 1;
const num = v => Number.isFinite(v) ? v : 0;
const vec = a => Array.isArray(a) ? [0, 1, 2].map(i => num(a[i])) : [0, 0, 0];

wss.on('connection', ws => {
  const id = nextId++;
  ws.id = id;
  let hitAt = 0;
  let room = null;
  const send = data => room && room.forEach(o => o !== ws && o.readyState === 1 && o.send(JSON.stringify(data)));
  ws.on('error', () => {});
  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (m.t === 'join' && !room) {
      const code = String(m.room).toUpperCase().slice(0, 8);
      const found = rooms.get(code) || new Set();
      if (found.size >= 10) return ws.close(4000, 'Room full');
      rooms.set(code, found.add(ws));
      room = found; ws.code = code;
      ws.send(JSON.stringify({ t: 'you', id }));
      room.mods = room.mods || {};
      all(room, { t: 'host', id: host(room).id });
      ws.send(JSON.stringify({ t: 'mods', mods: room.mods }));
      room.guns = room.guns || new Map();
      room.guns.forEach(g => ws.send(JSON.stringify(g)));
    } else if (m.t === 's') {
      ws.p = vec(m.p);
      send({ t: 's', id, w: ['bat', 'shotgun', 'rocket'].includes(m.w) ? m.w : null, p: ws.p, f: num(m.f), c: num(m.c), g: !!m.g,
             h: Array.isArray(m.h) ? [vec(m.h[0]), vec(m.h[1])] : null });
    } else if (room && m.t === 'mod') {
      const k = String(m.k).slice(0, 12); room.mods[k] = !!m.v; send({ t: 'mod', k, v: !!m.v });
    } else if (room && m.t === 'act') {
      const r = room.round;
      if (m.k === '!infect' && r) room.forEach(o => r.it.add(o.id));
      else if (m.k === '!cure' && r) r.it.delete(id);
      else send({ t: 'act', k: String(m.k).slice(0, 12) });
    } else if (room && (m.t === 'dolls' || m.t === 'mon') && ws === host(room)) {
      send(m);
    } else if (room && m.t === 'lab' && ws !== host(room)) {
      host(room).send(JSON.stringify({ ...m, from: id }));
    } else if (room && (m.t === 'hunt' || m.t === 'banana')) {
      send({ t: m.t, i: num(m.i) });
    } else if (room && m.t === 'drop' && ['bat', 'shotgun', 'rocket'].includes(m.k) && room.guns.size < 24) {
      const gun = { t: 'drop', gid: String(m.gid).slice(0, 12), k: m.k, p: vec(m.p), v: vec(m.v) };
      room.guns.set(gun.gid, gun); send(gun);
    } else if (room && m.t === 'take') {
      room.guns.delete(String(m.gid)); send({ t: 'take', gid: String(m.gid) });
    } else if (room && m.t === 'hit' && Date.now() - hitAt > 250) {
      hitAt = Date.now(); all(room, { t: 'hit', id: num(m.id), v: vec(m.v), k: ['head', 'armL', 'armR'].includes(m.k) ? m.k : null });
    }
  });
  ws.on('close', () => {
    if (!room) return;
    send({ t: 'left', id });
    room.delete(ws);
    if (!room.size) rooms.delete(ws.code);
    else all(room, { t: 'host', id: host(room).id });
  });
});
server.listen(process.env.PORT || 3000, () => console.log('Open http://localhost:' + (process.env.PORT || 3000)));
