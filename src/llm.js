// One small client for any OpenAI-compatible API, with a request budget so free quotas last.
const config = require('./config');

const minute = [];
let day = new Date().toISOString().slice(0, 10);
let usedToday = 0;

/** share: the fraction of the daily budget this kind of caller may consume. */
function take(share) {
  const now = Date.now();
  const today = new Date(now).toISOString().slice(0, 10);
  if (today !== day) { day = today; usedToday = 0; }
  while (minute.length && now - minute[0] > 60000) minute.shift();
  if (minute.length >= config.llm.rpm || usedToday >= config.llm.rpd * share) return false;
  minute.push(now);
  usedToday += 1;
  return true;
}

/** Returns the reply text, or null on any problem. Callers always have a fallback. */
async function chat(system, user, { share = 1, timeoutMs = 6000 } = {}) {
  if (!config.llm.key || !take(share)) return null;
  try {
    const res = await fetch(`${config.llm.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.llm.key}` },
      body: JSON.stringify({
        model: config.llm.model, temperature: 0.3,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) { console.warn('llm http', res.status); return null; }
    return (await res.json()).choices?.[0]?.message?.content?.trim() || null;
  } catch (e) {
    console.warn('llm:', e.message);
    return null;
  }
}

/** Pull the first JSON value out of a reply that may be wrapped in prose or code fences. */
function parseJson(text) {
  const match = text && text.match(/[\[{][\s\S]*[\]}]/);
  if (!match) return null;
  try { return JSON.parse(match[0]); } catch { return null; }
}

module.exports = { chat, parseJson };
