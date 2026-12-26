// Diagrams made from a few lines of text: twelve kinds, each from the same plain outline. One line is one
// box; lines set in (two spaces or a tab) belong to the line above; "A -> B: label" joins two of them.
// Dates and lengths follow a bar: "Design | 2026-03-02 | 10". Pure data, no DOM.
import { addShape, createConnector, createDocument, createShape } from './core/diagram.js';
import { layoutPage } from './core/layout.js';
import { toFishbone } from './core/fishbone.js';

export const MAKERS = [
  { id: 'flow', icon: 'diaFlow', design: 'linear' },
  { id: 'org', icon: 'diaOrg', design: 'ion' },
  { id: 'mind', icon: 'diaMind', design: 'bubble' },
  { id: 'fishbone', icon: 'fishbone', design: 'office' },
  { id: 'timeline', icon: 'diaTimeline', design: 'radiance' },
  { id: 'cycle', icon: 'diaCycle', design: 'office' },
  { id: 'lanes', icon: 'diaLanes', design: 'facet' },
  { id: 'gantt', icon: 'diaGantt', design: 'office' },
  { id: 'sequence', icon: 'diaSequence', design: 'integral' },
  { id: 'network', icon: 'diaNetwork', design: 'slice' },
  { id: 'pyramid', icon: 'diaPyramid', design: 'office' },
  { id: 'matrix', icon: 'diaMatrix', design: 'office' },
];

const EXAMPLES = {
  ko: {
    flow: '시작\n주문 접수\n재고 있음?\n  예: 포장\n  아니요: 재고 주문\n포장 -> 배송\n재고 주문 -> 주문 접수\n배송 -> 끝',
    org: '대표이사\n  개발 이사\n    프런트엔드팀\n    백엔드팀\n  영업 이사\n    국내 영업\n    해외 영업\n  재무 이사',
    mind: '신제품 출시\n  시장 조사\n    경쟁사\n    고객 인터뷰\n  디자인\n    시안\n    사용성 시험\n  마케팅\n    광고\n    행사',
    fishbone: '납기 지연\n  사람\n    교육 부족\n    인원 부족\n  장비\n    잦은 고장\n  자재\n    늦은 입고\n  방법\n    복잡한 절차',
    timeline: '착수 | 1월\n설계 완료 | 3월\n시제품 | 6월\n양산 | 9월\n출시 | 11월',
    cycle: '계획\n실행\n점검\n개선',
    lanes: '고객\n  주문\n  수령\n영업\n  주문 확인\n물류\n  포장\n  발송\n주문 -> 주문 확인\n주문 확인 -> 포장\n포장 -> 발송\n발송 -> 수령',
    gantt: '요구 분석 | 2026-03-02 | 10\n설계 | 2026-03-12 | 14\n개발 | 2026-03-23 | 30\n시험 | 2026-04-20 | 14\n출시 | 2026-05-06 | 3',
    sequence: '사용자 -> 웹: 로그인\n웹 -> 인증 서버: 암호 확인\n인증 서버 -> 웹: 토큰\n웹 -> 사용자: 첫 화면',
    network: '인터넷 -> 방화벽\n방화벽 -> 스위치\n스위치 -> 웹 서버\n스위치 -> 파일 서버\n스위치 -> 사무실 PC\n스위치 -> 프린터',
    pyramid: '비전\n전략\n목표\n실행 과제',
    matrix: '강점\n  높은 품질\n  숙련된 인력\n약점\n  높은 가격\n기회\n  해외 시장\n  새 규제\n위협\n  경쟁 심화',
  },
  en: {
    flow: 'Start\nTake order\nIn stock?\n  Yes: Pack\n  No: Reorder\nPack -> Ship\nReorder -> Take order\nShip -> End',
    org: 'CEO\n  CTO\n    Front end\n    Back end\n  Sales director\n    Domestic\n    Overseas\n  CFO',
    mind: 'Product launch\n  Research\n    Competitors\n    Interviews\n  Design\n    Mockups\n    Usability test\n  Marketing\n    Ads\n    Events',
    fishbone: 'Late delivery\n  People\n    Little training\n    Too few hands\n  Machines\n    Frequent faults\n  Material\n    Arrives late\n  Method\n    Complex steps',
    timeline: 'Kick-off | Jan\nDesign done | Mar\nPrototype | Jun\nProduction | Sep\nLaunch | Nov',
    cycle: 'Plan\nDo\nCheck\nAct',
    lanes: 'Customer\n  Order\n  Receive\nSales\n  Confirm\nWarehouse\n  Pack\n  Ship\nOrder -> Confirm\nConfirm -> Pack\nPack -> Ship\nShip -> Receive',
    gantt: 'Analysis | 2026-03-02 | 10\nDesign | 2026-03-12 | 14\nBuild | 2026-03-23 | 30\nTest | 2026-04-20 | 14\nLaunch | 2026-05-06 | 3',
    sequence: 'User -> Web: sign in\nWeb -> Auth server: check password\nAuth server -> Web: token\nWeb -> User: home page',
    network: 'Internet -> Firewall\nFirewall -> Switch\nSwitch -> Web server\nSwitch -> File server\nSwitch -> Office PC\nSwitch -> Printer',
    pyramid: 'Vision\nStrategy\nGoals\nActions',
    matrix: 'Strengths\n  High quality\n  Skilled people\nWeaknesses\n  High price\nOpportunities\n  New markets\n  New rules\nThreats\n  More competition',
  },
};
export const exampleText = (kind, language = 'ko') => (EXAMPLES[language] ?? EXAMPLES.ko)[kind] ?? '';

/** The outline: { nodes: [{ text, level, parent, parts, label }], links: [{ from, to, text }] } (indexes of nodes). */
export function parseOutline(source) {
  const nodes = [];
  const links = [];
  const byName = new Map();
  const steps = [];
  const node = (text, level = 0, parent = -1, label = '', named = false) => {
    const parts = text.split('|').map((s) => s.trim());
    nodes.push({ text: parts[0], level, parent, parts, label, named });
    if (!byName.has(parts[0])) byName.set(parts[0], nodes.length - 1);
    return nodes.length - 1;
  };
  const named = (name) => byName.get(name) ?? node(name, 0, -1, '', true);
  for (const raw of String(source ?? '').replace(/\r/g, '').split('\n')) {
    if (!raw.trim()) continue;
    const indent = /^[\t ]*/.exec(raw)[0].replace(/\t/g, '  ').length;
    const body = raw.trim().replace(/^(?:[-*•·▪◦]|\d+[.)])\s+/, '');
    const arrow = /^(.+?)\s*(<->|->|→|=>|<-|--)\s*(.+?)(?:\s*:\s*(.+))?$/.exec(body);
    if (arrow) {
      const a = named(arrow[1].trim()); const b = named(arrow[3].trim());
      const [from, to] = arrow[2] === '<-' ? [b, a] : [a, b];
      links.push({ from, to, text: arrow[4] ?? '', both: arrow[2] === '<->', plain: arrow[2] === '--' });
      continue;
    }
    while (steps.length && steps.at(-1).indent >= indent) steps.pop();
    const parent = steps.length ? steps.at(-1).index : -1;
    // "Yes: Pack" under a question is the box "Pack" at the end of the line "Yes".
    const answer = parent >= 0 && /[?？]$/.test(nodes[parent].text) ? /^([^:|]{1,24}):\s*(.+)$/.exec(body) : null;
    const index = node(answer ? answer[2] : body, steps.length, parent, answer ? answer[1] : '');
    steps.push({ indent, index });
  }
  return { nodes, links };
}

const START = /^(시작|start|begin)$/i;
const END = /^(끝|종료|완료|end|stop|done|finish)$/i;
const DEVICES = [[/인터넷|internet|cloud|클라우드/i, 'cloudNet'], [/방화벽|firewall/i, 'firewall'], [/스위치|switch|허브|hub/i, 'switch'], [/라우터|router|공유기/i, 'router'], [/db|데이터베이스|database/i, 'dbServer'], [/서버|server|nas/i, 'server'], [/노트북|laptop/i, 'laptop'], [/프린터|printer/i, 'printer'], [/pc|컴퓨터|computer|desktop/i, 'desktop']];
const LOOSE = { endArrow: 'none' };

/** How wide a text needs its box (Korean and other wide letters count double). */
const wide = (text, size = 13) => Math.max(...String(text).split('\n').map((line) => [...line].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e80 ? size * 1.02 : size * 0.58), 0)));
const roomFor = (text, least, most = 240) => Math.round(Math.min(most, Math.max(least, wide(text) + 28)));

/** Draws the kind on the page, its corner at (40, 40); answers with the ids of the new shapes. */
export function drawMaker(page, kind, source) {
  const { nodes, links } = parseOutline(source);
  const ids = [];
  const put = (master, box, extra = {}) => { const s = addShape(page, createShape(master, { ...box, ...extra })); ids.push(s.id); return s; };
  const link = (a, b, extra = {}) => { const { fromPt = 'auto', toPt = 'auto', ...rest } = extra; const c = addShape(page, createConnector({ id: a.id, pt: fromPt }, { id: b.id, pt: toPt }, rest)); ids.push(c.id); return c; };
  if (!nodes.length) return ids;
  const color = (i) => ({ qs: { color: (i % 6) + 1 } });
  const branch = nodes.map((n, i) => { let k = i; while (nodes[k].parent >= 0 && nodes[nodes[k].parent].parent >= 0) k = nodes[k].parent; return nodes.filter((m, j) => m.parent === nodes[k].parent && j < k).length; });

  if (kind === 'flow') {
    const out = new Set(links.map((l) => l.from));
    const boxes = nodes.map((n, i) => {
      const master = START.test(n.text) || END.test(n.text) ? 'terminator' : /[?？]$/.test(n.text) ? 'decision' : 'process';
      return put(master, { x: 0, y: i * 90, w: roomFor(n.text, master === 'decision' ? 130 : 120) + (master === 'decision' ? 30 : 0) }, { text: n.text, ...(master === 'terminator' ? { qs: { color: 6 } } : master === 'decision' ? { qs: { color: 4 } } : {}) });
    });
    let last = -1;
    // Where the branches under a box end: its last boxes that go nowhere else and are no end themselves.
    const ends = (at) => {
      const under = nodes.flatMap((m, j) => (m.parent === at ? [j] : []));
      return under.length ? under.flatMap(ends) : out.has(at) || END.test(nodes[at].text) ? [] : [at];
    };
    nodes.forEach((n, i) => {
      if (n.parent >= 0) { link(boxes[n.parent], boxes[i], n.label ? { text: n.label } : {}); return; }
      // Boxes written one under another follow each other, unless the text joins them otherwise.
      // After branches the next box is where they meet again.
      if (last >= 0 && !n.named) for (const end of ends(last)) if (end !== last || !out.has(last)) link(boxes[end], boxes[i]);
      last = i;
    });
    for (const l of links) link(boxes[l.from], boxes[l.to], { text: l.text, ...(l.both ? { style: { startArrow: 'arrow' } } : l.plain ? { style: LOOSE } : {}) });
    layoutPage(page, { kind: 'flowTB', spacing: 60, ids, origin: { x: 40, y: 40 } });
    return ids;
  }

  if (kind === 'org') {
    const boxes = nodes.map((n, i) => put(n.level === 0 ? 'orgExecutive' : nodes.some((m) => m.parent === i) ? 'orgManager' : 'orgPosition', { x: i * 10, y: n.level * 100, w: roomFor(n.text, 130) }, { text: n.parts.join('\n') }));
    nodes.forEach((n, i) => { if (n.parent >= 0) link(boxes[n.parent], boxes[i], { style: LOOSE }); });
    for (const l of links) link(boxes[l.from], boxes[l.to], { text: l.text, style: { dash: 'dash', ...LOOSE } });
    layoutPage(page, { kind: 'treeTB', spacing: 22, ids, origin: { x: 40, y: 40 } });
    // The boxes of a level (of different heights) hang at one height, so the lines to them bend together.
    let y = 40;
    for (const level of [...new Set(nodes.map((n) => n.level))].sort((a, b) => a - b)) {
      const row = nodes.flatMap((n, i) => (n.level === level ? [page.shapes.find((s) => s.id === (boxes[i].id ?? boxes[i]))] : [])).filter(Boolean);
      for (const s of row) s.y = y;
      y += Math.max(0, ...row.map((s) => s.h)) + 44;
    }
    // Lines leave from below and come in from above.
    for (const s of page.shapes) if (s.type === 'connector' && ids.includes(s.id)) { s.from.pt = 2; s.to.pt = 0; }
    return ids;
  }

  if (kind === 'mind' || kind === 'fishbone') {
    // One middle: several first-level lines hang on the first of them.
    const boxes = nodes.map((n, i) => put(i === 0 ? 'centralTopic' : n.level <= 1 ? 'mainTopic' : 'subTopic', { x: i * 10, y: i * 10, w: roomFor(n.text, i === 0 ? 150 : 100) }, { text: n.text, ...(i ? { qs: { color: (branch[i] % 6) + 1, ...(n.level > 1 ? { variant: 'subtle' } : {}) } } : {}) }));
    nodes.forEach((n, i) => { if (i) link(boxes[Math.max(0, n.parent)], boxes[i], { route: 'curved', style: { endArrow: 'none', lineWidth: n.level <= 1 ? 3 : 1.5 } }); });
    layoutPage(page, { kind: 'radial', spacing: 30, ids, origin: { x: 40, y: 40 } });
    if (kind === 'fishbone' && page.shapes.length === ids.length) { toFishbone(page); return page.shapes.map((s) => s.id); }
    return ids;
  }

  if (kind === 'cycle') {
    const list = nodes.filter((n) => n.parent < 0);
    const r = Math.max(130, list.length * 34);
    const boxes = list.map((n, i) => {
      const a = (i / list.length) * Math.PI * 2 - Math.PI / 2;
      const w = roomFor(n.text, 120, 200); const kids = nodes.filter((m) => nodes[m.parent] === n).map((m) => `• ${m.text}`);
      return put('roundRect', { cx: 40 + r + 100 + Math.cos(a) * (r + 40), cy: 40 + r + 30 + Math.sin(a) * r, w, h: 56 + kids.length * 16 }, { text: [n.text, ...kids].join('\n'), ...color(i), ...(kids.length ? { style: { fontSize: 12 } } : {}) });
    });
    boxes.forEach((b, i) => { if (boxes.length > 1) link(b, boxes[(i + 1) % boxes.length], { route: 'curved', style: { lineWidth: 3 } }); });
    return ids;
  }

  if (kind === 'timeline') {
    const list = nodes.filter((n) => n.parent < 0);
    const step = Math.max(130, ...list.map((n) => wide(n.text) + 24));
    const width = step * list.length;
    const y = 190;
    put('timelineBar', { x: 40, y, w: width + 20, h: 30 }, { text: '' });
    list.forEach((n, i) => {
      const cx = 40 + step * (i + 0.5);
      const kids = nodes.filter((m) => nodes[m.parent] === n).map((m) => m.text);
      const up = i % 2 === 0;
      const h = 48 + kids.length * 16;
      const box = put('roundRect', { x: cx - (step - 16) / 2, y: up ? y - 34 - h : y + 64, w: step - 16, h }, { text: [n.text, ...kids].join('\n'), ...color(i) });
      const dot = put('ellipse', { cx, cy: y + 15, w: 18, h: 18 }, { qs: { color: (i % 6) + 1, variant: 'intense' } });
      link(box, dot, { route: 'straight', style: LOOSE, fromPt: up ? 2 : 0, toPt: up ? 0 : 2 });
      if (n.parts[1]) put('textBox', { x: cx - 60, y: up ? y + 34 : y - 26, w: 120, h: 24 }, { text: n.parts[1], style: { bold: true, align: 'center', fill: 'none', line: 'none', lineWidth: 0 } });
    });
    return ids;
  }

  if (kind === 'lanes') {
    const lanes = nodes.map((n, i) => ({ ...n, i })).filter((n) => n.parent < 0 && !links.some((l) => (l.from === n.i || l.to === n.i) && !nodes.some((m) => m.parent === n.i)));
    const inLane = lanes.map((l) => nodes.map((n, i) => ({ ...n, i })).filter((n) => n.parent === l.i));
    // The order along the lanes: after everything that leads to it, else as written.
    const order = new Map(); const steps = inLane.flat();
    const rank = (i, seen = new Set()) => {
      if (order.has(i)) return order.get(i);
      if (seen.has(i)) return 0;
      seen.add(i);
      const before = links.filter((l) => l.to === i && l.from !== i).map((l) => rank(l.from, seen) + 1);
      const value = before.length ? Math.max(...before) : 0;
      order.set(i, value);
      return value;
    };
    if (links.length) steps.forEach((s) => rank(s.i)); else steps.forEach((s, k) => order.set(s.i, k));
    const cols = Math.max(1, ...[...order.values()].map((v) => v + 1));
    const cw = 196; const h = 110;
    lanes.forEach((l, k) => put('swimlane', { x: 40, y: 40 + k * h, w: 50 + cols * cw, h }, { text: l.text, ...color(k) }));
    const boxes = new Map();
    inLane.forEach((list, k) => {
      const at = new Map();
      for (const s of list) {
        let c = order.get(s.i) ?? 0;
        while (at.has(c)) c += 1;
        at.set(c, true);
        const master = START.test(s.text) || END.test(s.text) ? 'terminator' : /[?？]$/.test(s.text) ? 'decision' : 'process';
        boxes.set(s.i, put(master, { x: 90 + c * cw + 15, y: 40 + k * h + 27, w: 140, h: 56 }, { text: s.text }));
      }
    });
    if (links.length) { for (const l of links) if (boxes.has(l.from) && boxes.has(l.to)) link(boxes.get(l.from), boxes.get(l.to), { text: l.text }); }
    else steps.forEach((s, k) => { if (k) link(boxes.get(steps[k - 1].i), boxes.get(s.i)); });
    return ids;
  }

  if (kind === 'gantt') {
    const day = 86400000;
    let next = 0;
    const tasks = nodes.map((n) => {
      const date = Date.parse(n.parts[1] ?? '');
      const start = Number.isFinite(date) ? date / day : Number.isFinite(parseFloat(n.parts[1])) ? parseFloat(n.parts[1]) : next;
      const until = Date.parse(n.parts[2] ?? '');
      const days = /\d-\d/.test(n.parts[2] ?? '') && Number.isFinite(until) ? until / day - start + 1 : parseFloat(n.parts[2]) || 5;
      next = start + days;
      return { ...n, start, days: Math.max(1, days), dated: Number.isFinite(date) };
    });
    const from = Math.min(...tasks.map((x) => x.start)); const to = Math.max(...tasks.map((x) => x.start + x.days));
    const names = Math.max(120, ...tasks.map((x) => roomFor(x.text, 100) + x.level * 14));
    const px = Math.max(4, Math.min(26, 720 / (to - from)));
    const step = [1, 2, 5, 7, 14, 30, 60, 90, 180, 365].find((s) => s * px >= 58) ?? 365;
    const dated = tasks.some((x) => x.dated);
    put('rect', { x: 40, y: 40, w: names, h: 30 }, { text: '', style: { rounding: 0, shadow: false } });
    for (let d = from; d < to; d += step) {
      const w = Math.min(step, to - d) * px;
      const date = new Date(d * day);
      put('rect', { x: 40 + names + (d - from) * px, y: 40, w, h: 30 }, { text: w < 34 ? '' : dated ? `${date.getUTCMonth() + 1}/${date.getUTCDate()}` : String(Math.round(d - from + 1)), style: { rounding: 0, shadow: false, fontSize: 11 } });
    }
    tasks.forEach((x, i) => {
      const y = 70 + i * 36;
      put('rect', { x: 40, y, w: names, h: 36 }, { text: `${'   '.repeat(x.level)}${x.text}`, qs: { variant: 'outline' }, style: { rounding: 0, shadow: false, align: 'left', ...(x.level ? {} : { bold: true }) } });
      put('rect', { x: 40 + names, y, w: (to - from) * px, h: 36 }, { text: '', qs: { variant: 'outline' }, style: { rounding: 0, shadow: false, fill: 'none' } });
      put('roundRect', { x: 40 + names + (x.start - from) * px, y: y + 7, w: Math.max(6, x.days * px), h: 22 }, { text: '', qs: { color: (i % 6) + 1 }, name: x.text });
    });
    return ids;
  }

  if (kind === 'sequence') {
    const cw = Math.max(170, ...links.map((l) => wide(l.text, 12) + 40), ...nodes.map((n) => wide(n.text) + 60));
    const bottom = 130 + Math.max(1, links.length) * 52;
    const xs = nodes.map((n, i) => {
      const cx = 40 + cw * i + 70;
      put('roundRect', { x: cx - 70, y: 40, w: 140, h: 44 }, { text: n.text, ...color(i) });
      const line = addShape(page, createConnector({ x: cx, y: 84 }, { x: cx, y: bottom }, { route: 'straight', style: { dash: 'dash', endArrow: 'none' } }));
      ids.push(line.id);
      return cx;
    });
    links.forEach((l, k) => {
      const y = 120 + k * 52;
      const self = l.from === l.to;
      const c = createConnector({ x: xs[l.from], y }, { x: self ? xs[l.from] + 4 : xs[l.to], y: self ? y + 24 : y }, { route: self ? 'orthogonal' : 'straight', text: l.text, style: { ...(l.to < l.from ? { dash: 'dash' } : {}), endArrow: l.plain ? 'none' : 'arrow' } });
      if (self) c.waypoints = [{ x: xs[l.from] + 60, y }, { x: xs[l.from] + 60, y: y + 24 }];
      ids.push(addShape(page, c).id);
    });
    return ids;
  }

  if (kind === 'network') {
    const boxes = nodes.map((n, i) => put(DEVICES.find(([re]) => re.test(n.text))?.[1] ?? 'server', { x: i * 20, y: i * 90 }, { text: n.text }));
    nodes.forEach((n, i) => { if (n.parent >= 0) link(boxes[n.parent], boxes[i], { style: LOOSE }); });
    for (const l of links) link(boxes[l.from], boxes[l.to], { text: l.text, style: LOOSE });
    layoutPage(page, { kind: links.length || nodes.some((n) => n.parent >= 0) ? 'treeTB' : 'grid', spacing: 56, ids, origin: { x: 40, y: 40 } });
    return ids;
  }

  if (kind === 'pyramid') {
    const list = nodes.filter((n) => n.parent < 0);
    const n = list.length; const h = 74; const base = Math.max(420, n * 110);
    list.forEach((item, i) => {
      const top = (base * i) / n; const low = (base * (i + 1)) / n;
      const inset = low ? (low - top) / 2 / low : 0;
      const kids = nodes.filter((m) => nodes[m.parent] === item).map((m) => m.text).join(', ');
      const part = put('svgpath', { x: 40 + (base - low) / 2, y: 40 + i * (h + 4), w: low, h }, { text: kids ? `${item.text}\n${kids}` : item.text, ...color(i), style: i === 0 && n > 2 ? { valign: 'bottom', fontSize: 12 } : {} });
      part.params = { parts: [{ d: i === 0 ? 'M0.5 0L1 1L0 1Z' : `M${inset} 0L${1 - inset} 0L1 1L0 1Z`, fill: 'main' }] };
    });
    return ids;
  }

  // matrix: up to four quarters, more go on in rows of two.
  const list = nodes.map((n, i) => ({ ...n, i })).filter((n) => n.parent < 0);
  const kids = list.map((q) => nodes.filter((m) => m.parent === q.i).map((m) => `• ${m.text}`));
  const h = Math.max(130, ...kids.map((k) => 60 + k.length * 20));
  list.forEach((q, i) => {
    const x = 40 + (i % 2) * 288; const y = 40 + Math.floor(i / 2) * (h + 8);
    put('roundRect', { x, y, w: 280, h: 36 }, { text: q.text, qs: { color: (i % 6) + 1, variant: 'intense' }, style: { bold: true } });
    put('roundRect', { x, y: y + 40, w: 280, h: h - 40 }, { text: kids[i].join('\n'), qs: { color: (i % 6) + 1, variant: 'subtle' }, style: { align: 'left', valign: 'top', margin: 10 } });
  });
  return ids;
}

/** A drawing of its own from an outline. */
export function makeDiagram(kind, source, { language = 'ko', title = '' } = {}) {
  const maker = MAKERS.find((m) => m.id === kind) ?? MAKERS[0];
  const doc = createDocument({ title: title || parseOutline(source).nodes[0]?.text || 'Diagram', language, design: maker.design });
  drawMaker(doc.pages[0], maker.id, source || exampleText(maker.id, language));
  return doc;
}

/** Rows of a table as an outline: the first column over the second over the third, repeated names once. */
export function outlineOfRows(rows) {
  const lines = [];
  let last = [];
  for (const row of rows) {
    const cells = row.map((c) => String(c ?? '').trim());
    while (cells.length && !cells.at(-1)) cells.pop();
    cells.forEach((cell, level) => {
      if (!cell || (last[level] === cell && cells.slice(0, level).every((c, i) => c === last[i] || !c))) return;
      lines.push(`${'  '.repeat(level)}${cell}`);
      last = [...last.slice(0, level), cell];
    });
  }
  return lines.join('\n');
}
