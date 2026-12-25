// The visual script editor: boxes with inputs, wires between them, and what each one gave.
import { ask } from './engine.js';
import { L, nameOf, problem } from './i18n.js';
import { icon } from './icons.js';
import { esc, $, dialog, showMenu } from './ui.js';
import { id as fresh } from './documents.js';

const INPUT = { value: ['값', 'Value'], start: ['시작', 'Start'], step: ['간격', 'Step'], count: ['개수', 'Count'], f: ['수식', 'Formula'], nx: ['가로 개수', 'Across'], ny: ['세로 개수', 'Up'], dx: ['X 간격', 'X step'], dy: ['Y 간격', 'Y step'], r: ['반지름', 'Radius'], points: ['점', 'Points'], cat: ['종류', 'Kind'], type: ['유형', 'Type'], from: ['시작점', 'From'], to: ['끝점', 'To'], level: ['층', 'Storey'], height: ['높이', 'Height'], offset: ['띄움', 'Offset'], closed: ['닫기 1/0', 'Closed 1/0'], rot: ['회전', 'Turn'], elements: ['부재', 'Elements'], key: ['속성', 'Property'] };
const label = (k) => (INPUT[k] ? L(...INPUT[k]) : k.toUpperCase());

const twist = () => ({ nodes: [
  { id: 'n1', kind: 'series', x: 20, y: 20, p: { start: '0', step: '6', count: '8' } }, { id: 'n2', kind: 'formula', x: 260, y: 20, p: { f: '9000-a*40' } }, { id: 'n3', kind: 'ring', x: 500, y: 20, p: { r: '9000', count: '16' } },
  { id: 'n4', kind: 'chain', x: 740, y: 20, p: { cat: 'curtain', type: 'cw-fin', level: '1', height: '3600' } }, { id: 'n5', kind: 'area', x: 740, y: 300, p: { cat: 'floor', type: 'f-conc', level: '1' } }, { id: 'n6', kind: 'ring', x: 260, y: 300, p: { r: '6000', count: '8' } }, { id: 'n7', kind: 'place', x: 500, y: 300, p: { cat: 'column', type: 'k-round', level: '1', height: '3600' } }],
wires: [['n1', 'n2', 'a'], ['n3', 'n4', 'points'], ['n3', 'n5', 'points'], ['n6', 'n7', 'points']] });

export async function scripts(app, which) {
  const saved = () => app.state.views.filter((v) => v.kind === 'script');
  const old = saved().find((v) => v.id === which);
  const s = structuredClone(old ?? { id: fresh(), kind: 'script', name: L('둥근 파빌리온', 'Round pavilion'), ...twist() });
  const kind = (k) => app.lib.nodes.find((x) => x.id === k);
  let wire = null;
  let result = {};
  const r = await dialog({
    id: 'script', icon: 'script', title: L('시각적 스크립트', 'Visual script'), width: 1180,
    body: `<div class="script-head"><label class="field"><span>${L('이름', 'Name')}</span><input data-name value="${esc(s.name)}"></label><button type="button" class="btn" data-add>${icon('plus')}<span>${L('노드 추가', 'Add a node')}</span>${icon('down')}</button><span class="note">${L('오른쪽 점을 끌어 다른 노드의 왼쪽 점에 이으세요. 이어진 점을 누르면 끊깁니다.', 'Drag from the dot on the right to a dot on the left of another node. Click a joined dot to cut it.')}</span></div><div class="board" data-board><svg></svg></div><p class="error" data-error></p>`,
    buttons: [...(old ? [['drop', 'trash', L('지우기', 'Delete')]] : []), ['cancel', 'close', L('닫기', 'Close')], ['save', 'save', L('저장', 'Save')], ['run', 'play', L('실행', 'Run'), true]],
    mount: (box) => {
      const board = $('[data-board]', box);
      const dot = (e) => { const [a, b] = [e.getBoundingClientRect(), board.getBoundingClientRect()]; return [a.left + a.width / 2 - b.left + board.scrollLeft, a.top + a.height / 2 - b.top + board.scrollTop]; };
      const curve = ([a, b], [c, d]) => { const k = Math.max(40, Math.abs(c - a) / 2); return `M${a} ${b}C${a + k} ${b} ${c - k} ${d} ${c} ${d}`; };
      const lines = (to) => {
        const w = s.wires.map(([a, b, k]) => { const [p, q] = [$(`[data-node="${a}"] [data-out]`, board), $(`[data-node="${b}"] [data-in="${k}"]`, board)]; return p && q ? `<path d="${curve(dot(p), dot(q))}"/>` : ''; });
        if (wire && to) w.push(`<path class="new" d="${curve(dot($(`[data-node="${wire}"] [data-out]`, board)), to)}"/>`);
        const v = $('svg', board); v.innerHTML = w.join(''); v.style.width = `${board.scrollWidth}px`; v.style.height = `${board.scrollHeight}px`;
      };
      const draw = () => {
        board.querySelectorAll('.node').forEach((x) => x.remove());
        board.insertAdjacentHTML('beforeend', s.nodes.map((q) => { const k = kind(q.kind); return `<section class="node" data-node="${q.id}" style="left:${q.x}px;top:${q.y}px"><header><b>${esc(nameOf(k))}</b><button type="button" class="btn bare" data-del aria-label="${L('지우기', 'Delete')}">${icon('close')}</button></header>${k.inputs.map(([i, plain]) => { const on = s.wires.some((w) => w[1] === q.id && w[2] === i); return `<label><i class="port ${on ? 'on' : ''}" data-in="${i}"></i><span>${esc(label(i))}</span><input data-p="${i}" value="${esc(q.p[i] ?? plain)}" ${on || ['points', 'from', 'to', 'elements'].includes(i) ? 'disabled' : ''} spellcheck="false"></label>`; }).join('')}<footer><span>${esc(given(result[q.id]))}</span><i class="port" data-out></i></footer></section>`; }).join(''));
        lines();
      };
      const given = (v) => (v === undefined ? '' : v?.p ? L(`점 ${v.p.length}개`, `${v.p.length} points`) : Array.isArray(v) ? (v.length > 3 ? L(`${v.length}개`, `${v.length} items`) : v.map((x) => +x.toFixed(2)).join(', ')) : String(v));
      box.draw = draw;
      $('[data-name]', box).oninput = (e) => { s.name = e.target.value; };
      $('[data-add]', box).onclick = (e) => showMenu(app.lib.nodes.map((k) => ({ icon: { number: 'measure', series: 'array', formula: 'pen', point: 'spot', net: 'grid', ring: 'rotate', shift: 'next', line: 'beam', chain: 'wall', place: 'column', area: 'floor', pick: 'search', set: 'gear' }[k.id], label: nameOf(k), run: () => { s.nodes.push({ id: `n${Math.max(0, ...s.nodes.map((q) => Number(q.id.slice(1)) || 0)) + 1}`, kind: k.id, p: {}, x: board.scrollLeft + 40 + (s.nodes.length % 5) * 30, y: board.scrollTop + 40 + (s.nodes.length % 5) * 30 }); draw(); } })), e.currentTarget);
      board.oninput = (e) => { const q = s.nodes.find((x) => x.id === e.target.closest('.node')?.dataset.node); if (q) q.p[e.target.dataset.p] = e.target.value; };
      let drag = null;
      board.onpointerdown = (e) => {
        const node = e.target.closest('.node');
        if (!node) return;
        const q = s.nodes.find((x) => x.id === node.dataset.node);
        if (e.target.closest('[data-del]')) { s.nodes = s.nodes.filter((x) => x !== q); s.wires = s.wires.filter((w) => w[0] !== q.id && w[1] !== q.id); draw(); return; }
        if ('out' in e.target.dataset) { wire = q.id; board.setPointerCapture(e.pointerId); return; }
        if (e.target.dataset.in) { s.wires = s.wires.filter((w) => !(w[1] === q.id && w[2] === e.target.dataset.in)); draw(); return; }
        if (e.target.closest('header')) { drag = { q, node, x: q.x - e.clientX, y: q.y - e.clientY }; board.setPointerCapture(e.pointerId); }
      };
      board.onpointermove = (e) => {
        const b = board.getBoundingClientRect();
        if (wire) lines([e.clientX - b.left + board.scrollLeft, e.clientY - b.top + board.scrollTop]);
        if (drag) { drag.q.x = Math.max(0, e.clientX + drag.x); drag.q.y = Math.max(0, e.clientY + drag.y); drag.node.style.left = `${drag.q.x}px`; drag.node.style.top = `${drag.q.y}px`; lines(); }
      };
      board.onpointerup = (e) => {
        drag = null;
        if (!wire) return;
        // The whole row of an input takes the wire, not only its dot.
        const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('label')?.querySelector('[data-in]');
        const to = t?.closest('.node').dataset.node;
        if (t && to !== wire) s.wires = [...s.wires.filter((w) => !(w[1] === to && w[2] === t.dataset.in)), [wire, to, t.dataset.in]];
        wire = null;
        draw();
      };
      requestAnimationFrame(draw);
    },
    press: (b, box) => {
      const error = $('[data-error]', box);
      error.textContent = '';
      const keep = () => ask('views', { views: [...app.state.views.filter((v) => v.id !== s.id), s] });
      if (b === 'save') { app.do(() => { keep(); return true; }); return true; }
      if (b === 'run') { try { result = ask('script', { script: { nodes: s.nodes, wires: s.wires } }); app.changed(); } catch (e) { error.textContent = problem(e); } box.draw(); return false; }
      return true;
    },
  });
  if (r === 'drop') app.do(() => ask('views', { views: app.state.views.filter((v) => v.id !== s.id) }));
}
