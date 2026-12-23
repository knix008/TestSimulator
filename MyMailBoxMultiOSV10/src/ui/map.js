// The map in the event window: finds what is written as the place, shows it with a pin, and lets one of
// the places found be taken. Searching and the map's pictures go through the engine (places.rs).
import { api } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openExternal } from '../platform/native.js';
import { escapeHtml as e } from './dom.js';
import { showMenu } from './menu.js';

const SIZE = 256;
const worldX = (lon, z) => ((lon + 180) / 360) * SIZE * 2 ** z;
const worldY = (lat, z) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * SIZE * 2 ** z; };
const pictures = new Map(); // "z/x/y" → the picture's address, once asked for
function picture(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!pictures.has(key)) pictures.set(key, api('mapTile', { z, x, y }).then((b) => `data:image/png;base64,${b}`).catch(() => { pictures.delete(key); return ''; }));
  return pictures.get(key);
}
/** Meetings held online have no place on a map. */
const online = (text) => /https?:\/\/|\b(zoom|teams|webex|google meet|skype|discord)\b|온라인|화상/i.test(text);

/** choose({ text, geo }) when a found place is taken; null: only looking. → { element, look(text, geo, typing) } */
export function placeMap({ language, choose }) {
  const element = document.createElement('div');
  element.className = 'place-map';
  let places = [];
  let at = null; // the pin
  let centre = [0, 0]; // world pixels at zoom z
  let z = 16;
  let turn = 0;
  let timer = 0;
  let shown = '';
  const hint = () => { element.innerHTML = `<p class="muted place-note">${L('왼쪽의 장소를 적으면 여기에 지도가 나옵니다.', 'Write a location on the left, and its map appears here.')}</p>`; };
  const say = (glyph, text) => { at = null; element.innerHTML = `<h4 class="form-title">${icon('place')}<span>${L('장소 지도', 'Map of the place')}</span></h4><p class="muted place-note">${icon(glyph, glyph === 'sync' ? 'icon tiny spin' : 'icon tiny')} ${e(text)}</p>`; };
  const view = () => element.querySelector('.map-view');

  function paint() {
    const el = view();
    if (!el?.clientWidth) return;
    const [w, h] = [el.clientWidth, el.clientHeight];
    const [left, top] = [centre[0] - w / 2, centre[1] - h / 2];
    const wanted = new Set();
    for (let x = Math.floor(left / SIZE); x * SIZE < left + w; x += 1) {
      for (let y = Math.max(0, Math.floor(top / SIZE)); y * SIZE < top + h && y < 2 ** z; y += 1) {
        const key = `${z}/${x}/${y}`;
        wanted.add(key);
        let img = el.querySelector(`img[data-tile="${key}"]`);
        if (!img) {
          img = document.createElement('img');
          img.dataset.tile = key; img.alt = ''; img.hidden = true; img.draggable = false;
          el.querySelector('.map-tiles').append(img);
          const mine = img;
          picture(z, ((x % 2 ** z) + 2 ** z) % 2 ** z, y).then((src) => { if (src) { mine.src = src; mine.hidden = false; } });
        }
        img.style.left = `${Math.round(x * SIZE - left)}px`; img.style.top = `${Math.round(y * SIZE - top)}px`;
      }
    }
    for (const img of el.querySelectorAll('img')) if (!wanted.has(img.dataset.tile)) img.remove();
    const pin = el.querySelector('.map-pin');
    pin.style.left = `${worldX(at.lon, z) - left}px`; pin.style.top = `${worldY(at.lat, z) - top}px`;
  }
  const goTo = (p) => { at = p; centre = [worldX(p.lon, z), worldY(p.lat, z)]; paint(); };
  function zoom(step, x = null, y = null) {
    const next = Math.min(19, Math.max(3, z + step));
    if (next === z) return;
    const el = view(); const k = 2 ** (next - z);
    const [dx, dy] = x === null ? [0, 0] : [x - el.clientWidth / 2, y - el.clientHeight / 2];
    centre = [(centre[0] + dx) * k - dx, (centre[1] + dy) * k - dy];
    z = next; paint();
  }
  const words = (p) => (p.address && p.address !== p.name ? `${p.name} — ${p.address}` : p.name);
  function draw(note = '') {
    z = 16;
    const button = (act, glyph, name) => `<button type="button" data-map="${act}" title="${e(name)}" aria-label="${e(name)}">${icon(glyph)}</button>`;
    element.innerHTML = `<h4 class="form-title">${icon('place')}<span class="grow">${L('장소 지도', 'Map of the place')}${note ? ` <small class="muted">${e(note)}</small>` : ''}</span></h4>
      ${choose && places.length && !places[0].fixed ? `<div class="place-pick"><select data-map-place aria-label="${L('찾은 장소', 'Places found')}">${places.map((p, i) => `<option value="${i}">${e(words(p))}</option>`).join('')}</select><button type="button" class="small-button" data-map="take" title="${L('이 이름과 주소를 장소 칸에 넣습니다', 'Puts this name and address into the location')}">${icon('check')}<span>${L('이 장소로', 'Use')}</span></button></div>` : ''}
      <div class="map-view" role="img" aria-label="${e(words(places[0]))}"><div class="map-tiles"></div><svg class="map-pin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 23c5-6 8-9.500 8-13.500a8 8 0 0 0-16 0C4 13.500 7 17 12 23z"/><circle cx="12" cy="9.500" r="3"/></svg>
      <span class="map-zoom">${button('in', 'plus', L('확대', 'Zoom in'))}${button('out', 'minus', L('축소', 'Zoom out'))}${button('open', 'globe', L('큰 지도로 열기…', 'Open a large map…'))}</span><button type="button" class="map-credit" data-map="credit">© OpenStreetMap</button></div>`;
    goTo(places[0]);
  }
  element.addEventListener('change', (event) => { if (event.target.matches('[data-map-place]')) { event.stopPropagation(); goTo(places[Number(event.target.value)]); } });
  element.addEventListener('click', (event) => {
    const act = event.target.closest('[data-map]')?.dataset.map;
    if (act === 'in') zoom(1);
    if (act === 'out') zoom(-1);
    if (act === 'credit') openExternal('https://www.openstreetmap.org/copyright');
    if (act === 'take') { const text = at.address && at.address !== at.name ? `${at.name}, ${at.address}` : at.name; choose({ text, geo: `${at.lat};${at.lon}` }); shown = `${text}|${at.lat};${at.lon}`; const p = at; places = [{ ...p, fixed: true }]; draw(); }
    if (act === 'open') {
      const { lat, lon, name } = at; const n = encodeURIComponent(name);
      showMenu([{ label: 'OpenStreetMap', icon: 'globe', run: () => openExternal(`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`) }, { label: L('Google 지도', 'Google Maps'), icon: 'place', run: () => openExternal(`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`) },
        ...(lat > 33 && lat < 39 && lon > 124 && lon < 132 ? [{ label: L('카카오맵', 'KakaoMap'), icon: 'today', run: () => openExternal(`https://map.kakao.com/link/map/${n.replaceAll('%2C', ' ')},${lat},${lon}`) }] : [])], event.target.closest('[data-map]'));
    }
  });
  element.addEventListener('wheel', (event) => { if (!event.target.closest('.map-view')) return; event.preventDefault(); const r = view().getBoundingClientRect(); zoom(event.deltaY < 0 ? 1 : -1, event.clientX - r.left, event.clientY - r.top); }, { passive: false });
  element.addEventListener('pointerdown', (event) => {
    const el = event.target.closest('.map-view');
    if (!el || event.button !== 0 || event.target.closest('button')) return;
    let last = [event.clientX, event.clientY];
    el.setPointerCapture(event.pointerId); el.classList.add('moving');
    const move = (x) => { centre = [centre[0] - x.clientX + last[0], centre[1] - x.clientY + last[1]]; last = [x.clientX, x.clientY]; paint(); };
    const up = () => { el.classList.remove('moving'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  // The space for the map changes with the people above it.
  new ResizeObserver(() => { if (at) paint(); }).observe(element);

  /** Looks up `text` (after a pause while typing); a chosen point is shown as it is. */
  function look(text, geo, typing) {
    const q = text.trim();
    clearTimeout(timer);
    const key = `${q}|${geo}`;
    if (!typing && key === shown) return;
    turn += 1; const mine = turn;
    if (q.length < 2) { shown = ''; at = null; hint(); return; }
    if (online(q)) { shown = key; say('globe', L('온라인 모임은 지도를 찾지 않습니다.', 'Online meetings are not looked up.')); return; }
    const [lat, lon] = geo ? geo.split(';').map(Number) : [];
    if (Number.isFinite(lat) && Number.isFinite(lon)) { shown = key; places = [{ name: q, address: '', lat, lon, fixed: true }]; draw(); return; }
    timer = setTimeout(async () => {
      if (!at) say('sync', L('지도에서 찾는 중…', 'Looking on the map…'));
      try {
        const r = await api('places', { text: q, language: language(), typing });
        if (mine !== turn) return;
        shown = typing ? '' : key;
        places = r.places;
        if (places.length) draw(r.near && !typing ? L('비슷한 곳', 'similar places') : ''); else say('question', L('지도에서 찾지 못했습니다. 이름이나 도로명 주소로 적어 보세요.', 'Not found on the map. Try its name or street address.'));
      } catch { if (mine === turn) { shown = ''; say('offline', L('지도를 불러오지 못했습니다. 인터넷 연결을 확인하세요.', 'The map could not be loaded. Check the internet connection.')); } }
    }, typing ? 900 : 0);
  }
  hint();
  return { element, look };
}
