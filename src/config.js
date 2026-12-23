const env = process.env;
if (!env.JWT_SECRET) console.warn('JWT_SECRET not set: using a random one, logins reset on restart');

module.exports = {
  port: Number(env.PORT || 3000),
  databaseUrl: env.DATABASE_URL || 'postgres://krik:krik@localhost:5432/krik',
  databaseSsl: env.DATABASE_SSL === 'true',
  jwtSecret: env.JWT_SECRET || require('crypto').randomBytes(32).toString('hex'),
  adminEmail: (env.ADMIN_EMAIL || '').toLowerCase(),
  adminPassword: env.ADMIN_PASSWORD || '',
  llm: {
    key: env.LLM_API_KEY || '',
    baseUrl: env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: env.LLM_MODEL || 'gemini-3.5-flash-lite',
    rpm: Number(env.LLM_RPM || 8),
    rpd: Number(env.LLM_RPD || 1000),
  },
  redisUrl: env.REDIS_URL || '',
  simulator: env.SIMULATOR !== 'off',
  tickMs: Number(env.TICK_MS || 2300),
  keepBalls: 5000,
};
