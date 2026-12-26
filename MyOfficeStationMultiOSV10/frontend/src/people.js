// People: who may come in, by which card, face or number.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, form, pickFile, say } from './ui.js';
import { del, get, may, post, put } from './api.js';
import { badge, csv, empty, head, jpeg, readCsv, rowsDo, saveFile, showPass, table, today } from './kit.js';

let host; let app; let all = []; let groups = []; let shifts = []; let f = {};
export async function draw(h, a) {
  host = h; app = a; f = { ...a.filters };
  [all, groups, { shifts }] = await Promise.all([get('people'), get('groups'), get('shifts')]);
  if (!host.isConnected) return;
  const deps = [...new Set(all.map((p) => p.department).filter(Boolean))].sort();
  const edit = may('operator', 'people');
  host.innerHTML = `${head(L('사용자', 'People'), `${edit ? button('import', 'import', L('CSV 가져오기', 'Import CSV')) : ''}${button('export', 'export', L('CSV 내보내기', 'Export CSV'))}${edit ? `<i class="line"></i>${button('lost', 'lost', L('분실 카드', 'Lost cards'))}<i class="line"></i>${button('new', 'plus', L('새 사용자', 'New person'), { cls: 'primary' })}` : ''}`)}
    <div class="filters"><label class="find">${icon('search')}<input type="search" data-f="text" placeholder="${L('이름, 번호, 카드로 찾기', 'Find by name, number, card')}" value="${esc(f.text ?? f.person ?? '')}"></label>
    <select data-f="department" aria-label="${L('부서', 'Department')}"><option value="">${L('모든 부서', 'All departments')}</option>${deps.map((d) => `<option ${d === f.department ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select>
    <select data-f="group" aria-label="${L('출입 그룹', 'Access group')}"><option value="">${L('모든 출입 그룹', 'All access groups')}</option>${groups.map((g) => `<option value="${g.id}">${esc(g.name)}</option>`).join('')}</select><i class="grow"></i><output></output></div><section class="card scroll" id="rows"></section>`;
  host.addEventListener('input', (e) => { if (e.target.dataset.f) { f[e.target.dataset.f] = e.target.value; delete f.person; fill(); } });
  if (f.person) f.text = f.person;
  host.addEventListener('click', act);
  rowsDo($('#rows', host), (id) => (edit ? editPerson(all.find((p) => String(p.id) === id)) : app.go('events', { person: all.find((p) => String(p.id) === id).name })));
  fill();
}
const shown = () => { const t = (f.text ?? '').toLowerCase(); return all.filter((p) => (!t || [p.name, p.pin, p.card].some((v) => v.toLowerCase().includes(t))) && (!f.department || p.department.includes(f.department)) && (!f.group || p.groups.includes(Number(f.group)))); };
const state = (p) => (!p.active ? badge('info', L('중지', 'Off')) : p.ends && p.ends < today() ? badge('denied', L('만료', 'Expired')) : p.starts && p.starts > today() ? badge('info', L('시작 전', 'Not yet')) : badge('granted', L('사용', 'Active')));
function fill() {
  const rows = shown();
  $('output', host).textContent = L(`${rows.length}명`, `${rows.length} people`);
  $('#rows', host).innerHTML = rows.length ? table([
    { label: L('번호', 'Number'), cell: (p) => esc(p.pin) }, { label: L('이름', 'Name'), cell: (p) => `<b>${esc(p.name)}</b>` }, { label: L('부서', 'Department'), cell: (p) => esc(p.department || '–') },
    { label: L('인증 수단', 'Signs in by'), cell: (p) => `<span class="ways">${p.face ? icon('person') : ''}${p.card ? icon('card') : ''}${p.hasPassword ? icon('key') : ''}${p.face || p.card || p.hasPassword ? '' : '–'}</span>` },
    { label: L('출입 그룹', 'Access groups'), cell: (p) => esc(groups.filter((g) => p.groups.includes(g.id)).map((g) => g.name).join(', ') || '–') },
    { label: L('기간', 'Valid'), cell: (p) => esc(p.starts || p.ends ? `${p.starts || ''} ~ ${p.ends || ''}` : L('제한 없음', 'Always')) }, { label: L('상태', 'State'), cell: state },
  ], rows) : empty('people', all.length ? L('조건에 맞는 사람이 없습니다.', 'Nobody matches.') : L('아직 사용자가 없습니다.', 'Nobody yet.'));
}
const again = () => { if (host.isConnected) draw(host, { ...app, filters: f }).catch((e) => say(problem(e), true)); };
async function redraw() { const n = document.createElement('main'); n.id = 'view'; n.className = 'people'; host.replaceWith(n); host = n; again(); }

async function act(e) {
  const b = e.target.closest('.btn')?.dataset.act;
  try {
    if (b === 'new') await editPerson(null);
    if (b === 'export') await saveFile(`people-${today()}.csv`, csv([['pin', 'name', 'department', 'card', 'groups', 'starts', 'ends', 'active'], ...shown().map((p) => [p.pin, p.name, p.department, p.card, groups.filter((g) => p.groups.includes(g.id)).map((g) => g.name).join(';'), p.starts, p.ends, p.active ? 1 : 0])]));
    if (b === 'import') await importCsv();
    if (b === 'lost') { await lostCards(); redraw(); }
  } catch (x) { say(problem(x), true); }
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
async function importCsv() {
  const file = await pickFile('.csv,text/csv'); if (!file) return;
  const rows = readCsv(file.text); const names = rows.shift()?.map((x) => x.toLowerCase()) ?? [];
  if (!names.includes('pin') || !names.includes('name')) { say(L('첫 줄에 pin과 name 열이 있어야 합니다. 내보낸 파일의 모양을 따르세요.', 'The first line needs the columns pin and name, as in an exported file.'), true); return; }
  const known = new Map(all.map((p) => [p.pin, p]));
  const people = rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? ''])));
  const fresh = people.filter((p) => !known.has(p.pin)).length;
  if (!(await confirm(L('CSV 가져오기', 'Import CSV'), L(`${people.length}명: 새로 ${fresh}명을 넣고 ${people.length - fresh}명을 바꿉니다.`, `${people.length} people: ${fresh} new, ${people.length - fresh} changed.`), L('가져오기', 'Import')))) return;
  let bad = [];
  for (const p of people) {
    const old = known.get(p.pin);
    const b = { ...(old ?? {}), consent: Boolean(old?.consent), ...p, active: p.active !== '0' && p.active !== 'false' };
    if (names.includes('groups')) b.groups = groups.filter((g) => p.groups.split(';').map((x) => x.trim()).includes(g.name)).map((g) => g.id);
    try { if (old) await put(`people/${old.id}`, b); else await post('people', b); } catch (e) { bad.push(`${p.pin} ${p.name}: ${problem(e)}`); }
  }
  if (bad.length) await dialog({ id: 'bad', icon: 'info', title: L('가져오지 못한 줄', 'Lines not imported'), body: `<ul>${bad.slice(0, 50).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` }); else say(L(`${people.length}명을 가져왔습니다.`, `${people.length} people imported.`));
  redraw();
}

/** A picture small enough for terminals: a JPEG, at most 640 on the longer side. */
async function small(source) {
  const img = source instanceof HTMLVideoElement ? source : await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('photo')); i.src = source; });
  const [w, h] = [img.videoWidth ?? img.naturalWidth, img.videoHeight ?? img.naturalHeight];
  if (!w) throw new Error('photo');
  const k = Math.min(1, 640 / Math.max(w, h));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(w * k), height: Math.round(h * k) });
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.88).split(',')[1];
}
async function shoot() {
  let stream; let shot = null;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640 } }); } catch { say(L('이 컴퓨터의 카메라를 쓸 수 없습니다.', 'The camera of this computer cannot be used.'), true); return null; }
  await dialog({ id: 'shoot', icon: 'render', title: L('사진 찍기', 'Take a photo'), width: 560, body: '<div class="live"><video autoplay muted playsinline></video></div>', buttons: [['', 'close', L('취소', 'Cancel')], ['take', 'render', L('찍기', 'Take'), true]], mount: (box) => { $('video', box).srcObject = stream; }, press: async (b, box) => { if (b === 'take') { try { shot = await small($('video', box)); } catch { return false; } } return true; } });
  stream.getTracks().forEach((t) => t.stop());
  return shot;
}

async function editPerson(p) {
  const u = p ?? { pin: String(Math.max(1000, ...all.map((x) => Number(x.pin))) + 1), name: '', department: '', card: '', starts: '', ends: '', active: 1, groups: [] };
  let photo; let old = null; let gone = false;
  if (p?.face) old = await get(`people/${p.id}/photo`).catch(() => null);
  const t = (k, label, type = 'text', more = '') => `<label class="field"><span>${label}</span><input type="${type}" data-k="${k}" value="${esc(u[k])}" ${more}></label>`;
  const r = await dialog({
    id: 'person', icon: 'person', title: p ? u.name : L('새 사용자', 'New person'), width: 720,
    body: `<div class="person"><div>${t('name', L('이름', 'Name'), 'text', 'maxlength="80" autofocus')}${t('pin', L('번호', 'Number'), 'text', 'inputmode="numeric" maxlength="9"')}${t('department', L('부서', 'Department'), 'text', 'maxlength="80" list="deps"')}<datalist id="deps">${[...new Set(all.map((x) => x.department))].filter(Boolean).map((d) => `<option value="${esc(d)}">`).join('')}</datalist>${t('card', L('카드 번호', 'Card number'), 'text', 'inputmode="numeric" maxlength="20"')}<div class="field"><span></span><span class="tools">${button('wiegand', 'card', L('카드에 적힌 번호로', 'From the printed numbers'))}${p?.card ? button('gone', 'lost', L('분실 신고', 'Lost')) : ''}</span></div>
      <label class="field"><span>${L('단말기 비밀번호', 'Terminal password')}</span><input type="password" data-k="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="${p?.hasPassword ? L('그대로 두기', 'Keep as it is') : L('숫자 4~6자리', '4 to 6 digits')}"></label><label class="field" ${shifts.length ? '' : 'hidden'}><span>${L('근무제', 'Shift')}</span><select data-k="shift"><option value="0">${L('기본', 'The usual one')}</option>${shifts.map((x) => `<option value="${x.id}" ${x.id === u.shift ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>${t('starts', L('시작일', 'From'), 'date')}${t('ends', L('종료일', 'Until'), 'date')}
      <label class="tick"><input type="checkbox" data-k="active" ${u.active ? 'checked' : ''}><span>${L('출입 허용', 'May come in')}</span></label></div>
      <div><div class="photo"></div><label class="tick"><input type="checkbox" data-k="consent" ${u.consent ? 'checked' : ''}><span>${L('본인이 얼굴 사진 사용에 동의함', 'The person consents to the use of the photo')}</span></label><div class="pair">${button('file', 'open', L('파일', 'File'))}${button('shoot', 'render', L('찍기', 'Take'))}${button('nophoto', 'trash', L('사진 지우기', 'Remove'))}</div>
      <h3>${L('출입 그룹', 'Access groups')}</h3><div class="ticks">${groups.map((g) => `<label class="tick"><input type="checkbox" data-g="${g.id}" ${u.groups.includes(g.id) ? 'checked' : ''}><span>${esc(g.name)}</span></label>`).join('') || `<small>${L('아직 없습니다. ‘출입 권한’에서 만드세요.', 'None yet: make one under Access.')}</small>`}</div></div></div><p class="error" role="alert"></p>`,
    buttons: [...(p ? [['delete', 'trash', L('삭제', 'Delete')], ...(p.active ? [['pass', 'qr', L('QR 출입증', 'QR pass')]] : []), ['events', 'events', L('기록 보기', 'Events')]] : []), ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const face = () => { const b = photo === '' ? null : photo ?? old; $('.photo', box).innerHTML = b ? `<img src="${jpeg(b)}" alt="${L('얼굴 사진', 'Face photo')}">` : empty('person', L('얼굴 사진 없음', 'No face photo')); const ok = $('[data-k=consent]', box).checked; for (const x of ['file', 'shoot']) $(`[data-act=${x}]`, box).disabled = !ok; $('[data-act=nophoto]', box).disabled = !b; };
      face();
      box.addEventListener('change', (e) => { if (e.target.dataset.k === 'consent') { if (!e.target.checked) photo = ''; face(); } });
      box.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]')?.dataset.act;
        try {
          if (b === 'file') { const file = await pickFile('image/*', 'url'); if (file) { try { photo = await small(file.url); } finally { URL.revokeObjectURL(file.url); } } }
          if (b === 'shoot') photo = (await shoot()) ?? photo;
          if (b === 'nophoto') photo = '';
          if (b === 'gone') { if (await confirm(L('카드 분실 신고', 'Report the card as lost'), L(`‘${u.name}’의 카드 ${p.card}을(를) 못 쓰게 합니다. 누가 대면 경보가 납니다.`, `The card ${p.card} of ${u.name} opens nothing any more; an alarm is raised when it is shown.`), L('신고', 'Report'))) { await post('blocked', { card: p.card, reason: L('분실', 'Lost') }); $('[data-k=card]', box).value = ''; p.card = ''; e.target.closest('[data-act]').hidden = true; gone = true; say(L('카드를 못 쓰게 했습니다.', 'The card is blocked.')); } return; }
          if (b === 'wiegand') {
            const v = await form({ id: 'wiegand', icon: 'card', title: L('카드에 적힌 번호로', 'From the printed numbers'), note: L('26비트 Wiegand 카드에는 시설 번호와 카드 번호가 따로 적혀 있습니다(예: 123,45678). 리더가 읽는 번호로 바꿔 줍니다.', 'Cards of 26 bits show a facility code and a card number (123,45678, say). This makes the number that readers read.'), fields: [{ k: 'facility', label: L('시설 번호', 'Facility code'), type: 'number', min: 0, max: 255 }, { k: 'number', label: L('카드 번호', 'Card number'), type: 'number', min: 0, max: 65535 }] });
            if (v && v.facility >= 0 && v.facility < 256 && v.number > 0 && v.number < 65536) $('[data-k=card]', box).value = v.facility * 65536 + v.number; else if (v) throw new Error('card-parts');
          }
          if (b) { box.edited = true; face(); }
        } catch (x) { say(problem(x), true); }
      });
    },
    press: async (b, box) => {
      if (b === 'delete') { if (!(await confirm(L('사용자 삭제', 'Delete person'), L(`‘${u.name}’을(를) 이 프로그램과 모든 단말기에서 지웁니다. 지난 기록은 남습니다.`, `${u.name} is deleted here and on every terminal. Past events stay.`), L('삭제', 'Delete')))) return false; }
      if (b === 'pass') { try { await showPass('people', p.id); } catch (x) { $('.error', box).textContent = problem(x); } return false; }
      if (b !== 'ok' && b !== 'delete') return true;
      try {
        if (b === 'delete') { await del(`people/${p.id}`); return true; }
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
