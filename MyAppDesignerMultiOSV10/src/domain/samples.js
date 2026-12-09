// Sample designs of the start page: finished files to look at and play (prototype flows included).
import { createComponent, createInstance } from '../design/components.js';
import { childrenOf, components, walk } from '../design/model.js';
import { addFlow, createInteraction, topFrames } from '../design/prototype.js';
import { createCollection, createVariable } from '../design/variables.js';
import { buildTemplate } from './templates.js';
import { makePlayable } from './playable.js';
import { MORE_FURNISH, MORE_SAMPLE_PROJECTS, MORE_SAMPLES } from './samples-more.js';
import { C, back, brandStyles, button, buttonSet, component, documentWith, ellipse, flow, frame, glyph, gradient, input, link, rect, star, statusBar, tabBar, text } from './build.js';

export const SAMPLE_GROUPS = [
  { id: 'apps', icon: 'devicePhone', ko: '모바일 앱', en: 'Mobile apps' },
  { id: 'web', icon: 'deviceDesktop', ko: '웹', en: 'Web' },
  { id: 'systems', icon: 'componentSetLayer', ko: '디자인 시스템', en: 'Design systems' },
  { id: 'more', icon: 'sparkles', ko: '그 밖에', en: 'More' },
];

const FIRST_SAMPLES = [
  { id: 'travel', group: 'apps', icon: 'devicePhone', ko: ['여행 앱', '홈·상세·프로필과 이동 흐름'], en: ['Travel app', 'Home, detail and profile with a flow'] },
  { id: 'fitness', group: 'apps', icon: 'activity', ko: ['운동 기록', '링 차트와 기록 목록'], en: ['Fitness tracker', 'Rings and a workout list'] },
  { id: 'banking', group: 'apps', icon: 'wallet', ko: ['모바일 뱅킹', '잔액·이체·내역 화면'], en: ['Mobile banking', 'Balance, transfer and history'] },
  { id: 'landing', group: 'web', icon: 'deviceDesktop', ko: ['랜딩 페이지', '헤더·히어로·기능 소개'], en: ['Landing page', 'Header, hero and features'] },
  { id: 'admin', group: 'web', icon: 'dashboard', ko: ['관리자 대시보드', '통계 카드와 차트'], en: ['Admin dashboard', 'Stat cards and a chart'] },
  { id: 'shop', group: 'web', icon: 'cart', ko: ['온라인 상점', '상품 목록과 장바구니'], en: ['Online shop', 'Products and a cart'] },
  { id: 'kit', group: 'systems', icon: 'componentSetLayer', ko: ['UI 키트', '버튼 변형·카드·인스턴스·변수'], en: ['UI kit', 'Button variants, cards, instances, variables'] },
  { id: 'onboarding', group: 'more', icon: 'interaction', ko: ['온보딩 프로토타입', '스마트 애니메이트 3단계'], en: ['Onboarding prototype', 'Three steps with smart animate'] },
];

/** The 48 samples (12 in each group), grouped as the start page shows them (samples-more.js holds the later 40). */
export const SAMPLE_PROJECTS = SAMPLE_GROUPS.flatMap((g) => [...FIRST_SAMPLES, ...MORE_SAMPLE_PROJECTS].filter((s) => s.group === g.id));

const words = (language) => (ko, en) => (language === 'ko' ? ko : en);

/** The sample document; `plain` leaves out the styles, variables and components added by furnish (for tests). */
export function buildSample(id, language = 'ko', { plain = false } = {}) {
  const info = SAMPLE_PROJECTS.find((s) => s.id === id);
  if (!info) return null;
  const L = words(language);
  const doc = (SAMPLES[id] ?? (() => buildTemplate('blank', { language })))(L, language);
  doc.name = info[language === 'ko' ? 'ko' : 'en'][0];
  if (!plain) furnish(doc, FURNISH[id] ?? {}, language);
  // Every sample can be played: buttons, cards, rows, tabs and back icons answer a press (playable.js).
  if (!plain) makePlayable(doc, L);
  // Every page can be played: a page without a flow starts one at its first screen.
  for (const page of doc.pages) { const first = topFrames(page)[0]; if (first && !page.flows?.length) addFlow(page, first.id, page.name); }
  return doc;
}

/** Brand colours of each sample (styles and variables are made from them). */
const FURNISH = {
  ...MORE_FURNISH,
  travel: { primary: '#2F6BFF', parts: ['Status bar', 'Tab bar'] },
  fitness: { primary: '#E2459A', accent: '#1FAA6B', dark: true, parts: ['Status bar'] },
  banking: { primary: '#2F6BFF', accent: '#7B4DFF', parts: ['Status bar'] },
  landing: { primary: '#7B4DFF' },
  admin: { primary: '#2F6BFF' },
  shop: { primary: '#FF7A45' },
  kit: { primary: '#7B4DFF', accent: '#E2459A' },
  onboarding: { primary: '#2F6BFF', accent: '#E2459A', parts: ['Skip'] },
};

/** Dark samples keep their own dark colours (no Light / Dark variables bound to them). */
export const isDarkSample = (id) => Boolean(FURNISH[id]?.dark);

const sameColor = (paint, color) => paint?.type === 'solid' && String(paint.color).toUpperCase() === String(color).toUpperCase();
// Text layers are named after their words, so only their kind counts.
const shape = (n) => (n.type === 'TEXT' ? 'TEXT' : `${n.type}:${n.name}[${childrenOf(n).map(shape).join(',')}]`);

/**
 * Gives a sample what a real design file has: shared colour, text, effect and grid styles used by its
 * layers, a Theme collection (Light / Dark) bound to backgrounds and text, and components with instances
 * for parts that repeat (status bars, tab bars, list rows and cards). Nothing changes how it looks.
 */
function furnish(doc, { primary = C.blue, accent = C.pink, dark = false, parts = [] } = {}, language = 'ko') {
  // A sample that made its brand styles itself (the UI kit) has them found by name.
  const { styles, vars } = doc.styles && Object.keys(doc.styles).length ? existingBrand(doc) : brandStyles(doc, { primary, accent });
  if (styles) {
    const textStyles = [[styles.h1, 40, 700], [styles.h2, 24, 700], [styles.body, 16, 400]];
    walk(doc, (n, parent) => {
      const fill = n.fills?.[0];
      if (n.type === 'TEXT') {
        const match = textStyles.find(([, size, weight]) => n.fontSize === size && (n.fontWeight ?? 400) === weight && (n.fontFamily ?? 'Inter') === 'Inter' && !n.spans?.length);
        if (match) n.styleIds = { ...(n.styleIds ?? {}), text: match[0].id };
        if (sameColor(fill, C.ink) && !dark) n.bound = { ...(n.bound ?? {}), 'fills.0': vars.fg.id };
        else if (sameColor(fill, C.grey)) n.styleIds = { ...(n.styleIds ?? {}), fill: styles.muted.id };
      } else if (sameColor(fill, primary)) n.styleIds = { ...(n.styleIds ?? {}), fill: styles.primary.id };
      else if (sameColor(fill, accent)) n.styleIds = { ...(n.styleIds ?? {}), fill: styles.accent.id };
      if (!parent && n.type === 'FRAME' && sameColor(fill, C.white) && !dark) n.bound = { ...(n.bound ?? {}), 'fills.0': vars.bg.id };
      const shadow = n.effects?.length === 1 && n.effects[0].type === 'dropShadow' ? n.effects[0] : null;
      if (shadow && shadow.y === 4 && shadow.blur === 16) n.styleIds = { ...(n.styleIds ?? {}), effect: styles.shadow.id };
    });
  }
  for (const name of parts) componentize(doc, name);
  componentizeRepeats(doc, language === 'ko' ? '항목' : 'Item');
  if (!components(doc).length) componentizeAny(doc);
}

/**
 * Every sample has at least one component: when nothing repeats three times, two matching siblings
 * become a component and an instance, else the first part inside a screen becomes a component.
 */
function componentizeAny(doc) {
  let pair = null;
  walk(doc, (n) => {
    if (pair) return;
    const kids = childrenOf(n).filter((c) => c.type === 'FRAME' && childrenOf(c).length >= 2 && !c.interactions?.length);
    const groups = new Map();
    for (const c of kids) { const k = shape({ ...c, name: '' }); groups.set(k, [...(groups.get(k) ?? []), c]); }
    const twins = [...groups.values()].find((list) => list.length >= 2);
    if (twins) pair = { list: twins, parent: n };
  });
  if (pair) { toInstances(doc, pair.list, pair.list.map(() => pair.parent), pair.list[0].name.replace(/\s*\d+$/, '')); return; }
  let single = null;
  walk(doc, (n, parent) => { if (!single && parent && n.type === 'FRAME' && childrenOf(n).length && !n.interactions?.length) single = n; });
  if (single) createComponent(doc, [single.id]);
}

/** The styles and variables brandStyles made, looked up by their names (null when a sample has others). */
function existingBrand(doc) {
  const style = (name) => Object.values(doc.styles).find((x) => x.name === name);
  const variable = (name) => Object.values(doc.variables?.vars ?? {}).find((x) => x.name === name);
  const styles = { primary: style('Brand/Primary'), accent: style('Brand/Accent'), muted: style('Text/Secondary'), h1: style('Heading/H1'), h2: style('Heading/H2'), body: style('Body/Regular'), shadow: style('Shadow/Card') };
  const vars = { fg: variable('color/foreground'), bg: variable('color/background') };
  return Object.values(styles).every(Boolean) && Object.values(vars).every(Boolean) ? { styles, vars } : { styles: null, vars: null };
}

/** The first layer named `name` that has twins elsewhere becomes a component; the twins become its instances. */
function componentize(doc, name) {
  const found = [];
  walk(doc, (n, parent) => { if (n.type === 'FRAME' && n.name === name && parent) found.push({ n, parent }); });
  const groups = new Map();
  for (const f of found) { const k = shape(f.n); groups.set(k, [...(groups.get(k) ?? []), f]); }
  for (const list of groups.values()) if (list.length > 1) toInstances(doc, list.map((f) => f.n), list.map((f) => f.parent));
}

/** Siblings that share their layer structure (3 or more list rows, cards …) become one component and instances. */
function componentizeRepeats(doc, itemName) {
  const seen = new Set();
  walk(doc, (n) => {
    const kids = childrenOf(n).filter((c) => c.type === 'FRAME' && childrenOf(c).length >= 2 && !seen.has(c.id));
    const groups = new Map();
    for (const c of kids) { const k = shape({ ...c, name: '' }); groups.set(k, [...(groups.get(k) ?? []), c]); }
    for (const list of groups.values()) {
      if (list.length < 3 || list.some((c) => c.interactions?.length)) continue;
      for (const c of list) seen.add(c.id);
      // Named after what they share ("Product 1", "Product 2" → Product), else plainly an item.
      const names = new Set(list.map((c) => c.name.replace(/\s*\d+$/, '')));
      toInstances(doc, list, list.map(() => n), names.size === 1 ? [...names][0] : itemName);
    }
  });
}

/** nodes[0] becomes the main component (in place); the rest are replaced by instances with their differences as overrides. */
function toInstances(doc, nodes, parents, componentName = null) {
  const main = createComponent(doc, [nodes[0].id]);
  if (!main) return;
  if (componentName) main.name = componentName;
  // Everything in which a twin's insides can differ from the main component's (place, corners, shadows …),
  // so that the instances look exactly like the layers they replace.
  const fields = ['name', 'characters', 'fills', 'strokes', 'strokeWeight', 'fontWeight', 'fontSize', 'visible', 'opacity', 'cornerRadius', 'effects', 'rotation', 'width', 'height', 'x', 'y'];
  for (let i = 1; i < nodes.length; i += 1) {
    const twin = nodes[i];
    const inst = createInstance(doc, main.id, { name: twin.name, x: twin.x, y: twin.y, width: twin.width, height: twin.height });
    inst.overrides = {};
    const diff = (a, b) => {
      const patch = {};
      // A text that sizes itself measures its own words (resolve.js), so its size is no override.
      const own = a.type === 'TEXT' && ['width', 'height'].includes(a.textAutoResize) ? fields.filter((f) => f !== 'height' && (f !== 'width' || a.textAutoResize !== 'width')) : fields;
      for (const f of own) if (JSON.stringify(a[f]) !== JSON.stringify(b[f])) patch[f] = b[f];
      // Shared styles and variables of the main layer would win over changed paints: the twin's own go with them.
      for (const f of ['styleIds', 'bound']) if (JSON.stringify(a[f] ?? {}) !== JSON.stringify(b[f] ?? {})) patch[f] = b[f] ?? {};
      if (Object.keys(patch).length) inst.overrides[a.id] = patch;
      childrenOf(a).forEach((c, j) => { if (childrenOf(b)[j]) diff(c, childrenOf(b)[j]); });
    };
    childrenOf(main).forEach((c, j) => diff(c, childrenOf(twin)[j]));
    const rootPatch = {};
    for (const f of ['fills', 'strokes', 'strokeWeight', 'opacity', 'cornerRadius', 'effects']) if (JSON.stringify(main[f]) !== JSON.stringify(twin[f])) rootPatch[f] = twin[f];
    if (twin.name !== main.name) rootPatch.name = twin.name;
    if (Object.keys(rootPatch).length) inst.overrides[''] = rootPatch;
    for (const key of ['constraints', 'layoutSizingH', 'layoutSizingV', 'layoutPositioning', 'interactions']) if (twin[key] !== undefined) inst[key] = twin[key];
    const siblings = parents[i].children;
    siblings.splice(siblings.indexOf(twin), 1, inst);
  }
}

const SAMPLES = {
  ...MORE_SAMPLES,
  travel: (_L, language) => buildTemplate('mobileApp', { language }),
  landing: (_L, language) => buildTemplate('website', { language }),
  admin: (_L, language) => buildTemplate('dashboard', { language }),

  fitness: (L) => documentWith('Fitness', [[L('화면', 'Screens'), (doc, page) => {
    const w = 393; const h = 852;
    const ring = (name, size, color, x, y) => ellipse(name, x, y, size, size, null, { strokes: [{ type: 'solid', color, opacity: 1, visible: true }], strokeWeight: 18, strokeAlign: 'inside', arc: { start: -90, sweep: 270, inner: 0 } });
    const today = frame(L('오늘', 'Today'), 0, 0, w, h, { fill: C.ink }, [
      statusBar(w, true), text(L('오늘의 활동', 'Activity'), 24, 64, { size: 30, weight: 800, color: C.white }),
      ring('Move', 260, C.pink, 66, 130), ring('Exercise', 200, C.green, 96, 160), ring('Stand', 140, C.teal, 126, 190),
      ...[[L('걷기', 'Walk'), '5.2 km', C.green], [L('달리기', 'Run'), '3.1 km', C.pink], [L('요가', 'Yoga'), '30 min', C.teal]].map(([label, value, color], i) => frame(label, 24, 430 + i * 84, w - 48, 72, { fill: '#2A2A2A', radius: 16, layout: 'horizontal', gap: 14, pad: { t: 16, r: 16, b: 16, l: 16 }, counter: 'center' }, [rect('Badge', 0, 0, 40, 40, color, { radius: 12 }), text(label, 0, 0, { size: 17, weight: 600, color: C.white }), text(value, 0, 0, { size: 15, color: '#A0A4AB' })])),
    ]);
    const detail = frame(L('달리기', 'Run'), w + 80, 0, w, h, { fill: C.ink }, [statusBar(w, true), frame('Back', 16, 52, 40, 40, { fill: '#2A2A2A', radius: 20 }, [glyph('Icon', 8, 8, 24, C.white)]), text('3.1 km', 24, 120, { size: 56, weight: 800, color: C.white }), rect('Map', 24, 220, w - 48, 300, gradient(C.teal, C.ink, 160), { radius: 20 })]);
    link(today.children[6], detail); back(detail.children[1]);
    flow(page, today, L('운동', 'Workout'));
    return [today, detail];
  }]]),

  banking: (L) => documentWith('Banking', [[L('화면', 'Screens'), (doc, page) => {
    const w = 393; const h = 852;
    const home = frame(L('계좌', 'Accounts'), 0, 0, w, h, { fill: C.soft }, [
      statusBar(w), text(L('내 계좌', 'My accounts'), 24, 64, { size: 28, weight: 800 }),
      frame(L('카드', 'Card'), 24, 116, w - 48, 200, { fill: gradient(C.blue, C.violet), radius: 24 }, [text(L('잔액', 'Balance'), 24, 24, { size: 15, color: '#DDE3FF' }), text('₩3,482,000', 24, 52, { size: 34, weight: 800, color: C.white }), text('**** 2048', 24, 150, { size: 15, color: '#DDE3FF' })]),
      button(L('보내기', 'Send'), 24, 340, { name: 'Send' }), button(L('받기', 'Request'), 150, 340, { fill: C.white, color: C.blue, stroke: C.line, name: 'Request' }),
      text(L('최근 내역', 'Recent'), 24, 420, { size: 18, weight: 700 }),
      ...[[L('커피', 'Coffee'), '-₩5,500'], [L('월급', 'Salary'), '+₩3,200,000'], [L('택시', 'Taxi'), '-₩12,300']].map(([label, value], i) => frame(label, 24, 460 + i * 64, w - 48, 56, { fill: C.white, radius: 12, layout: 'horizontal', gap: 12, pad: { t: 12, r: 16, b: 12, l: 16 }, counter: 'center', align: 'spaceBetween' }, [text(label, 0, 0, { size: 16 }), text(value, 0, 0, { size: 16, weight: 700, color: value.startsWith('+') ? C.green : C.ink })])),
      tabBar(w, [L('홈', 'Home'), L('이체', 'Pay'), L('카드', 'Cards'), L('더보기', 'More')], 0, h - 84),
    ]);
    // The amount is a variable: the slider sets it and the big number shows it.
    const transfer = createCollection(doc, L('송금', 'Transfer'));
    const amount = createVariable(doc, transfer.id, L('금액', 'amount'), 'number', 50000);
    const send = frame(L('보내기', 'Send'), w + 80, 0, w, h, { fill: C.white }, [statusBar(w), frame('Back', 16, 52, 40, 40, { fill: C.soft, radius: 20 }, [glyph('Icon', 8, 8, 24, C.ink)]), text(L('얼마를 보낼까요?', 'How much?'), 24, 120, { size: 26, weight: 800 }),
      text('₩', 24, 170, { size: 48, weight: 800, color: C.blue, name: 'Currency' }), text('50000', 72, 170, { size: 48, weight: 800, color: C.blue, name: L('금액', 'Amount'), bound: { characters: amount.id } }),
      frame(L('금액 슬라이더', 'Amount slider'), 24, 250, w - 48, 24, { fill: null, clip: false, control: { kind: 'slider', min: 0, max: 500000, step: 10000, variableId: amount.id } }, [rect('Track', 0, 9, w - 48, 6, C.line, { radius: 3 }), rect('Fill', 0, 9, 32, 6, C.blue, { radius: 3 }), ellipse('Thumb', 16, 0, 24, 24, C.white, { strokes: [{ type: 'solid', color: C.blue, opacity: 1, visible: true }], strokeWeight: 2 })]),
      input(L('받는 사람', 'Recipient'), 24, 300, w - 48), button(L('보내기', 'Send'), 24, h - 88)]);
    link(home.children[3], send); back(send.children[1]);
    flow(page, home, L('송금', 'Transfer'));
    return [home, send];
  }]]),

  shop: (L) => documentWith('Shop', [[L('상점', 'Shop'), () => {
    const w = 1440;
    const product = (i) => frame(`${L('상품', 'Product')} ${i + 1}`, 120 + (i % 4) * 306, 260 + Math.floor(i / 4) * 420, 282, 396, { fill: C.white, radius: 16, stroke: C.line }, [rect('Photo', 0, 0, 282, 282, gradient([C.orange, C.blue, C.green, C.pink, C.violet, C.teal, C.yellow, C.red][i], '#FFFFFF', 160)), text(L(`상품 ${i + 1}`, `Product ${i + 1}`), 16, 298, { size: 17, weight: 700 }), text(`₩${(i + 2) * 9900}`, 16, 326, { size: 16, color: C.dim }), star('Rating', 230, 300, 32, 32)]);
    return [frame(L('상품 목록', 'Catalogue'), 0, 0, w, 1180, { fill: C.soft }, [
      frame('Header', 0, 0, w, 80, { fill: C.white, stroke: C.line }, [text('Shop', 120, 24, { size: 26, weight: 800 }), input(L('검색', 'Search'), 520, 18, 400), button(L('장바구니 (2)', 'Cart (2)'), 1180, 20)]),
      text(L('새로 들어온 상품', 'New arrivals'), 120, 160, { size: 40, weight: 800 }),
      ...[0, 1, 2, 3, 4, 5, 6, 7].map(product),
    ])];
  }]]),

  kit: (L) => {
    const doc = documentWith('UI kit', [[L('키트', 'Kit'), () => {
      const avatar = component(L('아바타', 'Avatar'), 0, 420, 56, 56, { fill: gradient(C.violet, C.pink), radius: 28, description: L('사용자 사진 자리', 'A user picture') }, []);
      const chip = component(L('칩', 'Chip'), 120, 420, 90, 32, { fill: '#EEE8FF', radius: 16, layout: 'horizontal', pad: { t: 6, r: 14, b: 6, l: 14 }, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text(L('태그', 'Tag'), 0, 0, { size: 14, weight: 600, color: C.violet, name: 'Label' })]);
      return [text(L('버튼', 'Buttons'), 0, -60, { size: 28, weight: 800 }), buttonSet(0, 0, C.violet), text(L('작은 부품', 'Small parts'), 0, 360, { size: 28, weight: 800 }), avatar, chip];
    }], [L('사용 예', 'In use'), () => []]]);
    const { styles } = brandStyles(doc, { primary: C.violet, accent: C.pink });
    // Instances of the kit's parts on the second page.
    const kitPage = doc.pages[0];
    const set = kitPage.children.find((n) => n.type === 'COMPONENT_SET');
    const avatar = kitPage.children.find((n) => n.type === 'COMPONENT' && n.width === 56);
    const chip = kitPage.children.find((n) => n.type === 'COMPONENT' && n !== avatar);
    const use = doc.pages[1];
    const screen = frame(L('프로필 카드', 'Profile card'), 0, 0, 480, 320, { fill: C.white, radius: 20, shadow: true }, []);
    const a = createInstance(doc, avatar.id, { x: 24, y: 24 });
    const c1 = createInstance(doc, chip.id, { x: 96, y: 76 });
    const c2 = createInstance(doc, chip.id, { x: 200, y: 76 });
    const b1 = createInstance(doc, set.children[0].id, { x: 24, y: 240 });
    const b2 = createInstance(doc, set.children[3].id, { x: 200, y: 240 });
    screen.children.push(a, text(L('김하늘', 'Sky Kim'), 96, 28, { size: 22, weight: 700 }), c1, c2, text(L('디자이너 · 서울', 'Designer · Seoul'), 24, 140, { size: 16, color: C.grey }), b1, b2);
    screen.styleIds = { effect: styles.shadow.id };
    use.children.push(screen);
    return doc;
  },

  onboarding: (L) => documentWith('Onboarding', [[L('온보딩', 'Onboarding'), (doc, page) => {
    const w = 393; const h = 852;
    const colors = [C.blue, C.violet, C.pink];
    const step = (i) => frame(`${L('단계', 'Step')} ${i + 1}`, i * (w + 80), 0, w, h, { fill: C.white }, [
      ellipse('Blob', [40, 120, 60][i], [120, 160, 100][i], [300, 220, 280][i], [300, 220, 280][i], gradient(colors[i], '#FFFFFF', 160), { name: 'Blob' }),
      text([L('계획하세요', 'Plan'), L('함께하세요', 'Share'), L('시작하세요', 'Go')][i], 24, 520, { size: 34, weight: 800, name: 'Title' }),
      text(L('세 단계로 알아보는 앱 사용법.', 'Three steps to get started.'), 24, 570, { size: 16, color: C.grey, w: w - 48, name: 'Body' }),
      frame('Dots', 24, 640, 80, 10, { fill: null }, [0, 1, 2].map((d) => rect(`Dot ${d + 1}`, d * 20 + (d > i ? 18 : 0), 0, d === i ? 28 : 10, 10, d === i ? colors[i] : C.line, { radius: 5 }))),
      button(i < 2 ? L('다음', 'Next') : L('시작', 'Start'), 24, h - 100, { fill: colors[i], name: 'Next' }),
      frame('Skip', w - 104, 52, 80, 32, { fill: C.soft, radius: 16, layout: 'horizontal', pad: { t: 6, r: 14, b: 6, l: 14 }, counter: 'center', layoutSizingH: 'hug', layoutSizingV: 'hug' }, [text(L('건너뛰기', 'Skip'), 0, 0, { size: 14, weight: 600, color: C.grey, name: 'Label' })]),
    ]);
    const steps = [step(0), step(1), step(2)];
    link(steps[0].children[4], steps[1]); link(steps[1].children[4], steps[2]); link(steps[2].children[4], steps[0], 'dissolve');
    // Swipe like a phone: left for the next step, right to go back.
    const push = (direction) => ({ type: 'push', direction, easing: 'easeOut', duration: 300 });
    steps.forEach((s, i) => {
      if (i < 2) s.interactions = [...(s.interactions ?? []), createInteraction('swipeLeft', { type: 'navigate', destinationId: steps[i + 1].id, transition: push('left') })];
      if (i > 0) s.interactions = [...(s.interactions ?? []), createInteraction('swipeRight', { type: 'back', transition: push('right') })];
    });
    flow(page, steps[0], L('온보딩', 'Onboarding'));
    return steps;
  }]]),
};
