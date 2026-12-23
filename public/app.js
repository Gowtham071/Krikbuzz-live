'use strict';
const $ = (id) => document.getElementById(id);
const M = 'demo';
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
let session = store.get('session');
let lastSeq = null;
let next = null; // the over a fan may predict now
let retry = 500;
const picks = {};

async function api(path, body) {
  const res = await fetch(`/api${path}`, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(session && { authorization: `Bearer ${session.token}` }) },
    body: JSON.stringify(body),
  } : undefined);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && session) { session = null; store.set('session', null); showUser(); }
    throw new Error(data.error || 'Request failed');
  }
  return data;
}

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text; // textContent only: user text is never parsed as HTML
  if (cls) node.className = cls;
  return node;
}

function showScore(s) {
  $('teams').textContent = `${s.battingTeam} batting · innings ${s.innings}`;
  $('score').textContent = `${s.runs}/${s.wickets} (${s.overs})`;
  $('meta').textContent = `Run rate ${s.runRate}${s.target ? ` · target ${s.target}` : ''} · ${s.striker ?? '-'}*, ${s.nonStriker ?? '-'}`;
  store.set('score', s);
}

function addBall(b, live) {
  if (lastSeq !== null && b.seq <= lastSeq) return;
  lastSeq = b.seq;
  showScore(b.score);
  const label = b.wicket ? 'W' : b.extraType === 'wide' ? 'Wd' : b.extraType === 'noball' ? 'Nb' : String(b.runs);
  const chip = el('span', label, `chip ${b.wicket ? 'out' : b.runs === 4 ? 'four' : b.runs === 6 ? 'six' : ''}`);
  const text = el('div');
  const line = el('div', b.commentary);
  line.id = `c${b.seq}`;
  text.append(el('strong', `${b.over - 1}.${b.ball}`), line);
  const li = el('li');
  li.append(chip, text);
  $('balls').prepend(li);
  while ($('balls').children.length > 60) $('balls').lastChild.remove();
  $('feedEmpty').hidden = true;

  next = b.inningsComplete ? { innings: b.innings + 1, over: 1 } : { innings: b.innings, over: b.over + 1 };
  showNext();
  if (!live) return;
  if (b.wicket || b.overComplete) {
    $('announce').textContent = `${b.wicket ? 'Wicket. ' : 'End of over. '}${b.score.runs} for ${b.score.wickets}`;
  }
  if (b.overComplete) loadLeaders();
  if (b.wicket && document.hidden && window.Notification?.permission === 'granted') {
    navigator.serviceWorker?.ready.then((r) => r.showNotification('Wicket!', { body: b.commentary, icon: '/icon.svg' }));
  }
}

function addMessage(m) {
  if (document.getElementById(`m${m.id}`)) return;
  const li = el('li');
  li.id = `m${m.id}`;
  li.append(el('strong', `${m.name}: `), document.createTextNode(m.text));
  $('messages').append(li);
  while ($('messages').children.length > 100) $('messages').firstChild.remove();
  $('messages').scrollTop = $('messages').scrollHeight;
  $('chatEmpty').hidden = true;
}

function showSummary(s) {
  if (!s) return;
  $('summary').replaceChildren(el('h2', `Innings ${s.innings} summary`), el('p', s.summary), ...s.highlights.map((h) => el('p', `• ${h}`)));
  $('summary').hidden = false;
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?matchId=${M}&since=${lastSeq}`);
  ws.onopen = () => { retry = 500; $('conn').textContent = '● Live'; loadChat(); };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'ball') addBall(msg, Date.now() - msg.ts < 10000);
    else if (msg.type === 'commentary') { const node = document.getElementById(`c${msg.seq}`); if (node) node.textContent = msg.text; }
    else if (msg.type === 'chat') addMessage(msg);
    else if (msg.type === 'summary') showSummary(msg);
  };
  ws.onclose = () => { // reconnect with backoff, asking only for what was missed
    $('conn').textContent = 'Reconnecting…';
    setTimeout(connect, retry + Math.random() * 500);
    retry = Math.min(retry * 2, 8000);
  };
}

async function start() {
  const saved = store.get('score');
  if (saved) showScore(saved);
  try {
    const { matches } = await api('/matches');
    showScore(matches[0].score);
    next = matches[0].nextOver;
    showNext();
    const { balls } = await api(`/matches/${M}/balls?since=${Math.max(0, matches[0].lastSeq - 30)}`);
    balls.forEach((b) => addBall(b, false));
    lastSeq ??= matches[0].lastSeq;
    showSummary((await api(`/matches/${M}/scorecard`)).summary);
    loadLeaders();
    connect();
  } catch {
    $('conn').textContent = 'Offline';
    $('feedEmpty').textContent = saved ? 'Offline: showing the last score seen. Retrying…' : 'Could not load the match. Retrying…';
    setTimeout(start, 4000);
  }
}

const key = (o) => `${o.innings}-${o.over}`;
function showNext() {
  if (!next) return;
  const overflow = next.over > 20;
  if (overflow) next = { innings: next.innings + 1, over: 1 };
  $('predictTitle').textContent = `Innings ${next.innings}, over ${next.over}`;
  for (const b of document.querySelectorAll('[data-bucket]')) {
    b.setAttribute('aria-pressed', String(picks[key(next)] === b.dataset.bucket));
    b.disabled = Boolean(picks[key(next)]);
  }
  const last = Object.entries(picks).pop();
  $('predictMsg').textContent = picks[key(next)] ? `Saved: ${picks[key(next)]}` : last ? `Your last pick (innings-over ${last[0]}): ${last[1]}` : '';
}
for (const button of document.querySelectorAll('[data-bucket]')) {
  button.onclick = async () => {
    if (!session) return $('authDialog').showModal();
    const target = { ...next };
    try {
      await api(`/matches/${M}/predictions`, { ...target, bucket: button.dataset.bucket });
      picks[key(target)] = button.dataset.bucket;
      showNext();
    } catch (e) { $('predictMsg').textContent = e.message; }
  };
}

async function loadLeaders() {
  try {
    const { leaderboard } = await api(`/matches/${M}/leaderboard`);
    $('leaders').replaceChildren(...leaderboard.map((r, i) => el('li', `${i + 1}. ${r.name}: ${r.points} pts`)));
    $('boardEmpty').hidden = leaderboard.length > 0;
  } catch { /* keep the old list */ }
}
async function loadChat() {
  try { (await api(`/matches/${M}/chat`)).messages.forEach(addMessage); } catch { $('chatMsg').textContent = 'Could not load chat.'; }
}

$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!session) return $('authDialog').showModal();
  $('chatMsg').textContent = '';
  try {
    await api(`/matches/${M}/chat`, { text: $('chatText').value });
    $('chatText').value = '';
  } catch (err) { $('chatMsg').textContent = err.message; }
};

$('askForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!session) return $('authDialog').showModal();
  $('answer').textContent = 'Checking the scorecard…';
  try { $('answer').textContent = (await api(`/matches/${M}/ask`, { question: $('question').value })).answer; }
  catch (err) { $('answer').textContent = err.message; }
};

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  $('voice').hidden = false;
  $('voice').onclick = () => {
    const rec = new Speech();
    rec.lang = 'en-IN';
    rec.onresult = (e) => { $('question').value = e.results[0][0].transcript; $('askForm').requestSubmit(); };
    rec.onerror = () => { $('answer').textContent = 'Could not hear you. Try typing.'; };
    rec.start();
  };
}

$('alerts').onclick = async () => {
  const result = window.Notification ? await Notification.requestPermission() : 'unsupported';
  $('alerts').textContent = result === 'granted' ? 'Wicket alerts on (while this tab is open)' : 'Alerts are not available';
};

function showUser() { $('authBtn').textContent = session ? `Log out ${session.user.name}` : 'Log in'; }
$('authBtn').onclick = () => {
  if (!session) return $('authDialog').showModal();
  session = null;
  store.set('session', null);
  showUser();
};
$('authClose').onclick = () => $('authDialog').close();
$('authForm').onsubmit = async (e) => {
  e.preventDefault();
  const mode = e.submitter?.value || 'login';
  try {
    session = await api(`/auth/${mode}`, Object.fromEntries(new FormData(e.target)));
    store.set('session', session);
    showUser();
    $('authDialog').close();
  } catch (err) { $('authMsg').textContent = err.message; }
};

for (const tab of document.querySelectorAll('[data-tab]')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('[data-tab]')) {
      t.setAttribute('aria-pressed', String(t === tab));
      $(t.dataset.tab).hidden = t !== tab;
    }
  };
}

showUser();
navigator.serviceWorker?.register('/sw.js');
start();
