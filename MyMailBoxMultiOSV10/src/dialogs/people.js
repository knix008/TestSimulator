// Contacts: the card of a person, a group, and the address book for choosing recipients.
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, readForm, iconButton, textButton, optionsHtml } from '../ui/formkit.js';
import { colorOf, initials, inkOn, collectionName, categoryName, validEmail, parsePeople } from '../format.js';
import { pickFiles, readFile } from '../platform/native.js';

export const KIND_NAMES = () => ({ work: L('직장', 'Work'), home: L('집', 'Home'), mobile: L('휴대폰', 'Mobile'), fax: L('팩스', 'Fax'), other: L('기타', 'Other') });
const kindSelect = (kinds, value) => `<select data-part="kind">${optionsHtml(kinds.map((k) => [k, KIND_NAMES()[k]]), kinds.includes(value) ? value : 'other')}</select>`;
export const avatarHtml = (c, cls = '') => (c.photo ? `<img class="avatar ${cls}" src="${e(c.photo)}" alt=""/>` : `<span class="avatar ${cls}" style="background:${colorOf(c.name || c.emails?.[0]?.value || '')};color:${inkOn(colorOf(c.name || c.emails?.[0]?.value || ''))}">${c.group ? icon('people') : e(initials(c.name || c.emails?.[0]?.value))}</span>`);

/** A photo made small enough to travel in a card. */
async function photoFrom(file) {
  const f = await readFile(file);
  const img = new Image();
  img.src = `data:${f.mime};base64,${f.data}`;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 192; canvas.height = 192;
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  canvas.getContext('2d').drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 192, 192);
  return canvas.toDataURL('image/jpeg', 0.86);
}

const LISTS = () => [
  ['emails', 'mail', L('이메일', 'E-mail'), ['work', 'home', 'other'], 'name@example.com'], ['phones', 'phone', L('전화', 'Phone'), ['mobile', 'work', 'home', 'fax', 'other'], '010-0000-0000'], ['addresses', 'place', L('주소', 'Address'), ['work', 'home', 'other'], ''],
];
export async function contactDialog({ item = {} }, size) {
  const c = structuredClone({ kind: 'contact', parent: 'contacts', emails: [], phones: [], addresses: [], categories: [], ...item });
  if (item.group) return groupDialog({ item }, size);
  const books = await api('items', { kind: 'book' });
  for (const [key] of LISTS()) if (!c[key]?.length) c[key] = [{ kind: key === 'phones' ? 'mobile' : 'work', value: '' }];
  let deleted = false;
  const answer = await openDialog({
    id: 'contact', icon: 'contactCard', ...size, title: c.id ? L('연락처 편집', 'Edit contact') : L('새 연락처', 'New contact'), className: 'contact-dialog',
    body: '<div class="contact-form"></div>',
    buttons: [...(c.id ? [{ id: 'delete', label: L('삭제', 'Delete'), icon: 'trash', danger: true }] : []), { id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('저장', 'Save'), icon: 'check', primary: true }],
    onMount: (box) => {
      const form = box.querySelector('.contact-form');
      const draw = () => {
        form.innerHTML = `<div class="contact-top"><button type="button" class="photo-button" data-act="photo" title="${L('사진 바꾸기', 'Change the photo')}">${avatarHtml(c, 'huge')}</button><div class="form-rows">${formHtml([{ id: 'name', label: L('이름', 'Name'), icon: 'user', value: c.name, autofocus: true }, { id: 'company', label: L('회사', 'Company'), icon: 'work', value: c.company }, { id: 'department', label: L('부서', 'Department'), icon: 'people', value: c.department }, { id: 'job', label: L('직함', 'Job title'), icon: 'tag', value: c.job }])}</div></div>
          <div class="contact-columns"><section>${LISTS().map(([key, glyph, name, kinds, hint]) => `<h4 class="form-title">${icon(glyph)}<span class="grow">${name}</span>${iconButton(`add:${key}`, 'plus', L('추가', 'Add'))}</h4>${c[key].map((x, i) => `<div class="step-row" data-list="${key}" data-i="${i}">${kindSelect(kinds, x.kind)}<input type="text" data-part="value" value="${e(typeof x.value === 'string' ? x.value : '')}" placeholder="${hint}" spellcheck="false"/>${iconButton(`drop:${key}:${i}`, 'close', L('빼기', 'Remove'))}</div>`).join('')}`).join('')}</section>
          <section class="form-rows">${formHtml([{ id: 'nickname', label: L('별명', 'Nickname'), icon: 'emoji', value: c.nickname }, { id: 'birthday', label: L('생일', 'Birthday'), icon: 'cake', type: 'date', value: c.birthday }, { id: 'web', label: L('웹 사이트', 'Web site'), icon: 'globe', value: c.web }, { id: 'parent', label: L('주소록', 'Address book'), icon: 'contactCard', type: 'select', value: c.parent, options: books.map((b) => [b.id, collectionName({ ...b, kind: 'book' })]) }, { id: 'favorite', label: L('즐겨찾기', 'Favorite'), icon: 'star', type: 'switch', value: c.favorite }, { id: 'cats', label: L('범주', 'Categories'), icon: 'categories', type: 'html', html: catsHtml(c.categories) }, { id: 'notes', label: L('메모', 'Notes'), icon: 'notes', type: 'textarea', rows: 4, value: c.notes }])}</section></div>`;
      };
      box.take = () => {
        Object.assign(c, readForm(form));
        delete c.cats;
        for (const r of form.querySelectorAll('[data-list]')) c[r.dataset.list][Number(r.dataset.i)] = { ...c[r.dataset.list][Number(r.dataset.i)], kind: r.querySelector('[data-part="kind"]').value, value: r.querySelector('[data-part="value"]').value.trim() };
      };
      form.addEventListener('click', attempt(async (event) => {
        if (toggleCat(event, c)) return;
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (!act) return;
        box.take();
        if (act === 'photo') { if (c.photo) c.photo = ''; else { const [f] = await pickFiles('image/*', false); if (f) c.photo = await photoFrom(f); } }
        const [what, key, i] = act.split(':');
        if (what === 'add') c[key].push({ kind: 'work', value: '' });
        if (what === 'drop') { c[key].splice(Number(i), 1); if (!c[key].length) c[key].push({ kind: 'work', value: '' }); }
        draw();
        if (what === 'add') [...form.querySelectorAll(`[data-list="${key}"] input`)].pop()?.focus();
      }));
      draw();
    },
    onButton: async (b, box) => {
      if (b === 'delete') { deleted = await confirmDialog({ title: L('연락처 삭제', 'Delete contact'), message: L(`"${c.name}"을(를) 삭제할까요?`, `Delete “${c.name}”?`), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes'; return deleted; }
      box.take();
      if (!c.name.trim()) c.name = c.emails.find((x) => x.value)?.value ?? c.company ?? '';
      if (!c.name.trim()) { box.querySelector('[data-f="name"]').focus(); return false; }
      return true;
    },
  });
  if (deleted) { await api('deleteItem', { id: c.id }); return 'deleted'; }
  if (answer !== 'ok') return null;
  for (const [key] of LISTS()) c[key] = c[key].filter((x) => x.value);
  if (c.name !== item.name) splitName(c);
  return api('putItem', { kind: 'contact', item: c });
}
/** "홍길동" → 홍 + 길동; "Ann Lee" → Lee + Ann (for sorting and for other programs). */
function splitName(c) {
  const words = c.name.trim().split(/\s+/);
  if (words.length === 1 && /^[가-힣]{2,4}$/.test(words[0])) { c.lastName = words[0].slice(0, 1); c.firstName = words[0].slice(1); } else { c.lastName = words.length > 1 ? words.pop() : ''; c.firstName = words.join(' '); }
}
export const catsHtml = (chosen) => `<span class="cat-picks">${ctx.state.categories.map((x) => `<button type="button" class="cat-pick ${chosen?.includes(x.id) ? 'on' : ''}" data-cat="${e(x.id)}" style="--cat:${x.color}" title="${e(categoryName(x))}"><i></i><span>${e(categoryName(x))}</span></button>`).join('')}</span>`;
export function toggleCat(event, item) {
  const b = event.target.closest('[data-cat]');
  if (!b) return false;
  item.categories = item.categories?.includes(b.dataset.cat) ? item.categories.filter((x) => x !== b.dataset.cat) : [...(item.categories ?? []), b.dataset.cat];
  b.classList.toggle('on');
  return true;
}

/** Everyone with an address: [{ id, name, email, photo, contact }]. */
export async function everyone() {
  return (await api('items', { kind: 'contact' })).flatMap((c) => (c.group ? [{ id: c.id, name: c.name, email: `group:${c.id}`, group: true, contact: c }] : (c.emails ?? []).filter((x) => x.value).map((x) => ({ id: c.id, name: c.name, email: x.value, photo: c.photo, contact: c })))).sort((a, b) => a.name.localeCompare(b.name));
}
export async function groupDialog({ item = {} }, size) {
  const g = structuredClone({ parent: 'contacts', group: true, name: '', members: [], ...item });
  g.members = (g.members ?? []).map((m) => (typeof m === 'string' ? { name: '', email: m } : m));
  const all = (await everyone()).filter((x) => !x.group);
  let deleted = false;
  const answer = await openDialog({
    id: 'group', icon: 'people', ...size, title: g.id ? L('그룹 편집', 'Edit group') : L('새 연락처 그룹', 'New contact group'),
    body: `<div class="form-rows">${formHtml([{ id: 'name', label: L('그룹 이름', 'Group name'), icon: 'people', value: g.name, autofocus: true }])}</div><form class="add-line"><input type="text" data-own-enter list="group-people" placeholder="${L('이름이나 이메일 주소', 'A name or an e-mail address')}" autocomplete="off" spellcheck="false"/><datalist id="group-people">${all.map((x) => `<option value="${e(x.name)} &lt;${e(x.email)}&gt;"></option>`).join('')}</datalist>${textButton('add', 'personAdd', L('추가', 'Add'))}</form><div class="pick-list members"></div>`,
    buttons: [...(g.id ? [{ id: 'delete', label: L('삭제', 'Delete'), icon: 'trash', danger: true }] : []), { id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('저장', 'Save'), icon: 'check', primary: true }],
    onMount: (box) => {
      const list = box.querySelector('.members');
      const input = box.querySelector('.add-line input');
      const draw = () => { list.innerHTML = g.members.map((m, i) => `<div class="pick-row flat">${avatarHtml({ name: m.name || m.email })}<span class="grow"><b>${e(m.name || m.email)}</b> <small class="muted">${m.name ? e(m.email) : ''}</small></span>${iconButton(String(i), 'close', L('빼기', 'Remove'))}</div>`).join('') || `<p class="muted">${L('구성원을 추가하세요', 'Add members')}</p>`; };
      const add = () => { for (const x of parsePeople(input.value)) if (validEmail(x.email) && !g.members.some((m) => m.email.toLowerCase() === x.email.toLowerCase())) g.members.push({ name: x.name || all.find((y) => y.email.toLowerCase() === x.email.toLowerCase())?.name || '', email: x.email }); input.value = ''; draw(); };
      box.querySelector('.add-line').addEventListener('click', (event) => { if (event.target.closest('[data-act]')) add(); });
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing && input.value.trim()) { event.preventDefault(); event.stopPropagation(); add(); } }, true);
      list.addEventListener('click', (event) => { const b = event.target.closest('[data-act]'); if (b) { g.members.splice(Number(b.dataset.act), 1); draw(); } });
      draw();
    },
    onButton: async (b, box) => {
      if (b === 'delete') { deleted = await confirmDialog({ title: L('그룹 삭제', 'Delete group'), message: L(`"${g.name}" 그룹을 삭제할까요? 구성원의 연락처는 남습니다.`, `Delete the group “${g.name}”? Its members’ contacts stay.`), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes'; return deleted; }
      g.name = box.querySelector('[data-f="name"]').value.trim();
      if (!g.name) { box.querySelector('[data-f="name"]').focus(); return false; }
      return true;
    },
  });
  if (deleted) { await api('deleteItem', { id: g.id }); return 'deleted'; }
  return answer === 'ok' ? api('putItem', { kind: 'contact', item: g }) : null;
}

/** Choosing recipients: → { to: [], cc: [], bcc: [] } (added to what is there). */
export async function addressBookDialog({ fields = ['to', 'cc', 'bcc'] }, size) {
  const all = await everyone();
  const NAMES = { to: L('받는 사람', 'To'), cc: L('참조', 'Cc'), bcc: L('숨은 참조', 'Bcc'), required: L('필수', 'Required'), optional: L('선택', 'Optional') };
  const out = Object.fromEntries(fields.map((f) => [f, []]));
  const answer = await openDialog({
    id: 'addressbook', icon: 'contactCard', ...size, className: 'addressbook-dialog',
    body: `<label class="search-field">${icon('search')}<input type="search" placeholder="${L('사람 찾기', 'Find people')}" autofocus/></label><div class="pick-list people-list"></div><div class="chosen-lines"></div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('넣기', 'Add'), icon: 'check', primary: true }],
    onMount: (box) => {
      const list = box.querySelector('.people-list');
      const input = box.querySelector('input');
      const lines = box.querySelector('.chosen-lines');
      const where = (x) => fields.find((f) => out[f].some((y) => y.email === x.email));
      const draw = () => {
        const q = input.value.trim().toLowerCase();
        list.innerHTML = all.filter((x) => !q || `${x.name} ${x.email} ${x.contact.company ?? ''}`.toLowerCase().includes(q)).map((x) => `<div class="pick-row flat" data-email="${e(x.email)}">${avatarHtml(x.contact)}<span class="grow two-lines"><b>${e(x.name)}</b><small class="muted">${e(x.group ? L(`그룹 · ${x.contact.members?.length ?? 0}명`, `Group · ${x.contact.members?.length ?? 0}`) : x.email)}</small></span>${fields.map((f) => `<button type="button" class="small-button ${where(x) === f ? 'on' : ''}" data-to="${f}">${NAMES[f]}</button>`).join('')}</div>`).join('') || `<p class="muted">${L('찾은 사람이 없습니다', 'Nobody found')}</p>`;
        lines.innerHTML = fields.map((f) => `<p><b>${NAMES[f]}</b> <span>${e(out[f].map((x) => x.name || x.email).join(', ')) || '—'}</span></p>`).join('');
      };
      input.addEventListener('input', draw);
      list.addEventListener('click', (event) => {
        const r = event.target.closest('[data-email]');
        if (!r) return;
        const x = all.find((y) => y.email === r.dataset.email);
        const f = event.target.closest('[data-to]')?.dataset.to ?? fields[0];
        const was = where(x);
        for (const k of fields) out[k] = out[k].filter((y) => y.email !== x.email);
        if (was !== f) out[f].push({ name: x.name, email: x.email });
        draw();
      });
      draw();
    },
  });
  return answer === 'ok' ? out : null;
}
