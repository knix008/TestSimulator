// What comes from elsewhere: watching linked buildings, comparing versions, scanned points, issues.
import { ask, bytes } from './engine.js';
import { L, nameOf, param, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, button, dialog, form, grid, pickFile, say } from './ui.js';
import { links } from './share.js';

const WATCH = ['level', 'grid', 'wall', 'column', 'beam', 'brace', 'floor', 'roof', 'foundation', 'stair', 'door', 'window', 'asset', 'duct', 'pipe'];
const KINDS = { added: ['새로 생김', 'Added', '#2f9e55'], removed: ['없어짐', 'Gone', '#d2463c'], moved: ['옮겨짐', 'Moved', '#2a72c4'], changed: ['바뀜', 'Changed', '#d98a1f'] };
const catName = (app, c) => ({ level: L('레벨', 'Level'), grid: L('그리드', 'Grid') }[c] ?? (nameOf(app.lib.categories.find((x) => x.id === c)) || c));
const what = (w) => w.map(([k, a, b]) => `${esc(k === 'path' ? L('자리', 'place') : k === 'ty' ? L('유형', 'type') : param(k) === k ? k : param(k))}${a || b ? `: ${esc(a.slice(0, 40) || '–')} → ${esc(b.slice(0, 40) || '–')}` : ''}`).join(', ');
const row = (app, c, find = true) => `<button type="button" class="issue" ${find && c.kind !== 'removed' ? `data-find="${c.id}"` : ''}><i class="dot" style="background:${KINDS[c.kind][2]}"></i><b>${L(...KINDS[c.kind])}</b><span>${esc(catName(app, c.cat))} #${c.id}</span><small>${what(c.what)}</small></button>`;

/** Copies parts of a linked building and says when the original changes. */
export async function monitor(app) {
  if (!app.state.links.length) { say(L('먼저 건물을 연결하세요.', 'Link a building first.'), true); links(app); return; }
  let link = app.state.links[0].id;
  await dialog({
    id: 'monitor', icon: 'monitor', title: L('복사하고 지켜보기', 'Copy and monitor'), width: 720,
    body: `<p class="note">${icon('info')}<span>${L('연결된 건물의 부재를 이 건물로 복사합니다. 연결 파일을 새 것으로 바꾸면 원본에서 달라진 것을 알려 주고, 원하면 따라 고칩니다.', 'Copies elements of a linked building into this one. When the linked file is replaced, it tells what changed in the original and follows if you want.')}</span></p><div class="field"><span>${L('연결된 건물', 'Linked building')}</span><span class="pair"><select data-link>${app.state.links.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('')}</select><button type="button" class="btn" data-renew>${icon('sync')}<span>${L('새 파일로 바꾸기…', 'Replace the file…')}</span></button></span></div><h3>${L('복사할 것', 'What to copy')}</h3><div class="chips flow">${WATCH.map((c) => `<label class="check"><input type="checkbox" data-c="${c}" ${['level', 'grid', 'column'].includes(c) ? 'checked' : ''}><span>${esc(catName(app, c))}</span></label>`).join('')}</div><h3>${L('원본에서 달라진 것', 'What changed in the original')}</h3><div data-list class="tall-list"></div><p class="error" data-error></p>`,
    buttons: [['copy', 'copy', L('복사해서 지켜보기', 'Copy and watch')], ['follow', 'check', L('모두 따라 고치기', 'Follow all')], ['close', 'close', L('닫기', 'Close'), true]],
    mount: (box) => {
      box.show = () => { const l = ask('watched'); $('[data-list]', box).innerHTML = l.map((c) => row(app, c, false)).join('') || `<p class="empty good">${icon('check')} ${L('원본과 같습니다.', 'Same as the original.')}</p>`; $('[data-b=follow]', box).disabled = !l.length; };
      $('[data-link]', box).onchange = (e) => { link = Number(e.target.value); };
      $('[data-renew]', box).onclick = async () => { const f = await pickFile('.mbs,.ifc,.json'); if (f) renew(app, link, f, box); };
      box.show();
    },
    press: (b, box) => {
      if (b === 'close') return true;
      if (b === 'copy') { const cats = [...box.querySelectorAll('[data-c]:checked')].map((x) => x.dataset.c); const n = app.do(() => ask('copyWatched', { link, cats })); if (n !== null) say(L(`${n}개를 복사했습니다.`, `${n} copied.`)); }
      if (b === 'follow') app.do(() => ask('watched', { follow: true }));
      box.show();
      return false;
    },
  });
}
export function renew(app, link, f, box) {
  app.do(() => { ask('relink', { link, text: f.text, format: /\.ifc$/i.test(f.name) ? 'ifc' : '' }); return true; });
  box?.show();
}

// ───────────── two versions

export async function compare(app) {
  const f = await pickFile('.mbs,.json');
  if (f) compared(app, f.text, f.name);
}
export function compared(app, text, name) {
  try { app.versions = { name, list: ask('compare', { text }) }; } catch (e) { app.fail(e); return; }
  app.run('versions');
}
export function versionsPanel(app) {
  const v = app.versions;
  if (!v) return `<div class="study">${button('compare', 'open', L('파일 고르기…', 'Choose a file…'), { cls: 'primary' })}</div><p class="empty">${L('다른 버전의 파일을 고르면 새로 생긴 것, 없어진 것, 옮겨진 것, 바뀐 것을 보여 줍니다.', 'Choose a file with another version to see what was added, removed, moved and changed.')}</p>`;
  const n = (k) => v.list.filter((c) => c.kind === k).length;
  return `<div class="study">${button('compare', 'open', L('다른 파일…', 'Another file…'))}${button('tintversions', 'colours', L('3D에 색으로', 'Colour in 3D'), { on: Boolean(app.tint) })}<span class="legend">${Object.entries(KINDS).map(([k, x]) => `<span><i style="background:${x[2]}"></i>${L(x[0], x[1])} ${n(k)}</span>`).join('')}</span><span class="count">${esc(v.name)}</span></div>${v.list.slice(0, 1000).map((c) => row(app, c)).join('') || `<p class="empty good">${icon('check')} ${L('두 버전이 같습니다.', 'Both versions are the same.')}</p>`}`;
}
export function tintVersions(app) {
  app.tint = app.tint ? null : Object.fromEntries(app.versions.list.filter((c) => c.kind !== 'removed').map((c) => [c.id, KINDS[c.kind][2]]));
  app.lower();
  app.show(app.view === 'plan' ? 'split' : app.view);
  app.model3dIfShown();
}

// ───────────── scanned points

export async function scans(app) {
  const rows = structuredClone(app.state.clouds);
  const was = structuredClone(rows);
  const r = await dialog({
    id: 'scan', icon: 'scan', title: L('점구름', 'Point clouds'), width: 760,
    body: `<p class="note">${icon('info')}<span>${L('3차원 스캔(XYZ, PTS, PLY, LAS)을 3D와 평면에 겹쳐 봅니다. 평면에는 바닥에서 0.9–1.5 m 높이의 점이 나와 벽을 따라 그리기 좋습니다.', 'Shows a 3D scan (XYZ, PTS, PLY, LAS) in 3D and plans. Plans show the points 0.9 to 1.5 m above the floor, good for tracing walls.')}</span></p><label class="field"><span>${L('파일의 단위', 'Unit of the file')}</span><select data-unit><option value="0">${L('알아서', 'Find out')}</option><option value="1">1 mm</option><option value="1000">1 m</option><option value="304.8">1 ft</option></select></label><div data-g></div><p class="error" data-error></p>`,
    buttons: [['add', 'open', L('스캔 불러오기…', 'Load a scan…')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'check', L('적용', 'Apply'), true]],
    mount: (box) => {
      const f = (k, label) => ({ k, label, type: 'number', width: 116 });
      box.draw = () => { grid($('[data-g]', box), [{ k: 'name', label: L('이름', 'Name') }, f('x', 'X'), f('y', 'Y'), f('z', 'Z'), f('rot', L('회전(°)', 'Turn (°)')), { k: 'points', label: L('점', 'Points'), width: 90 }], rows); $('[data-plus]', box)?.remove(); };
      box.draw();
    },
    press: async (b, box) => {
      if (b !== 'add') return true;
      const f = await pickFile('.xyz,.txt,.pts,.ply,.las,.asc', 'base64');
      if (f) { try { scanned(app, f.name, f.data, Number($('[data-unit]', box).value)); const c = app.state.clouds.at(-1); rows.push({ ...c }); was.push({ ...c }); box.draw(); $('[data-error]', box).textContent = ''; } catch (e) { $('[data-error]', box).textContent = problem(e); } }
      return false;
    },
  });
  if (r !== 'ok') return;
  app.do(() => { for (const c of was) { const now = rows.find((x) => x.id === c.id); if (!now) ask('dropScan', { id: c.id }); else if (JSON.stringify(now) !== JSON.stringify(c)) ask('moveScan', { id: c.id, x: now.x ?? 0, y: now.y ?? 0, z: now.z ?? 0, rot: now.rot ?? 0 }); } return true; });
}
export function scanned(app, name, data, unit = 0) {
  const r = ask('scan', { name, data, unit });
  app.changed({ fit: !Object.keys(app.state.count).length });
  say(L(`점 ${r.points.toLocaleString()}개를 불러왔습니다.`, `${r.points.toLocaleString()} points loaded.`));
}

// ───────────── issues

const now = () => `${new Date().toISOString().slice(0, 19)}Z`;
export const all = () => ask('issues');
const store = (app, list) => app.do(() => ask('setIssues', { issues: list }));
export function issuesPanel(app) {
  const list = all();
  const open = list.filter((i) => i.status !== 'closed').length;
  return `<div class="study">${button('issue', 'plus', L('이슈 쓰기…', 'Write an issue…'), { cls: 'primary' })}${button('bcfin', 'import', L('BCF 들이기…', 'Bring in BCF…'))}${button('bcfout', 'export', L('BCF로 저장', 'Save as BCF'), { off: !list.length })}<span class="count">${L(`열린 것 ${open} · 닫힌 것 ${list.length - open}`, `${open} open · ${list.length - open} closed`)}</span></div>${list.map((i) => `<button type="button" class="issue topic" data-topic="${esc(i.guid)}">${icon(i.status === 'closed' ? 'check' : 'issues')}<b>${esc(i.title)}</b><span>${esc(i.text.split('\n')[0].slice(0, 90))}</span><small>${esc(i.author)}${i.to ? ` → ${esc(i.to)}` : ''}</small><small>${esc(i.priority || '–')}</small><small>${esc(i.date.slice(0, 10))}</small><small>${L(`댓글 ${i.comments.length}`, `${i.comments.length} comments`)}</small></button>`).join('') || `<p class="empty">${L('이슈는 보는 자리, 그림, 고른 부재와 함께 남습니다. BCF 파일로 다른 프로그램과 주고받습니다.', 'An issue keeps the view, a picture and the chosen elements. BCF files carry them to and from other programs.')}</p>`}`;
}
/** Writes a new issue about the chosen elements and the present 3D view. */
export async function issue(app) {
  const ids = [...app.selected];
  const v = await form({ id: 'issue', icon: 'issues', title: L('이슈 쓰기', 'Write an issue'), note: ids.length ? L(`고른 부재 ${ids.length}개와 지금 3D 시점이 함께 남습니다.`, `The ${ids.length} chosen elements and the present 3D view are kept with it.`) : L('지금 3D 시점이 함께 남습니다. 부재를 먼저 고르면 그것도 남습니다.', 'The present 3D view is kept with it, and elements if you choose them first.'), fields: [{ k: 'title', label: L('제목', 'Title') }, { k: 'text', label: L('내용', 'What about'), type: 'area' }, { k: 'to', label: L('담당', 'For') }, { k: 'priority', label: L('급한 정도', 'Priority'), type: 'select', options: ['', L('낮음', 'Low'), L('보통', 'Normal'), L('높음', 'High')].map((x) => [x, x || '–']), value: '' }] });
  if (!v?.title?.trim()) return;
  if (app.view === 'plan') { app.show('split'); await new Promise((r) => setTimeout(r, 80)); }
  store(app, [...all(), { ...v, title: v.title.trim(), status: 'open', author: app.me(), date: now(), comments: [], ids, ...app.v3.eye(), picture: app.v3.picture(640).split(',')[1] }]);
  app.run('issues');
}
/** Shows an issue: its place in the building, its talk. */
export async function topic(app, guid) {
  const list = all();
  const i = list.find((x) => x.guid === guid);
  if (!i) return;
  app.selected = new Set(i.ids.length ? ask('get', { ids: i.ids }).map((g) => g.elem.id) : []);
  if (i.eye && i.look) { if (app.view === 'plan') app.show('split'); app.v3.goTo(i); }
  app.rightPanel(); app.status(); app.mark();
  const closed = i.status === 'closed';
  let said = '';
  const r = await dialog({
    id: 'topic', icon: 'issues', title: i.title, width: 640,
    body: `${i.picture ? `<img class="shot" alt="" src="data:image/png;base64,${esc(i.picture)}">` : ''}<p class="sum">${esc([i.author, i.to && `→ ${i.to}`, i.date.slice(0, 16).replace('T', ' '), i.priority].filter(Boolean).join(' · '))}</p><p class="said">${esc(i.text)}</p>${i.comments.map((c) => `<p class="said"><b>${esc(c.author)}</b> <small>${esc(c.date.slice(0, 16).replace('T', ' '))}</small><br>${esc(c.text)}</p>`).join('')}<label class="wide"><span>${L('댓글', 'Comment')}</span><textarea rows="2" data-said></textarea></label>`,
    buttons: [['drop', 'trash', L('지우기', 'Delete')], ['turn', closed ? 'reset' : 'check', closed ? L('다시 열기', 'Open again') : L('닫기로 표시', 'Mark as closed')], ['cancel', 'close', L('취소', 'Cancel')], ['ok', 'text', L('댓글 남기기', 'Comment'), true]],
    press: (b, box) => { said = $('[data-said]', box).value.trim(); return b !== 'ok' || Boolean(said); },
  });
  if (!r || r === 'cancel') return;
  if (r === 'drop') { store(app, list.filter((x) => x !== i)); return; }
  if (r === 'turn') i.status = closed ? 'open' : 'closed';
  if (said) i.comments.push({ author: app.me(), date: now(), text: said });
  store(app, list);
}
export const bcfOut = (app) => app.save(app.file('bcf'), bytes('bcfOut'), 'application/octet-stream');
export async function bcfIn(app) {
  const f = await pickFile('.bcf,.bcfzip,.zip', 'base64');
  if (!f) return;
  const n = app.do(() => ask('bcfIn', { data: f.data }));
  if (n !== null) { app.run('issues'); say(L(`이슈 ${n}개를 들였습니다.`, `${n} issues came in.`)); }
}
