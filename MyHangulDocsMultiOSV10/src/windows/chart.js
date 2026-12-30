// The chart window: the kind, the numbers in a small sheet, how it looks, and the chart as the engine draws it.
import { openDialog } from '../ui/dialog.js';
import { T } from '../i18n.js';
import { esc, icon, small, row, options, show, later } from './kit.js';

export const KINDS = () => [['bar', 'shChartColumn', T('세로 막대', 'Columns')], ['stacked', 'shChartColumnStacked', T('쌓은 막대', 'Stacked')], ['hbar', 'shChartBar', T('가로 막대', 'Bars')], ['line', 'shChartLine', T('꺾은선', 'Line')], ['area', 'shChartArea', T('영역', 'Area')], ['pie', 'shChartPie', T('원', 'Pie')], ['donut', 'shChartDoughnut', T('도넛', 'Donut')], ['scatter', 'shChartScatter', T('흩어뜨림', 'Scatter')], ['radar', 'shChartRadar', T('방사형', 'Radar')]];
const PALETTES = () => [['', T('기본', 'Default')], ['#2b579a,#6a9ed8,#a9c8ec,#1b365f,#8aa4c4,#c5d3e6', T('파랑', 'Blue')], ['#217346,#6fb98f,#b5dcc4,#0f4a2b,#8fbc9f,#d4eadb', T('초록', 'Green')], ['#c0504d,#e59a7b,#f3cdb8,#7a2e2b,#d98880,#f5ddd3', T('빨강', 'Red')], ['#404040,#808080,#bfbfbf,#202020,#a0a0a0,#d9d9d9', T('흑백', 'Greys')], ['#d1495b,#edae49,#00798c,#30638e,#66a182,#8d6a9f', T('알록달록', 'Bright')]];

export async function chart({ chart: given }, host, { width, height }) {
  const c = structuredClone(given ?? { kind: 'bar', title: T('차트 제목', 'Chart title'), cats: [T('1분기', 'Q1'), T('2분기', 'Q2'), T('3분기', 'Q3'), T('4분기', 'Q4')], series: [[T('계열 1', 'Series 1'), [42, 55, 61, 78]], [T('계열 2', 'Series 2'), [28, 34, 45, 52]]], legend: 'bottom', labels: false, colors: [] });
  c.colors ??= [];
  const rows = () => Math.max(c.cats.length, ...c.series.map((s) => s[1].length));
  let round = 0; let at = [0, 0];
  const kinds = KINDS();
  const r = await openDialog({
    id: 'chart', title: T('차트', 'Chart'), icon: 'chartIcon', width, height, className: 'cw-dialog',
    body: `<div class="cw-layout"><div class="cw-kinds" data-align-column role="radiogroup" aria-label="${T('종류', 'Kind')}"></div>
      <section class="cw-data"><div class="cw-head">${icon('table')}<b>${T('자료', 'Numbers')}</b><span class="grow"></span>${small('data-act="row"', 'rowBelow', T('줄 추가', 'Add a row'))}${small('data-act="col"', 'colRight', T('계열 추가', 'Add a series'))}${small('data-act="unrow"', 'rowDelete', T('줄 빼기', 'Drop the row'))}${small('data-act="uncol"', 'colDelete', T('계열 빼기', 'Drop the series'))}</div>
        <div class="cw-sheet"></div>
        <div class="form-rows cw-look" style="--label-col: 110px">${row('heading', T('제목', 'Title'), `<input type="text" data-k="title" value="${esc(c.title)}"/>`)}${row('wdChartElements', T('범례', 'Legend'), `<select data-k="legend">${options(c.legend || 'none', [['none', T('없음', 'None')], ['right', T('오른쪽', 'Right')], ['bottom', T('아래', 'Below')], ['top', T('위', 'Above')]])}</select>`)}${row('palette', T('색', 'Colours'), `<select data-k="colors">${options(c.colors.join(','), [...PALETTES(), ...(c.colors.length && !PALETTES().some((p) => p[0] === c.colors.join(',')) ? [[c.colors.join(','), T('지금 색', 'As it is')]] : [])])}</select>`)}${row('slChartData', T('값 보이기', 'Show the values'), `<label class="switch-wrap"><input type="checkbox" data-k="labels" ${c.labels ? 'checked' : ''}/><span class="switch"></span></label>`)}</div></section>
      <section class="cw-view"><div class="cw-head">${icon('eye')}<b>${T('미리보기', 'Preview')}</b></div><div class="cw-picture"><img alt=""/><span class="muted"></span></div></section></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: given ? T('고치기', 'Change') : T('넣기', 'Insert'), icon: 'check', primary: true }],
    onMount: (box) => {
      const q = (s) => box.querySelector(s);
      const drawKinds = () => { q('.cw-kinds').innerHTML = kinds.map(([id, glyph, name]) => `<button type="button" class="cw-kind ${id === c.kind ? 'on' : ''}" data-kind="${id}" role="radio" aria-checked="${id === c.kind}">${icon(glyph)}<span>${name}</span></button>`).join(''); };
      const cell = (y, x, v, cls = '') => `<td class="${cls}"><input data-cell="${y},${x}" value="${esc(v ?? '')}" ${y >= 0 && x >= 0 ? 'inputmode="decimal"' : ''}/></td>`;
      const drawSheet = () => { q('.cw-sheet').innerHTML = `<table><tr><td class="corner"></td>${c.series.map((s, x) => cell(-1, x, s[0], 'name')).join('')}</tr>${Array.from({ length: rows() }, (_, y) => `<tr>${cell(y, -1, c.cats[y], 'name')}${c.series.map((s, x) => cell(y, x, s[1][y])).join('')}</tr>`).join('')}</table>`; };
      const preview = async () => {
        const mine = ++round;
        try { const p = await host.engine('chart_png', { chart: c, width: 120, height: 84, scale: 2 }); if (mine === round) { show(q('.cw-picture img'), p.data); q('.cw-picture .muted').textContent = ''; } } catch (error) { if (mine === round) q('.cw-picture .muted').textContent = String(error.message ?? error); }
      };
      const soon = later(120, preview);
      drawKinds(); drawSheet(); preview();
      box.addEventListener('click', (e) => {
        const kind = e.target.closest('[data-kind]')?.dataset.kind;
        if (kind) { c.kind = kind; drawKinds(); preview(); return; }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (!act) return;
        const n = rows();
        if (act === 'row') { c.cats.push(`${n + 1}`); for (const s of c.series) s[1].push(0); } else if (act === 'col') c.series.push([T(`계열 ${c.series.length + 1}`, `Series ${c.series.length + 1}`), Array(n).fill(0)]); else if (act === 'unrow' && n > 1) { const y = Math.max(0, Math.min(at[0], n - 1)); c.cats.splice(y, 1); for (const s of c.series) s[1].splice(y, 1); } else if (act === 'uncol' && c.series.length > 1) c.series.splice(Math.max(0, Math.min(at[1], c.series.length - 1)), 1);
        drawSheet(); preview();
      });
      const set = (y, x, v) => { if (y < 0) c.series[x][0] = v; else if (x < 0) c.cats[y] = v; else c.series[x][1][y] = Number(String(v).replace(/[,\s]/g, '')) || 0; };
      box.addEventListener('input', (e) => {
        const at2 = e.target.dataset.cell;
        if (at2) { set(...at2.split(',').map(Number), e.target.value); soon(); return; }
        const k = e.target.dataset.k;
        if (k) { c[k] = k === 'labels' ? e.target.checked : k === 'colors' ? e.target.value.split(',').filter(Boolean) : e.target.value; soon(); }
      });
      box.addEventListener('focusin', (e) => { const p = e.target.dataset.cell; if (p) { at = p.split(',').map(Number); e.target.select(); } });
      box.addEventListener('keydown', (e) => {
        const p = e.target.dataset.cell;
        const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], Enter: [1, 0] }[e.key];
        if (!p || !step) return;
        e.preventDefault(); e.stopPropagation();
        const [y, x] = p.split(',').map(Number);
        q(`[data-cell="${y + step[0]},${x + step[1]}"]`)?.focus();
      }, true);
      // A piece of a spreadsheet goes in from the cell it is pasted at.
      box.addEventListener('paste', (e) => {
        const p = e.target.dataset.cell; const text = e.clipboardData.getData('text/plain');
        if (!p || !/[\t\n]/.test(text.trim())) return;
        e.preventDefault();
        const [y0, x0] = p.split(',').map(Number);
        text.replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(0, 200).forEach((line, dy) => line.split('\t').slice(0, 30).forEach((v, dx) => {
          const [y, x] = [y0 + dy, x0 + dx];
          while (x >= c.series.length) c.series.push(['', Array(rows()).fill(0)]);
          while (y >= rows()) { c.cats.push(''); for (const s of c.series) s[1].push(0); }
          if (y >= 0 || x >= 0) set(y, x, v);
        }));
        drawSheet(); preview();
      });
    },
  });
  return r === 'ok' ? { chart: c } : null;
}
