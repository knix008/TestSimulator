// Package online — the audience's voting page (vote.html) for phones. Desktop app: served by the
// Present Live LAN server (live.rs) — GET /vote/poll?since=N (long poll) → { seq, poll }, POST
// /vote/answer { poll, voter, answer }. Web build (?bc=1): the presenting tab over the
// BroadcastChannel 'myspeech-poll'. Each phone keeps a random voter id (localStorage), so a new
// answer replaces its earlier one.
const $ = (id) => document.getElementById(id);
const ko = (navigator.language || 'en').toLowerCase().startsWith('ko');
const L = (k, e) => (ko ? k : e);
document.documentElement.lang = ko ? 'ko' : 'en';
const q = new URLSearchParams(location.search);
const BC = q.get('bc') === '1';
const LETTERS = 'ABCDEFGHIJKL';
const ICON = {
  send: '<svg viewBox="0 0 24 24"><path d="M3 11.5L21 3l-6.5 18-3-7.5z" fill="#fff"/><path d="M11.5 13.5L21 3" stroke="#93c5fd" stroke-width="1.6"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#16a34a"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  wait: '<svg viewBox="0 0 24 24"><rect x="6.5" y="2" width="11" height="20" rx="2.2" fill="#1f2937"/><rect x="8" y="4.5" width="8" height="13" rx="1" fill="#e0f2fe"/><rect x="9.2" y="6" width="5.6" height="2" rx=".8" fill="#3b82f6"/><rect x="9.2" y="9.5" width="3.8" height="2" rx=".8" fill="#22c55e"/><rect x="9.2" y="13" width="5" height="2" rx=".8" fill="#f97316"/></svg>',
};
function voterId() {
  try { let v = localStorage.getItem('msm.voter'); if (!v) { v = `v${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`; localStorage.setItem('msm.voter', v); } return v; } catch { return `v${Math.random().toString(36).slice(2, 12)}`; }
}
const voter = voterId();
let poll = null;
const sent = new Map();   // poll id → last answer (this phone)
let pick = [];
let words = [];

let bc = null;
async function send(answer) {
  const body = { poll: poll.id, voter, answer };
  if (BC) { bc.postMessage({ type: 'answer', ...body }); return true; }
  const r = await fetch('/vote/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return r.ok;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function render() {
  const main = $('v-main');
  $('v-state').textContent = poll ? (poll.open ? L('응답 받는 중', 'Open') : L('마감', 'Closed')) : '';
  $('v-foot').textContent = BC ? L('웹 데모: 같은 브라우저에서만 응답합니다.', 'Web demo: answers go to this browser only.') : 'MySpeechMaster';
  if (!poll) {
    main.innerHTML = `<div class="card wait">${ICON.wait}<h1>${esc(L('다음 질문을 기다리는 중…', 'Waiting for the next question…'))}</h1><div class="hint">${esc(L('발표자가 설문 슬라이드를 보여 주면 여기에 나타납니다.', 'It appears here when the presenter shows a poll.'))}</div></div>`;
    return;
  }
  const mine = sent.get(poll.id);
  let html = `<div class="card" data-kind="${esc(poll.kind)}"><h1 data-testid="v-question">${esc(poll.question)}</h1>`;
  const choiceKinds = poll.kind === 'choice' || poll.kind === 'quiz';
  if (choiceKinds) {
    html += `<div class="hint">${esc(poll.multiple ? L('여러 개를 고를 수 있습니다', 'You can pick several') : L('하나를 고르십시오', 'Pick one'))}</div><div class="choices">`;
    poll.choices.forEach((c, i) => {
      const cls = [pick.includes(i) ? 'on' : '', poll.revealed && poll.correct.length ? (poll.correct.includes(i) ? 'right' : (pick.includes(i) ? 'wrong' : '')) : ''].join(' ');
      html += `<button type="button" class="choice ${cls}" data-i="${i}"><span class="letter">${LETTERS[i]}</span><span>${esc(c || `${L('보기', 'Choice')} ${LETTERS[i]}`)}</span></button>`;
    });
    html += '</div>';
  } else if (poll.kind === 'rating') {
    html += `<div class="stars">${Array.from({ length: poll.scale }, (_, i) => `<button type="button" class="star${pick[0] === i + 1 ? ' on' : ''}" data-r="${i + 1}">${i + 1}★</button>`).join('')}</div>`;
  } else if (poll.kind === 'wordcloud') {
    html += `<div class="hint">${esc(L(`한 단어씩 최대 ${poll.maxWords}개`, `Up to ${poll.maxWords} words, one at a time`))}</div><input type="text" id="v-word" maxlength="40" autocomplete="off" placeholder="${esc(L('단어', 'A word'))}">`;
    if (words.length) html += `<div class="hint">${esc(L('보낸 단어: ', 'Sent: '))}${words.map(esc).join(', ')}</div>`;
  } else {
    html += `<textarea id="v-text" maxlength="500" placeholder="${esc(L('답을 쓰십시오', 'Type your answer'))}">${esc(typeof mine === 'string' ? mine : '')}</textarea>`;
  }
  html += `<button type="button" class="send" id="v-send"${poll.open ? '' : ' disabled'}>${ICON.send}<span>${esc(mine !== undefined && poll.kind !== 'wordcloud' ? L('답 바꾸기', 'Change answer') : L('보내기', 'Send'))}</span></button>`;
  if (mine !== undefined) html += `<div class="done" data-testid="v-done">${ICON.ok}<span>${esc(L('응답을 보냈습니다. 고맙습니다!', 'Your answer was sent. Thank you!'))}</span></div>`;
  if (poll.kind === 'quiz' && poll.revealed && poll.correct.length && Array.isArray(mine)) {
    const right = mine.slice().sort().join(',') === poll.correct.slice().sort().join(',');
    html += `<div class="result ${right ? 'right' : 'wrong'}" data-testid="v-result">${esc(right ? L('정답입니다!', 'Correct!') : L('아쉽게도 틀렸습니다.', 'Not quite.'))}</div>`;
  }
  main.innerHTML = `${html}</div>`;
  main.querySelectorAll('.choice').forEach((b) => b.addEventListener('click', () => {
    const i = Number(b.dataset.i);
    pick = poll.multiple ? (pick.includes(i) ? pick.filter((x) => x !== i) : [...pick, i]) : [i];
    render();
  }));
  main.querySelectorAll('.star').forEach((b) => b.addEventListener('click', () => { pick = [Number(b.dataset.r)]; render(); }));
  $('v-send')?.addEventListener('click', submit);
  $('v-word')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}
async function submit() {
  if (!poll?.open) return;
  let answer;
  if (poll.kind === 'choice' || poll.kind === 'quiz') { if (!pick.length) return; answer = pick.slice(); }
  else if (poll.kind === 'rating') { if (!pick.length) return; answer = pick[0]; }
  else if (poll.kind === 'wordcloud') { answer = $('v-word').value.trim(); if (!answer) return; }
  else { answer = $('v-text').value.trim(); if (!answer) return; }
  const b = $('v-send');
  if (b) b.disabled = true;
  try {
    if (await send(answer)) {
      sent.set(poll.id, answer);
      if (poll.kind === 'wordcloud') words = [...words, answer].slice(-poll.maxWords);
    }
  } catch { /* offline: the button comes back */ }
  render();
}
function setPoll(p) {
  const changed = (p?.id || null) !== (poll?.id || null);
  poll = p || null;
  if (changed) { const m = poll ? sent.get(poll.id) : undefined; pick = Array.isArray(m) ? m.slice() : typeof m === 'number' ? [m] : []; words = []; }
  if (poll?.title) $('v-title').textContent = poll.title;
  render();
}

if (BC) {
  bc = new BroadcastChannel('myspeech-poll');
  bc.onmessage = (e) => { const m = e.data || {}; if (m.type === 'poll') setPoll(m.poll); };
  bc.postMessage({ type: 'hello' });
  setInterval(() => bc.postMessage({ type: 'hello' }), 4000);
} else {
  (async () => {
    let since = 0;
    for (;;) {
      try {
        const r = await fetch(`/vote/poll?since=${since}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        since = j.seq || since;
        if (JSON.stringify(j.poll || null) !== JSON.stringify(poll)) setPoll(j.poll);
      } catch { await new Promise((res) => setTimeout(res, 2000)); }
    }
  })();
}
render();
window.__vote = { voter, get poll() { return poll; }, submit, setPick: (p) => { pick = p; render(); } };
