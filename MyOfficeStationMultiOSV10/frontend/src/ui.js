// Menus, dialogs and short notices.
import { icon } from './icons.js';
import { L } from './i18n.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const $ = (s, root = document) => root.querySelector(s);
export const button = (act, glyph, label, { text = true, tip = label, cls = '', on = false, off = false } = {}) =>
  `<button type="button" class="btn ${cls} ${on ? 'on' : ''}" data-act="${esc(act)}" title="${esc(tip)}" aria-label="${esc(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}${text ? `<span>${esc(label)}</span>` : ''}</button>`;

/** A button that opens a list. */
export const pick = (act, glyph, label) => `<button type="button" class="btn pick" data-act="${esc(act)}" title="${esc(label)}" aria-label="${esc(label)}" aria-haspopup="menu">${icon(glyph)}<span>${esc(label)}</span>${icon('down')}</button>`;

let menu = null;
export function closeMenu() { menu?.remove(); menu = null; }
/** items: { icon, flag, label, key, checked, disabled, run } or null for a line. With the class "strip"
 *  only the pictures stand side by side, and below them what the chosen one does. */
export function showMenu(items, at, cls = '') {
  closeMenu();
  const box = document.createElement('div');
  box.className = `menu ${cls}`; const strip = cls.includes('strip');
  box.setAttribute('role', 'menu');
  box.innerHTML = items.map((m, i) => (m ? `<button type="button" role="menuitem" data-i="${i}" ${strip ? `aria-label="${esc(m.label)}"` : ''} class="${m.checked ? 'on' : ''}" ${m.disabled ? 'disabled' : ''}>${m.flag ?? (m.swatch ? `<i class="swatch" style="background:linear-gradient(135deg,${m.swatch[1]} 50%,${m.swatch[2]} 50%)"></i>` : icon(m.icon))}${strip ? '' : `<span>${esc(m.label)}</span><kbd>${esc(m.key ?? '')}</kbd>`}</button>` : '<hr>')).join('') + (strip ? '<p aria-hidden="true"></p>' : '');
  if (strip) {
    // Few of them stand in one row; else as wide as the longest group, eight at most. Its words do not change the width.
    const all = items.filter(Boolean).length; if (all <= 10) { box.classList.add('row'); box.style.width = `${Math.max(190, all * 36 + (items.length - all) * 9 + 14)}px`; }
    let n = 0; let most = 3; for (const m of items) { n = m ? n + 1 : 0; most = Math.max(most, n); } box.style.setProperty('--across', Math.min(8, Math.max(most, 5)));
    const name = (e) => { const b = e.target.closest('[data-i]'); if (b) $('p', box).textContent = items[b.dataset.i].label; }; box.onpointerover = name; box.addEventListener('focusin', name);
  }
  document.body.append(box);
  menu = box;
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, bottom: at.y, top: at.y };
  box.style.left = `${Math.max(4, Math.min(r.left, innerWidth - box.offsetWidth - 4))}px`;
  box.style.top = `${Math.max(4, r.bottom + 2 + box.offsetHeight > innerHeight ? Math.max(4, innerHeight - box.offsetHeight - 4) : r.bottom + 2)}px`;
  box.onclick = (e) => { const b = e.target.closest('[data-i]'); if (b) { closeMenu(); items[b.dataset.i].run?.(); } };
  box.onkeydown = (e) => {
    const all = [...box.querySelectorAll('button:enabled')];
    const step = { ArrowDown: 1, ArrowUp: -1, ...(strip ? { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 } : {}) }[e.key];
    if (step) { e.preventDefault(); const i = all.indexOf(document.activeElement); all[Math.abs(step) > 1 ? Math.min(all.length - 1, Math.max(0, i + step)) : (i + step + all.length) % all.length].focus(); }
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); }
  };
  $('button:enabled', box)?.focus();
}
addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);

/** Opens a dialog. buttons: [id, icon, label, primary]. mount(box, close). Resolves with the button's id or ''. */
export function dialog({ id, icon: glyph, title, body, buttons = [['ok', 'check', L('확인', 'OK'), true]], width = 520, mount, press }) {
  return new Promise((done) => {
    const back = document.createElement('div');
    back.className = 'shade';
    back.innerHTML = `<section class="dialog" role="dialog" aria-modal="true" aria-label="${esc(title)}" data-dialog="${id}" style="width:min(${width}px,calc(100vw - 24px))"><header>${icon(glyph)}<h2>${esc(title)}</h2><button type="button" class="btn bare" data-x aria-label="${L('닫기', 'Close')}">${icon('close')}</button></header><div class="body">${body}</div><footer>${buttons.map(([b, g, t, p]) => `<button type="button" class="btn ${p ? 'primary' : ''}" data-b="${b}">${icon(g)}<span>${esc(t)}</span></button>`).join('')}</footer></section>`;
    document.body.append(back);
    const box = back.firstChild;
    const before = document.activeElement;
    const close = (r = '') => { if (!back.isConnected) return; back.remove(); before?.focus?.(); done(r); };
    const main = buttons.find((b) => b[3]);
    // The x and Esc would lose what was entered: a window with something to save asks first.
    const leave = async () => {
      if (!box.edited || main?.[0] !== 'ok' || buttons.length < 2) { close(); return; }
      const r = await keepIt(L('바꾼 내용을 저장할까요?', 'Save the changes?'), L(`‘${title}’ 창에서 바꾼 내용이 아직 저장되지 않았습니다.`, `What you changed under ${title} is not saved yet.`));
      if (r === 'save') hit('ok'); else if (r === 'drop') close();
    };
    const hit = async (b) => { if ((await press?.(b, box, close)) !== false) close(b); };
    back.addEventListener('click', (e) => { const b = e.target.closest('[data-b]'); if (e.target.closest('[data-x]')) leave(); else if (b) hit(b.dataset.b); else if (e.target.closest('[data-plus], .tail .btn')) box.edited = true; });
    for (const kind of ['input', 'change']) box.addEventListener(kind, (e) => { if (e.target.type !== 'search') box.edited = true; });
    back.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') leave();
      if (e.key === 'Enter' && main && !/TEXTAREA|BUTTON|SELECT/.test(e.target.tagName) && !e.isComposing) { e.preventDefault(); hit(main[0]); }
    });
    mount?.(box, close);
    ($('[autofocus]', box) ?? $('.body input:not([type=checkbox]), .body select, .body textarea', box) ?? $('footer .primary', box) ?? box).focus();
  });
}
export const dialogOpen = () => Boolean($('.shade'));
export const confirm = (title, text, yes) => dialog({ id: 'confirm', icon: 'info', title, width: 430, body: `<p>${esc(text)}</p>`, buttons: [['no', 'close', L('취소', 'Cancel')], ['yes', 'check', yes, true]] }).then((r) => r === 'yes');
/** Something is not saved: 'save', 'drop' or '' to go back to it. */
export const keepIt = (title, text) => dialog({ id: 'unsaved', icon: 'save', title, width: 470, body: `<p>${esc(text)}</p>`, buttons: [['', 'back', L('취소', 'Cancel')], ['drop', 'trash', L('저장 안 함', 'Don’t save')], ['save', 'save', L('저장', 'Save'), true]] });

let timer = 0;
let stay = 3;
/** How long a notice stays, in seconds. */
export const notice = (s) => { stay = s; };
export function say(text, bad = false) {
  let box = $('#notice');
  if (!box) { box = document.createElement('div'); box.id = 'notice'; box.setAttribute('role', 'status'); document.body.append(box); }
  box.textContent = text;
  box.className = bad ? 'bad show' : 'show';
  clearTimeout(timer);
  timer = setTimeout(() => { box.className = ''; }, (bad ? stay * 2 : stay) * 1000);
}

/** One input. type: number, text, select (options [[value, label]]), check, color, area. */
const field = (f, value) => {
  const a = `data-k="${esc(f.k)}" aria-label="${esc(f.label ?? f.k)}"`;
  if (f.type === 'select') return `<select ${a}>${f.options.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  if (f.type === 'check') return `<input type="checkbox" ${a} ${value ? 'checked' : ''}>`;
  if (f.type === 'area') return `<textarea rows="3" ${a}>${esc(value ?? '')}</textarea>`;
  return `<input type="${f.type ?? 'text'}" ${f.step ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'step="any"' : ''} ${f.unit !== undefined ? `data-unit="${esc(f.unit)}"` : ''} ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.place ? `placeholder="${esc(f.place)}"` : ''} ${a} value="${esc(value ?? '')}" spellcheck="false">`;
};
const read = (t) => (t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value);

/** A small dialog with fields {k, label, type, value, options}. Resolves with the values or null. */
export async function form({ fields, note = '', ok = L('확인', 'OK'), width = 460, ...rest }) {
  let out = null;
  const r = await dialog({
    ...rest, width, body: `${note ? `<p class="note">${icon('info')}<span>${esc(note)}</span></p>` : ''}${fields.map((f) => `<label class="field"><span>${esc(f.label)}</span>${field(f, f.value)}</label>`).join('')}`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', ok, true]],
    press: (b, box) => { if (b === 'ok') out = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((t) => [t.dataset.k, read(t)])); },
  });
  return r === 'ok' ? out : null;
}

/** A table whose rows can be changed, added, moved and taken away. `rows` is changed in place. */
export function grid(host, cols, rows, { blank = () => ({}), change = () => {}, add = L('추가', 'Add'), fixed = false } = {}) {
  const draw = () => {
    host.innerHTML = `<table class="edit"><thead><tr>${cols.map((c) => `<th style="${c.width ? `width:${c.width}px` : ''}">${esc(c.label)}</th>`).join('')}${fixed ? '' : '<th class="tail"></th>'}</tr></thead><tbody>${rows.map((r, i) => `<tr data-row="${i}">${cols.map((c) => `<td>${field(c, r[c.k])}</td>`).join('')}${fixed ? '' : `<td class="tail"><button type="button" class="btn bare" data-up title="${L('위로', 'Move up')}" aria-label="${L('위로', 'Move up')}" ${i ? '' : 'disabled'}>${icon('up')}</button><button type="button" class="btn bare" data-drop title="${L('지우기', 'Delete')}" aria-label="${L('지우기', 'Delete')}">${icon('trash')}</button></td>`}</tr>`).join('')}</tbody></table>${fixed ? '' : `<button type="button" class="btn" data-plus>${icon('plus')}<span>${esc(add)}</span></button>`}`;
  };
  host.oninput = (e) => { const t = e.target.closest('[data-k]'); if (!t) return; rows[t.closest('[data-row]').dataset.row][t.dataset.k] = read(t); change(); };
  host.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const i = Number(b.closest('[data-row]')?.dataset.row);
    if ('plus' in b.dataset) rows.push(blank(rows)); else if ('drop' in b.dataset) rows.splice(i, 1); else if ('up' in b.dataset) rows.splice(i - 1, 0, rows.splice(i, 1)[0]); else return;
    draw(); change();
  };
  draw();
  return draw;
}

/** Bytes as base64, in pieces the call stack can take. */
export const base64 = (b) => { let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return btoa(s); };
/** Lets the user choose a file; resolves with { name, text } or, as 'base64', { name, data }, as 'url' { name, url }. */
export function pickFile(accept, as = 'text') {
  return new Promise((done) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files[0]; done(!f ? null : as === 'text' ? { name: f.name, text: await f.text() } : as === 'url' ? { name: f.name, url: URL.createObjectURL(f) } : { name: f.name, data: base64(new Uint8Array(await f.arrayBuffer())) }); };
    i.oncancel = () => done(null);
    i.click();
  });
}
