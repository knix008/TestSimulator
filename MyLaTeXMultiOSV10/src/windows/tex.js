// The windows for writing LaTeX: a new project, tables, formulas, sources and earlier versions.
import { openDialog } from '../ui/dialog.js';
import { T, getLanguage } from '../i18n.js';
import * as native from '../platform/native.js';
import { MATH, SIGNS } from '../inserts.js';
import { esc, icon, small, options, row, later, recall, remember } from './kit.js';

const flip = (attr, on) => `<label class="switch-wrap"><input type="checkbox" ${attr} ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const seg = (name, value, list) => `<span class="segmented">${list.map(([v, glyph, label]) => `<button type="button" class="segment ${v === value ? 'active' : ''}" data-${name}="${v}" title="${esc(label)}" aria-label="${esc(label)}" aria-pressed="${v === value}">${icon(glyph)}</button>`).join('')}</span>`;
const buttons = (label, glyph = 'check', more = []) => [...more, { id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label, icon: glyph, primary: true }];

/** → { sample, language, name, folder, title, author } */
export async function newproject({ samples, sample, folder, author }, host, { width, height }) {
  const list = samples.samples; let on = list.find((x) => x.id === sample) ?? list[0]; let group = ''; let language = getLanguage(); let answer = null; let named = false;
  const nameOf = (x) => T(x.ko, x.en);
  const r = await openDialog({
    id: 'newproject', title: T('새 문서', 'New document'), icon: 'fileNew', width, height, className: 'newproject-dialog',
    body: `<div class="np"><nav class="np-groups" data-align-column></nav><div class="np-list" role="listbox"></div><aside class="np-side"><div class="np-thumb"></div><p class="np-about"></p><div class="form-rows" style="--label-col: 92px">
      ${row('language', T('문서 언어', 'Language'), `<select data-np="language">${options(language, [['ko', '한국어'], ['en', 'English']])}</select>`)}${row('file', T('이름', 'Name'), '<input type="text" data-np="name" spellcheck="false" autofocus/>')}${row('edit', T('제목', 'Title'), `<input type="text" data-np="title" placeholder="${T('비워 두면 예제 그대로', 'As in the template')}"/>`)}${row('user', T('지은이', 'Author'), `<input type="text" data-np="author" value="${esc(author)}"/>`)}${native.desktop ? row('folder', T('폴더', 'Folder'), `<span class="settings-inline"><input type="text" data-np="folder" value="${esc(folder)}" spellcheck="false"/>${small('data-browse', 'folderOpen', T('고르기', 'Choose'))}</span>`) : ''}</div></aside></div>`,
    buttons: buttons(T('만들기', 'Create'), 'fileNew'),
    onMount: (box) => {
      const f = (n) => box.querySelector(`[data-np="${n}"]`);
      const draw = () => {
        box.querySelector('.np-groups').innerHTML = [['', 'template', T('모두', 'All')], ...samples.groups.map((g) => [g.id, g.icon, T(g.ko, g.en)])].map(([id, glyph, name]) => `<button type="button" class="np-group ${id === group ? 'on' : ''}" data-group="${id}">${icon(glyph)}<span>${esc(name)}</span><i>${id ? list.filter((x) => x.group === id).length : list.length}</i></button>`).join('');
        box.querySelector('.np-list').innerHTML = list.filter((x) => !group || x.group === group).map((x) => `<button type="button" class="np-item ${x === on ? 'on' : ''}" data-sample="${x.id}" role="option" aria-selected="${x === on}" title="${esc(T(x.about_ko, x.about_en))}"><img src="assets/thumbs/${x.id}-${language}.png" alt="" loading="lazy"/><span>${esc(nameOf(x))}</span></button>`).join('');
        side();
      };
      const side = () => { box.querySelector('.np-thumb').innerHTML = `<img src="assets/thumbs/${on.id}-${language}.png" alt=""/>`; box.querySelector('.np-about').textContent = T(on.about_ko, on.about_en); if (!named) f('name').value = nameOf(on); for (const b of box.querySelectorAll('[data-sample]')) { const me = b.dataset.sample === on.id; b.classList.toggle('on', me); b.setAttribute('aria-selected', me); } };
      draw(); box.querySelector('.np-item.on')?.scrollIntoView({ block: 'nearest' });
      box.addEventListener('click', async (e) => { const g = e.target.closest('[data-group]'); if (g) { group = g.dataset.group; draw(); return; } const s = e.target.closest('[data-sample]'); if (s) { on = list.find((x) => x.id === s.dataset.sample); side(); return; } if (e.target.closest('[data-browse]')) { const d = await native.chooseFolder(); if (d) f('folder').value = d; } });
      box.addEventListener('dblclick', (e) => { if (e.target.closest('[data-sample]')) box.querySelector('[data-dialog-button="ok"]').click(); });
      f('name').addEventListener('input', () => { named = Boolean(f('name').value.trim()); }); f('language').addEventListener('change', () => { language = f('language').value; draw(); });
    },
    onButton: (id, box) => { const f = (n) => box.querySelector(`[data-np="${n}"]`)?.value.trim() ?? ''; answer = { sample: on.id, language, name: f('name') || nameOf(on), folder: f('folder'), title: f('title'), author: f('author') }; return true; },
  });
  return r === 'ok' ? answer : null;
}

/** A table written into as in a sheet. given: what table_read understood. → the arguments of table_write */
export async function table({ given, rows }, host, { width, height }) {
  const o = given ? { ...given } : { rows: rows ?? Array.from({ length: 4 }, () => ['', '', '']), align: '', lines: 'book', head: 1, float: true, caption: '', label: '' };
  o.rows = o.rows.map((r) => [...r]); let at = [0, 0]; let from = null; const back = [];
  const wide = () => Math.max(1, ...o.rows.map((r) => r.length)); const even = () => { const n = wide(); for (const r of o.rows) while (r.length < n) r.push(''); const l = o.align.match(/[pmbX]\{[^}]*\}|[lcrX]/g) ?? []; while (l.length < n) l.push('l'); o.align = l.slice(0, n).join(''); return l.slice(0, n); };
  even();
  const r = await openDialog({
    id: 'table', title: given ? T('표 고치기', 'Edit the table') : T('표 만들기', 'New table'), icon: 'table', width, height, className: 'table-dialog',
    body: `<div class="te"><div class="te-bar"></div><div class="te-stage"><table class="te-grid"></table></div><div class="te-side form-rows" style="--label-col: 110px"></div><pre class="te-code selectable"></pre></div>`,
    buttons: buttons(given ? T('바꾸기', 'Change') : T('넣기', 'Insert')),
    onMount: (box) => {
      const q = (s) => box.querySelector(s); const cell = (y, x) => box.querySelector(`[data-cell="${y},${x}"]`); const keep = () => { back.push(JSON.stringify(o)); if (back.length > 100) back.shift(); };
      const range = () => { const [a, b] = [from ?? at, at]; return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; };
      const code = later(120, async () => { try { q('.te-code').textContent = (await host.engine('table_write', { ...o })).value; } catch (e) { q('.te-code').textContent = String(e.message ?? e); } });
      const mark = () => { const [a, b, c, d] = range(); const aligns = even(); for (const x of box.querySelectorAll('[data-cell]')) { const [y, z] = x.dataset.cell.split(',').map(Number); x.parentElement.classList.toggle('on', y >= a && y <= c && z >= b && z <= d); } for (const x of box.querySelectorAll('[data-al]')) x.classList.toggle('active', aligns[at[1]] === x.dataset.al); };
      const grid = () => {
        const aligns = even(); const n = wide(); at = [Math.min(at[0], o.rows.length - 1), Math.min(at[1], n - 1)];
        q('.te-grid').className = `te-grid lines-${o.lines}`; q('.te-grid').innerHTML = `<thead><tr><th></th>${aligns.map((a, x) => `<th data-col="${x}" title="${T('열 고르기', 'Choose the column')}">${String.fromCharCode(65 + x % 26)}<small>${esc(a[0])}</small></th>`).join('')}</tr></thead><tbody>${o.rows.map((r2, y) => `<tr class="${y < o.head ? 'head' : ''}"><th data-row="${y}">${y + 1}</th>${r2.map((c, x) => `<td><input data-cell="${y},${x}" value="${esc(c)}" spellcheck="false" style="text-align:${{ c: 'center', r: 'right' }[aligns[x][0]] ?? 'left'}"/></td>`).join('')}</tr>`).join('')}</tbody>`; mark(); code();
      };
      const side = () => { q('.te-side').innerHTML = `${row('cellBorders', T('줄', 'Rules'), `<select data-te="lines">${options(o.lines, [['book', T('위·가운데·아래', 'Top, middle, bottom')], ['rows', T('모든 줄 아래', 'Under every row')], ['grid', T('모든 칸', 'Every cell')], ['none', T('없음', 'None')]])}</select>`)}${row('rowAbove', T('제목 줄 수', 'Heading rows'), `<input type="number" data-te="head" min="0" max="${o.rows.length}" value="${o.head}"/>`)}${row('caption', T('표 틀에 넣기', 'As a float'), flip('data-te="float"', o.float))}${row('edit', T('설명', 'Caption'), `<input type="text" data-te="caption" value="${esc(o.caption)}" ${o.float ? '' : 'disabled'}/>`)}${row('tag', T('이름표', 'Label'), `<input type="text" data-te="label" value="${esc(o.label)}" placeholder="tab:…" spellcheck="false" ${o.float ? '' : 'disabled'}/>`)}`; };
      q('.te-bar').innerHTML = [['rowAdd', 'rowBelow', T('줄 추가', 'Add a row')], ['colAdd', 'colRight', T('열 추가', 'Add a column')], ['rowDrop', 'rowDelete', T('줄 지우기', 'Delete rows')], ['colDrop', 'colDelete', T('열 지우기', 'Delete columns')], 0, ['up', 'chevronUp', T('줄을 위로', 'Row up')], ['down', 'chevronDown', T('줄을 아래로', 'Row down')], ['left', 'chevronLeft', T('열을 왼쪽으로', 'Column to the left')], ['right', 'chevronRight', T('열을 오른쪽으로', 'Column to the right')], 0, ['al:l', 'textAlignLeft', T('왼쪽 맞춤', 'Left')], ['al:c', 'textAlignCenter', T('가운데 맞춤', 'Centred')], ['al:r', 'textAlignRight', T('오른쪽 맞춤', 'Right')], 0, ['bold', 'bold', T('굵게', 'Bold')], ['clear', 'clearCells', T('칸 비우기', 'Empty the cells')], ['turn', 'transpose', T('줄과 열 바꾸기', 'Swap rows and columns')], ['undo', 'undo', T('되돌리기', 'Undo')]].map((b) => (b ? `<button type="button" class="tool-button" data-op="${b[0]}" ${b[0].startsWith('al:') ? `data-al="${b[0][3]}"` : ''} title="${esc(b[2])}" aria-label="${esc(b[2])}">${icon(b[1])}</button>` : '<span class="tool-sep"></span>')).join('');
      side(); grid();
      const op = (what) => {
        if (what === 'undo') { const s = back.pop(); if (s) Object.assign(o, JSON.parse(s)); side(); grid(); return; } keep(); const [a, b, c, d] = range(); const al = even(); const empty = () => Array.from({ length: wide() }, () => '');
        if (what === 'rowAdd') { o.rows.splice(c + 1, 0, empty()); at = [c + 1, at[1]]; } else if (what === 'colAdd') { for (const r2 of o.rows) r2.splice(d + 1, 0, ''); al.splice(d + 1, 0, al[d]); o.align = al.join(''); at = [at[0], d + 1]; } else if (what === 'rowDrop') { if (o.rows.length > c - a + 1) o.rows.splice(a, c - a + 1); } else if (what === 'colDrop') { if (wide() > d - b + 1) { for (const r2 of o.rows) r2.splice(b, d - b + 1); al.splice(b, d - b + 1); o.align = al.join(''); } } else if (what === 'up' || what === 'down') { const to = a + (what === 'up' ? -1 : 1); if (to >= 0 && to + c - a < o.rows.length) { const l = o.rows.splice(a, c - a + 1); o.rows.splice(to, 0, ...l); at = [to, at[1]]; } } else if (what === 'left' || what === 'right') { const to = b + (what === 'left' ? -1 : 1); if (to >= 0 && to < wide()) { for (const r2 of [...o.rows, al]) { const [v] = r2.splice(b, 1); r2.splice(to, 0, v); } o.align = al.join(''); at = [at[0], to]; } } else if (what.startsWith('al:')) { for (let x = b; x <= d; x += 1) al[x] = what[3]; o.align = al.join(''); } else if (what === 'bold') { const all = []; for (let y = a; y <= c; y += 1) for (let x = b; x <= d; x += 1) all.push([y, x]); const off = all.every(([y, x]) => /^\\textbf\{.*\}$/.test(o.rows[y][x])); for (const [y, x] of all) { const v = o.rows[y][x]; o.rows[y][x] = off ? v.slice(8, -1) : v && !/^\\textbf\{.*\}$/.test(v) ? `\\textbf{${v}}` : v; } } else if (what === 'clear') { for (let y = a; y <= c; y += 1) for (let x = b; x <= d; x += 1) o.rows[y][x] = ''; } else if (what === 'turn') { o.rows = o.rows[0].map((_, x) => o.rows.map((r2) => r2[x])); o.align = ''; at = [at[1], at[0]]; }
        from = null; grid(); cell(...at)?.focus();
      };
      box.addEventListener('click', (e) => { const b = e.target.closest('[data-op]'); if (b) { op(b.dataset.op); return; } const c = e.target.closest('[data-col]'); if (c) { from = [0, Number(c.dataset.col)]; at = [o.rows.length - 1, Number(c.dataset.col)]; mark(); return; } const y = e.target.closest('[data-row]'); if (y) { from = [Number(y.dataset.row), 0]; at = [Number(y.dataset.row), wide() - 1]; mark(); } });
      q('.te-grid').addEventListener('pointerdown', (e) => { const c = e.target.dataset.cell; if (!c) return; const p = c.split(',').map(Number); if (e.shiftKey) { from ??= at; at = p; e.preventDefault(); } else { from = null; at = p; } mark(); const move = (m) => { const x = document.elementFromPoint(m.clientX, m.clientY)?.dataset?.cell; if (x && x !== c) { from = p; at = x.split(',').map(Number); mark(); getSelection().removeAllRanges(); } }; const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up); });
      q('.te-grid').addEventListener('focusin', (e) => { const c = e.target.dataset.cell; if (c && !from) { at = c.split(',').map(Number); mark(); } });
      q('.te-grid').addEventListener('input', (e) => { const c = e.target.dataset.cell; if (!c) return; const [y, x] = c.split(',').map(Number); if (e.target !== q('.te-grid').writing) { keep(); q('.te-grid').writing = e.target; } o.rows[y][x] = e.target.value; code(); });
      q('.te-grid').addEventListener('paste', (e) => { const t = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, ''); if (!/[\t\n]/.test(t)) return; e.preventDefault(); keep(); const [a, b] = range(); t.split('\n').forEach((l, y) => l.split('\t').forEach((v, x) => { while (o.rows.length <= a + y) o.rows.push(Array.from({ length: wide() }, () => '')); while (o.rows[a + y].length <= b + x) o.rows[a + y].push(''); o.rows[a + y][b + x] = v.trim().replace(/([&%$#_])/g, '\\$1'); })); grid(); });
      q('.te-grid').addEventListener('keydown', (e) => { const c = e.target.dataset.cell; if (!c) return; const [y, x] = c.split(',').map(Number); const t = e.target; const go = (a, b) => { const n = cell(a, b); if (n) { e.preventDefault(); e.stopPropagation(); from = null; n.focus(); n.select(); } }; if (e.key === 'Enter') { if (!cell(y + 1, x)) { op('rowAdd'); e.preventDefault(); e.stopPropagation(); } else go(y + 1, x); } else if (e.key === 'ArrowDown') go(y + 1, x); else if (e.key === 'ArrowUp') go(y - 1, x); else if (e.key === 'ArrowLeft' && !t.selectionEnd) go(y, x - 1); else if (e.key === 'ArrowRight' && t.selectionStart === t.value.length) go(y, x + 1); else if (e.key === 'Tab' && !e.shiftKey && y === o.rows.length - 1 && x === wide() - 1) { op('rowAdd'); at = [y + 1, 0]; go(y + 1, 0); } });
      const take = (e) => { const k = e.target.dataset.te; if (!k) return; o[k] = e.target.type === 'checkbox' ? e.target.checked : k === 'head' ? Number(e.target.value) : e.target.value; if (k === 'float') side(); if (['lines', 'head'].includes(k)) grid(); else code(); };
      q('.te-side').addEventListener('change', take); q('.te-side').addEventListener('input', (e) => { if (e.target.type === 'text') take(e); });
    },
  });
  // Rows and columns nobody wrote into at the end are left out of a new table.
  if (r !== 'ok') return null;
  if (!given) { const l = even(); while (o.rows.length > 1 && o.rows.at(-1).every((c) => !c.trim()) && o.rows.some((x) => x.some((c) => c.trim()))) o.rows.pop(); while (wide() > 1 && o.rows.every((x) => !x.at(-1).trim()) && o.rows.some((x) => x.some((c) => c.trim()))) { for (const x of o.rows) x.pop(); l.pop(); } o.align = l.join(''); }
  if (o.float && o.caption && !o.label) o.label = `tab:${o.caption.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 30)}`; return o;
}

/** A formula with its picture beside it. → { tex, kind } */
export async function formula({ tex, kind, given }, host, { width, height }) {
  let answer = null; let how = kind; let page = recall('formulaPage', 'shapes'); const KINDS = [['inline', T('글 안의 수식 $…$', 'In the text $…$')], ['display', T('따로 놓기 \\[…\\]', 'On its own \\[…\\]')], ['equation', T('번호 있는 수식 (equation)', 'Numbered (equation)')], ['align', T('줄 맞춤 (align)', 'Aligned (align)')], ['align*', T('줄 맞춤, 번호 없이 (align*)', 'Aligned, no numbers (align*)')], ['gather', T('가운데 모음 (gather)', 'Centred lines (gather)')]]; if (!KINDS.some((k) => k[0] === how)) KINDS.push([how, how]);
  const shapes = MATH.slice(1); const tabs = [...shapes.map(([id, ko, en, list]) => [id, list[0][3], T(ko, en)]), ...SIGNS.map(([id, ko, en, list]) => [`s.${id}`, `sign:${list[0][1]}`, T(ko, en)])];
  const r = await openDialog({
    id: 'formula', title: T('수식 편집기', 'Formula editor'), icon: 'equationEdit', width, height, className: 'formula-dialog',
    body: `<div class="fe"><nav class="fe-tabs"></nav><div class="fe-tools"></div><div class="fe-main"><label class="fe-label">${icon('mdCode')}<span>LaTeX</span><span class="grow"></span><select data-fe="kind" aria-label="${T('종류', 'Kind')}">${options(how, KINDS)}</select></label><textarea class="fe-text" spellcheck="false" autofocus>${esc(tex)}</textarea><div class="fe-label">${icon('eye')}<span>${T('미리보기', 'Preview')}</span><span class="fe-wrong"></span></div><div class="fe-view"></div></div></div>`,
    buttons: buttons(given ? T('바꾸기', 'Change') : T('넣기', 'Insert')),
    onMount: (box) => {
      const area = box.querySelector('.fe-text'); const view = box.querySelector('.fe-view');
      const draw = later(60, async () => { const t = area.value.trim(); if (!t) { view.innerHTML = `<p class="muted">${T('왼쪽의 기호를 누르거나 직접 쓰세요', 'Press a sign or write it yourself')}</p>`; return; } try { const body = ['align', 'align*', 'gather', 'gather*'].includes(how) ? `\\begin{${how.replace('*', '')}*}${t}\\end{${how.replace('*', '')}*}` : t; view.innerHTML = (await host.engine('math', { tex: body, block: how !== 'inline' })).value; box.querySelector('.fe-wrong').textContent = view.querySelector('merror, .math-error') ? T('아직 완성되지 않았습니다', 'Not finished yet') : ''; } catch (e) { box.querySelector('.fe-wrong').textContent = String(e.message ?? e); } });
      const tools = () => { box.querySelector('.fe-tabs').innerHTML = tabs.map(([id, glyph, name]) => `<button type="button" class="fe-tab ${id === page ? 'on' : ''}" data-fp="${id}" title="${esc(name)}">${icon(glyph)}<span>${esc(name)}</span></button>`).join(''); const s = page.startsWith('s.') ? SIGNS.find((g) => `s.${g[0]}` === page) : null; box.querySelector('.fe-tools').innerHTML = s ? s[3].map(([c, g]) => `<button type="button" class="insert-tool" data-put="${esc(`${c} `)}" title="${esc(c)}"><b>${esc(g)}</b></button>`).join('') : (shapes.find((g) => g[0] === page) ?? shapes[0])[3].map(([, ko, en, glyph, t]) => `<button type="button" class="insert-tool" data-put="${esc(t)}" title="${esc(T(ko, en))}">${icon(glyph)}</button>`).join(''); };
      tools(); draw();
      box.addEventListener('mousedown', (e) => { if (e.target.closest('[data-put]')) e.preventDefault(); });
      box.addEventListener('click', (e) => {
        const p = e.target.closest('[data-fp]'); if (p) { page = p.dataset.fp; remember('formulaPage', page); tools(); return; }
        const b = e.target.closest('[data-put]'); if (!b) return; area.focus(); const a = area.selectionStart; const chosen = area.value.slice(a, area.selectionEnd); let first = null; let used = false; let out = ''; let last = 0; const t = b.dataset.put.replace(/⏎/g, '\n');
        for (const m of t.matchAll(/#\{((?:[^{}]|\{[^}]*\})*)\}/g)) { out += t.slice(last, m.index); let w = m[1]; if (!used && chosen) { w = chosen; used = true; } else if (!first) first = [out.length, out.length + w.length]; out += w; last = m.index + m[0].length; } out += t.slice(last);
        const lead = a && /\\[A-Za-z]+$/.test(area.value.slice(0, a)) && /^[A-Za-z]/.test(out) ? ' ' : ''; document.execCommand('insertText', false, lead + out); const s = first ?? [out.length, out.length]; area.setSelectionRange(a + lead.length + s[0], a + lead.length + s[1]); draw();
      });
      area.addEventListener('input', draw); area.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); box.querySelector('[data-dialog-button="ok"]').click(); } if (e.key === 'Tab' && !e.shiftKey) { const rest = area.value.slice(area.selectionEnd); const n = rest.search(/\{\}/); if (n >= 0) { e.preventDefault(); area.setSelectionRange(area.selectionEnd + n + 1, area.selectionEnd + n + 1); } } });
      box.querySelector('[data-fe="kind"]').addEventListener('change', (e) => { how = e.target.value; draw(); });
    },
    onButton: (id, box) => { const t = box.querySelector('.fe-text').value; if (!t.trim()) return false; answer = { tex: t, kind: how }; return true; },
  });
  return r === 'ok' ? answer : null;
}

const KIND = { article: ['논문 (학술지)', 'Article (journal)'], book: ['책', 'Book'], inproceedings: ['학술 대회 논문', 'Conference paper'], conference: ['학술 대회 논문 (conference)', 'Conference'], incollection: ['책의 한 편', 'Part of a book'], inbook: ['책의 한 장', 'Chapter of a book'], phdthesis: ['박사 논문', 'PhD thesis'], mastersthesis: ['석사 논문', "Master's thesis"], techreport: ['보고서', 'Report'], manual: ['설명서', 'Manual'], proceedings: ['학술 대회 논문집', 'Proceedings'], booklet: ['소책자', 'Booklet'], unpublished: ['펴내지 않은 글', 'Unpublished'], online: ['웹 문서', 'Web page'], misc: ['그 밖의 것', 'Something else'] };
const FIELD = { author: ['user', '저자 (and 로 잇기)', 'Authors (joined by and)'], editor: ['user', '엮은이', 'Editors'], title: ['edit', '제목', 'Title'], year: ['calendar', '연도', 'Year'], date: ['calendar', '날짜', 'Date'], month: ['calendar', '달', 'Month'], journal: ['notes', '학술지', 'Journal'], booktitle: ['bookFile', '책·논문집 이름', 'Title of the book'], publisher: ['home', '펴낸 곳', 'Publisher'], school: ['home', '학교', 'School'], institution: ['home', '기관', 'Institution'], organization: ['home', '단체', 'Organization'], volume: ['layers', '권', 'Volume'], number: ['listNumber', '호', 'Number'], pages: ['pagesPanel', '쪽', 'Pages'], chapter: ['bookmark', '장', 'Chapter'], edition: ['tag', '판', 'Edition'], address: ['position', '곳', 'Place'], doi: ['hyperlink', 'DOI', 'DOI'], url: ['globe', '웹 주소', 'Web address'], note: ['comment', '덧붙임', 'Note'], isbn: ['tag', 'ISBN', 'ISBN'], series: ['layers', '총서', 'Series'], howpublished: ['info', '펴낸 방법', 'How published'], type: ['tag', '종류', 'Type'] };
/** A source: written into fields, or pasted as BibTeX. → { kind, key, fields } or { list, text } */
export async function source({ entry, kinds, taken }, host, { width, height }) {
  let kind = entry?.kind ?? 'article'; const fields = { ...(entry?.fields ?? {}) }; let key = entry?.key ?? ''; let own = Boolean(entry); let mode = 'fields'; let answer = null; const all = kinds.map((k) => (Array.isArray(k) ? { kind: k[0], must: k[1], may: k[2] } : k)); if (!all.some((k) => k.kind === kind)) all.push({ kind, must: [], may: Object.keys(fields) });
  const r = await openDialog({
    id: 'source', title: entry ? T('문헌 고치기', 'Edit the source') : T('문헌 추가', 'Add a source'), icon: 'database', width, height, className: 'source-dialog',
    body: `<div class="se"><div class="se-tabs form-tabs">${entry ? '' : `<button type="button" class="form-tab" data-mode="fields">${icon('edit')}<span>${T('직접 쓰기', 'Write it')}</span></button><button type="button" class="form-tab" data-mode="paste">${icon('pasteText')}<span>${T('BibTeX 붙여넣기', 'Paste BibTeX')}</span></button>`}</div><div class="se-body"></div></div>`,
    buttons: buttons(entry ? T('바꾸기', 'Change') : T('추가', 'Add'), entry ? 'check' : 'add'),
    onMount: (box) => {
      const q = (s) => box.querySelector(s);
      const name = later(150, async () => { if (own) return; key = (await host.engine('bib_key', { fields, taken })).value; if (q('[data-se="key"]')) q('[data-se="key"]').value = key; });
      const draw = () => {
        for (const b of box.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === mode);
        if (mode === 'paste') { q('.se-body').innerHTML = `<p class="muted">${T('논문 사이트의 "인용" 단추에서 BibTeX을 복사해 붙여 넣으세요. 여러 개도 됩니다.', 'Copy BibTeX from the "cite" button of a paper’s page and paste it, also several at once.')}</p><textarea class="se-paste" rows="14" spellcheck="false" placeholder="@article{…}"></textarea><p class="se-found muted"></p>`; q('.se-paste').focus(); return; }
        const k = all.find((x) => x.kind === kind); const more = Object.keys(fields).filter((f) => fields[f] && !k.must.includes(f) && !k.may.includes(f)); const line = (f, must) => { const [glyph, ko, en] = FIELD[f] ?? ['tag', f, f]; return row(glyph, `${T(ko, en)}${must ? ' *' : ''}`, `<input type="text" data-field="${esc(f)}" value="${esc(fields[f] ?? '')}" spellcheck="false" placeholder="${f === 'author' ? T('홍길동 and Kim, Minsu', 'Knuth, Donald E. and Lamport, Leslie') : f === 'pages' ? '10--24' : ''}"/>`); };
        q('.se-body').innerHTML = `<div class="form-rows form-columns" style="--label-col: 132px; --form-columns: 2">${row('template', T('종류', 'Kind'), `<select data-se="kind">${options(kind, all.map((x) => [x.kind, KIND[x.kind] ? T(...KIND[x.kind]) : x.kind]))}</select>`)}${row('key', T('인용할 이름', 'Name to cite'), `<input type="text" data-se="key" value="${esc(key)}" spellcheck="false" placeholder="kim2025"/>`)}${[...k.must.flatMap((f) => f.split('/').slice(0, 1)).map((f) => line(f, true)), ...[...k.may, ...more].filter((f) => f !== 'key').map((f) => line(f, false))].join('')}</div>`;
      };
      draw(); box.addEventListener('click', (e) => { const m = e.target.closest('[data-mode]'); if (m) { mode = m.dataset.mode; draw(); } });
      box.addEventListener('input', async (e) => { const f = e.target.dataset.field; if (f) { fields[f] = e.target.value; name(); } if (e.target.dataset.se === 'key') { key = e.target.value; own = Boolean(key); } if (e.target.matches('.se-paste')) { const l = (await host.engine('bib_parse', { text: e.target.value })).value; q('.se-found').textContent = l.length ? T(`문헌 ${l.length}개: ${l.map((x) => x.key).join(', ')}`, `${l.length} found: ${l.map((x) => x.key).join(', ')}`) : T('문헌을 찾지 못했습니다', 'No source found'); } });
      box.addEventListener('change', (e) => { if (e.target.dataset.se === 'kind') { kind = e.target.value; draw(); } });
    },
    onButton: async (id, box) => {
      const complain = (words, el) => { host.notify(words, 'warning'); let p = box.querySelector('.se-wrong'); if (!p) { p = document.createElement('p'); p.className = 'se-wrong danger-text'; box.querySelector('.se-body').append(p); } p.textContent = words; el?.focus(); return false; };
      if (mode === 'paste') { const t = box.querySelector('.se-paste').value; const l = (await host.engine('bib_parse', { text: t })).value; if (!l.length) return complain(T('BibTeX 문헌이 없습니다', 'There is no BibTeX source in it'), box.querySelector('.se-paste')); const same = l.filter((x) => taken.includes(x.key)); if (same.length) return complain(T(`이미 있는 이름입니다: ${same.map((x) => x.key).join(', ')}`, `These names are taken: ${same.map((x) => x.key).join(', ')}`)); answer = { list: l.length, text: t }; return true; }
      if (!key) key = (await host.engine('bib_key', { fields, taken })).value; if (!/^[^\s{},"#%~\\]+$/.test(key)) return complain(T('인용할 이름에 빈칸이나 { } , # % 는 쓸 수 없습니다', 'The name cannot have spaces or { } , # %'), box.querySelector('[data-se="key"]')); if (taken.includes(key) && key !== entry?.key) return complain(T('이미 있는 이름입니다', 'This name is taken'), box.querySelector('[data-se="key"]')); if (!fields.title?.trim()) return complain(T('제목을 적어 주세요', 'Write the title'), box.querySelector('[data-field="title"]'));
      answer = { kind, key, fields: Object.fromEntries(Object.entries(fields).filter(([, v]) => String(v).trim())) }; return true;
    },
  });
  return r === 'ok' ? answer : null;
}

/** An earlier text of a file beside what is there now. diff: [[−1 | 0 | 1, line]] → { restore } */
export async function versions({ name, when, diff, readOnly }, host, { width, height }) {
  let a = 0; let b = 0; const n = [diff.filter((d) => d[0] < 0).length, diff.filter((d) => d[0] > 0).length]; const near = diff.map((d, i) => diff.slice(Math.max(0, i - 3), i + 4).some((x) => x[0])); let skipped = false;
  const rows = diff.map(([k, line], i) => { if (k <= 0) a += 1; if (k >= 0) b += 1; if (!near[i]) { if (skipped) return ''; skipped = true; return '<tr class="gap"><td colspan="3">⋯</td></tr>'; } skipped = false; return `<tr class="${k < 0 ? 'gone' : k > 0 ? 'new' : ''}"><td>${k <= 0 ? a : ''}</td><td>${k >= 0 ? b : ''}</td><td><pre>${k < 0 ? '−' : k > 0 ? '+' : ' '} ${esc(line)}</pre></td></tr>`; }).join('');
  const r = await openDialog({
    id: 'versions', title: `${T('이전 버전', 'Earlier version')} — ${name}`, icon: 'history', width, height, className: 'versions-dialog',
    body: `<p class="ve-head">${icon('clock')}<span>${esc(when)}</span><span class="grow"></span><span class="ve-gone">− ${n[0]}</span><span class="ve-new">+ ${n[1]}</span></p><div class="ve-body selectable">${n[0] + n[1] ? `<table>${rows}</table>` : `<div class="panel-empty">${icon('check')}<span>${T('지금 내용과 같습니다', 'The same as now')}</span></div>`}</div>`,
    buttons: [{ id: 'cancel', label: T('닫기', 'Close'), icon: 'close' }, ...(readOnly || !(n[0] + n[1]) ? [] : [{ id: 'ok', label: T('이 내용으로 되돌리기', 'Go back to this'), icon: 'undo', primary: true }])],
  });
  return r === 'ok' ? { restore: true } : null;
}
