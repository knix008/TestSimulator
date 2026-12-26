// What happens in the tutorial video (cargo xtask video). A step is [chapter, sentence, acts]; an act
// is done by a real mouse and keyboard: click, move, type, key, wait, gone, show, hold, or run (one of
// `acts` below). common.js of the page tests stands before this.
const ko = LANG === 'ko'; const T = (k, e) => (ko ? k : e);
const find = (sel) => { const [s, words] = sel.split(' :has '); const all = $$(s).filter((e) => e.getClientRects().length); return words ? all.find((e) => e.textContent.includes(words)) : all[0]; };
const place = (sel) => {
  const e = find(sel); if (!e) return null;
  e.scrollIntoView({ block: 'nearest' });
  const r = e.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, top: r.top, width: r.width, height: r.height };
};
const seen = (sel) => Boolean(find(sel));
const pick = (sel, words) => { const e = $(sel); set(e, [...e.options].find((o) => o.textContent.includes(words)).value); };
/** A picture of the guide over everything: windows of the other program. */
const picture = async (name) => {
  $('#film-picture')?.remove(); if (!name) return;
  const at = document.createElement('div'); at.id = 'film-picture'; at.style.cssText = 'position:fixed;inset:0;z-index:99999;display:grid;place-items:center;background:linear-gradient(135deg,#dbe6fb,#aebfe4)';
  const i = document.createElement('img'); i.src = `./doc/images/${LANG}/${name}.webp`; i.style.cssText = 'max-width:92%;max-height:92%;border-radius:12px;box-shadow:0 18px 60px rgba(20,30,70,.4)'; await i.decode(); at.append(i); document.body.append(at);
};
let sn;
const acts = {
  examples: async () => { await wait('doors', () => $$('.door').length === 4); await wait('online', async () => { const [d] = await api('GET', 'devices'); sn = d.sn; return d.online && !d.waiting; }); },
  group: async () => { const l = [...$$('[data-dialog=person] [data-g]')].find((x) => x.closest('label').textContent.includes(T('전 직원', 'Everybody'))); if (!l.checked) l.click(); await sleep(400); },
  synced: async () => { await wait('settled', async () => (await api('GET', 'devices')).every((d) => d.online && !d.waiting)); },
  newcomer: async () => { pick('[data-dialog=tap] [data-k=pin]', '1009'); await sleep(500); },
  server: async () => { pick('[data-dialog=tap] [data-k=door]', T('서버실', 'Server room')); await sleep(500); },
  camera: async () => { const d = $('[data-dialog=camera-edit]'); set($('[data-k=address]', d), 'http://127.0.0.1:8719/onvif/device_service'); await sleep(900); set($('[data-k=address]', d), CAMERA); set($('[data-k=password]', d), 'camera'); },
  record: async () => { set($('[data-record]'), 'event'); await sleep(600); },
  link: async () => { const [cam] = await api('GET', 'cameras'); const [door] = await api('GET', 'doors'); await api('PUT', `doors/${door.id}`, { ...door, camera: cam.id }); await sleep(2500); },
  traffic: async () => { for (const [pin, d] of [['1001', 1], ['1005', 1], ['1002', 1], ['999999999', 1], ['1009', 1]]) { await api('POST', 'tap', { sn, pin, door: d }); await sleep(900); } },
  from: async () => { set(await wait('the field', () => $('[data-f=from]')), new Date(Date.now() - 14 * 864e5).toLocaleDateString('sv')); await wait('days', () => $$('#rows [data-row]').length > 30); },
  denied: async () => { set(await wait('the field', () => $('[data-f=class]')), 'denied'); await sleep(700); },
  pictured: async () => { set($('[data-f=class]'), ''); set($('[data-f=picture]'), true); await sleep(900); },
  film: async () => { await wait('a film', async () => (await api('GET', 'recordings')).rows[0]?.frames > 8, 40000); },
  happen: async () => { pick('[data-dialog=happen] [data-k=what]', T('문이 강제로', 'forced')); await sleep(500); },
  osdp: async () => { set($('[data-dialog=virtual] [data-k=osdp]'), '1'); set($('[data-dialog=virtual] [data-k=name]'), T('OSDP 컨트롤러', 'OSDP controller')); await sleep(700); },
  controller: async () => { await wait('there', () => $$('.device').some((x) => /OSDP/.test(x.textContent) && !/오프라인|Offline/.test(x.textContent))); await acts.synced(); },
  secured: async () => { await wait('encrypted', () => /암호화 연결됨|encrypted/.test(text('[data-dialog=tap] .lines'))); pick('[data-dialog=tap] [data-k=pin]', '1001'); await sleep(500); },
  https: async () => { set(await wait('the field', () => $('.page [data-k=on]')), true); await sleep(500); },
  cam1: () => picture('camera-window'), cam2: () => picture('face-window'), cam3: () => picture('face-register'), cam4: () => picture('connect'), over: () => picture(''),
  quiet: async () => { const n = $('#notice'); if (n) n.className = ''; },
};
const nav = (v) => ['click', `#nav [data-view=${v}]`];
const btn = (d, b) => ['click', `[data-dialog="${d}"] [data-b="${b}"]`];
const START = T('시작', 'Start'), PEOPLE = T('사람과 권한', 'People and rights'), DOOR = T('문과 단말기', 'Doors and terminals'), CAM = T('카메라', 'Cameras'), ZONE = T('구역과 화재', 'Zones and fire'), VISIT = T('방문자', 'Visitors'), WORK = T('근태', 'Working time'), LOG = T('기록과 녹화', 'Events and film'), ASK = T('AI에게 묻기', 'Ask the AI'), FACE = T('카메라 프로그램', 'Camera program'), SET = T('설정', 'Settings'), END = T('마무리', 'The end');
const steps = () => [
  [START, T('MyOfficeStation은 문, 사람, 단말기, 카메라를 한곳에서 관리하는 출입 관리 프로그램입니다.', 'MyOfficeStation looks after doors, people, terminals and cameras in one place.'), [['hold', 5000]]],
  [START, T('처음에는 이름과 비밀번호가 모두 admin 입니다. 둘 다 나중에 바꿀 수 있습니다.', 'At first the name and the password are both admin. You can change both later.'), [['type', '#enter [name=name]', 'admin'], ['type', '#enter [name=password]', 'admin'], ['click', '#enter button[type=submit]'], ['wait', '#view.monitor'], ['wait', '#remind'], ['show', '#remind'], ['hold', 1500], ['click', '#remind [data-act=later]']]],
  [START, T('‘예제 데이터 넣기’를 누르면 가상 단말기와 사람들이 생겨 바로 연습할 수 있습니다.', 'Press Add examples: a virtual terminal and people appear, ready to practise with.'), [['click', '#view [data-act=demo]'], ['run', 'examples'], ['hold', 1500]]],
  [PEOPLE, T('‘사용자’에서 새 사람을 등록합니다. 이름과 부서를 적습니다.', 'Add somebody under People: a name and a department.'), [nav('people'), ['click', '#view .head [data-act=new]'], ['type', '[data-dialog=person] [data-k=name]', T('강새롬', 'Robin Kang')], ['type', '[data-dialog=person] [data-k=pin]', '1009'], ['type', '[data-dialog=person] [data-k=department]', T('개발팀', 'Development')]]],
  [PEOPLE, T('카드 번호를 적고 출입 그룹을 고른 뒤 저장하면, 알맞은 단말기로 바로 보내집니다.', 'Enter a card, choose an access group and save: the terminals concerned know it at once.'), [['type', '[data-dialog=person] [data-k=card]', '7009009'], ['run', 'group'], btn('person', 'ok'), ['gone', '[data-dialog=person]']]],
  [PEOPLE, T('‘출입 권한’의 그룹은 어느 문을 어느 시간에 열 수 있는지 정합니다.', 'Under Access, a group says which doors open, and at what hours.'), [nav('access'), ['wait', '.item'], ['show', '.halves'], ['hold', 2500]]],
  [DOOR, T('‘단말기’에는 실제 단말기와 가상 단말기가 함께 나옵니다. ‘출입 해 보기’로 시험합니다.', 'Terminals shows real and virtual ones. Try to enter tests a door.'), [nav('devices'), ['wait', '.device'], ['run', 'synced'], ['click', '.device [data-act=tap]'], ['wait', '[data-dialog=tap]'], ['run', 'newcomer'], btn('tap', 'try'), ['wait', '.result .badge'], ['show', '.result'], ['hold', 1500]]],
  [DOOR, T('권한이 없는 문에서는 거부됩니다.', 'At a door without rights the answer is no.'), [['run', 'server'], btn('tap', 'try'), ['hold', 800], ['show', '.result'], ['hold', 1500], btn('tap', 'ok')]],
  [DOOR, T('‘모니터’에서 문을 원격으로 열고, 들어오고 나가는 사람을 실시간으로 봅니다.', 'Monitor opens doors from afar and shows who comes and goes, live.'), [nav('monitor'), ['click', '.door [data-act=open]'], ['hold', 1800], ['run', 'quiet']]],
  [CAM, T('‘카메라’에 ONVIF 주소와 비밀번호를 넣으면 카메라가 연결됩니다.', 'Under Cameras, an ONVIF address and a password connect a camera.'), [nav('cameras'), ['click', '#view .head [data-act=new]'], ['wait', '[data-dialog=camera-edit]'], ['type', '[data-dialog=camera-edit] [data-k=name]', T('로비 카메라', 'Lobby camera')], ['run', 'camera'], btn('camera-edit', 'ok'), ['wait', '.cam img'], ['hold', 1500]]],
  [CAM, T('‘기록이 있을 때’를 고르면 누가 출입할 때마다 앞뒤 장면을 녹화합니다.', 'Choose Around events, and the moments before and after every entry are recorded.'), [['move', '[data-record]'], ['run', 'record'], ['run', 'link']]],
  [ZONE, T('‘구역’은 지금 안에 누가 있는지 보여 줍니다. 재입장 막기와 정원도 여기서 정합니다.', 'Zones shows who is inside right now. Anti-passback and the most people allowed are set here.'), [['run', 'traffic'], nav('zones'), ['wait', '.folk [data-pin]'], ['show', '.zone'], ['hold', 2500]]],
  [ZONE, T('화재 경보를 울리면 정한 문이 계속 열려 있고, 안에 있던 사람의 명단이 나옵니다.', 'In a fire alarm the chosen doors stay open, and everybody inside is listed.'), [['click', '.zone [data-act=fire]'], ['hold', 900], ['click', '.dialog footer .primary'], ['wait', '.zone.burning'], ['hold', 1500]]],
  [ZONE, T('대피한 사람을 ‘안전 확인’으로 표시하고, 끝나면 경보를 끝냅니다.', 'Mark whoever is safe, and end the alarm when it is over.'), [['click', '.burning [data-act=safe]'], ['hold', 700], ['click', '.burning [data-act=safe]'], ['hold', 900], ['click', '.burning [data-act=off]'], ['gone', '.burning'], ['run', 'quiet']]],
  [ZONE, T('‘경비 시작’을 누르면 그 문으로는 아무도 들어갈 수 없고, 억지로 열리면 침입 경보가 납니다.', 'Guard it: nobody gets in through those doors, and forcing one raises an intrusion alarm.'), [['click', '.zone [data-act=arm]'], ['wait', '.zone [data-act=disarm]'], ['hold', 2500], ['click', '.zone [data-act=disarm]'], ['wait', '.zone [data-act=arm]'], ['run', 'quiet']]],
  [ZONE, T('‘도면’은 문과 구역을 건물 그림 위에 보여 줍니다. 문을 눌러 열거나 잠급니다.', 'Floor plans shows doors and zones on the building. Click a door to open or lock it.'), [nav('plans'), ['wait', '.spot'], ['hold', 1500], ['click', '.spot'], ['wait', '.menu'], ['hold', 2000], ['key', 'Escape'], ['gone', '.menu']]],
  [ZONE, T('‘자동 동작’은 일이 생기면 메일을 보내거나 문을 잠그는 일을 저절로 합니다.', 'Automatic does things by itself when something happens: send a mail, lock the doors.'), [nav('rules'), ['wait', '#view.rules .cards'], ['click', '#view .head [data-act=new]'], ['wait', '[data-dialog=rule]'], ['type', '[data-dialog=rule] [data-k=name]', T('경보가 나면 알리기', 'Tell about alarms')], ['type', '[data-dialog=rule] [data-part=to]', 'guard@example.com'], ['show', '[data-dialog=rule] .does'], ['hold', 2000], btn('rule', 'ok'), ['wait', '.rule'], ['hold', 1500]]],
  [VISIT, T('방문을 열고 ‘QR 출입증’을 누르면, 방문자가 단말기에 보일 코드가 나옵니다.', 'Open a visit and press QR pass for a code that the visitor shows at the terminal.'), [nav('visitors'), ['wait', '#view.visitors #rows [data-row]'], ['click', '#rows [data-row]'], ['wait', '[data-dialog=visitor]'], btn('visitor', 'pass'), ['wait', '[data-dialog=pass]'], ['hold', 3000], btn('pass', 'ok'), ['gone', '[data-dialog=pass]'], btn('visitor', ''), ['gone', '[data-dialog=visitor]']]],
  [VISIT, T('‘방문자’에서 예정된 손님이 오면 ‘도착’을 누릅니다. 정한 시간 동안만 문이 열립니다.', 'When an expected visitor comes, press Arrived. Doors open for them only until their time is over.'), [nav('visitors'), ['click', '#rows [data-act=arrive]'], ['wait', '#rows [data-act=leave]'], ['hold', 1500]]],
  [VISIT, T('‘퇴장’을 누르면 단말기에서 곧바로 지워집니다.', 'Press Left, and they are removed from the terminals at once.'), [['click', '#rows [data-act=leave]'], ['hold', 1500], ['run', 'quiet']]],
  [WORK, T('‘근태’는 출입 기록으로 지각, 조퇴, 연장 근무를 계산합니다.', 'Working time works out who was late, left early or stayed longer, from the entries.'), [nav('attendance'), ['run', 'from'], ['hold', 2000]]],
  [WORK, T('‘집계’는 사람별 합계이고, ‘근무 규칙’에서 근무제·공휴일·휴가를 정합니다.', 'Sums adds it up per person; Rules holds shifts, holidays and leave.'), [['click', '[data-tab=sums]'], ['hold', 2200], ['click', '[data-tab=rules]'], ['wait', '[data-act=shift-edit]'], ['hold', 1800]]],
  [LOG, T('‘기록’에서는 문, 사람, 결과, 날짜로 걸러 찾고 CSV로 내보냅니다.', 'Events can be filtered by door, person, result and day, and exported as CSV.'), [nav('events'), ['wait', '#rows [data-row]'], ['run', 'denied'], ['hold', 1200], ['run', 'pictured']]],
  [LOG, T('사진이 있는 기록을 누르면 그때의 사진이 나오고, ‘녹화 보기’로 영상을 봅니다.', 'Click an event to see its picture; Recording plays the film.'), [['run', 'film'], ['click', '#rows [data-row] :has ' + T('정문', 'Main door')], ['wait', '[data-dialog=event] img'], ['hold', 1500], btn('event', 'film'), ['wait', '[data-dialog=player]'], ['hold', 5000], btn('player', 'ok')]],
  [ASK, T('‘AI에게 묻기’에 평소 말로 물어봅니다. AI를 연결하지 않아도 내장 규칙으로 답합니다.', 'Ask the AI in your own words. Without an AI service, built-in rules answer.'), [['click', '#bar [data-act=chat]'], ['type', '#chat textarea', T('최근 14일간 문별 출입 횟수', 'Entries per door in the last 14 days')], ['key', 'Enter'], ['wait', '#chat .bars'], ['hold', 1800]]],
  [ASK, T('답에 있는 단추를 누르면 그 화면으로 바로 갑니다.', 'The button in the answer leads straight to that view.'), [['type', '#chat textarea', T('지금 안에 있는 사람', 'Who is inside now')], ['key', 'Enter'], ['wait', '#chat .answer:last-child [data-act=chat-go]'], ['click', '#chat .answer:last-child [data-act=chat-go]'], ['wait', '#view.zones'], ['hold', 1500], ['click', '#chat header [data-act=chat]']]],
  [DOOR, T('가상 단말기로 강제 열림, 협박, 화재 입력 같은 상황도 만들어 볼 수 있습니다.', 'A virtual terminal can also play a forced door, duress or a fire input.'), [nav('devices'), ['wait', '.device'], ['click', '.device [data-act=happen]'], ['wait', '[data-dialog=happen]'], ['run', 'happen'], btn('happen', 'try'), ['hold', 1800], btn('happen', 'ok'), ['run', 'quiet']]],
  [DOOR, T('컨트롤러에 OSDP 카드 리더를 단 구성도 가상으로 시험합니다. 리더와는 암호화해 주고받습니다.', 'A controller with OSDP card readers can be tried as well; readers are spoken to encrypted.'), [['click', '#view [data-act=virtual]'], ['wait', '[data-dialog=virtual]'], ['run', 'osdp'], ['click', '[data-dialog=virtual] footer .primary'], ['run', 'controller'], ['click', '.device :has OSDP'], ['run', 'reader'], ['wait', '[data-dialog=tap]'], ['run', 'secured'], btn('tap', 'try'), ['wait', '.result .badge'], ['hold', 1500], btn('tap', 'ok')]],
  [FACE, T('카메라는 따로 도는 프로그램입니다. 웹캠을 ONVIF 카메라로 만들어 줍니다.', 'The camera is a program of its own. It turns a webcam into an ONVIF camera.'), [['run', 'cam1'], ['hold', 4000]]],
  [FACE, T('‘얼굴 인식기’로 바꾸면 문 앞의 얼굴을 알아보고 문을 엽니다.', 'As a face terminal it knows who stands at the door, and opens it.'), [['run', 'cam2'], ['hold', 4000]]],
  [FACE, T('얼굴은 본인의 동의를 받고 등록합니다. 고개를 돌리게 해 사진을 막는 설정도 있습니다.', 'Faces are registered with consent. A turn of the head can be asked for, which stops photos.'), [['run', 'cam3'], ['hold', 4500]]],
  [SET, T('실제 단말기는 메뉴에서 이 서버의 주소와 포트 8718을 넣고, 여기서 승인하면 연결됩니다.', 'For a real terminal, enter this server’s address and port 8718 in its menu, then approve it here.'), [['run', 'cam4'], ['hold', 4500], ['run', 'over']]],
  [SET, T('‘설정’의 로그인 계정에서 이름과 비밀번호를 바꾸고, 관리자와 사용자를 추가합니다.', 'Under Settings, Accounts changes your name and password and adds administrators and users.'), [nav('settings'), ['click', '.settings nav button :has ' + T('로그인 계정', 'Accounts')], ['wait', '.page [data-act=add]'], ['show', '.page'], ['hold', 2200]]],
  [SET, T('‘보안 연결’을 켜면 단말기와 서버 사이가 HTTPS로 암호화됩니다.', 'Encryption turns on HTTPS between terminals and the server.'), [['click', '.settings nav button :has ' + T('보안 연결', 'Encryption')], ['wait', '.page [data-k=on]'], ['run', 'https'], ['click', '.page [data-act=save]'], ['wait', '.page code'], ['hold', 1500]]],
  [SET, T('데이터베이스는 다섯 가지 중에서 고르고, 예비 데이터베이스로 이중화할 수 있습니다.', 'Choose among five databases, with a standby that takes over.'), [['click', '.settings nav button :has ' + T('데이터베이스', 'Database')], ['wait', '.page[data-of=database] h2, .page[data-of=database] h3, .page[data-of=database] table'], ['hold', 2500]]],
  [END, T('자세한 내용은 ‘도움말’의 사용 설명서와 튜토리얼에 있습니다. 이제 직접 해 보세요.', 'The guide and the tutorial under Help tell more. Now try it yourself.'), [nav('help'), ['wait', '.reader article h2'], ['hold', 4500]]],
];
acts.reader = async () => { act('tap', $$('.device').find((x) => /OSDP/.test(x.textContent))); };
const film = { steps, acts, place, seen, begin: async () => { await wait('form', () => $('#enter')); if ((document.documentElement.lang === 'ko') !== ko) { act('language'); await sleep(300); } window.__app.setLook({ theme: 'light' }); for (const n of ['name', 'password']) $(`[name=${n}]`).value = ''; } };
