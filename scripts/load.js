// 50 clients: did every client get every ball, and how late? BASE_URL=... npm run load
const WebSocket = require('ws');
const WS = (process.env.BASE_URL || 'http://localhost:3000').replace(/^http/, 'ws');
const N = Number(process.env.CLIENTS || 50);
const SECONDS = Number(process.env.SECONDS || 30);

const seen = new Map(); // seq -> arrival times
let gaps = 0;
const sockets = Array.from({ length: N }, () => {
  const ws = new WebSocket(`${WS}/ws?matchId=demo`);
  let last = 0;
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type !== 'ball') return;
    if (last && m.seq !== last + 1) gaps += 1;
    last = m.seq;
    if (!seen.has(m.seq)) seen.set(m.seq, []);
    seen.get(m.seq).push(Date.now());
  });
  ws.on('error', (e) => console.error(e.message));
  return ws;
});

setTimeout(() => {
  const all = [...seen.entries()].sort((a, b) => a[0] - b[0]).slice(1, -1).map(([, t]) => t);
  const spread = all.map((t) => Math.max(...t) - Math.min(...t));
  console.log(`clients=${N} balls=${all.length} incomplete=${all.filter((t) => t.length !== N).length} gaps=${gaps} max spread between first and last client=${Math.max(0, ...spread)}ms`);
  sockets.forEach((s) => s.close());
}, SECONDS * 1000);
