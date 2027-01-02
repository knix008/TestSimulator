// The menus of the right button on the globe of the start page and in the panels at the left.
// Each offers only what can be done with the thing under the mouse, as rows of pictures.
import { L, nameOf, spot } from './i18n.js';
import { form, say } from './ui.js';
import { GROUPS, PLACES } from './places.js';
import { card, sideOf } from './earth.js';

const t = (glyph, ko, en, run) => ({ glyph, label: L(ko, en), run });

// ───────────── places

const liked = (app, p) => app.s.favourites.some((f) => f.lon === p.lon && f.lat === p.lat && f.w === p.w);
const like = (app, p) => (liked(app, p) ? [] : [t('kept', '즐겨찾기에 넣기', 'Keep as a favourite', () => { app.keep({ favourites: [...app.s.favourites, { name: p.name, lon: p.lon, lat: p.lat, w: p.w, h: p.h }] }); app.leftPanel(); say(L(`‘${p.name}’을(를) 즐겨찾기에 넣었습니다.`, `${p.name} is a favourite now.`)); })]);
const copy = (app, p) => t('copy', '좌표 복사', 'Copy the coordinates', () => app.copy(`${Number(p.lat.toFixed(6))}, ${Number(p.lon.toFixed(6))}`));
/** Asks for another name; `done` gets it. */
async function rename(was, done) { const r = await form({ id: 'rename', icon: 'name', title: L('이름 바꾸기', 'Rename'), fields: [{ k: 'name', label: L('이름', 'Name'), value: was }] }); const name = r?.name.trim(); if (name && name !== was) done(name); }

/** The globe of the start page: what was hit has been chosen already; `p` is null beside the earth. */
export function globeMenu(app, p, e) {
  const a = app.aim; const b = app.backdrop; const go = (act) => () => app.run(act);
  const place = p ? [[t('cube', '3D로 보기', 'See it in 3D', go('earth-make')), t('map', '지도로 열기', 'Open as a map', go('earth-map')), t('globe', '지구본에서 열기', 'Open on the globe', () => app.fly(a)), ...like(app, a), copy(app, a)]] : [];
  const look = [...(p ? [t('search', '가까이 날아가기', 'Fly closer', go('earth-near')), ...(a.country ? [t('sheet', `${nameOf(a.country)} 전체`, `All of ${nameOf(a.country)}`, go('earth-country'))] : [])] : []), t('fit', '지구 전체 보기', 'See the whole earth', go('earth-whole')), t(b.spinning ? 'pause' : 'play', b.spinning ? '그만 돌기' : '저절로 돌기', b.spinning ? 'Stop turning' : 'Turn by itself', go('earth-spin'))];
  const show = [app.s.earthNames ? t('text', '이름 숨기기', 'Hide the names', go('earth-names')) : t('text', '이름 보이기', 'Show names', go('earth-names')), app.s.earthNight ? t('moon', '낮과 밤 끄기', 'Day and night off', go('earth-night')) : t('moon', '낮과 밤 보기', 'Day and night', go('earth-night'))];
  app.strip(p ? (a.point ? `${a.name} · ${spot(a.lon, a.lat)}` : a.name) : L('지구본', 'Globe'), [...place, look, show], { x: e.clientX, y: e.clientY });
}

/** A row that stands for a place: one of the forty, a favourite or what was found. */
function placeRows(app, kind, id, start) {
  const e = kind === 'visit' ? PLACES.find((x) => x.id === id) : kind === 'favourite' ? app.s.favourites[id] : app.found[id];
  const p = kind === 'visit' ? { name: nameOf(e), lon: e.lon, lat: e.lat, w: e.w * 1000, h: e.h * 1000 } : kind === 'favourite' ? e : { name: e.name, lon: e.lon, lat: e.lat, w: sideOf(e), h: sideOf(e) };
  const aim = `earth-${{ visit: 'ready', favourite: 'kept', found: 'found' }[kind]}-${id}`; const open = () => app.run(`${kind}-${id}`);
  const near = start ? [t('search', '그곳으로 날아가기', 'Fly there', () => app.run(aim))] : [];
  if (kind === 'found' && ['country', 'sea', 'lake'].includes(e.kind)) return [p.name, [[...near, t('globe', '지구본에서 열기', 'Open on the globe', open), copy(app, p)]]];
  return [p.name, [
    [t('cube', '3D로 보기', 'See it in 3D', open), ...(start ? [t('map', '지도로 열기', 'Open as a map', async () => { await app.run(aim); await app.run('earth-map'); }), t('globe', '지구본에서 열기', 'Open on the globe', () => app.fly(p))] : [t('aerial', '3D 없이 그곳만 보기', 'Only look there, without 3D', () => app.fly(p, 3e5))]), ...near],
    [...like(app, p), copy(app, p), ...(kind === 'favourite' ? [
      t('name', '이름 바꾸기', 'Rename', () => rename(p.name, (name) => { app.keep({ favourites: app.s.favourites.map((f) => (f === e ? { ...f, name } : f)) }); if (app.aim?.kept === Number(id)) { app.aim.name = name; card(app); } app.leftPanel(); })),
      t('trash', '즐겨찾기에서 빼기', 'Take off the favourites', () => app.run(`unfavour-${id}`))] : [])],
  ]];
}

// ───────────── maps, files and what the user put there

function sourceRows(app, kind, id, input) {
  const s = app.source(id); const use = `${kind}-${id}`;
  const first = s.key && !app.keyFor(s) ? [t('key', '서비스 키 넣기', 'Enter the key of the service', () => app.run('settings-service'))]
    : kind === 'over' ? [input.checked ? t('eye', '숨기기', 'Hide it', () => input.click()) : t('eye', '겹쳐 보기', 'Lay it over the map', () => input.click())]
      : app.doc[kind] === id ? [] : [t('check', kind === 'map' ? '이 지도로 바꾸기' : '이 고도 자료로 바꾸기', kind === 'map' ? 'Use this map' : 'Use these heights', () => app.run(use))];
  return [nameOf(s), [[...first, ...(s.link ? [t('link', '만든 곳의 사이트 열기', 'Open the site of its makers', () => app.web(s.link))] : []), t('info', '지도 출처 보기', 'Sources of the maps', () => app.run('sources')), ...(s.own ? [t('trash', '목록에서 지우기', 'Delete from the list', () => app.run(`unsource-${id}`))] : [])]]];
}
function ownRows(app, kind, id) {
  const it = app.doc[`${kind}s`].find((x) => x.id === id);
  const more = [t('name', '이름 바꾸기', 'Rename', () => rename(it.name, (name) => app.change((d) => { d[`${kind}s`].find((x) => x.id === id).name = name; }))), ...(kind === 'mark' ? [copy(app, it)] : [])];
  if (kind === 'view') return [it.name, [[t('camera', '이 장면 보기', 'Show this view', () => app.run(`goview-${id}`)), ...more, t('trash', '지우기', 'Delete', () => app.run(`drop-view-${id}`))]]];
  app.pick({ kind, id });
  return [it.name, [app.itemRows(app.sel, it), more]];
}
function fileRows(app, i) {
  const f = app.recents[i];
  return [f.name, [[t('open', '열기', 'Open', () => app.run(`recent-${i}`)), ...(f.path ? [t('copy', '파일 경로 복사', 'Copy the path', () => app.copy(f.path))] : []), t('close', '목록에서 빼기', 'Take off the list', () => app.run(`unrecent-${i}`))]]];
}

// ───────────── sections, groups and the panel itself

/** Opens or closes every branch of the tree. */
function spread(app, box, open) {
  const roots = [...box.querySelectorAll('.fold[data-act^=limb-]')].map((b) => b.dataset.act.slice(5));
  app.limbs = { ...app.limbs, ...Object.fromEntries(roots.map((r) => [r, !open])) };
  if (roots.includes('ready')) app.shut = Object.fromEntries(GROUPS.map((g) => [g[0], !open]));
  if (roots.includes('map')) Object.assign(app.far, { map: open, height: open });
  app.leftPanel();
}
const all = (app, box) => { const has = (v) => box.querySelector(`.twig[aria-expanded=${v}]`); return [...(has(false) ? [t('extend', '모두 펼치기', 'Open all', () => spread(app, box, true))] : []), ...(has(true) ? [t('group', '모두 접기', 'Close all', () => spread(app, box, false))] : [])]; };
function branchRows(app, box, main) {
  const open = main.parentElement.closest('.twig').getAttribute('aria-expanded') === 'true'; const add = main.parentElement.querySelector(':scope > .btn:enabled');
  return [main.querySelector('b').textContent, [[...(add ? [{ glyph: add.dataset.act === 'unfind' ? 'close' : 'plus', label: add.title, run: () => app.run(add.dataset.act) }] : []), open ? t('up', '접기', 'Close', () => app.run(main.dataset.act)) : t('down', '펼치기', 'Open', () => app.run(main.dataset.act)), ...all(app, box)]]];
}
function panelRows(app, box, start) {
  if (start) return ['MyWorldMap', [[t('file', '새 지도', 'New map', () => app.run('new')), t('open', '파일 열기', 'Open a file', () => app.run('open')), t('gear', '시작 화면 설정', 'Start page settings', () => app.run('settings-home'))], all(app, box)]];
  const tabs = [...box.querySelectorAll('[data-act^=tab-]:not(.on)')].map((b) => ({ glyph: { places: 'globe', maps: 'layers', mine: 'mark' }[b.dataset.act.slice(4)], label: b.textContent.trim(), run: () => app.run(b.dataset.act) }));
  return [L('왼쪽 패널', 'Left panel'), [tabs, [...all(app, box), app.s.left ? t('foldleft', '왼쪽 패널 접기', 'Fold the left panel', () => app.run('panel-left')) : t('unfoldleft', '왼쪽 패널 펴기', 'Unfold the left panel', () => app.run('panel-left'))]]];
}

function rowsOf(app, box, from) {
  const start = box.matches('.dock');
  for (let twig = from.closest('.twig'); twig; twig = twig.parentElement.closest('.twig')) {
    const input = twig.querySelector(':scope > .item > input'); if (input) return sourceRows(app, 'over', input.dataset.overlay, input);
    const main = twig.querySelector(':scope > .item > [data-act], :scope > .fold, :scope > h3 > .fold');
    // A line such as “None yet” belongs to its section.
    if (!main) continue;
    if (main.matches('.fold')) return branchRows(app, box, main);
    const [kind, ...more] = main.dataset.act.replace(/^earth-/, '').split('-'); const id = more.join('-');
    switch (kind) {
      case 'ready': case 'visit': return placeRows(app, 'visit', id, start);
      case 'kept': case 'favourite': return placeRows(app, 'favourite', id, start);
      case 'found': return placeRows(app, 'found', id, start);
      case 'recent': return fileRows(app, id);
      case 'map': case 'height': return sourceRows(app, kind, id);
      case 'goown': return [app.mineHeights[id].name, [[t('search', '가까이 보기', 'Bring into view', () => app.run(`goown-${id}`)), t('trash', '지우기', 'Delete', () => app.run(`unown-${id}`))]]];
      case 'pick': return ownRows(app, more[0], more.slice(1).join('-'));
      case 'goview': return ownRows(app, 'view', id);
    }
  }
  return panelRows(app, box, start);
}

export const wire = (app) => document.addEventListener('contextmenu', (e) => {
  const box = e.target.closest?.('.dock, #left'); if (!box || e.target.matches('input[type=search]')) return;
  e.preventDefault(); const r = e.target.getBoundingClientRect(); const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 20, y: r.bottom };
  const [name, rows] = rowsOf(app, box, e.target); app.strip(name, rows.filter((l) => l.length), at);
});
