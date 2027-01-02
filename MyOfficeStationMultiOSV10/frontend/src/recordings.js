// What the cameras recorded: a list, and a player that shows picture after picture in their own time.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { del, get, query } from './api.js';
import { badge, empty, jpeg, saveBytes, table } from './kit.js';
import { may } from './api.js';

const size = (n) => (n > 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${(n / (1 << 20)).toFixed(1)} MB`);
const secs = (r) => Math.round((new Date(r.ends.replace(' ', 'T')) - new Date(r.starts.replace(' ', 'T'))) / 1000);
export async function list(at, f) {
  const v = await get(`recordings?${query(f)}`);
  if (!at.isConnected) return [];
  at.innerHTML = v.rows.length ? table([
    { label: L('시작', 'From'), cls: 'time', cell: (r) => esc(r.starts) }, { label: L('길이', 'Length'), cls: 'n', cell: (r) => `${Math.floor(secs(r) / 60)}:${String(secs(r) % 60).padStart(2, '0')}` }, { label: L('카메라', 'Camera'), cell: (r) => esc(r.name ?? L('지운 카메라', 'deleted camera')) },
    { label: L('이유', 'Because of'), cell: (r) => (r.reason === 'event' ? badge('denied', L('기록', 'Event')) : badge('info', L('항상', 'Always'))) }, { label: L('그림 수', 'Pictures'), cls: 'n', cell: (r) => r.frames }, { label: L('크기', 'Size'), cls: 'n', cell: (r) => size(r.size) },
  ], v.rows) : empty('record', L('녹화가 없습니다. 카메라마다 ‘녹화’를 기록이 있을 때 또는 항상으로 고르세요.', 'No recordings. Choose for each camera when it records.'));
  return v;
}
/** Asks, then deletes. True when it is gone. */
export async function discard(r) { if (!(await confirm(L('녹화 삭제', 'Delete recording'), L('이 녹화를 지울까요? 되돌릴 수 없습니다.', 'Delete this recording? It cannot be undone.'), L('삭제', 'Delete')))) return false; await del(`recordings/${r.id}`); return true; }
export async function store(r) {
  const parts = []; let have = 0;
  for (;;) { const v = await get(`recordings/${r.id}/avi?from=${have}`); const p = Uint8Array.from(atob(v.piece), (c) => c.charCodeAt(0)); parts.push(p); have += p.length; if (have >= v.size || !p.length) break; }
  const all = new Uint8Array(have); let n = 0; for (const p of parts) { all.set(p, n); n += p.length; }
  await saveBytes(`${(r.name ?? 'camera').replace(/[\\/:*?"<>|]/g, ' ')} ${r.starts.replace(/:/g, '-')}.avi`, all, 'video/x-msvideo');
}
/** Resolves with 'delete' when the recording was deleted. */
export function play(r, title) {
  let frames = []; let total = r.frames; let i = 0; let on = true; let open = true;
  return dialog({
    id: 'player', icon: 'record', title: title ?? `${r.name ?? ''} ${r.starts}`, width: 760,
    body: `<div class="live"><img alt=""></div><div class="player">${button('toggle', 'pause', L('멈춤', 'Pause'), { text: false })}<input type="range" min="0" max="${Math.max(0, total - 1)}" value="0" aria-label="${L('위치', 'Position')}"><time></time></div>`,
    buttons: [...(may('admin', 'recordings') ? [['delete', 'trash', L('삭제', 'Delete')]] : []), ['save', 'export', L('AVI로 저장', 'Save as AVI')], ['ok', 'check', L('닫기', 'Close'), true]],
    mount: (box) => {
      const img = $('img', box); const bar = $('input', box); const time = $('time', box); let asking = null;
      const need = async (n) => { while (asking && !frames[n]) await asking; if (frames[n]) return; let done; asking = new Promise((ok) => { done = ok; }); try { const v = await get(`recordings/${r.id}/frames?from=${n}&most=24`); total = v.total; bar.max = total - 1; v.frames.forEach((x, k) => { frames[n + k] = x; }); } finally { asking = null; done(); } };
      const show = () => { const x = frames[i]; if (!x) return; img.src = jpeg(x.picture); time.textContent = x.at.slice(11); bar.value = i; };
      const toggle = (v) => { on = v; const b = $('[data-act=toggle]', box); b.innerHTML = icon(on ? 'pause' : 'play'); b.title = on ? L('멈춤', 'Pause') : L('재생', 'Play'); b.setAttribute('aria-label', b.title); };
      $('[data-act=toggle]', box).onclick = () => { if (!on && i >= total - 1) i = 0; toggle(!on); };
      bar.oninput = async (e) => { e.stopPropagation(); i = Number(bar.value); toggle(false); const want = i; await need(want).catch(() => {}); if (i === want) show(); };
      (async () => {
        while (open && box.isConnected) {
          let wait = 200;
          try {
            await need(i);
            if (on && frames[i]) { show(); if (i + 12 < total) need(i + 12).catch(() => {}); const next = frames[i + 1]; if (i >= total - 1) toggle(false); else { wait = next ? Math.min(1500, Math.max(30, next.ms - frames[i].ms)) : 200; i += 1; } }
          } catch (e) { $('.live', box).innerHTML = empty('record', problem(e)); return; }
          await new Promise((ok) => { setTimeout(ok, wait); });
        }
      })();
    },
    press: async (b) => {
      try {
        if (b === 'delete' && !(await discard(r))) return false;
        if (b === 'save') { await store(r); return false; }
      } catch (x) { say(problem(x), true); return false; }
      open = false; return true;
    },
  }).then((x) => { open = false; return x; });
}
