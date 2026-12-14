// The pictures of doc/ (UsersGuide and Tutorial, Korean and English): real screens of the program in a
// meeting of three on a running server, taken with headless browsers and fake cameras.
//   MYMEET_BASE=http://127.0.0.1:47800 MYMEET_BROWSER=…msedge.exe node test/doc-images.mjs
// (`cargo xtask docs` starts a throw-away server and runs this.)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './cdp.mjs';

const BASE = process.env.MYMEET_BASE;
const DOC = join(dirname(fileURLToPath(import.meta.url)), '..', 'doc', 'images');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1280;
const H = 800;
const NAMES = { ko: ['김민준', '이서연', '박지호'], en: ['Alex', 'Sam', 'Jordan'] };
const TEXT = {
  ko: { title: '주간 회의', chat: ['안녕하세요! 오늘 안건 공유드릴게요.', '네, 화면 공유 부탁드립니다.'], poll: ['점심 메뉴는?', ['한식', '중식', '양식']], question: '다음 배포 일정은 언제인가요?', answer: '다음 주 금요일입니다.', notes: '# 주간 회의\n\n1. 지난주 진행 상황\n2. 배포 일정\n3. 기타', rooms: ['기획', '개발'], sticky: '아이디어' },
  en: { title: 'Weekly sync', chat: ['Hi all! Sharing today\'s agenda.', 'Great, please share your screen.'], poll: ['Lunch today?', ['Korean', 'Chinese', 'Italian']], question: 'When is the next release?', answer: 'Next Friday.', notes: '# Weekly sync\n\n1. Last week\n2. Release plan\n3. Other', rooms: ['Planning', 'Engineering'], sticky: 'Idea' },
};

const browsers = [];
async function page(lang, name, width = W, height = H) {
  const b = await launchBrowser(process.env.MYMEET_BROWSER, { media: true });
  browsers.push(b);
  const p = await b.page();
  await p.size(width, height);
  await p.send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
  await p.goto(`${BASE}/`);
  await p.waitFor(() => Boolean(globalThis.__mymeet) && document.documentElement.classList.contains('ready'), { timeout: 20000 });
  await p.waitFor(() => __mymeet.session.conn.state === 'open', { timeout: 10000 });
  await p.eval((l, n) => { __mymeet.store().profile = { ...(__mymeet.store().profile ?? {}), name: n }; __mymeet.app.updateSettings({ language: l, theme: 'light' }); }, lang, name);
  await sleep(300);
  return p;
}
const shot = async (p, lang, file) => { await sleep(500); writeFileSync(join(DOC, lang, file), await p.screenshot()); console.log(`  ${lang}/${file}`); };
const closePopups = (p) => p.eval(() => { for (const el of [...document.querySelectorAll('.web-popup [data-action="close"]')].reverse()) el.click(); });

async function pictures(lang) {
  mkdirSync(join(DOC, lang), { recursive: true });
  const [hostName, guestName, thirdName] = NAMES[lang];
  const T = TEXT[lang];
  const host = await page(lang, hostName);
  await shot(host, lang, 'start.png');

  await host.eval(() => { __mymeet.run('newMeeting'); });
  await host.waitFor(() => document.querySelector('.web-popup [data-title]'), { timeout: 5000 });
  await host.eval((t) => { document.querySelector('.web-popup [data-title]').value = t; }, T.title);
  await shot(host, lang, 'new-meeting.png');
  // The guests of the pictures come straight in (the waiting room is shown further on).
  await host.eval(() => { document.querySelector('.web-popup [data-setting="waitingRoom"]').checked = false; document.querySelector('.web-popup [data-ok]').click(); });
  await host.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000 });
  await sleep(500);
  await closePopups(host);
  await host.waitFor(() => __mymeet.session.local.video, { timeout: 8000 });
  const code = await host.eval(() => __mymeet.session.code);

  await host.eval(() => { __mymeet.run('invite'); });
  await host.waitFor(() => document.querySelector('.web-popup'), { timeout: 5000 });
  await shot(host, lang, 'invite.png');
  await closePopups(host);

  const guest = await page(lang, guestName);
  // An invitation link opened in a fresh page (a change of the hash alone does not reload the page).
  await guest.goto('about:blank');
  await guest.goto(`${BASE}/#${code}`);
  await guest.waitFor(() => document.querySelector('.web-popup [data-name]'), { timeout: 15000 });
  await guest.eval((n) => { document.querySelector('.web-popup [data-name]').value = n; }, guestName);
  await sleep(1500);
  await shot(guest, lang, 'join.png');
  await guest.eval(() => { document.querySelector('.web-popup [data-ok]').click(); });
  await guest.waitFor(() => __mymeet.session.phase === 'in', { timeout: 15000 });

  // The waiting room, as the third person sees it and as the host sees it.
  await host.eval(() => { __mymeet.session.hostAction('set', { key: 'waitingRoom', value: true }); });
  await host.waitFor(() => __mymeet.session.m?.settings?.waitingRoom, { timeout: 5000 });
  const third = await page(lang, thirdName);
  await third.eval((c) => __mymeet.session.join({ address: '', code: c }), code);
  await third.waitFor(() => __mymeet.session.phase === 'waiting', { timeout: 10000 });
  await shot(third, lang, 'waiting.png');
  await host.waitFor(() => [...__mymeet.session.people.values()].some((p) => p.waiting), { timeout: 5000 });
  await host.eval(() => { __mymeet.app.updateSettings({ showLeftPanel: true }); });
  await shot(host, lang, 'waiting-host.png');
  await host.eval(() => { __mymeet.run('admitAll'); __mymeet.session.hostAction('set', { key: 'waitingRoom', value: false }); });
  await third.waitFor(() => __mymeet.session.phase === 'in', { timeout: 10000 });
  for (const p of [host, guest, third]) {
    await p.waitFor(() => [...document.querySelectorAll('.stage .tile')].filter((t) => !t.classList.contains('no-video') && t.querySelector('video')?.videoWidth > 0).length >= 3, { timeout: 25000 });
  }

  // Chat.
  await host.eval((t) => { __mymeet.session.sendChat(0, t); }, T.chat[0]);
  await guest.eval((t) => { __mymeet.session.sendChat(0, t); }, T.chat[1]);
  await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'chat', showRightPanel: true }); });
  await host.waitFor((t) => document.querySelector('#right-panel')?.textContent.includes(t), { timeout: 5000 }, T.chat[1]);
  await shot(host, lang, 'meeting.png');

  // Reactions and a raised hand.
  await guest.eval(() => { __mymeet.session.setHand(true); });
  await third.eval(() => { __mymeet.session.react('👏'); });
  await sleep(400);
  await shot(host, lang, 'hand.png');
  await guest.eval(() => { __mymeet.session.setHand(false); });

  // Polls.
  await host.eval((q, o) => { __mymeet.session.poll('create', { question: q, options: o, launch: true }); }, T.poll[0], T.poll[1]);
  const pollId = await guest.waitFor(() => __mymeet.session.m?.polls?.[0]?.id ?? 0, { timeout: 5000 });
  await guest.eval((id) => { __mymeet.session.poll('vote', { id, choices: [0] }); }, pollId);
  await third.eval((id) => { __mymeet.session.poll('vote', { id, choices: [2] }); }, pollId);
  await host.waitFor(() => __mymeet.session.m.polls[0].voters === 2, { timeout: 5000 });
  await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'polls', showRightPanel: true }); });
  await shot(host, lang, 'polls.png');

  // Questions and answers.
  await guest.eval((t) => { __mymeet.session.qa('ask', { text: t }); }, T.question);
  const qid = await host.waitFor(() => __mymeet.session.m?.questions?.[0]?.id ?? 0, { timeout: 5000 });
  await third.eval((id) => { __mymeet.session.qa('vote', { id }); }, qid);
  await host.eval((id, a) => { __mymeet.session.qa('answer', { id, text: a }); }, qid, T.answer);
  await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'qa', showRightPanel: true }); });
  await host.waitFor(() => __mymeet.session.m.questions[0].answered, { timeout: 5000 });
  await shot(host, lang, 'qa.png');

  // Shared notes.
  await host.eval((t) => { __mymeet.session.saveNotes(t); }, T.notes);
  await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'notes', showRightPanel: true }); });
  await shot(host, lang, 'notes.png');

  // Breakout rooms (set up, not opened).
  await host.eval((names) => { __mymeet.session.bo('setup', { count: 2, mode: 'auto', names }); }, T.rooms);
  await host.waitFor(() => __mymeet.session.m?.breakout?.rooms?.length === 2, { timeout: 5000 });
  await host.eval(() => { __mymeet.app.updateSettings({ rightTab: 'rooms', showRightPanel: true }); });
  await shot(host, lang, 'rooms.png');

  // Whiteboard.
  await host.eval(() => { __mymeet.run('whiteboard'); });
  await host.waitFor(() => document.querySelector('.board-host .wb canvas'), { timeout: 5000 });
  await host.eval((t) => {
    const s = __mymeet.session;
    s.wb({ k: 'rect', x: 160, y: 140, ww: 420, hh: 240, color: '#0090ff', w: 4 });
    s.wb({ k: 'arrow', x1: 600, y1: 260, x2: 860, y2: 260, color: '#e5484d', w: 4 });
    s.wb({ k: 'ellipse', x: 880, y: 150, ww: 360, hh: 220, color: '#30a46c', w: 4 });
    s.wb({ k: 'sticky', x: 300, y: 520, text: t, color: '#f5d90a' });
  }, T.sticky);
  await shot(host, lang, 'whiteboard.png');
  await host.eval(() => { __mymeet.run('whiteboard'); });

  // Layouts.
  await host.eval(() => { __mymeet.app.updateSettings({ layout: 'speaker', showRightPanel: false }); });
  await shot(host, lang, 'speaker.png');
  await host.eval(() => { __mymeet.app.updateSettings({ layout: 'auto', showRightPanel: true, rightTab: 'chat' }); });

  // Host tools.
  await host.eval(() => { __mymeet.run('security'); });
  await host.waitFor(() => document.querySelector('.web-popup'), { timeout: 5000 });
  await shot(host, lang, 'security.png');
  await closePopups(host);
  await host.eval(() => { __mymeet.run('preferences', { tab: 'video' }); });
  await host.waitFor(() => document.querySelector('.web-popup'), { timeout: 5000 });
  await shot(host, lang, 'preferences.png');
  await closePopups(host);

  // The meeting's summary (the server's built-in one) and going live.
  await host.eval(() => { __mymeet.run('summary'); });
  await host.waitFor(() => document.querySelector('.web-popup [data-summary-text] h3'), { timeout: 10000 });
  await shot(host, lang, 'summary.png');
  await closePopups(host);
  await host.eval(() => { __mymeet.run('live'); });
  await host.waitFor(() => document.querySelector('.web-popup [data-live-page]'), { timeout: 5000 });
  await host.eval(() => { document.querySelector('.web-popup [data-live-page]').click(); });
  await host.waitFor(() => document.querySelector('.web-popup [data-live-url]'), { timeout: 10000 });
  await host.eval(() => { const i = document.querySelector('.web-popup [data-live-rtmp]'); if (i) i.value = 'rtmp://live.example.com/app'; });
  await sleep(500);
  await shot(host, lang, 'live.png');
  await host.eval(() => { document.querySelector('.web-popup [data-live-page]').click(); });
  await host.waitFor(() => !__mymeet.session.m?.live?.on, { timeout: 10000 });
  await closePopups(host);

  await host.eval(() => { __mymeet.session.endForAll(); });
  await sleep(500);
}

try {
  for (const lang of ['ko', 'en']) {
    console.log(lang);
    await pictures(lang);
    for (const b of browsers.splice(0)) await b.close().catch(() => {});
  }
} finally {
  for (const b of browsers) await b.close().catch(() => {});
}
process.exit(0);
