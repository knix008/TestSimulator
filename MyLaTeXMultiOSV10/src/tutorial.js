// The tutorial: lessons done in the real editor. A practice document opens in a tab of its own, and a card
// leads through the steps: what to do, where (the place is outlined) and whether it is done, which is seen
// in the document itself. A step can also be done for the reader. Nothing but the practice document is touched.
import { T } from './i18n.js';
import { escapeHtml as esc, keyLabel } from './ui/dom.js';
import { icon } from './icons.js';
import { keyOf } from './commands.js';

const cmd = (id) => `[data-command="${id}"]`;
const menu = (id) => `[data-menu="${id}"]`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

const START = () => T('\\documentclass[11pt,a4paper]{article}\n\\usepackage[hangul]{kotex}\n\\usepackage{amsmath}\n\n\\begin{document}\n\n연습 문서입니다.\n\n\\end{document}\n', '\\documentclass[11pt,a4paper]{article}\n\\usepackage{amsmath}\n\n\\begin{document}\n\nA page to practise on.\n\n\\end{document}\n');
/** A step: { title, why, do: [lines], target: [selectors], done(c), act(c), open: command, left: tab of the left panel }. */
const COURSES = () => [
  { id: 'first', icon: 'texFile', name: T('첫 문서 만들기', 'A first document'), about: T('제목, 절, 목록을 쓰고 조판해서 PDF로', 'Title, sections and a list, typeset into a PDF'), steps: [
    { title: T('화면 둘러보기', 'Around the window'), why: T('가운데 왼쪽이 원문, 오른쪽이 조판된 쪽입니다. 왼쪽 패널은 문서의 구조와 넣을 것들, 오른쪽 패널은 커서가 있는 것의 속성, 아래는 문제와 기록입니다.', 'In the middle is the text and beside it the pages. The left panel has the outline and things to insert, the right one the properties of what the caret is in, the bottom one problems and the log.'), do: [T('**미리보기** 단추를 눌러 껐다가 다시 켜 보세요.', 'Switch the **preview** off and on again.')], target: [cmd('preview')] },
    { title: T('제목 쓰기', 'Give it a title'), why: T('제목은 문서 앞에 적어 두고 `\\maketitle` 이 그 자리에 찍습니다.', 'The title is told before the text; `\\maketitle` prints it.'), do: [T('{cmd:i_title}을 넣고 제목과 지은이를 고치세요.', 'Insert {cmd:i_title}, then change the title and the author.')], target: ['.doc:not([hidden]) .cm-content'],
      done: (c) => /\\title\{[^}]+\}/.test(c.text()) && /\\maketitle/.test(c.text()), act: (c) => c.set(c.text().replace(/\\begin\{document\}\n/, () => `${T('\\title{첫 보고서}\n\\author{홍길동}\n\\date{\\today}', '\\title{My first report}\n\\author{A. Writer}\n\\date{\\today}')}\n\n\\begin{document}\n\\maketitle\n`)) },
    { title: T('절 나누기', 'Sections'), why: T('절의 번호는 저절로 매겨지고, 왼쪽 **구조** 탭에 나옵니다.', 'Sections are numbered by themselves and show in the **Outline** at the left.'), do: [T('새 줄에 `서론`이라고 쓰고, 도구 모음의 목록에서 **절**을 고르세요.', 'Write `Introduction` in a new line and choose **Section** in the list of the bar.')], target: ['#fb-head'],
      done: (c) => /\\section\{[^}]+\}/.test(c.text()), act: (c) => c.put(T('\\section{서론}\n\n조판은 프로그램이 하고, 쓰는 사람은 내용에 집중합니다.', '\\section{Introduction}\n\nThe program sets the type, and you write.')) },
    { title: T('굵게, 기울여', 'Bold and slanted'), why: T('글자를 고르고 누르면 명령으로 감쌉니다. 한 번 더 누르면 풀립니다.', 'Select words and press the button: they are put into a command. Press again to undo it.'), do: [T('낱말을 두 번 눌러 고르고 {cmd:i_bold}를 누르세요.', 'Double click a word, then press {cmd:i_bold}.')], target: [cmd('i_bold')],
      done: (c) => /\\textbf\{[^}]+\}/.test(c.text()), act: (c) => c.put(T('\\textbf{중요한 말}은 굵게 씁니다.', 'What is \\textbf{important} is bold.')) },
    { title: T('목록 만들기', 'A list'), why: T('목록 안에서 Enter를 누르면 `\\item` 이 이어집니다.', 'Enter inside a list begins the next `\\item`.'), do: [T('{cmd:i_itemize}를 누르고 항목을 두 개 쓰세요.', 'Press {cmd:i_itemize} and write two items.')], target: [cmd('i_itemize')],
      done: (c) => /\\begin\{(itemize|enumerate)\}/.test(c.text()) && (c.text().match(/\\item/g) ?? []).length > 1, act: (c) => c.put(T('\\begin{itemize}\n  \\item 첫째 항목\n  \\item 둘째 항목\n\\end{itemize}', '\\begin{itemize}\n  \\item The first item\n  \\item The second item\n\\end{itemize}')) },
    { title: T('조판하기', 'Typeset it'), why: T('저장할 때마다 저절로 조판합니다. 바로 하려면 {key:build}를 누릅니다.', 'It is typeset whenever you save. {key:build} does it at once.'), do: [T('{cmd:build}를 누르고 미리보기를 보세요. 쪽을 두 번 누르면 그 글의 원문으로 갑니다.', 'Press {cmd:build} and look at the preview. A double click on the page goes to its place in the text.')], target: [cmd('build')], done: (c) => c.built(), act: (c) => c.app.build() },
    { title: T('PDF로 저장하기', 'Save the PDF'), why: T('PostScript(PS), EPS, 그림, ZIP으로도 저장합니다.', 'PostScript (PS), EPS, pictures and a ZIP are there, too.'), do: [T('{cmd:exportPdf}에 있습니다. 지금은 넘어가도 됩니다.', 'It is at {cmd:exportPdf}. You may skip this now.')], target: [menu('file')] },
  ] },
  { id: 'math', icon: 'equation', name: T('수식 쓰기', 'Writing formulas'), about: T('글 안의 수식, 따로 놓는 수식, 기호, 번호와 참조', 'Formulas in the text and by themselves, signs, numbers and references'), steps: [
    { title: T('글 안의 수식', 'A formula in the text'), why: T('`$` 사이에 쓴 것은 수식이 됩니다. 수식 위에 포인터를 두면 모양이 보입니다.', 'What stands between `$` signs is a formula. Rest the pointer on it to see it.'), do: [T('`$a^2 + b^2 = c^2$` 를 써 보세요.', 'Write `$a^2 + b^2 = c^2$`.')], target: ['.doc:not([hidden]) .cm-content'], done: (c) => /\$[^$\n]+\$/.test(c.text()), act: (c) => c.put(T('직각삼각형에서는 $a^2 + b^2 = c^2$ 이다.', 'In a right triangle, $a^2 + b^2 = c^2$.')) },
    { title: T('수식 편집기', 'The formula editor'), why: T('수식을 모양 그대로 씁니다. `x^2`, `a/b`, `sqrt` 처럼 쳐도 되고 단추를 눌러도 됩니다. Tab을 누르면 다음 칸으로 갑니다.', 'Write the formula as it looks: type `x^2`, `a/b` or `sqrt`, or press the buttons. Tab goes to the next place.'), do: [T('{cmd:editFormula}를 열어 수식 하나를 넣으세요.', 'Open {cmd:editFormula} and insert a formula.')], target: [cmd('editFormula')], open: 'editFormula', done: (c) => /\\\[|\\begin\{(equation|align|gather)/.test(c.text()), act: (c) => c.put('\\begin{equation}\n  \\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}\n\\end{equation}') },
    { title: T('기호 찾기', 'Find a sign'), why: T('왼쪽 **기호** 탭에 그리스 문자, 화살표, 연산자가 있습니다. 필요한 패키지는 저절로 들어갑니다.', 'The **Signs** tab at the left has Greek letters, arrows and operators. A package that a sign needs is loaded by itself.'), do: [T('수식 안에 커서를 두고 기호 하나를 누르세요.', 'Put the caret into the formula and press a sign.')], target: ['#left-panel'], left: 'signs' },
    { title: T('번호 붙이고 가리키기', 'Number it and refer to it'), why: T('`\\label` 로 이름을 붙이면 `\\eqref` 가 번호를 찍습니다. 순서가 바뀌어도 맞습니다.', 'Give it a name with `\\label`, and `\\eqref` prints its number, whatever the order becomes.'), do: [T('수식 안에 `\\label{eq:gauss}` 를, 글에는 `식 \\eqref{eq:gauss}` 를 쓰세요.', 'Write `\\label{eq:gauss}` inside the formula and `\\eqref{eq:gauss}` in the text.')], target: ['.doc:not([hidden]) .cm-content'],
      done: (c) => /\\label\{/.test(c.text()) && /\\(eq)?ref\{/.test(c.text()), act: (c) => { const x = c.text(); const l = /\\begin\{equation\}(?!\\label)/.test(x) ? x.replace('\\begin{equation}', () => '\\begin{equation}\\label{eq:gauss}') : x.replace(/\n\\end\{document\}/, () => '\n\\begin{equation}\\label{eq:gauss}\n  e^{i\\pi} + 1 = 0\n\\end{equation}\n\n\\end{document}'); c.set(l.replace(/\n\\end\{document\}/, () => T('\n식 \\eqref{eq:gauss}에서 보듯이 번호는 저절로 붙는다.\n\n\\end{document}', '\nEquation \\eqref{eq:gauss} has its number by itself.\n\n\\end{document}'))); } },
  ] },
  { id: 'floats', icon: 'table', name: T('표와 그림', 'Tables and pictures'), about: T('표 창, 제목 붙이기, 오른쪽 패널에서 고치기', 'The table window, captions, and changing them in the right panel'), steps: [
    { title: T('표 만들기', 'Make a table'), why: T('셀에 쓰면 LaTeX 표로 바꿔 줍니다. 엑셀에서 복사한 표도 붙입니다.', 'Write into cells and it becomes a LaTeX table. Cells copied from a sheet can be pasted.'), do: [T('{cmd:i_table}를 열어 표를 채우고 넣으세요.', 'Open {cmd:i_table}, fill in the cells and insert it.')], target: [cmd('i_table')], open: 'i_table', done: (c) => /\\begin\{tabular/.test(c.text()), act: (c) => { c.put(T('\\begin{table}[htbp]\n  \\centering\n  \\caption{분기별 판매}\n  \\label{tab:sales}\n  \\begin{tabular}{lrr}\n    \\toprule\n    분기 & 목표 & 결과 \\\\\n    \\midrule\n    1분기 & 100 & 120 \\\\\n    2분기 & 110 & 105 \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}', '\\begin{table}[htbp]\n  \\centering\n  \\caption{Sales by quarter}\n  \\label{tab:sales}\n  \\begin{tabular}{lrr}\n    \\toprule\n    Quarter & Goal & Result \\\\\n    \\midrule\n    Q1 & 100 & 120 \\\\\n    Q2 & 110 & 105 \\\\\n    \\bottomrule\n  \\end{tabular}\n\\end{table}')); return c.app.need('booktabs'); } },
    { title: T('속성에서 고치기', 'Change it at the right'), why: T('커서를 표 안에 두면 오른쪽 **속성** 패널에 제목, 이름표, 자리, 칸 맞춤이 나옵니다.', 'With the caret in the table the **Properties** at the right show its caption, label, place and columns.'), do: [T('표 안을 누르고 제목을 바꿔 보세요.', 'Click in the table and change its caption.')], target: ['#right-panel'], right: 'item' },
    { title: T('줄 넣고 빼기', 'Rows and columns'), why: T('표 메뉴와 오른쪽 단추 메뉴에 줄·칸 명령이 있습니다.', 'The Table menu and the right-click menu have the commands for rows and columns.'), do: [T('표 안에서 {cmd:rowAdd}를 해 보세요.', 'Try {cmd:rowAdd} inside the table.')], target: [menu('table')] },
    { title: T('그림 넣기', 'Pictures'), why: T('PNG, JPG, PDF, EPS 그림을 씁니다. 파일을 글 위로 끌어다 놓아도 됩니다.', 'PNG, JPG, PDF and EPS all work. You can also drag a file onto the text.'), do: [T('{cmd:i_picture}를 누르고 파일을 고르세요. 지금은 넘어가도 됩니다.', 'Press {cmd:i_picture} and choose a file. You may skip this now.')], target: [cmd('i_picture')] },
  ] },
  { id: 'more', icon: 'embedObject', name: T('패키지와 AI', 'Packages and AI'), about: T('패키지 자동 설치와 관리, AI에게 시키기', 'Packages by themselves and by hand, and working with AI'), steps: [
    { title: T('패키지는 저절로', 'Packages by themselves'), why: T('문서에 없는 패키지를 쓰면 조판할 때 받아서 설치합니다.', 'A package that is not there is fetched and installed while typesetting.'), do: [T('설치된 패키지는 {cmd:packages}에서 봅니다.', '{cmd:packages} shows what is installed.')], target: [cmd('packages'), menu('build')], open: 'packages' },
    { title: T('문헌 넣기', 'Sources'), why: T('문헌은 `.bib` 파일에 모으고 `\\cite` 로 씁니다. DOI나 BibTeX를 붙여 넣어도 됩니다.', 'Sources are kept in a `.bib` file and named with `\\cite`. A copied BibTeX entry can be pasted.'), do: [T('{cmd:addSource}를 열어 보고 닫으세요.', 'Open {cmd:addSource}, look around and close it.')], target: [cmd('addSource'), '#right-panel'], open: 'addSource' },
    { title: T('AI 연결하기', 'Connect a model'), why: T('Claude가 기본이고 다른 서비스와 내 컴퓨터의 모델도 고를 수 있습니다.', 'Claude is the default; other services and models on this computer work too.'), do: [T('{cmd:aiSettings}에서 서비스를 고르고 키를 넣은 뒤 **연결해 보기**를 누르세요.', 'In {cmd:aiSettings} choose a service, give the key and press **Try the connection**.')], target: [cmd('aiPanel')], open: 'aiSettings' },
    { title: T('일 시키기', 'Ask for something'), why: T('AI는 글을 고치고 조판해 본 뒤 오류까지 고칩니다. 바꾸기 전에 묻고, 고친 것은 되돌릴 수 있습니다.', 'The assistant changes the text, typesets it and mends the errors. It asks before it changes something, and its changes can be undone.'), do: [T('예: `이 표를 막대그래프로도 보여 줘`', 'For example: `Show this table as a bar chart, too`')], target: ['.ai-write', cmd('aiPanel')], right: 'ai' },
  ] },
];

const DONE = 'mylatex.tour.done';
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
    const { app, doc } = this; const v = doc.view;
    return { app, doc, text: () => v.text(), set: (words) => { app.show(doc); v.replace(words); app.learn(doc); }, put: (words) => { const t = v.text(); const at = t.lastIndexOf('\\end{document}'); app.show(doc); v.edits([{ from: at, to: at, insert: `${words}\n\n` }], at + words.length); app.learn(doc); }, built: () => (doc.project.report?.time ?? 0) > this.since && doc.project.report.ok };
  }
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
    if (el) { const r = el.getBoundingClientRect(); const host = el.classList.contains('cm-content') ? el.closest('.doc').getBoundingClientRect() : r; const [l, t, w, h] = [Math.max(r.left, host.left), Math.max(r.top, host.top), Math.min(r.right, host.right), Math.min(r.bottom, host.bottom)]; Object.assign(this.outline.style, { left: `${l - 5}px`, top: `${t - 5}px`, width: `${w - l + 4}px`, height: `${h - t + 4}px` }); }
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
  show(index) { this.index = Math.max(0, Math.min(index, this.course.steps.length - 1)); this.since = Date.now(); if (this.step.left) this.app.panel('left', this.step.left); if (this.step.right) this.app.panel('right', this.step.right); this.draw(); this.look(); }
  async start(id) {
    const { app } = this; const course = this.courses.find((c) => c.id === id);
    const doc = await app.practice(T('연습', 'Practice'), START()); if (!doc) return;
    this.course = course; this.doc = doc; this.index = 0; this.place = null;
    await wait(app.settings.transition === 'none' ? 50 : app.settings.transitionMs + 100);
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
