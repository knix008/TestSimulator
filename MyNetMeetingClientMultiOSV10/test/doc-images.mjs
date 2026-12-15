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
  ko: { title: '주간 회의', chat: ['안녕하세요! 오늘 안건 공유드릴게요.', '네, 화면 공유 부탁드립니다.'], poll: ['점심 메뉴는?', ['한식', '중식', '양식']], question: '다음 배포 일정은 언제인가요?', answer: '다음 주 금요일입니다.', notes: '# 주간 회의\n\n1. 지난주 진행 상황\n2. 배포 일정\n3. 기타', rooms: ['기획', '개발'], sticky: '아이디어', slide: '이번 분기 계획', lines: ['새 화면 공개', '고객 설문', '금요일 배포'], fact: '이번 배포 예산은 420만 원이고, 보고서는 금요일까지입니다.', ask: '배포 예산은 얼마인가요?', boards: ['제품 로드맵', '아이디어 모음'], file: '주간 계획.txt', teamText: '이번 주 계획입니다. 확인해 주세요.', reply: '확인했습니다. 금요일에 시작하겠습니다.', say: ['자료가 보기 좋았습니다.', '다음에는 조금 더 짧게 하면 좋겠습니다.'] },
  en: { title: 'Weekly sync', chat: ['Hi all! Sharing today\'s agenda.', 'Great, please share your screen.'], poll: ['Lunch today?', ['Korean', 'Chinese', 'Italian']], question: 'When is the next release?', answer: 'Next Friday.', notes: '# Weekly sync\n\n1. Last week\n2. Release plan\n3. Other', rooms: ['Planning', 'Engineering'], sticky: 'Idea', slide: 'Plan for this quarter', lines: ['Open the new screens', 'Ask our customers', 'Release on Friday'], fact: 'The budget for this release is 4,200 and the report is due on Friday.', ask: 'What is the budget for the release?', boards: ['Product road map', 'Ideas'], file: 'plan of the week.txt', teamText: 'Here is the plan for this week. Please have a look.', reply: 'Read it. I will start on Friday.', say: ['The slides were easy to follow.', 'A little shorter next time, please.'] },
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

  // Sharing: a page of slides, a part of it, the presenter on top.
  await host.eval(async (title, lines) => {
    const c = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    const g = c.getContext('2d');
    const draw = () => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1280, 720);
      g.fillStyle = '#0f4c81'; g.fillRect(0, 0, 1280, 130);
      g.fillStyle = '#ffffff'; g.font = '700 56px system-ui, sans-serif'; g.fillText(title, 60, 86);
      g.fillStyle = '#24313f'; g.font = '400 36px system-ui, sans-serif';
      lines.forEach((l, i) => g.fillText(`• ${l}`, 60, 220 + i * 70));
      [150, 230, 190, 310].forEach((h, i) => { g.fillStyle = ['#8fc1e3', '#5a9bd4', '#2f75b5', '#0f4c81'][i]; g.fillRect(720 + i * 120, 620 - h, 84, h); });
    };
    draw();
    globalThis.__slide = setInterval(draw, 200);
    navigator.mediaDevices.getDisplayMedia = async () => c.captureStream(10);
    await __mymeet.session.startScreen();
  }, T.slide, T.lines);
  await guest.waitFor(() => [...document.querySelectorAll('.stage .tile[data-kind="screen"] video')].some((v) => v.videoWidth > 900), { timeout: 20000, message: 'the shared slide' });
  await host.eval(() => { __mymeet.run('shareRegion'); });
  await host.waitFor(() => document.querySelector('[data-region-box]')?.offsetWidth > 50, { timeout: 5000 });
  await shot(host, lang, 'share-part.png');
  await closePopups(host);
  await host.eval(() => { __mymeet.app.updateSettings({ showRightPanel: false }); });
  await guest.eval(() => { __mymeet.app.updateSettings({ showRightPanel: false }); });
  await host.eval(() => { document.querySelector('[data-act="share-face"]').click(); });
  await sleep(2500);
  await shot(guest, lang, 'share-face.png');
  await host.eval(() => { clearInterval(globalThis.__slide); document.querySelector('[data-act="share-stop"]').click(); });

  // Sign language: the second person interprets.
  const interpreter = await host.eval((n) => [...__mymeet.session.people.values()].find((p) => p.name === n).id, guestName);
  await host.eval((id) => { __mymeet.session.hostAction('sign', { ids: [id] }); }, interpreter);
  await third.waitFor(() => document.querySelector('.sign-view video')?.videoWidth > 0, { timeout: 15000 });
  await third.eval(() => { __mymeet.app.updateSettings({ showRightPanel: false }); });
  await shot(third, lang, 'sign.png');
  await host.eval(() => { __mymeet.session.hostAction('sign', { ids: [] }); });

  // Questions about the meeting, the kept whiteboards.
  await guest.eval((t) => { __mymeet.session.sendChat(0, t); }, T.fact);
  await sleep(400);
  await host.eval(() => { __mymeet.run('ask'); });
  await host.waitFor(() => document.querySelector('[data-ask-text]'), { timeout: 5000 });
  await host.eval((q) => { document.querySelector('[data-ask-text]').value = q; document.querySelector('[data-ask-send]').click(); }, T.ask);
  await host.waitFor(() => __mymeet.session.answers[0]?.done, { timeout: 15000 });
  await shot(host, lang, 'ask.png');
  await closePopups(host);
  await host.waitFor(() => __mymeet.session.team?.open, { timeout: 8000 });
  await host.eval(() => { __mymeet.run('boards'); });
  await host.waitFor(() => document.querySelector('[data-board-name]'), { timeout: 5000 });
  for (const [i, name] of T.boards.entries()) {
    await host.eval((n) => { document.querySelector('[data-board-name]').value = n; document.querySelector('[data-board-act="new"]').click(); }, name);
    await host.waitFor((n) => document.querySelectorAll('[data-board-row]').length >= n, { timeout: 5000 }, i + 1);
  }
  await shot(host, lang, 'boards.png');
  await host.eval(async () => { const { boards } = await __mymeet.session.boardsList(); for (const b of boards) await __mymeet.session.boardDelete(b.id); });
  await closePopups(host);

  // Team chat: a thread.
  for (const p of [host, guest]) await p.waitFor(() => __mymeet.session.team?.open, { timeout: 8000 });
  const other = await guest.eval(() => __mymeet.session.team.me);
  await host.waitFor((k) => __mymeet.session.team.users.has(k), { timeout: 5000 }, other);
  const dm = await host.eval((k) => __mymeet.session.teamDm(k), other);
  await guest.eval(() => { __mymeet.run('page:team'); });
  await guest.waitFor(() => __mymeet.session.team?.channels?.size > 0, { timeout: 5000 });
  await guest.eval((id) => { __mymeet.onAct('team-open', { dataset: { value: String(id) } }); }, dm);
  await host.eval(() => { __mymeet.run('page:team'); });
  await host.eval((id) => { __mymeet.onAct('team-open', { dataset: { value: String(id) } }); }, dm);
  await host.waitFor(() => document.querySelector('[data-team-conv] [data-team-text]'), { timeout: 5000 });
  await host.eval((id, name, text) => __mymeet.session.teamUpload(id, new File([text], name, { type: 'text/plain' }), { text }), dm, T.file, T.teamText);
  await guest.waitFor(() => document.querySelector('.team-msg .chat-file'), { timeout: 6000 });
  const mid = await guest.eval((c) => __mymeet.session.team.messages.get(c).at(-1).id, dm);
  await guest.eval((m) => { __mymeet.onAct('team-reaction', { dataset: { value: `${m} 👍` } }); __mymeet.onAct('team-thread', { dataset: { value: String(m) } }); }, mid);
  await guest.waitFor(() => document.querySelector('[data-team-thread] [data-thread-text]'), { timeout: 5000 });
  await guest.eval((t) => { document.querySelector('[data-thread-text]').value = t; document.querySelector('[data-act="thread-send"]').click(); }, T.reply);
  await host.waitFor((m) => document.querySelector(`[data-team-msg="${m}"] .team-replies`), { timeout: 5000 }, mid);
  await host.eval(() => { document.querySelector('.team-replies').click(); });
  await host.waitFor((t) => document.querySelector('[data-thread-body]')?.textContent.includes(t), { timeout: 5000 }, T.reply);
  await shot(host, lang, 'team.png');
  await host.eval(() => { __mymeet.run('page:meeting'); });

  // The survey: written, then its results.
  await host.eval(() => { __mymeet.run('survey'); });
  await host.waitFor(() => document.querySelectorAll('[data-survey-list] .survey-q').length === 2, { timeout: 5000 });
  await shot(host, lang, 'survey-edit.png');
  await host.eval(() => { document.querySelector('.web-popup [data-ok]').click(); });
  await host.waitFor(() => __mymeet.session.m.settings.survey?.questions?.length === 2, { timeout: 5000 });
  const { hostKey } = await host.eval(() => ({ hostKey: __mymeet.session.hostKey }));
  await host.eval(() => { __mymeet.session.endForAll(); });
  for (const [p, star, text] of [[guest, 5, T.say[0]], [third, 4, T.say[1]]]) {
    await p.waitFor(() => document.querySelector('.web-popup [data-star="4"]'), { timeout: 8000 });
    await p.eval((n, t) => { document.querySelector(`.web-popup [data-star="${n}"]`).click(); document.querySelector('.web-popup [data-item] textarea').value = t; document.querySelector('.web-popup [data-ok]').click(); }, star, text);
    await p.waitFor(() => !document.querySelector('.web-popup [data-star]'), { timeout: 5000 });
  }
  await host.waitFor((c, k) => __mymeet.session.surveyResults({ code: c, hostKey: k }).then((r) => r.runs[0]?.answers.length === 2), { timeout: 8000 }, code, hostKey);
  await host.eval(() => { __mymeet.run('page:home'); });
  await host.waitFor(() => document.querySelector('[data-act="survey-results"]'), { timeout: 5000 });
  await host.eval(() => { document.querySelector('[data-act="survey-results"]').click(); });
  await host.waitFor(() => document.querySelector('[data-run] .survey-bar'), { timeout: 5000 });
  await shot(host, lang, 'survey-results.png');
  await closePopups(host);

  // Two-step sign-in (an example key: nobody's account).
  await host.eval(() => {
    const s = __mymeet.session;
    s.welcome.account = { name: 'Example', email: 'user@example.org', hasPassword: true, twoFactor: false };
    s.totpStart = async () => ({ secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', uri: 'otpauth://totp/MyNetMeeting:user@example.org?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=MyNetMeeting' });
    __mymeet.run('twoStep');
  });
  await host.waitFor(() => document.querySelector('.web-popup [data-secret]'), { timeout: 5000 });
  await shot(host, lang, 'two-step.png');
  await sleep(300);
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
