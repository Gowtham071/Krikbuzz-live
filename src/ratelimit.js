/** Sliding window in memory: at most `max` calls per `windowMs` for each key. */
function memoryLimiter(max, windowMs, now = Date.now) {
  const hits = new Map();
  return async (key) => {
    const t = now();
    const recent = (hits.get(key) || []).filter((x) => t - x < windowMs);
    const ok = recent.length < max;
    if (ok) recent.push(t);
    hits.set(key, recent);
    return ok;
  };
}

/** Same rule, shared by all instances through a Redis sorted set (atomic via Lua). */
function redisLimiter(redis, prefix, max, windowMs) {
  const script = `redis.call('zremrangebyscore', KEYS[1], 0, ARGV[1] - ARGV[2])
    if redis.call('zcard', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
    redis.call('zadd', KEYS[1], ARGV[1], ARGV[4])
    redis.call('pexpire', KEYS[1], ARGV[2])
    return 1`;
  return async (key) => (await redis.eval(script, 1, `${prefix}:${key}`, Date.now(), windowMs, max, `${Date.now()}-${Math.random()}`)) === 1;
}

module.exports = { memoryLimiter, redisLimiter };
