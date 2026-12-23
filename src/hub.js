// WebSocket fan-out. Each client has a promise chain, so its messages leave strictly in order:
// first the replay after `since`, then live balls. A gap (e.g. a lost Redis message) is refilled from the DB.
const { WebSocketServer } = require('ws');

function createHub(server, { ballsSince, latestSeq, hasMatch }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const clients = new Set();

  const send = (c, msg) => {
    if (c.ws.readyState !== 1) return;
    if (c.ws.bufferedAmount > 8e6) return c.ws.terminate(); // too slow: it will reconnect and replay
    c.ws.send(JSON.stringify(msg));
  };
  const sendBall = (c, ball) => {
    if (ball.seq <= c.last) return; // already sent during replay
    send(c, ball);
    c.last = ball.seq;
  };
  const enqueue = (c, job) => {
    c.queue = c.queue.then(job).catch((e) => { console.error('ws:', e.message); c.ws.close(1011); });
  };

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    const matchId = url.searchParams.get('matchId');
    if (url.pathname !== '/ws' || !hasMatch(matchId)) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => {
      const raw = url.searchParams.get('since');
      const since = raw === null ? null : Math.max(0, parseInt(raw, 10) || 0);
      const c = { ws, matchId, last: since ?? 0, queue: Promise.resolve(), alive: true };
      enqueue(c, async () => {
        if (since === null) { c.last = await latestSeq(matchId); return; }
        const latest = await latestSeq(matchId);
        if (c.last > latest) c.last = latest; // client is ahead (database was reset)
        for (const ball of await ballsSince(matchId, c.last)) sendBall(c, ball);
      });
      clients.add(c);
      ws.on('pong', () => { c.alive = true; });
      ws.on('error', () => {});
      ws.on('close', () => clients.delete(c));
    });
  });

  setInterval(() => {
    for (const c of clients) {
      if (!c.alive) { c.ws.terminate(); continue; }
      c.alive = false;
      c.ws.ping();
    }
  }, 30000).unref();

  function deliver(msg) {
    for (const c of clients) {
      if (c.matchId !== msg.matchId) continue;
      const { matchId, ...out } = msg;
      enqueue(c, async () => {
        if (out.type !== 'ball') return send(c, out);
        if (out.seq > c.last + 1) for (const ball of await ballsSince(matchId, c.last)) sendBall(c, ball);
        sendBall(c, out);
      });
    }
  }
  return { deliver, count: () => clients.size };
}

module.exports = { createHub };
