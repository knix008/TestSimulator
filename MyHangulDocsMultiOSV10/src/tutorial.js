// The tutorial: lessons done in the real editor. A practice document opens in a tab of its own, and a card
// leads through the steps: what to do, where (the place is outlined) and whether it is done, which is seen
// in the document itself. A step can also be done for the reader. Nothing but the practice document is touched.
import { T } from './i18n.js';
import { escapeHtml as esc, keyLabel } from './ui/dom.js';
import { icon } from './icons.js';
import { call } from './engine.js';
import { keyOf } from './commands.js';

const cmd = (id) => `[data-command="${id}"]`;
const menu = (id) => `[data-menu="${id}"]`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** A step: { title, why, do: [lines], target: [selectors], done(c), act(c), open: command }. */
const COURSES = () => [
  { id: 'hwp', icon: 'hwpFile', name: T('첫 문서 만들기', 'A first document'), about: T('제목, 본문, 표, 쪽 번호까지 보고서 한 쪽', 'One page of a report: heading, text, table, page number'), steps: [
    { title: T('화면 둘러보기', 'Around the window'), why: T('위에는 메뉴와 도구, 왼쪽에는 문서 구조와 넣을 것, 오른쪽에는 고른 것의 속성, 아래에는 기록과 통계가 있습니다. 패널마다 접고 펴는 단추가 있습니다.', 'Menus and tools are at the top, the structure of the document and things to insert at the left, the properties of what is selected at the right, history and counts at the bottom. Each panel folds.'), do: [T('**도구** 패널의 접기 단추를 눌렀다가 다시 펴 보세요.', 'Fold the **Tools** panel and open it again.')], target: ['[data-panel-fold="left"]', '[data-panel-open^="left"]'] },
    { title: T('제목 쓰기', 'Write a heading'), why: T('문서를 누르고 바로 입력합니다.', 'Click in the page and type.'), do: [T('문서에 `업무 보고`라고 쓰고 Enter를 누르세요.', 'Type `Status report` and press Enter.')], target: ['.doc:not([hidden]) .page'],
      done: (c) => c.text(0).length >= 2 && c.info().paras >= 2, act: (c) => c.run(['select_all'], ['insert_text', { text: `${T('업무 보고', 'Status report')}\n` }]) },
    { title: T('제목을 크게, 가운데로', 'Large and centred'), why: T('글자를 고른 뒤 서식 줄에서 크기와 정렬을 바꿉니다.', 'Select letters, then change size and alignment in the format bar.'), do: [T('첫 줄을 마우스로 끌어 고르세요.', 'Drag over the first line.'), T('글자 크기를 `20` 이상으로, 정렬을 {cmd:align_center}로 바꾸세요.', 'Make the letters `20` or more and choose {cmd:align_center}.')], target: ['#fb-size', cmd('align_center')],
      done: (c) => { const f = c.at(0); return f.char.size >= 20 && f.para.align === 'center'; }, act: (c) => c.run(['caret', { pos: [0, 0, 0] }], ['select_para'], ['set_char', { size: 22, bold: true }], ['set_para', { align: 'center' }]) },
    { title: T('본문 쓰기', 'Write the text'), why: T('Ctrl+End로 문서 끝에 갑니다.', 'Ctrl+End goes to the end of the document.'), do: [T('다음 줄에 한 문장을 쓰세요.', 'Write a sentence in the next line.')], target: ['.doc:not([hidden]) .page'],
      done: (c) => c.all().slice(1).some((p) => p.length >= 10), act: (c) => c.run(['move', { unit: 'document' }], ['clear_format'], ['insert_text', { text: T('이번 주에는 문서 편집기의 표 기능을 끝냈습니다.\n', 'This week the tables of the editor were finished.\n') }]) },
    { title: T('표 넣기', 'Put a table'), why: T('표 단추 옆 화살표를 누르면 칸 수를 바로 고를 수 있습니다.', 'The arrow beside the table button lets you pick its size.'), do: [T('{cmd:table}를 눌러 3줄 3칸 표를 만드세요.', 'Use {cmd:table} to make a table of 3 rows and 3 columns.')], target: [cmd('table')], open: 'table',
      done: (c) => c.objects('table') > 0, act: (c) => c.run(['move', { unit: 'document' }], ['insert_table', { rows: 3, cols: 3, header: true, data: [[T('항목', 'Item'), T('목표', 'Goal'), T('결과', 'Result')], [T('표', 'Tables'), '10', '12'], [T('수식', 'Equations'), '5', '5']] }]) },
    { title: T('표 고치기', 'Work on the table'), why: T('셀을 오른쪽 단추로 누르면 줄과 칸을 넣고 지우는 명령이 아이콘으로 나옵니다.', 'A right click in a cell shows the commands for rows and columns.'), do: [T('셀에 글을 쓰고, 오른쪽 단추 메뉴에서 줄을 하나 더 넣어 보세요.', 'Write in the cells, then add a row from the right-click menu.')], target: ['.doc:not([hidden]) .page'] },
    { title: T('쪽 번호', 'Page numbers'), why: T('쪽 번호는 모든 쪽에 저절로 매겨집니다.', 'Page numbers appear on every page by themselves.'), do: [T('{cmd:pageNumber}를 누르고 위치를 고르세요.', 'Press {cmd:pageNumber} and choose the place.')], target: [cmd('pageNumber')], open: 'pageNumber',
      done: (c) => c.pageNumber(), act: (c) => c.run(['insert_misc', { what: 'page_number', place: 'bottom_center' }]) },
    { title: T('저장하기', 'Save'), why: T('HWP, HWPX, Word, PDF, Markdown 등으로 저장합니다.', 'Save as HWP, HWPX, Word, PDF, Markdown and more.'), do: [T('{key:save}로 저장합니다. 지금은 넘어가도 됩니다.', '{key:save} saves. You may skip this now.')], target: [cmd('save')] },
    { title: T('인쇄하기', 'Print'), why: T('인쇄 창에서 프린터, 용지, 모아 찍기를 고르고 미리 봅니다. 인쇄를 누르면 다른 창 없이 바로 나갑니다.', 'The print window has the printer, the paper, several pages on a sheet and a preview. Print starts at once.'), do: [T('{cmd:print}를 눌러 미리 보고 창을 닫으세요.', 'Press {cmd:print}, look at the preview and close the window.')], target: [cmd('print')], open: 'print' },
  ] },
  { id: 'look', icon: 'letterShape', name: T('꾸미기와 개체', 'Looks and objects'), about: T('스타일, 도형, 수식, 차트, 글맵시', 'Styles, shapes, equations, charts, text art'), start: (c) => c.run(['insert_text', { text: T('개요\n꾸미기를 연습하는 문서입니다. 이 글에 모양을 입혀 보세요.\n', 'Overview\nThis document is for practising looks. Dress up this text.\n') }]), steps: [
    { title: T('스타일 입히기', 'Use a style'), why: T('제목에 개요 스타일을 쓰면 차례와 문서 구조 탭에 저절로 나옵니다.', 'Headings with an outline style show up in the contents and in the document structure.'), do: [T('첫 줄을 누르고 서식 줄이나 오른쪽 패널의 **스타일** 목록에서 **개요 1**을 고르세요.', 'Click in the first line and choose **개요 1** (outline 1) in the **Style** list of the format bar or the right panel.')], target: ['#right-panel .insp-body', '#fb-style'],
      done: (c) => /개요/.test(c.style(0)), act: (c) => c.run(['caret', { pos: [0, 0, 0] }], ['apply_style', { name: '개요 1' }]) },
    { title: T('형광펜', 'Highlighter'), why: T('낱말을 두 번 누르면 그 낱말이 골라집니다.', 'A double click selects a word.'), do: [T('본문의 낱말 하나를 골라 {cmd:highlight}으로 칠하세요.', 'Select a word and mark it with {cmd:highlight}.')], target: [cmd('highlight')],
      done: (c) => c.marked(), act: (c) => c.run(['find', { text: c.all()[1].split(' ')[0] }], ['highlight', { color: '#fff200' }]) },
    { title: T('도형 그리기', 'Draw a shape'), why: T('왼쪽 **도구** 패널에서 도형을 고르고 문서에서 끌어 크기를 정합니다.', 'Choose a shape in the **Tools** panel and drag in the page to give its size.'), do: [T('도형 하나를 그리세요.', 'Draw a shape.')], target: ['.insert-shapes', '#left-panel'], left: 'insert',
      done: (c) => c.objects('shape', 'line', 'textbox') > 0, act: (c) => c.run(['move', { unit: 'document' }], ['insert_shape', { kind: 'star5', width: 30, height: 30, fill: { color: '#ffc000' } }]) },
    { title: T('수식 쓰기', 'An equation'), why: T('수식 편집기는 한글 수식과 TeX를 모두 압니다.', 'The equation editor knows its own script and TeX.'), do: [T('{cmd:equation}을 열어 준비된 수식 하나를 넣으세요.', 'Open {cmd:equation} and insert one of the ready-made equations.')], target: [cmd('equation')], open: 'equation',
      done: (c) => c.objects('equation') > 0, act: (c) => c.run(['move', { unit: 'document' }], ['insert_equation', { script: 'x = {-b +- sqrt{b^2 -4ac}} over {2a}' }]) },
    { title: T('차트 넣기', 'A chart'), why: T('차트 창에서 숫자를 고치면 그림이 바로 바뀝니다.', 'Change the numbers in the chart window and the picture follows.'), do: [T('{cmd:chart}를 열어 차트를 넣으세요.', 'Open {cmd:chart} and insert a chart.')], target: [cmd('chart')], open: 'chart',
      done: (c) => c.objects('chart') > 0, act: (c) => c.run(['move', { unit: 'document' }], ['insert_chart', { chart: { kind: 'bar', title: T('판매량', 'Sales'), cats: ['1', '2', '3'], series: [[T('올해', 'This year'), [3, 5, 8]]], legend: 'bottom' }, width: 100, height: 55 }]) },
    { title: T('개체 속성', 'Properties of an object'), why: T('개체를 누르면 오른쪽 패널에 크기, 배치, 선, 채우기가 나옵니다.', 'Click an object and its size, placing, line and fill are at the right.'), do: [T('개체를 누른 뒤 모서리 점을 끌어 크기를 바꿔 보세요.', 'Click an object and drag a corner to change its size.')], target: ['.obj-frame', '.doc:not([hidden]) .page'] },
  ] },
  { id: 'convert', icon: 'convertKind', name: T('Markdown과 PDF', 'Markdown and PDF'), about: T('Markdown을 쓰고 HWP와 PDF로 바꾸기', 'Write Markdown and turn it into HWP and PDF'), md: true, steps: [
    { title: T('Markdown 쓰기', 'Write Markdown'), why: T('왼쪽에 쓰면 오른쪽에 바로 보입니다.', 'What you write at the left shows at the right.'), do: [T('`# 제목`과 `- 항목`을 써 보세요.', 'Write `# Heading` and `- item`.')], target: ['.md-editor'], done: (c) => /^# .+/m.test(c.md()) && /^- .+/m.test(c.md()), act: (c) => c.ed().restore(T('# 여행 준비\n\n- 여권\n- 충전기\n\n| 날짜 | 도시 |\n|---|---|\n| 1일 | 부산 |\n', '# Packing\n\n- passport\n- charger\n\n| Day | City |\n|---|---|\n| 1 | Busan |\n')) },
    { title: T('HWP 문서로 바꾸기', 'Turn it into HWP'), why: T('제목, 목록, 표, 수식, 그림이 문서의 것으로 바뀝니다. PDF도 같은 단추로 바꿉니다.', 'Headings, lists, tables, equations and pictures become those of a document. A PDF is turned the same way.'), do: [T('{cmd:toHwp}를 누르세요.', 'Press {cmd:toHwp}.')], target: [cmd('toHwp')], done: (c) => c.app.docs.some((d) => d.kind === 'hwp' && d.id > c.doc.id), act: (c) => c.app.toDocument(), away: true },
    { title: T('여러 파일 한꺼번에', 'Many files at once'), why: T('HWP를 PDF와 Markdown으로, 또는 거꾸로 여러 파일을 한 번에 바꿉니다.', 'Turns many files at once: HWP into PDF or Markdown, or the other way.'), do: [T('{cmd:convertFiles}을 열어 보고 닫으세요.', 'Open {cmd:convertFiles} and close it.')], target: [menu('file')], open: 'convertFiles', away: true },
  ] },
  { id: 'ai', icon: 'aiPanel', name: T('AI에게 시키기', 'Work with AI'), about: T('AI를 연결하고 말로 문서 다루기', 'Connect a model and say what to do'), steps: [
    { title: T('AI 연결하기', 'Connect a model'), why: T('Claude가 기본이고 다른 서비스와 내 컴퓨터의 모델도 고를 수 있습니다. API 키는 이 컴퓨터의 자격 증명 저장소에만 둡니다.', 'Claude is the default; other services and models on this computer work too. The API key stays in this computer’s credential store.'), do: [T('{cmd:aiSettings}에서 서비스를 고르고 키를 넣은 뒤 **연결해 보기**를 누르세요.', 'In {cmd:aiSettings} choose a service, give the key and press **Try the connection**.')], target: [cmd('aiPanel')], open: 'aiSettings' },
    { title: T('도우미 열기', 'Open the assistant'), why: T('오른쪽 패널에서 할 일을 적습니다. 자주 쓰는 일은 단추로도 있습니다.', 'Say what to do in the right panel. Common jobs have buttons.'), do: [T('{cmd:aiPanel}를 누르세요.', 'Press {cmd:aiPanel}.')], target: [cmd('aiPanel')], done: () => Boolean(document.querySelector('.ai-panel')), act: (c) => c.app.panel('right', 'ai') },
    { title: T('일 시키기', 'Ask for something'), why: T('AI는 이 편집기의 명령을 직접 실행합니다. 바꾸기 전에 묻고, 한 일은 모두 되돌릴 수 있습니다.', 'The assistant runs the commands of this editor. It asks before it changes something, and all of it can be undone.'), do: [T('예: `주간 회의록 양식을 표로 만들어 줘`', 'For example: `Make a form for weekly minutes as a table`')], target: ['.ai-write', cmd('aiPanel')] },
  ] },
];

const DONE = 'myhanguldocs.tour.done';
const finished = () => { try { return JSON.parse(localStorage.getItem(DONE)) ?? []; } catch { return []; } };
let tour = null;

export function startTutorial(app) { tour?.close(); tour = new Tour(app); tour.chooser(); return tour; }

class Tour {
  constructor(app) {
    this.app = app; this.courses = COURSES(); this.course = null; this.index = 0; this.place = null; this.busy = false; this.reach = 0;
    this.layer = document.createElement('div');
    this.layer.id = 'tutorial-layer'; this.layer.className = 'active';
    this.layer.innerHTML = '<div class="tour-outline" hidden></div><section class="tour-card" role="dialog" aria-live="polite"></section>';
    document.body.append(this.layer);
    this.card = this.layer.querySelector('.tour-card'); this.outline = this.layer.querySelector('.tour-outline');
    // The caret stays in the document while the card's buttons are pressed.
    this.card.addEventListener('mousedown', (event) => { if (!event.target.closest('select')) event.preventDefault(); });
    this.card.addEventListener('click', (event) => { const b = event.target.closest('[data-tour]'); if (b && !b.disabled) this.press(b.dataset.tour, b.dataset.value); });
    this.card.addEventListener('change', (event) => { if (event.target.matches('[data-tour-step]')) this.show(Number(event.target.value)); });
    this.card.addEventListener('pointerdown', (event) => this.drag(event));
    this.settle = this.settle.bind(this);
    addEventListener('resize', this.settle);
    this.timer = setInterval(() => this.look(), 350);
  }
  close() { clearInterval(this.timer); removeEventListener('resize', this.settle); this.layer.remove(); tour = null; }
  drag(event) {
    if (!event.target.closest('.tour-head') || event.target.closest('button')) return;
    const r = this.card.getBoundingClientRect(); const dx = event.clientX - r.left; const dy = event.clientY - r.top;
    const move = (e) => { this.place = [e.clientX - dx, e.clientY - dy]; this.settle(); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  }
  get step() { return this.course.steps[this.index]; }
  here() { return !this.app.onStart && (this.app.doc === this.doc || Boolean(this.step.away)); }
  /** What the steps ask of the practice document. */
  get c() {
    const { app, doc } = this; const ask = (m, v = {}) => call(m, { ...v, doc: doc.engine });
    const read = () => ask('read', { count: 60 }).paragraphs ?? [];
    return {
      app, doc, ed: () => doc.view.ed, md: () => doc.view.ed.text,
      run: (...list) => { app.show(doc); for (const [method, args] of list) app.run(method, args ?? {}); },
      all: () => read().map((p) => (p.text ?? '').trim()), text: (n) => (read()[n]?.text ?? '').trim(), style: (n) => String(read()[n]?.style ?? ''),
      info: () => ({ paras: ask('stats').paragraphs }), objects: (...kinds) => ask('objects').filter((o) => kinds.includes(o.kind)).length,
      at: (n) => ask('format', { pos: [0, n, 0] }), pageNumber: () => this.has((x) => x === 'insert_misc'), marked: () => this.has((x) => x.includes('highlight') || x === 'highlight'),
    };
  }
  /** Something the document does not list, seen in the names of the steps done. */
  has(test) { return call('history', { doc: this.doc.engine }).undo.some((x) => test(String(x.label ?? x.name ?? x))); }
  done(s = this.step) { try { return this.here() && Boolean(s.done?.(this.c)); } catch { return false; } }

  rich(text) {
    const path = (id) => { for (const [, [name, , make]] of Object.entries(this.app.menus.bar)) { const walk = (l, at) => { for (const x of l) { if (x?.id === id) return `${at} → ${x.label}`; if (x?.items) { const r = walk(x.items, `${at} → ${x.label}`); if (r) return r; } } return ''; }; const r = walk(make(), name); if (r) return r; } return this.app.commands[id]?.label ?? id; };
    return esc(text).replace(/\{cmd:(\w+)\}/g, (m, id) => `<b class="tour-path">${icon(this.app.commands[id].icon)} ${esc(path(id))}</b>`).replace(/\{key:(\w+)\}/g, (m, id) => `<kbd>${esc(keyLabel(keyOf(this.app.commands[id])))}</kbd>`)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  }
  button(act, glyph, label, { cls = 'button', bare = false, off = false, value = '' } = {}) { return `<button type="button" class="${cls}" data-tour="${act}" data-value="${value}" title="${esc(label)}" aria-label="${esc(label)}" ${off ? 'disabled' : ''}>${icon(glyph)}${bare ? '' : `<span>${esc(label)}</span>`}</button>`; }

  chooser() {
    this.course = null; this.place = null; this.outline.hidden = true;
    const over = finished();
    this.card.className = 'tour-card tour-list'; this.card.setAttribute('aria-label', T('튜토리얼', 'Tutorial'));
    this.card.innerHTML = `<header class="tour-head">${icon('tutorial')}<strong class="grow">${T('튜토리얼', 'Tutorial')}</strong>${this.button('close', 'close', T('닫기', 'Close'), { cls: 'icon-button', bare: true })}</header>
      <p class="tour-lead">${T('연습 문서에서 직접 해 보며 익힙니다. 어려우면 "대신 하기"를 누르세요.', 'Learn by doing it in a practice document. “Do it for me” helps when a step is hard.')}</p>
      <div class="tour-courses">${this.courses.map((c) => `<button type="button" class="tour-course" data-tour="start" data-value="${c.id}"><span class="tour-course-icon">${icon(c.icon)}</span><span class="tour-course-text"><b>${esc(c.name)}</b><span>${esc(c.about)}</span></span><span class="tour-count">${over.includes(c.id) ? icon('check') : ''}${T(`${c.steps.length}단계`, `${c.steps.length} steps`)}</span></button>`).join('')}</div>
      <footer class="tour-foot">${this.button('guide', 'userGuide', T('튜토리얼 문서', 'The written tutorial'))}<span class="grow"></span>${this.button('close', 'close', T('닫기', 'Close'))}</footer>`;
    this.settle();
  }
  draw() {
    const { course, index, step: s } = this; const done = this.done(); const here = this.here(); const last = index === course.steps.length - 1;
    this.card.className = `tour-card ${done ? 'is-done' : ''}`; this.shown = `${here}${done}`;
    this.card.innerHTML = `<header class="tour-head">${icon(course.icon)}<strong class="grow">${esc(course.name)}</strong><span class="tour-chapter">${index + 1} / ${course.steps.length}</span>${this.button('list', 'viewPages', T('다른 과정', 'Other lessons'), { cls: 'icon-button', bare: true })}${this.button('close', 'close', T('닫기', 'Close'), { cls: 'icon-button', bare: true })}</header>
      <div class="tour-progress"><i style="width:${((index + 1) / course.steps.length) * 100}%"></i></div>
      <h3>${esc(s.title)}</h3><p>${this.rich(s.why)}</p>
      ${here ? `<ol class="tour-do">${s.do.map((x) => `<li>${this.rich(x)}</li>`).join('')}</ol>` : `<p class="tour-tip">${icon('info')}<span>${T('연습 문서로 돌아가면 이어집니다.', 'It goes on in the practice document.')}</span></p>`}
      ${s.done && here ? `<p class="tour-state">${icon(done ? 'check' : 'clock')}<span>${done ? T('잘했습니다!', 'Well done!') : T('아직 하지 않았습니다', 'Not done yet')}</span></p>` : ''}
      <footer class="tour-foot"><select data-tour-step aria-label="${T('단계', 'Step')}">${course.steps.map((x, i) => `<option value="${i}" ${i === index ? 'selected' : ''}>${i + 1}. ${esc(x.title)}</option>`).join('')}</select><span class="grow"></span>
      ${here ? `${s.act ? this.button('act', 'play', T('대신 하기', 'Do it for me'), { off: done || this.busy }) : ''}${s.open && !s.act ? this.button('open', 'pointer', T('열기', 'Open')) : ''}` : this.button('back', 'undo', T('돌아가기', 'Go back'))}
      ${this.button('prev', 'chevronLeft', T('이전', 'Back'), { bare: true, off: index === 0 })}${last ? this.button('finish', 'check', T('마침', 'Finish'), { cls: 'button primary' }) : this.button('next', 'chevronRight', T('다음', 'Next'), { cls: `button ${done || !s.done ? 'primary' : ''}` })}</footer>`;
    this.settle();
  }
  target() { if (!this.course || !this.here()) return null; for (const q of this.step.target ?? []) for (const el of document.querySelectorAll(q)) { const r = el.getBoundingClientRect(); if (r.width > 1 && r.height > 1) return el; } return null; }
  look() {
    if (!this.course) return;
    if (!this.app.docs.includes(this.doc)) { this.chooser(); return; }
    const el = this.target(); this.outline.hidden = !el;
    if (el) { const r = el.getBoundingClientRect(); const host = el.classList.contains('page') ? el.closest('.page-view').getBoundingClientRect() : r; const [l, t, w, h] = [Math.max(r.left, host.left), Math.max(r.top, host.top), Math.min(r.right, host.right), Math.min(r.bottom, host.bottom)]; Object.assign(this.outline.style, { left: `${l - 5}px`, top: `${t - 5}px`, width: `${w - l + 4}px`, height: `${h - t + 4}px` }); }
    if (this.shown !== `${this.here()}${this.done()}`) this.draw();
  }
  /** Where it was dragged; else the list in the middle, a step in a corner away from its place. */
  settle() {
    const r = this.card.getBoundingClientRect(); const [w, h, gap] = [innerWidth, innerHeight, 18]; let at = this.place;
    if (!at && !this.course) at = [(w - r.width) / 2, (h - r.height) / 2];
    if (!at) {
      const box = this.target()?.getBoundingClientRect(); const corners = [[w - r.width - gap, h - r.height - 44], [gap, h - r.height - 44]];
      const covers = ([x, y]) => (box ? Math.max(0, Math.min(x + r.width, box.right) - Math.max(x, box.left)) * Math.max(0, Math.min(y + r.height, box.bottom) - Math.max(y, box.top)) : 0);
      at = covers(corners[1]) < covers(corners[0]) ? corners[1] : corners[0];
    }
    this.card.style.left = `${Math.max(0, Math.min(at[0], w - r.width))}px`; this.card.style.top = `${Math.max(0, Math.min(at[1], h - r.height))}px`;
  }
  show(index) { this.index = Math.max(0, Math.min(index, this.course.steps.length - 1)); if (this.step.left) this.app.set({ leftOpen: true, leftTab: this.step.left }); this.draw(); this.look(); }
  async start(id) {
    const { app } = this; const course = this.courses.find((c) => c.id === id);
    if (course.md) app.newMarkdown('', `${T('연습', 'Practice')}.md`); else app.newDoc();
    this.course = course; this.doc = app.doc; this.index = 0; this.place = null;
    if (!course.md) this.doc.name = T('연습', 'Practice');
    await wait(app.settings.transition === 'none' ? 50 : app.settings.transitionMs + 100);
    if (course.start) course.start(this.c);
    app.render(); this.show(0);
  }
  /** Does the step; what earlier steps should have left there is made first. */
  async act() { const { course } = this; for (const s of course.steps.slice(0, this.index + 1)) { if (this.course !== course) return; if (s.act && !this.done(s)) { await s.act(this.c); await wait(60); } } }
  async press(what, value) {
    if (this.busy) return;
    this.busy = true;
    try {
      if (what === 'close') { this.close(); return; }
      if (what === 'list') this.chooser(); else if (what === 'guide') this.app.guide('tutorial'); else if (what === 'start') await this.start(value); else if (what === 'prev') this.show(this.index - 1); else if (what === 'next') this.show(this.index + 1);
      else if (what === 'finish') { localStorage.setItem(DONE, JSON.stringify([...new Set([...finished(), this.course.id])])); this.chooser(); } else if (what === 'back') this.app.show(this.doc); else if (what === 'act') await this.act(); else if (what === 'open') this.app.act(this.step.open);
    } catch (error) { this.app.failed(error); } finally { this.busy = false; }
    if (this.course) { this.draw(); this.look(); }
  }
}
