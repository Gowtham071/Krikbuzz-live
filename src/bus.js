// Publish/subscribe between instances. Without REDIS_URL it is a local call.
const config = require('./config');

function createBus(onMessage) {
  if (!config.redisUrl) return { redis: null, publish: (msg) => onMessage(msg) };
  const Redis = require('ioredis');
  const pub = new Redis(config.redisUrl);
  const sub = new Redis(config.redisUrl);
  for (const r of [pub, sub]) r.on('error', (e) => console.error('redis:', e.message));
  sub.subscribe('krik');
  sub.on('message', (_channel, raw) => onMessage(JSON.parse(raw)));
  return { redis: pub, publish: (msg) => pub.publish('krik', JSON.stringify(msg)).catch((e) => console.error('publish:', e.message)) };
}

module.exports = { createBus };
