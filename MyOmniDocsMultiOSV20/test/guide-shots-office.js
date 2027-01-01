// The office editors' pictures for the user's guide and the tutorial (spreadsheet, presentation,
// PDF, the start page's new cards). test/guide-shots.js appends these scenes to its own list.
const app = () => globalThis.__myomnidocs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ko = () => document.documentElement.lang === 'ko' || app().state.settings?.language === 'ko';
const rectOf = (el, pad = 0) => {
  const r = el.getBoundingClientRect();
  return { x: Math.max(0, r.left - pad), y: Math.max(0, r.top - pad), width: r.width + pad * 2, height: r.height + pad * 2 };
};
/** The smallest box around every element (and padding), clipped to the window. */
const around = (els, pad = 12) => {
  const rs = els.filter(Boolean).map((el) => el.getBoundingClientRect());
  const x = Math.max(0, Math.min(...rs.map((r) => r.left)) - pad);
  const y = Math.max(0, Math.min(...rs.map((r) => r.top)) - pad);
  const right = Math.min(innerWidth, Math.max(...rs.map((r) => r.right)) + pad);
  const bottom = Math.min(innerHeight, Math.max(...rs.map((r) => r.bottom)) + pad);
  return { x, y, width: right - x, height: bottom - y };
};
async function until(test, ms = 6000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await test();
    if (v) return v;
    await sleep(80);
  }
  return null;
}
const tab = (side, id) => document.querySelector(`[data-panel-tab="${side}:${id}"]`)?.click();
const panels = (left, right, bottom = false) => app().updateSettings({ leftOpen: Boolean(left), rightOpen: Boolean(right), bottomOpen: Boolean(bottom) }, { quiet: true });
const dialog = () => document.querySelector('.dialog-overlay .popup');
const closeDialogs = () => { for (const b of document.querySelectorAll('.dialog-overlay [data-dialog-button="cancel"], .dialog-overlay [data-dialog-button="close"]')) b.click(); };
/** Closes menus, dialogs and a running slide show that the last scene left open. */
export async function tidyOffice() {
  const menu = await import(new URL('/src/ui/menu.js', location.origin).href);
  menu.closeMenu();
  closeDialogs();
  if (document.querySelector('.slideshow')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await sleep(150);
}

/** Closes every open spreadsheet, presentation and PDF (without asking). */
async function closeOffice(type = null) {
  const a = app();
  for (const doc of [...a.state.docs]) {
    if (!doc.editor || (type && doc.type !== type)) continue;
    doc.editor.dirty = false;
    await a.closeDocument(doc);
  }
  await sleep(200);
}

// ───────────────────────── spreadsheet

async function sheetFrom(template = null) {
  const a = app();
  await closeOffice('sheet');
  await a.newOffice('sheet', template ? { template } : {});
  const e = await until(() => a.activeEditor('sheet'));
  await sleep(700);
  return e;
}
const S = () => app().activeEditor('sheet').sheetIndex;
async function typeCells(e, rows, r0 = 0, c0 = 0) {
  const ops = [];
  rows.forEach((row, r) => row.forEach((input, c) => { if (input !== null && input !== '') ops.push({ op: 'set', sheet: S(), r: r0 + r, c: c0 + c, input: String(input) }); }));
  await e.apply('typing', ops);
  await sleep(300);
}
/** Selects a range by its corners (zero-based). */
function selectRange(e, r1, c1, r2 = r1, c2 = c1) {
  e.select(r1, c1);
  e.sel.ranges = [{ r1, c1, r2, c2 }];
  e.afterSelect?.();
  e.draw?.();
}
const BUDGET = () => ko()
  ? [['항목', '1월', '2월', '3월'], ['월세', 650000, 650000, 650000], ['식비', 420000, 385000, 440000], ['교통', 90000, 110000, 95000], ['통신', 65000, 65000, 65000], ['여가', 150000, 220000, 180000], ['합계']]
  : [['Item', 'Jan', 'Feb', 'Mar'], ['Rent', 650, 650, 650], ['Food', 420, 385, 440], ['Transport', 90, 110, 95], ['Phone', 65, 65, 65], ['Leisure', 150, 220, 180], ['Total']];

/** The tutorial's budget: the data typed in, row 1 bold. */
async function budgetSheet() {
  const e = await sheetFrom();
  await typeCells(e, BUDGET());
  selectRange(e, 0, 0, 0, 3);
  await e.styleSelection('bold', { bold: true });
  await sleep(200);
  return e;
}
const sheetClip = (pad = 0) => {
  const host = document.querySelector('#main-view') ?? document.body;
  const r = host.getBoundingClientRect();
  return { x: 0, y: 0, width: innerWidth, height: Math.min(innerHeight, r.bottom + pad) };
};
/** The cell grid's top-left part, with the formula bar above it. */
function gridClip(width = 760, height = 420) {
  const bar = document.querySelector('.sheet-formula-bar, .formula-bar, .sh-bar') ?? document.querySelector('.sheet-host, .sheet-editor');
  const grid = document.querySelector('.sheet-editor, .sheet-host, canvas');
  const top = Math.max(0, (bar ?? grid).getBoundingClientRect().top - 6);
  const left = Math.max(0, (grid ?? bar).getBoundingClientRect().left - 4);
  return { x: left, y: top, width, height };
}

// ───────────────────────── presentation

async function deckFrom(template = null) {
  const a = app();
  await closeOffice('slide');
  await a.newOffice('slide', template ? { template } : {});
  const e = await until(() => a.activeEditor('slide'));
  await sleep(900);
  return e;
}
/** Selects the first element of the slide whose text is long enough (a title or body box). */
function selectText(e) {
  const els = e.slide?.elements ?? [];
  const pick = els.find((el) => (el.kind === 'text' || el.type === 'text' || el.paragraphs) && JSON.stringify(el).length > 120) ?? els[0];
  if (pick) e.select([pick.id]);
  return pick;
}

// ───────────────────────── PDF

/** A two-column-free report PDF built here: a title, headings and paragraphs on each page. */
function reportPdf(pages) {
  const objects = [];
  const add = (s) => { objects.push(s); return objects.length; };
  const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const kids = [];
  const pagesId = objects.length + pages.length * 2 + 1;
  const esc = (s) => s.replace(/[\\()]/g, (m) => `\\${m}`);
  for (const lines of pages) {
    let y = 770;
    const ops = ['0.16 0.38 0.75 rg 0 800 595 42 re f 0 0 0 rg'];
    for (const [kind, text] of lines) {
      const [font, size, gap, color] = kind === 'h1' ? [bold, 24, 40, '0.1 0.2 0.45'] : kind === 'h2' ? [bold, 15, 30, '0.16 0.38 0.75'] : [regular, 11.5, 17, '0.15 0.15 0.15'];
      if (kind === 'gap') { y -= 12; continue; }
      ops.push(`${color} rg BT /F${font === bold ? 2 : 1} ${size} Tf 64 ${y} Td (${esc(text)}) Tj ET`);
      y -= gap;
    }
    const content = ops.join('\n');
    const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  add(`<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return btoa(out);
}
const P = (text) => ['p', text];
const REPORT = [
  [['h1', 'Project Status Report'], ['p', 'Quarter three, prepared for the steering group'], ['gap'], ['h2', '1. Summary'],
    P('The new service went live on schedule in August. Usage grew by 38 percent'), P('over the quarter and the support queue stayed under two days.'),
    P('Two risks remain open: the data migration and the hiring plan.'), ['gap'], ['h2', '2. Milestones'],
    P('Design review - complete'), P('Pilot with three teams - complete'), P('General release - complete'), P('Data migration - in progress, due in October'),
    ['gap'], ['h2', '3. Budget'], P('Spending is at 72 percent of the annual budget, in line with the plan.'), P('Licence costs came in lower than expected.')],
  [['h1', 'Risks and Next Steps'], ['gap'], ['h2', '4. Risks'], P('The data migration depends on the archive clean-up, which is late.'),
    P('Two of the four open positions are still not filled.'), ['gap'], ['h2', '5. Next steps'], P('Finish the migration and retire the old system.'),
    P('Run the user survey in November.'), P('Prepare the plan and the budget for next year.')],
  [['h1', 'Appendix'], ['gap'], ['h2', 'A. Usage by month'], P('July 12,400 sessions'), P('August 15,100 sessions'), P('September 17,100 sessions'),
    ['gap'], ['h2', 'B. Contacts'], P('Project office, room 402')],
];
async function reportOpen() {
  const a = app();
  await closeOffice('pdf');
  await a.openOfficeBytes(ko() ? '프로젝트-보고서.pdf' : 'project-report.pdf', reportPdf(REPORT));
  const e = await until(() => a.activeEditor('pdf'));
  await until(() => e.pagesEl?.querySelector('.pdf-img[src]'), 8000);
  await sleep(600);
  return e;
}
async function core(method, args) {
  const native = await import(new URL('/src/platform/native.js', location.origin).href);
  return native.core(method, args);
}
/** Highlights (or underlines …) every place a phrase is found on the first page it appears on. */
async function markPhrase(e, phrase, type = 'highlight', color) {
  const found = await core('pdf.search', { id: e.doc.id, query: phrase, matchCase: true, wholeWord: false });
  const hit = found?.[0];
  if (!hit) return;
  // Highlights at 0.45 opacity, as the highlight tool makes them (0.4).
  await e.addAnnot({ type, page: hit.page, quads: hit.rects, rect: hit.rects[0], ...(color ? { color } : {}), ...(type === 'highlight' ? { opacity: 0.45 } : {}) });
  return hit;
}
async function annotate(e) {
  await markPhrase(e, 'Usage grew by 38 percent');
  await markPhrase(e, 'Two risks remain open', 'underline', '#e53935');
  await markPhrase(e, 'Data migration - in progress', 'highlight', '#80deea');
  await e.addAnnot({ type: 'text', page: 0, rect: [470, 215, 24, 24], contents: ko() ? '이 수치를 그래프로 보여 주세요.' : 'Show this as a chart.', color: '#ffca28' });
  await e.addAnnot({ type: 'freeText', page: 0, rect: [420, 296, 150, 22], contents: ko() ? '10월 말까지 확인' : 'Check by end of October', fontSize: 12, color: '#d32f2f' });
  const spend = (await core('pdf.search', { id: e.doc.id, query: 'Spending is at 72 percent', matchCase: true, wholeWord: false }))?.[0]?.rects?.[0];
  if (spend) await e.addAnnot({ type: 'circle', page: 0, rect: [spend[0] - 10, spend[1] - 6, spend[2] + 20, spend[3] + 12], color: '#43a047' });
  await e.addAnnot({ type: 'stamp', page: 0, rect: [430, 92, 120, 36], contents: ko() ? '검토함' : 'REVIEWED', color: '#1e88e5' });
  await sleep(500);
}

/** Opens a menu of the menu bar (in the page) and returns it. */
async function openMenu(id) {
  document.querySelector(`#menubar [data-menu="${id}"]`)?.click();
  return until(() => document.querySelector('.menu-layer .popup-menu'), 2000);
}

const FLOW = {
  ko: '주문 접수\n재고가 있나요?\n  예: 포장\n  아니요: 입고 요청\n배송\n완료',
  en: 'Take the order\nIn stock?\n  Yes: Pack\n  No: Order more\nShip\nDone',
};
const ORG = {
  ko: '대표\n  영업부\n    국내 영업\n    해외 영업\n  개발부\n    설계\n    시험\n  관리부',
  en: 'Director\n  Sales\n    Home market\n    Export\n  Development\n    Design\n    Testing\n  Administration',
};
const MIND = {
  ko: '새 제품 출시\n  시장 조사\n    고객 면담\n    경쟁 제품\n  개발\n    시제품\n    시험\n  홍보\n    누리집\n    행사',
  en: 'Product launch\n  Research\n    Interviews\n    Rivals\n  Development\n    Prototype\n    Tests\n  Promotion\n    Website\n    Event',
};
/** An example of the start page in the Markdown editor. */
async function markdownExample(id) {
  dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
  await until(() => !dialog(), 2000);
  await closeOffice();
  await app().newOffice('markdown', { template: id });
  const e = await until(() => app().activeEditor('markdown'));
  await e.preview();
  await sleep(500);
  return e;
}
/** A new diagram, with a quick diagram in it when a kind is given. */
async function drawingOf(kind, outline) {
  const a = app();
  await closeOffice();
  await a.run('newDiagram');
  const e = await until(() => a.activeEditor('diagram'));
  if (kind) {
    const { makeDiagram } = await import('/src/diagram/makers.js');
    a.kinds.diagram.addDrawing(e, makeDiagram(kind, outline, { language: ko() ? 'ko' : 'en' }));
  }
  await sleep(400);
  return e;
}

export const scenes = [
  // ── the start page's new cards
  ['start-office', 'the start page: quick actions and the spreadsheet and presentation templates', async () => {
    const a = app();
    await closeOffice();
    if (!a.state.showStart) await a.showStartPage();
    await sleep(800);
    const card = document.querySelector('[data-card="sheetTemplates"], [data-card-id="sheetTemplates"], #card-sheetTemplates') ?? [...document.querySelectorAll('.start-card, .card')].find((el) => el.querySelector('[data-start^="sheet-template"], [data-sheet-template]'));
    card?.scrollIntoView({ block: 'start' });
    await sleep(900);
    return null;
  }],
  // ── spreadsheet
  ['sheet', 'the spreadsheet editor: a budget template with its chart selected and the Object tab open', async () => {
    const e = await sheetFrom('budget');
    panels(true, true, false); tab('left', 'structure');
    await sleep(300);
    e.setZoom(0.8);
    await sleep(300);
    const chart = (e.sheet.charts ?? [])[0];
    if (chart) e.selectObject({ kind: 'chart', id: chart.id });
    app().refresh?.();
    await sleep(800);
    return null;
  }],
  ['sheet-formula', 'typing a formula: the completion list and the argument tip', async () => {
    const e = await budgetSheet();
    panels(false, false, false);
    await sleep(300);
    e.select(6, 1);
    e.beginEdit('edit', '=SU');
    e.input.setSelectionRange(3, 3);
    e.onInput();
    await sleep(600);
    return gridClip(720, 400);
  }],
  ['sheet-chart', 'the chart dialog', async () => {
    const e = await budgetSheet();
    selectRange(e, 0, 0, 5, 3);
    app().run('sh.chart');
    await until(dialog, 3000);
    await sleep(500);
    return rectOf(dialog(), 1);
  }],
  ['sheet-conditional', 'a data bar rule and the conditional formatting menu', async () => {
    const e = await budgetSheet();
    panels(false, false, false);
    selectRange(e, 1, 1, 5, 3);
    await e.apply('conditional', [{ op: 'conditional', sheet: S(), index: null, rule: { range: { r1: 1, c1: 1, r2: 5, c2: 3 }, type: 'dataBar', colors: ['#638ec6'] } }]);
    await sleep(400);
    const grid = gridClip(720, 400);
    app().commands['sh.conditional'].run({ left: grid.x + 330, top: grid.y + 70 });
    const menu = await until(() => document.querySelector('.menu-layer .popup-menu'), 2000);
    await sleep(300);
    const m = menu?.getBoundingClientRect();
    return m ? { x: grid.x, y: grid.y, width: Math.max(grid.width, m.right - grid.x + 12), height: Math.max(300, m.bottom - grid.y + 12) } : grid;
  }],
  // ── presentation
  ['slide', 'the presentation editor: a template deck, its structure and a selected shape', async () => {
    const e = await deckFrom('quarterlyReport');
    panels(true, true, false);
    tab('left', 'outline'); tab('right', 'format');
    e.go(1);
    await sleep(500);
    selectText(e);
    await sleep(600);
    return null;
  }],
  ['slide-transition', 'the Transition tab of the right panel', async () => {
    const e = app().activeEditor('slide') ?? await deckFrom('quarterlyReport');
    e.select([]);
    panels(true, true, false);
    tab('right', 'transition');
    await sleep(600);
    const panel = document.querySelector('#right-panel');
    const r = panel.getBoundingClientRect();
    return { x: Math.max(0, r.left - 520), y: Math.max(0, r.top - 4), width: r.width + 524, height: Math.min(innerHeight - r.top + 4, 700) };
  }],
  ['slide-show', 'the slide show', async () => {
    const e = app().activeEditor('slide') ?? await deckFrom('quarterlyReport');
    e.go(0);
    app().run('sl.showStart');
    await until(() => document.querySelector('.slideshow .show-slide'), 3000);
    await sleep(1200);
    return null;
  }],
  // ── PDF
  ['pdf', 'the PDF editor with annotations: the structure on the left, the annotation on the right', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const e = await reportOpen();
    await annotate(e);
    panels(true, true, false);
    tab('left', 'structure'); tab('right', 'annot');
    await sleep(800);
    return null;
  }],
  ['pdf-annots', 'the list of annotations in the left panel', async () => {
    panels(true, true, false);
    tab('left', 'annots');
    await sleep(600);
    const panel = document.querySelector('#left-panel');
    const r = panel.getBoundingClientRect();
    return { x: 0, y: Math.max(0, r.top - 4), width: r.right + 560, height: Math.min(innerHeight - r.top + 4, 620) };
  }],
];

/** The tutorial's step pictures. */
export const tutorial = [
  // ── a document
  ['tutorial-doc-1', 'a new document: a heading and a first paragraph', async () => {
    const a = app();
    await closeOffice();
    await a.newDocument();
    await sleep(500);
    panels(false, false, false);
    const v = a.view();
    v.body.innerHTML = ko()
      ? '<h1>봄 소풍 안내</h1><p>올해 봄 소풍은 4월 넷째 주 금요일에 시민 공원으로 갑니다. 아침 9시에 정문 앞에 모여 함께 버스로 이동합니다.</p><p></p>'
      : '<h1>Spring Outing</h1><p>This year the spring outing goes to the city park on the fourth Friday of April. We meet at the main gate at 9 am and travel together by bus.</p><p></p>';
    a.commit?.('tutorial');
    await sleep(500);
    return { x: 0, y: 0, width: innerWidth, height: 520 };
  }],
  ['tutorial-doc-2', 'a bulleted list and a table added', async () => {
    const a = app();
    const v = a.view();
    v.body.innerHTML += ko()
      ? '<h2>준비물</h2><ul><li>도시락과 물</li><li>편한 신발</li><li>모자와 자외선 차단제</li></ul><h2>일정</h2><table class="grid" data-borders="grid" data-style="header"><tbody><tr><th><p>시각</p></th><th><p>할 일</p></th></tr><tr><td><p>9:00</p></td><td><p>정문 앞 모임</p></td></tr><tr><td><p>10:00</p></td><td><p>공원 산책</p></td></tr><tr><td><p>12:00</p></td><td><p>점심</p></td></tr></tbody></table>'
      : '<h2>What to bring</h2><ul><li>Lunch and water</li><li>Comfortable shoes</li><li>A hat and sunscreen</li></ul><h2>Schedule</h2><table class="grid" data-borders="grid" data-style="header"><tbody><tr><th><p>Time</p></th><th><p>What</p></th></tr><tr><td><p>9:00</p></td><td><p>Meet at the main gate</p></td></tr><tr><td><p>10:00</p></td><td><p>Walk in the park</p></td></tr><tr><td><p>12:00</p></td><td><p>Lunch</p></td></tr></tbody></table>';
    a.commit?.('tutorial');
    a.updateSettings({ leftOpen: true, leftTab: 'outline' }, { quiet: true });
    await sleep(600);
    return null;
  }],
  ['tutorial-doc-3', 'the print window, where the document becomes a PDF', async () => {
    app().run('print');
    await until(() => document.querySelector('.print-dialog .pw-sheet'), 4000);
    await sleep(800);
    return rectOf(document.querySelector('.print-dialog'), 1);
  }],
  // ── a spreadsheet
  ['tutorial-sheet-1', 'a new spreadsheet with the budget typed in', async () => {
    closeDialogs();
    const e = await budgetSheet();
    panels(false, false, false);
    e.select(6, 1);
    await sleep(400);
    return gridClip(720, 330);
  }],
  ['tutorial-sheet-2', 'a SUM formula being typed in B7', async () => {
    const e = app().activeEditor('sheet');
    e.select(6, 1);
    e.beginEdit('edit', '=SUM(B2:B6');
    e.input.setSelectionRange(10, 10);
    e.onInput();
    await sleep(500);
    return gridClip(720, 330);
  }],
  ['tutorial-sheet-3', 'the totals filled right and the currency format', async () => {
    const e = app().activeEditor('sheet');
    e.cancelEdit();
    await typeCells(e, [['=SUM(B2:B6)', '=SUM(C2:C6)', '=SUM(D2:D6)']], 6, 1);
    selectRange(e, 1, 1, 6, 3);
    await e.styleSelection('numFmt', { numFmt: ko() ? '#,##0"원"' : '"$"#,##0' });
    selectRange(e, 6, 0, 6, 3);
    await e.styleSelection('bold', { bold: true });
    await e.apply('colWidth', [{ op: 'colWidth', sheet: S(), cols: [1, 2, 3], width: 100 }]);
    await sleep(300);
    e.select(6, 3);
    await sleep(500);
    return gridClip(720, 330);
  }],
  ['tutorial-sheet-4', 'a column chart made from the table', async () => {
    const e = app().activeEditor('sheet');
    selectRange(e, 0, 0, 5, 3);
    app().run('sh.chart');
    await until(dialog, 3000);
    await sleep(300);
    const title = dialog()?.querySelector('[data-ch="title"]');
    if (title) { title.value = ko() ? '1분기 지출' : 'First-quarter spending'; title.dispatchEvent(new Event('input', { bubbles: true })); }
    await sleep(200);
    dialog()?.querySelector('[data-dialog-button="ok"]')?.click();
    await sleep(1200);
    return { x: 0, y: 0, width: innerWidth, height: 620 };
  }],
  // ── a presentation
  ['tutorial-slide-1', 'the presentation templates on the start page', async () => {
    const a = app();
    await closeOffice('slide');
    await a.showStartPage();
    await sleep(600);
    const card = [...document.querySelectorAll('[data-card]')].find((el) => el.dataset.card === 'slideTemplates');
    card?.scrollIntoView({ block: 'start' });
    await sleep(900);
    return card ? rectOf(card, 6) : null;
  }],
  ['tutorial-slide-2', 'the deck made from the template', async () => {
    const e = await deckFrom('lecture');
    panels(true, false, false);
    tab('left', 'slides');
    e.go(0);
    await sleep(800);
    return null;
  }],
  ['tutorial-slide-3', 'the New slide button\'s layout menu', async () => {
    const e = app().activeEditor('slide');
    e.go(1);
    await sleep(300);
    app().run('sl.newSlideMenu');
    const menu = await until(() => document.querySelector('.menu-layer .popup-menu'), 2000);
    await sleep(400);
    const button = document.querySelector('#toolbar [data-command="sl.newSlideMenu"], #toolbar [data-command="sl.newSlide"]');
    return menu ? around([menu, button], 12) : null;
  }],
  ['tutorial-slide-4', 'a transition chosen for the slide', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(200);
    const e = app().activeEditor('slide');
    await e.addSlide('titleContent', 2);
    await sleep(400);
    const lines = ko() ? { title: '오늘 배운 것', body: ['막대 차트는 크기를 비교합니다', '꺾은선 차트는 흐름을 보여 줍니다', '원형 차트는 비율에만 씁니다'] }
      : { title: 'What we learned', body: ['Bar charts compare sizes', 'Line charts show a trend', 'Pie charts are only for shares'] };
    e.change('tutorial', () => {
      for (const el of e.slide.elements) {
        const want = el.placeholder === 'title' ? [lines.title] : el.placeholder === 'body' ? lines.body : null;
        if (!want || !el.text) continue;
        const p0 = el.text.paragraphs?.[0] ?? { runs: [] };
        el.text.paragraphs = want.map((text) => ({ ...p0, runs: [{ ...(p0.runs?.[0] ?? {}), text }] }));
      }
    });
    await sleep(300);
    e.setSlide('transition', { transition: { type: 'push', duration: 0.8 } });
    panels(true, true, false);
    tab('right', 'transition');
    await sleep(700);
    return null;
  }],
  ['tutorial-slide-5', 'the slide show running', async () => {
    const e = app().activeEditor('slide');
    e.go(0);
    app().run('sl.showStart');
    await until(() => document.querySelector('.slideshow .show-slide'), 3000);
    await sleep(1200);
    return null;
  }],
  // ── a PDF
  ['tutorial-pdf-1', 'a PDF opened in the PDF editor', async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(300);
    await reportOpen();
    panels(true, false, false);
    tab('left', 'thumbs');
    await sleep(600);
    return null;
  }],
  ['tutorial-pdf-2', 'a highlight, a sticky note and a text box on the page', async () => {
    const e = app().activeEditor('pdf');
    await markPhrase(e, 'Usage grew by 38 percent');
    await e.addAnnot({ type: 'text', page: 0, rect: [470, 215, 24, 24], contents: ko() ? '이 수치를 그래프로 보여 주세요.' : 'Show this as a chart.', color: '#ffca28' });
    await e.addAnnot({ type: 'freeText', page: 0, rect: [420, 296, 150, 22], contents: ko() ? '10월 말까지 확인' : 'Check by end of October', fontSize: 12, color: '#d32f2f' });
    panels(false, true, false);
    tab('right', 'annot');
    await sleep(700);
    const fb = document.querySelector('#format-bar, .format-bar');
    return { x: 0, y: fb ? Math.max(0, fb.getBoundingClientRect().top - 2) : 0, width: innerWidth, height: 560 };
  }],
  ['tutorial-pdf-3', 'the Tools menu: merge, split and extract', async () => {
    const menu = await openMenu('tools');
    await sleep(300);
    return menu ? around([menu, document.querySelector('#menubar [data-menu="tools"]')], 10) : null;
  }],
  ['tutorial-pdf-4', 'the Split PDF dialog', async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await sleep(200);
    app().run('pdf.split');
    await until(dialog, 3000);
    await sleep(400);
    return rectOf(dialog(), 1);
  }],
  // ── diagram
  ['start-diagram', 'the start page: the diagram examples', async () => {
    const a = app();
    await closeOffice();
    if (!a.state.showStart) await a.showStartPage();
    await sleep(800);
    const card = document.querySelector('[data-card="diagramExamples"], [data-card-id="diagramExamples"]');
    card?.scrollIntoView({ block: 'center' });
    await until(() => card && [...card.querySelectorAll('img')].length > 8 && [...card.querySelectorAll('img')].every((i) => i.complete && i.naturalWidth), 8000);
    await sleep(600);
    return card ? rectOf(card, 6) : null;
  }],
  ['diagram', 'the diagram editor: a flowchart with one shape selected', async () => {
    const e = await drawingOf('flow', ko() ? FLOW.ko : FLOW.en);
    panels(true, true, false);
    tab('left', 'structure');
    e.select(e.page().shapes.filter((x) => x.type !== 'connector').slice(1, 2).map((x) => x.id));
    e.fitPage?.();
    await sleep(700);
    return null;
  }],
  ['diagram-quick', 'a quick diagram: an organization chart from an outline', async () => {
    app().run('dia.make.org');
    const box = await until(dialog, 4000);
    const text = box?.querySelector('[data-m="source"]');
    if (text) { text.value = ko() ? ORG.ko : ORG.en; text.dispatchEvent(new Event('input', { bubbles: true })); }
    await sleep(900);
    return rectOf(dialog(), 1);
  }],
  ['diagram-examples', 'the diagram examples by field', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    app().run('dia.gallery');
    await until(() => dialog()?.querySelectorAll('.dg-example img').length > 5, 5000);
    await until(() => [...dialog().querySelectorAll('.dg-example img')].slice(0, 9).every((i) => i.complete && i.naturalWidth), 8000);
    await sleep(500);
    return rectOf(dialog(), 1);
  }],
  ['diagram-in-document', 'a diagram inside a document, its tools in the right panel', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    const a = app();
    await closeOffice();
    await a.run('newWord');
    await sleep(500);
    a.view().caretToEnd?.();
    const { insertDrawing } = await import('/src/diagram/embed.js');
    const { makeDiagram } = await import('/src/diagram/makers.js');
    await insertDrawing(makeDiagram('mind', ko() ? MIND.ko : MIND.en, { language: ko() ? 'ko' : 'en' }));
    panels(true, true, false);
    document.querySelector('#left-panel [data-nav-tab="insert"]')?.click();
    await sleep(300);
    document.querySelector('#left-panel [data-insert-kind="tools"]')?.click();
    a.updateSettings({ zoom: 0.7 }, { quiet: true });
    await sleep(900);
    document.querySelector('#left-panel [data-insert-group="diagrams"]')?.scrollIntoView({ block: 'center' });
    await sleep(200);
    return null;
  }],
  // ── Markdown
  ['start-markdown', 'the start page: the Markdown examples', async () => {
    const a = app();
    await closeOffice();
    await a.showStartPage();
    await sleep(800);
    const card = document.querySelector('.start-card-markdownExamples');
    card?.scrollIntoView({ block: 'center' });
    await until(() => card && [...card.querySelectorAll('[data-markdown-thumb]')].every((x) => x.childElementCount), 8000);
    await sleep(600);
    return card ? rectOf(card, 6) : null;
  }],
  ['markdown', 'the Markdown editor: the text and its preview', async () => {
    const e = await markdownExample('tour');
    panels(true, true, false);
    e.box.setSelectionRange(2, 2); e.caret();
    await sleep(600);
    return null;
  }],
  ['markdown-table', 'a table: the caret in a cell, its tools in both panels', async () => {
    const e = await markdownExample('tables');
    const n = e.text.indexOf('|', e.text.indexOf(':--') + 40) + 2;
    e.focus(); e.box.setSelectionRange(n, n); e.caret();
    await sleep(600);
    return null;
  }],
  ['markdown-picture', 'a picture picked: its frame, its bar and its values', async () => {
    const e = await markdownExample('pictures');
    panels(true, true, true);
    await sleep(400);
    e.hold(e.page.querySelectorAll('img')[1]);
    e.picked.img.scrollIntoView({ block: 'center' });
    await sleep(600);
    return null;
  }],
  ['markdown-saving', 'how the pictures are saved', async () => {
    const e = app().activeEditor('markdown');
    e.asked = false;
    const { saving } = await import('/src/markdown/mdfiles.js');
    saving(e, { name: 'a.md' }, { format: 'md', as: true });
    await until(dialog, 4000);
    await sleep(500);
    return rectOf(dialog(), 1);
  }],
  // ── LaTeX (`latex`, with the typeset pages, is taken in the desktop app: a browser typesets nothing)
  ['start-latex', 'the start page: the LaTeX examples', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    await closeOffice(); await app().showStartPage(); await sleep(800);
    const card = document.querySelector('.start-card-latexExamples');
    card?.scrollIntoView({ block: 'center' });
    await until(() => card && [...card.querySelectorAll('img')].every((x) => x.complete && x.naturalWidth), 8000);
    await sleep(600);
    return card ? rectOf(card, 6) : null;
  }],
  ['latex-new', 'the window of the LaTeX examples', async () => {
    app().run('newLatexExample'); await until(dialog, 5000); await sleep(1500);
    return rectOf(dialog(), 1);
  }],
  ['latex-table', 'a table written as in a sheet', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click(); await until(() => !dialog(), 2000);
    await app().newOffice('latex'); await until(() => app().activeEditor('latex')); const { desk } = app().kinds.latex; const v = desk.view;
    const ko = app().state.settings.language === 'ko'; v.replace(v.text().replace('\\end{document}', `\\begin{tabular}{lrr}\n  ${ko ? '항목' : 'Item'} & 2025 & 2026 \\\\\n  ${ko ? '매출' : 'Sales'} & 120 & 148 \\\\\n  ${ko ? '비용' : 'Costs'} & 80 & 91 \\\\\n\\end{tabular}\n\\end{document}`)); desk.learn(desk.doc);
    v.cm.dispatch({ selection: { anchor: v.text().indexOf('120') } }); await sleep(400); desk.act('editTable'); await until(dialog, 5000); await sleep(900);
    return rectOf(dialog(), 1);
  }],
  ['latex-formula', 'the formula editor', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click(); await until(() => !dialog(), 2000);
    const { openWindow } = await import('/src/latex/windows.js'); openWindow('formula', { tex: '\\int_{0}^{\\infty} e^{-x^{2}}\\,dx=\\frac{\\sqrt{\\pi}}{2}', kind: 'display', given: false }).catch(() => {}); await until(() => document.querySelector('.formula-dialog')?.__formula, 6000); await sleep(1000);
    return rectOf(document.querySelector('.formula-dialog'), 1);
  }],
  ['insert-file', 'Insert from a File: how a spreadsheet goes into a document', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    const { insertFromFile } = await import('/src/suite/interchange.js');
    app().run('newSheet');
    await until(() => app().activeEditor('sheet'));
    await sleep(500);
    insertFromFile({ file: { name: ko() ? '분기 보고서.pdf' : 'Quarterly report.pdf', data: reportPdf(REPORT) } });
    await until(dialog, 4000);
    await sleep(500);
    return dialog() ? rectOf(dialog(), 1) : null;
  }],
  // ── the tutorial's diagram part
  ['tutorial-diagram-1', 'the flowchart made from four lines of text', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    await drawingOf(null);
    panels(true, false, false);
    tab('left', 'tools');
    app().run('dia.make.flow');
    const box = await until(dialog, 4000);
    const text = box?.querySelector('[data-m="source"]');
    if (text) { text.value = ko() ? FLOW.ko : FLOW.en; text.dispatchEvent(new Event('input', { bubbles: true })); }
    await sleep(900);
    return rectOf(dialog(), 1);
  }],
  ['tutorial-diagram-2', 'the diagram with another design', async () => {
    dialog()?.querySelector('[data-dialog-button="cancel"]')?.click();
    await until(() => !dialog(), 2000);
    await drawingOf('flow', ko() ? FLOW.ko : FLOW.en);
    await sleep(500);
    app().run('dia.design');
    await until(() => document.querySelector('.popup-menu'), 2000);
    await sleep(400);
    return null;
  }],
];

