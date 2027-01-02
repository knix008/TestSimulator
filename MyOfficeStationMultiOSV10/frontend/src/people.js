// People: who may come in, by which card, face or number.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, form, pickFile, say, showMenu } from './ui.js';
import { del, get, may, post, put } from './api.js';
import * as departments from './departments.js';
import * as bulk from './bulk.js';
import { badge, empty, head, jpeg, rowsDo, showPass, table, today } from './kit.js';

let host; let app; let all = []; let groups = []; let shifts = []; let deps = []; let f = {}; let marked = new Set();
/** Rows drawn at once; the rest is found by searching. */
const MOST = 1000;
export async function draw(h, a) {
  host = h; app = a; f = { ...a.filters };
  [all, groups, { shifts }, deps] = await Promise.all([get('people'), get('groups'), get('shifts'), departments.load()]);
  if (!host.isConnected) return;
  const edit = may('operator', 'people'); marked = new Set([...marked].filter((id) => all.some((p) => p.id === id)));
  host.innerHTML = `${head(L('사용자', 'People'), `${edit ? button('new', 'plus', L('새 사용자', 'New person'), { cls: 'primary' }) + button('dep-new', 'tree', L('부서 추가', 'Add a department')) + '<i class="line"></i>' + button('import', 'import', L('대량 등록·업데이트 (CSV, JSON)', 'Import or update many (CSV, JSON)')) + button('export', 'export', L('내보내기 (CSV, JSON)', 'Export (CSV, JSON)')) + button('faces', 'face', L('얼굴 사진 여러 장 등록', 'Register many faces')) + '<i class="line"></i>' + button('move', 'swap', L('고른 사람을 다른 부서로', 'Move the marked to a department')) + button('send', 'send', L('단말기로 보내기', 'Send to terminals')) + '<i class="line"></i>' + button('lost', 'lost', L('분실 카드', 'Lost cards')) : ''}`)}
    <div class="folks"><aside class="card tree"></aside><div class="folks-list"><div class="filters"><label class="find">${icon('search')}<input type="search" data-f="text" placeholder="${L('이름, 번호, 카드, 직위로 찾기', 'Find by name, number, card, title')}" value="${esc(f.text ?? f.person ?? '')}"></label>
    <select data-f="group" aria-label="${L('출입 그룹', 'Access group')}"><option value="">${L('모든 출입 그룹', 'All access groups')}</option>${groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select>${edit ? `<label class="tick"><input type="checkbox" data-all><span>${L('모두 고르기', 'Mark all')}</span></label>` : ''}<i class="grow"></i><output></output></div><section class="card scroll" id="rows"></section></div></div>`;
  host.addEventListener('input', (e) => { if (e.target.dataset.f) { f[e.target.dataset.f] = e.target.value; delete f.person; fill(); } });
  host.addEventListener('change', (e) => {
    if ('all' in e.target.dataset) { marked = new Set(e.target.checked ? shown().map((p) => p.id) : []); fill(); }
    if (e.target.dataset.mark) { const id = Number(e.target.dataset.mark); if (e.target.checked) marked.add(id); else marked.delete(id); count(); }
  });
  if (f.person) f.text = f.person;
  host.addEventListener('click', act);
  rowsDo($('#rows', host), (id) => (edit ? editPerson(all.find((p) => String(p.id) === id)) : app.go('events', { person: all.find((p) => String(p.id) === id).name })));
  branches(); fill();
}
const branches = () => { $('.tree', host).innerHTML = departments.tree(deps, f.department ?? '', all.length, may('operator', 'people')); };
/** A department of the tree with those below it; words from elsewhere (the chat) as a part of the way. */
const belongs = (p) => !f.department || (deps.some((d) => d.path === f.department) ? departments.under(p.department, f.department) : p.department.includes(f.department));
const shown = () => { const t = (f.text ?? '').toLowerCase(); return all.filter((p) => (!t || [p.name, p.pin, p.card, p.title].some((v) => v.toLowerCase().includes(t))) && belongs(p) && (!f.group || p.groups.includes(Number(f.group)))); };
function count() {
  const n = shown().length; $('output', host).textContent = marked.size ? L(`${n}명 중 ${marked.size}명 고름`, `${marked.size} of ${n} marked`) : L(`${n}명`, `${n} people`);
  const b = $('[data-act=move]', host); if (b) b.disabled = !marked.size;
}
const state = (p) => (!p.active ? badge('info', L('중지', 'Off')) : p.ends && p.ends < today() ? badge('denied', L('만료', 'Expired')) : p.starts && p.starts > today() ? badge('info', L('시작 전', 'Not yet')) : badge('granted', L('사용', 'Active')));
function fill() {
  const rows = shown();
  count();
  $('#rows', host).innerHTML = rows.length ? table([...(may('operator', 'people') ? [{ label: '', cls: 'mark', cell: (p) => `<input type="checkbox" data-mark="${p.id}" ${marked.has(p.id) ? 'checked' : ''} aria-label="${esc(p.name)}">` }] : []),
    { label: L('번호', 'Number'), cell: (p) => esc(p.pin) }, { label: L('이름', 'Name'), cell: (p) => `<b>${esc(p.name)}</b>` }, { label: L('부서', 'Department'), cell: (p) => (p.department ? `<span title="${esc(p.department)}">${esc(p.department.split('/').join(' › '))}</span>` : '–') }, { label: L('직위', 'Title'), cell: (p) => esc(p.title || '–') },
    { label: L('인증 수단', 'Signs in by'), cell: (p) => `<span class="ways">${p.face ? (p.face_state === 'none' ? `<span class="bad" title="${L('사진에서 얼굴을 찾지 못했습니다', 'No face was found in the photo')}">${icon('face')}</span>` : icon('face')) : ''}${p.card ? icon('card') : ''}${p.hasPassword ? icon('key') : ''}${p.face || p.card || p.hasPassword ? '' : '–'}</span>` },
    { label: L('출입 그룹', 'Access groups'), cell: (p) => esc(groups.filter((g) => p.groups.includes(g.id)).map((g) => g.name).join(', ') || '–') },
    { label: L('기간', 'Valid'), cell: (p) => esc(p.starts || p.ends ? `${p.starts || ''} ~ ${p.ends || ''}` : L('제한 없음', 'Always')) }, { label: L('상태', 'State'), cell: state },
  ], rows.slice(0, MOST)) + (rows.length > MOST ? `<p class="hint more">${L(`처음 ${MOST}명만 보입니다. 찾기나 부서로 좁히세요.`, `Only the first ${MOST} are shown: search, or choose a department.`)}</p>` : '') : empty('people', all.length ? L('조건에 맞는 사람이 없습니다.', 'Nobody matches.') : L('아직 사용자가 없습니다.', 'Nobody yet.'));
}
const again = () => { if (host.isConnected) draw(host, { ...app, filters: f }).catch((e) => say(problem(e), true)); };
async function redraw() { const n = document.createElement('main'); n.id = 'view'; n.className = 'people'; host.replaceWith(n); host = n; again(); }

async function act(e) {
  if (departments.fold(e)) { branches(); return; }
  const way = e.target.closest('[data-way]'); if (way) { f.department = way.dataset.way; branches(); fill(); return; }
  const b = e.target.closest('.btn')?.dataset.act;
  try {
    if (b === 'new') await editPerson(null);
    if (b === 'export') await bulk.exportPeople([...marked], shown().map((p) => p.id), all.length);
    if (b === 'import' && await bulk.importPeople()) redraw();
    if (b === 'faces' && await bulk.facesFromFiles()) redraw();
    if (b === 'send') await bulk.sendPeople([...marked]);
    if (b === 'move') await movePeople();
    const d = deps.find((x) => x.path === f.department);
    if (b === 'dep-new') { const way = await departments.edit(deps, null, d?.id ?? 0); if (way) redraw(); }
    if (b === 'dep-edit' && d) { const way = await departments.edit(deps, d); if (way) { f.department = way; redraw(); } }
    if (b === 'dep-del' && d && await departments.remove(d)) { f.department = d.path.split('/').slice(0, -1).join('/'); redraw(); }
    if (b === 'lost') { await lostCards(); redraw(); }
  } catch (x) { say(problem(x), true); }
}
/** For the menu of the right button. */
export function context(at) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } }; const edit = may('operator', 'people'); const see = may('viewer', 'events');
  const p = all.find((x) => String(x.id) === at.closest('[data-row]')?.dataset.row);
  if (p) {
    const on = marked.has(p.id); const only = (f) => run(async () => { if (!marked.has(p.id)) marked = new Set([p.id]); fill(); await f(); });
    return [...(edit ? [{ icon: 'pen', label: L('사용자 바꾸기', 'Change this person'), run: () => editPerson(p) }, ...(p.active ? [{ icon: 'qr', label: L('QR 출입증', 'QR pass'), run: run(() => showPass('people', p.id)) }] : [])] : []), ...(see ? [{ icon: 'events', label: L('이 사람의 기록', 'Events of this person'), run: () => app.go('events', { person: p.name }) }] : []),
      ...(edit ? [null, { icon: 'check', label: on ? L('고르기 취소', 'Unmark') : L('고르기', 'Mark'), checked: on, run: () => { if (on) marked.delete(p.id); else marked.add(p.id); fill(); } }, { icon: 'swap', label: on && marked.size > 1 ? L(`고른 ${marked.size}명을 다른 부서로`, `Move the ${marked.size} marked`) : L('다른 부서로', 'To another department'), run: only(movePeople) }, { icon: 'send', label: on && marked.size > 1 ? L(`고른 ${marked.size}명을 단말기로 보내기`, `Send the ${marked.size} marked to terminals`) : L('단말기로 보내기', 'Send to terminals'), run: only(() => bulk.sendPeople([...marked])) }, null, { icon: 'trash', label: L('사용자 삭제', 'Delete person'), run: run(async () => { if (await discard(p)) redraw(); }) }] : [])];
  }
  const way = at.closest('.branch')?.querySelector('[data-way]')?.dataset.way; if (way === undefined) return at.closest('.tree') ? [] : null;
  const d = deps.find((x) => x.path === way); const fold = at.closest('.branch').querySelector('[data-fold]'); const to = (w) => { f.department = w; redraw(); };
  return [{ icon: 'people', label: L('이 부서의 사람 보기', 'Show its people'), run: () => { f.department = way; branches(); fill(); } }, ...(fold ? [{ icon: 'tree', label: L('접기·펴기', 'Fold'), run: () => fold.click() }] : []),
    ...(edit ? [null, { icon: 'plus', label: d ? L('아래에 부서 추가', 'Add a department below') : L('부서 추가', 'Add a department'), run: run(async () => { const w = await departments.edit(deps, null, d?.id ?? 0); if (w) redraw(); }) }, ...(d ? [{ icon: 'pen', label: L('부서 바꾸기', 'Change the department'), run: run(async () => { const w = await departments.edit(deps, d); if (w) to(w); }) }, { icon: 'trash', label: L('부서 삭제', 'Delete the department'), run: run(async () => { if (await departments.remove(d)) to(d.path.split('/').slice(0, -1).join('/')); }) }] : [])] : [])];
}
/** Asks, then deletes. True when it is done. */
async function discard(p) {
  if (!(await confirm(L('사용자 삭제', 'Delete person'), L(`‘${p.name}’을(를) 이 프로그램과 모든 단말기에서 지웁니다. 지난 기록은 남습니다.`, `${p.name} is deleted here and on every terminal. Past events stay.`), L('삭제', 'Delete')))) return false;
  await del(`people/${p.id}`); return true;
}
async function movePeople() {
  const v = await form({ id: 'move', icon: 'swap', title: L('다른 부서로', 'To another department'), note: L(`고른 ${marked.size}명을 옮깁니다.`, `Moves the ${marked.size} marked people.`), fields: [{ k: 'department', label: L('부서', 'Department'), type: 'select', value: f.department ?? '', options: [['', L('(부서 없음)', '(none)')], ...deps.map((d) => [d.path, d.path.split('/').join(' › ')])] }], ok: L('옮기기', 'Move') });
  if (v) { await post('people/move', { ids: [...marked], department: v.department }); marked.clear(); redraw(); }
}
/** Cards that open nothing any more; whoever shows one is reported. */
async function lostCards() {
  let list = await get('blocked');
  const paint = (box) => { $('.lost', box).innerHTML = list.length ? table([{ label: L('카드', 'Card'), cell: (c) => esc(c.card) }, { label: L('누구의', 'Whose'), cell: (c) => esc(c.name || '–') }, { label: L('이유', 'Reason'), cell: (c) => esc(c.reason || '–') }, { label: L('신고', 'Reported'), cls: 'time', cell: (c) => esc(c.at.slice(0, 16)) }, { label: '', cls: 'end', cell: () => button('free', 'unlock', L('다시 쓰기', 'Free it'), { text: false, cls: 'bare' }) }], list, 'card') : empty('card', L('신고된 카드가 없습니다.', 'No cards are reported.')); };
  await dialog({
    id: 'lost', icon: 'lost', title: L('분실 카드', 'Lost cards'), width: 660,
    body: `<p class="note">${icon('info')}<span>${L('신고하면 가진 사람에게서 카드가 지워지고, 누가 그 카드를 대면 경보가 납니다.', 'A reported card is taken from its owner, and an alarm is raised when somebody shows it.')}</span></p><div class="pair"><input data-n="card" inputmode="numeric" maxlength="20" placeholder="${L('카드 번호', 'Card number')}" aria-label="${L('카드 번호', 'Card number')}"><input data-n="reason" maxlength="80" placeholder="${L('이유 (예: 분실)', 'Reason (lost, say)')}" aria-label="${L('이유', 'Reason')}">${button('block', 'lost', L('신고', 'Report'))}</div><p class="error" role="alert"></p><div class="lost scroll tall"></div>`,
    buttons: [['', 'check', L('닫기', 'Close'), true]],
    mount: (box) => {
      paint(box);
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]')?.dataset.act; if (b !== 'block' && b !== 'free') return;
        const bad = $('.error', box); bad.textContent = '';
        try {
          if (b === 'block') { await post('blocked', { card: $('[data-n=card]', box).value.trim(), reason: $('[data-n=reason]', box).value }); for (const i of box.querySelectorAll('[data-n]')) i.value = ''; } else await del(`blocked/${e.target.closest('[data-row]').dataset.row}`);
          list = await get('blocked'); paint(box);
        } catch (x) { bad.textContent = problem(x); }
      });
    },
  });
}
async function shoot() {
  let stream; let shot = null;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640 } }); } catch { say(L('이 컴퓨터의 카메라를 쓸 수 없습니다.', 'The camera of this computer cannot be used.'), true); return null; }
  await dialog({ id: 'shoot', icon: 'render', title: L('사진 찍기', 'Take a photo'), width: 560, body: '<div class="live"><video autoplay muted playsinline></video></div>', buttons: [['', 'close', L('취소', 'Cancel')], ['take', 'render', L('찍기', 'Take'), true]], mount: (box) => { $('video', box).srcObject = stream; }, press: async (b, box) => { if (b === 'take') { try { shot = await bulk.small($('video', box)); } catch { return false; } } return true; } });
  stream.getTracks().forEach((t) => t.stop());
  return shot;
}

async function editPerson(p) {
  const u = p ?? { pin: String(all.reduce((m, x) => Math.max(m, Number(x.pin)), 1000) + 1), name: '', department: deps.some((d) => d.path === f.department) ? f.department : '', title: '', card: '', starts: '', ends: '', active: 1, groups: [] };
  let photo; let old = null; let gone = false;
  if (p?.face) old = await get(`people/${p.id}/photo`).catch(() => null);
  const t = (k, label, type = 'text', more = '') => `<label class="field"><span>${label}</span><input type="${type}" data-k="${k}" value="${esc(u[k])}" ${more}></label>`;
  const r = await dialog({
    id: 'person', icon: 'person', title: p ? u.name : L('새 사용자', 'New person'), width: 720,
    body: `<div class="person"><div>${t('name', L('이름', 'Name'), 'text', 'maxlength="80" autofocus')}${t('pin', L('번호', 'Number'), 'text', 'inputmode="numeric" maxlength="9"')}${t('department', L('부서', 'Department'), 'text', `maxlength="240" list="ways" placeholder="${L('본사/연구소/1팀', 'Head office/Lab/Team 1')}"`)}${departments.choices(deps)}${t('title', L('직위', 'Title'), 'text', 'maxlength="60"')}${t('card', L('카드 번호', 'Card number'), 'text', 'inputmode="numeric" maxlength="20"')}<div class="field"><span></span><span class="tools">${button('wiegand', 'card', L('카드에 적힌 번호로', 'From the printed numbers'))}${p?.card ? button('gone', 'lost', L('분실 신고', 'Lost')) : ''}</span></div>
      <label class="field"><span>${L('단말기 비밀번호', 'Terminal password')}</span><input type="password" data-k="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="${p?.hasPassword ? L('그대로 두기', 'Keep as it is') : L('숫자 4~6자리', '4 to 6 digits')}"></label><label class="field" ${shifts.length ? '' : 'hidden'}><span>${L('근무제', 'Shift')}</span><select data-k="shift"><option value="0">${L('기본', 'The usual one')}</option>${shifts.map((x) => `<option value="${x.id}" ${x.id === u.shift ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>${t('starts', L('시작일', 'From'), 'date')}${t('ends', L('종료일', 'Until'), 'date')}
      <label class="tick"><input type="checkbox" data-k="active" ${u.active ? 'checked' : ''}><span>${L('출입 허용', 'May come in')}</span></label></div>
      <div><div class="photo"></div><p class="face-word" role="status"></p><label class="tick"><input type="checkbox" data-k="consent" ${u.consent ? 'checked' : ''}><span>${L('본인이 얼굴 사진 사용에 동의함', 'The person consents to the use of the photo')}</span></label><div class="pair">${button('file', 'open', L('파일', 'File'))}${button('shoot', 'render', L('찍기', 'Take'))}</div><div class="pair">${button('fromcam', 'camera', L('카메라에서', 'From a camera'))}${button('nophoto', 'trash', L('지우기', 'Remove'))}</div>
      <h3>${L('출입 그룹', 'Access groups')}</h3><div class="ticks">${groups.map((g) => `<label class="tick"><input type="checkbox" data-g="${g.id}" ${u.groups.includes(g.id) ? 'checked' : ''}><span>${esc(g.name)}</span></label>`).join('') || `<small>${L('아직 없습니다. ‘출입 권한’에서 만드세요.', 'None yet: make one under Access.')}</small>`}</div></div></div><p class="error" role="alert"></p>`,
    buttons: [...(p ? [['delete', 'trash', L('삭제', 'Delete')], ...(p.active ? [['pass', 'qr', L('QR 출입증', 'QR pass')]] : []), ['events', 'events', L('기록 보기', 'Events')]] : []), ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const word = $('.face-word', box); let checked = null;
      const say2 = (text, cls = '') => { word.textContent = text; word.className = `face-word ${cls}`; };
      const HINTS = { closer: L('얼굴이 작습니다. 더 크게 찍으세요.', 'The face is small: come closer.'), back: L('얼굴이 너무 큽니다.', 'The face is too large.'), middle: L('얼굴이 잘렸습니다.', 'The face is cut off.'), straight: L('정면 사진이 좋습니다.', 'Better look straight ahead.'), upright: L('고개가 기울었습니다.', 'The head is tilted.'), dark: L('사진이 어둡습니다.', 'The photo is dark.'), bright: L('사진이 너무 밝습니다.', 'The photo is too bright.') };
      if (p?.face && p.face_state === 'none') say2(L('이 사진에서 얼굴을 찾지 못했습니다. 다른 사진을 쓰세요.', 'No face was found in this photo: use another one.'), 'bad'); else if (p?.face_state === 'ok') say2(old ? L('얼굴 인식기가 이 얼굴을 알아봅니다.', 'Face terminals know this face.') : L('얼굴 특징만 있습니다 (사진 없음).', 'Only the numbers of the face are here, no photo.'), 'good');
      /** Said before it is saved: whether a terminal could recognize them by this photo. */
      const check = async () => {
        if (!photo || photo === checked) { if (photo === '') say2(''); return; }
        checked = photo; say2(L('얼굴을 확인하는 중…', 'Looking at the face…'));
        const mine = photo; const r = await post('faces/check', { photo, id: p?.id ?? 0 }).catch((x) => ({ error: problem(x) })); if (mine !== photo) return;
        if (r.error) say2(r.error, 'bad'); else if (!r.faces) say2(L('사진에서 얼굴을 찾지 못했습니다.', 'No face was found in the photo.'), 'bad'); else if (r.same) say2(L(`이미 ${r.same.name}(${r.same.pin})(으)로 등록된 얼굴입니다.`, `This face is registered already: ${r.same.name} (${r.same.pin}).`), 'bad'); else if (r.faces > 1) say2(L('여러 명이 있습니다. 가장 큰 얼굴을 씁니다.', 'Several people: the largest face is used.'), 'bad'); else if (r.hint) say2(HINTS[r.hint] ?? r.hint, 'bad'); else say2(L('좋은 얼굴 사진입니다.', 'A good photo of a face.'), 'good');
      };
      const face = () => { const b = photo === '' ? null : photo ?? old; $('.photo', box).innerHTML = b ? `<img src="${jpeg(b)}" alt="${L('얼굴 사진', 'Face photo')}">` : empty('person', L('얼굴 사진 없음', 'No face photo')); const ok = $('[data-k=consent]', box).checked; for (const x of ['file', 'shoot', 'fromcam']) $(`[data-act=${x}]`, box).disabled = !ok; $('[data-act=nophoto]', box).disabled = !b; };
      face();
      box.addEventListener('change', (e) => { if (e.target.dataset.k === 'consent') { if (!e.target.checked) photo = ''; face(); } });
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]')?.dataset.act;
        try {
          if (b === 'file') { const file = await pickFile('image/*', 'url'); if (file) { try { photo = await bulk.small(file.url); } finally { URL.revokeObjectURL(file.url); } } }
          if (b === 'shoot') photo = (await shoot()) ?? photo;
          if (b === 'nophoto') photo = '';
          if (b === 'fromcam') {
            const cams = await get('cameras').catch(() => []); if (!cams.length) { say(L('등록된 카메라가 없습니다.', 'No camera is connected.'), true); return; }
            showMenu(cams.map((c) => ({ icon: 'camera', label: c.name, run: async () => { try { photo = await bulk.small(jpeg(await get(`cameras/${c.id}/frame`))); box.edited = true; face(); await check(); } catch (x) { say(problem(x), true); } } })), e.target.closest('[data-act]')); return;
          }
          if (b === 'gone') { if (await confirm(L('카드 분실 신고', 'Report the card as lost'), L(`‘${u.name}’의 카드 ${p.card}을(를) 못 쓰게 합니다. 누가 대면 경보가 납니다.`, `The card ${p.card} of ${u.name} opens nothing any more; an alarm is raised when it is shown.`), L('신고', 'Report'))) { await post('blocked', { card: p.card, reason: L('분실', 'Lost') }); $('[data-k=card]', box).value = ''; p.card = ''; e.target.closest('[data-act]').hidden = true; gone = true; say(L('카드를 못 쓰게 했습니다.', 'The card is blocked.')); } return; }
          if (b === 'wiegand') {
            const v = await form({ id: 'wiegand', icon: 'card', title: L('카드에 적힌 번호로', 'From the printed numbers'), note: L('26비트 Wiegand 카드에는 시설 번호와 카드 번호가 따로 적혀 있습니다(예: 123,45678). 리더가 읽는 번호로 바꿔 줍니다.', 'Cards of 26 bits show a facility code and a card number (123,45678, say). This makes the number that readers read.'), fields: [{ k: 'facility', label: L('시설 번호', 'Facility code'), type: 'number', min: 0, max: 255 }, { k: 'number', label: L('카드 번호', 'Card number'), type: 'number', min: 0, max: 65535 }] });
            if (v && v.facility >= 0 && v.facility < 256 && v.number > 0 && v.number < 65536) $('[data-k=card]', box).value = v.facility * 65536 + v.number; else if (v) throw new Error('card-parts');
          }
          if (b) { box.edited = true; face(); await check(); }
        } catch (x) { say(problem(x), true); }
      });
    },
    press: async (b, box) => {
      if (b === 'pass') { try { await showPass('people', p.id); } catch (x) { $('.error', box).textContent = problem(x); } return false; }
      if (b !== 'ok' && b !== 'delete') return true;
      try {
        if (b === 'delete') return await discard(p);
        const v = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.type === 'checkbox' ? i.checked : i.value]));
        if (!v.password) delete v.password;
        v.shift = Number(v.shift);
        v.groups = [...box.querySelectorAll('[data-g]:checked')].map((i) => Number(i.dataset.g));
        if (photo !== undefined) v.photo = photo;
        if (p) await put(`people/${p.id}`, v); else await post('people', v);
        return true;
      } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  if (r === 'ok' || r === 'delete' || gone) redraw();
  if (r === 'events') app.go('events', { person: u.name });
}
