// The dialogs about a document: each asks with the values that hold at the selection and sends only what
// was changed, so that a selection of many looks keeps the rest of them.
import { formDialog, confirmDialog, alertDialog } from './ui/dialog.js';
import { T, said } from './i18n.js';
import * as L from './lists.js';

const num = (v) => (Array.isArray(v) ? v[0] : v) ?? '';
const tab = (id, label, icon) => ({ type: 'tab', id, label, icon });
const head = (label, icon) => ({ type: 'head', label, icon });
const n = (id, label, icon, value, more = {}) => ({ id, label, icon, type: 'number', value: typeof value === 'number' ? Math.round(value * 100) / 100 : num(value), ...more });
const pick = (id, label, icon, value, options) => ({ id, label, icon, type: 'select', value, options: options.map((o) => o.slice(0, 2)) });
const on = (id, label, icon, value) => ({ id, label, icon, type: 'checkbox', value: Boolean(value) });
const text = (id, label, icon, value = '', more = {}) => ({ id, label, icon, type: 'text', value: value ?? '', ...more });
const color = (id, label, icon, value) => ({ id, label, icon, type: 'color', value: value ?? '' });
const info = (id, label, icon, value) => ({ id, label, icon, type: 'info', value });

/** Asks; → { every value, changed: only the ones that are not as before } or null. */
async function ask(title, icon, fields, more = {}) {
  const v = await formDialog({ title, icon, fields, labelWidth: 170, ...more });
  if (!v) return null;
  const changed = {};
  for (const f of fields) if (f.id in v && String(v[f.id]) !== String(f.type === 'number' && f.value !== '' ? Number(f.value) : f.value)) changed[f.id] = v[f.id];
  return { v, changed, any: Object.keys(changed).length > 0 };
}
/** 'a.b' keys as objects in objects. */
function deep(flat) {
  const out = {};
  for (const [k, v] of Object.entries(flat)) { const p = k.split('.'); let o = out; while (p.length > 1) o = o[p.shift()] ??= {}; o[p[0]] = v; }
  return out;
}
const orNone = (v) => (v === '' ? null : v);

export function makeDialogs(app) {
  const run = (method, args, options) => app.run(method, args, options);
  const st = () => app.view.state;
  const fonts = () => app.fonts();
  const fontOptions = (value) => { const list = fonts(); return (list.includes(value) ? list : [value, ...list]).map((f) => [f, f]); };

  // ───────────────────────── letters and paragraphs
  function charFields(c) {
    return [
      tab('basic', T('기본', 'Basic'), 'font'),
      pick('font', T('글꼴', 'Font'), 'font', c.font, fontOptions(c.font)), n('size', T('크기 (pt)', 'Size (pt)'), 'fontUp', c.size, { min: 1, max: 4096, step: 0.5 }),
      n('ratio', T('장평 (%)', 'Width (%)'), 'lettersWider', c.ratio, { min: 50, max: 200 }), n('spacing', T('자간 (%)', 'Spacing (%)'), 'letterSpacing', c.spacing, { min: -50, max: 50 }),
      n('rel_size', T('상대 크기 (%)', 'Relative size (%)'), 'fontSizePick', c.rel_size, { min: 10, max: 250 }), n('offset', T('글자 위치 (%)', 'Raised or lowered (%)'), 'superscript', c.offset, { min: -100, max: 100 }),
      color('color', T('글자 색', 'Colour'), 'textColor', c.color), color('shade', T('음영 색', 'Shading'), 'highlight', c.shade),
      tab('attr', T('속성', 'Attributes'), 'bold'),
      on('bold', T('진하게', 'Bold'), 'bold', c.bold), on('italic', T('기울임', 'Italic'), 'italic', c.italic), on('super', T('위 첨자', 'Superscript'), 'superscript', c.super), on('sub', T('아래 첨자', 'Subscript'), 'subscript', c.sub),
      on('outline', T('외곽선', 'Outline'), 'artOutline', c.outline), on('emboss', T('양각', 'Embossed'), 'letterStyle', c.emboss), on('engrave', T('음각', 'Engraved'), 'letterShape', c.engrave), on('kerning', T('커닝', 'Kerning'), 'lettersNarrower', c.kerning),
      on('font_space', T('글꼴에 어울리는 빈칸', 'Spaces of the font'), 'paragraphMark', c.font_space), pick('emphasis', T('강조점', 'Emphasis mark'), 'emoji', c.emphasis, L.emphases()),
      tab('lines', T('밑줄·그림자', 'Lines'), 'underline'),
      pick('underline', T('밑줄', 'Underline'), 'underline', c.underline, [['none', T('없음', 'None')], ['bottom', T('글자 아래', 'Below')], ['top', T('글자 위', 'Above')]]), pick('underline_kind', T('밑줄 모양', 'Kind of line'), 'linePattern', c.underline_kind, L.lines().slice(1)), color('underline_color', T('밑줄 색', 'Colour of the line'), 'lineColor', c.underline_color),
      on('strike', T('취소선', 'Struck through'), 'strike', c.strike), pick('strike_kind', T('취소선 모양', 'Kind of strike'), 'lineStyle', c.strike_kind, L.lines().slice(1)), color('strike_color', T('취소선 색', 'Colour of the strike'), 'eyedropper', c.strike_color),
      pick('shadow', T('그림자', 'Shadow'), 'shadow', c.shadow, [[0, T('없음', 'None')], [1, T('비연속', 'Apart')], [2, T('연속', 'Joined')]]), color('shadow_color', T('그림자 색', 'Colour of the shadow'), 'fillColor', c.shadow_color),
      n('shadow_x', T('그림자 X (%)', 'Shadow across (%)'), 'sizeWidth', c.shadow_x, { min: -48, max: 48 }), n('shadow_y', T('그림자 Y (%)', 'Shadow down (%)'), 'sizeHeight', c.shadow_y, { min: -48, max: 48 }),
      tab('langs', T('언어별 글꼴', 'Fonts by script'), 'globe'),
      ...L.languages().map(([id, name]) => pick(`fonts.${id}`, name, 'font', c.fonts?.[id] ?? c.font, fontOptions(c.fonts?.[id] ?? c.font))),
      tab('border', T('테두리', 'Border'), 'cellBorders'), ...borderFields('border', c.border),
    ];
  }
  function borderFields(p, b, { sides = true, diagonal = false } = {}) {
    const line = (k) => b?.[k] ?? { kind: 'none', width: 0.12, color: '#000000' };
    const same = ['right', 'top', 'bottom'].every((k) => JSON.stringify(line(k)) === JSON.stringify(line('left')));
    const all = same ? line('left') : { kind: '', width: line('left').width, color: line('left').color };
    const g = b?.fill?.gradient;
    return [
      pick(`${p}.all.kind`, T('모든 선 종류', 'All sides: line'), 'linePattern', all.kind, [...(all.kind ? [] : [['', T('(여러 가지)', '(several)')]]), ...L.lines()]), pick(`${p}.all.width`, T('굵기', 'Width'), 'lineWeight', all.width, L.widths()), color(`${p}.all.color`, T('선 색', 'Line colour'), 'lineColor', all.color),
      ...(sides ? [['left', T('왼쪽 선', 'Left'), 'shBorderLeft'], ['right', T('오른쪽 선', 'Right'), 'shBorderRight'], ['top', T('위쪽 선', 'Top'), 'shBorderTop'], ['bottom', T('아래쪽 선', 'Bottom'), 'shBorderBottom']].map(([k, name, glyph]) => pick(`${p}.${k}.kind`, name, glyph, line(k).kind, L.lines())) : []),
      ...(diagonal ? [pick(`${p}.slash`, T('대각선 /', 'Diagonal /'), 'shBorderDiagUp', b?.slash ? 2 : 0, [[0, T('없음', 'None')], [2, T('있음', 'Yes')]]), pick(`${p}.backslash`, T('대각선 \\', 'Diagonal \\'), 'shBorderDiagDown', b?.backslash ? 2 : 0, [[0, T('없음', 'None')], [2, T('있음', 'Yes')]])] : []),
      color(`${p}.fill.color`, T('배경 색', 'Background'), 'fillColor', b?.fill?.color), pick(`${p}.fill.pattern`, T('무늬', 'Pattern'), 'cellPattern', b?.fill?.pattern ?? -1, L.patterns()),
      ...(diagonal ? [pick(`${p}.fill.gradient.kind`, T('그러데이션', 'Gradient'), 'palette', g?.kind ?? '', L.gradients()), color(`${p}.fill.gradient.from`, T('시작 색', 'From'), 'eyedropper', g?.colors?.[0]), color(`${p}.fill.gradient.to`, T('끝 색', 'To'), 'textColor', g?.colors?.at(-1)), n(`${p}.fill.gradient.angle`, T('기울임 (도)', 'Angle'), 'rotateRight', g?.angle ?? 0, { min: 0, max: 360 })] : []),
    ];
  }
  /** What the fields of a border say, for the engine. */
  function borderOf(o, all) {
    if (!o) return undefined;
    const b = { ...o };
    if (b.all) { if (b.all.kind === '') delete b.all.kind; if (!Object.keys(b.all).length) delete b.all; else if (b.all.width) b.all.width = Number(b.all.width); if (b.all && !b.all.kind && all?.['all.kind']) b.all.kind = all['all.kind']; }
    for (const k of ['slash', 'backslash']) if (k in b) b[k] = Number(b[k]);
    if (b.fill) b.fill = fillOf(b.fill, all);
    return b;
  }
  function fillOf(f, all = {}) {
    const o = { ...f };
    if ('color' in o) o.color = orNone(o.color);
    if ('pattern' in o) o.pattern = Number(o.pattern);
    if (o.gradient) {
      const kind = o.gradient.kind ?? all['fill.gradient.kind'];
      if (!kind) o.gradient = null;
      else o.gradient = { kind, angle: Number(o.gradient.angle ?? all['fill.gradient.angle'] ?? 0), colors: [o.gradient.from || all['fill.gradient.from'] || '#ffffff', o.gradient.to || all['fill.gradient.to'] || '#2b579a'] };
      if (o.gradient) delete o.color;
    }
    return o;
  }
  const under = (values, prefix) => Object.fromEntries(Object.entries(values).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));

  const charArgs = (r) => {
    const o = deep(r.changed);
    for (const k of ['shade', 'color', 'underline_color', 'strike_color', 'shadow_color']) if (k in o) o[k] = orNone(o[k]);
    for (const k of ['emphasis', 'shadow']) if (k in o) o[k] = Number(o[k]);
    if (o.font) { const f = o.fonts; delete o.fonts; if (f) o.fonts = f; }
    if (o.border) o.border = borderOf(o.border, under(r.v, 'border.'));
    return o;
  };
  async function charShape(first = '') {
    const r = await ask(T('글자 모양', 'Letters'), 'letterShape', charFields(st().format.char), { width: 560, tab: first });
    if (r?.any) run('set_char', charArgs(r));
  }

  const tabText = (tabs) => (tabs ?? []).map((x) => `${x.at}${{ left: '', right: 'R', center: 'C', decimal: 'D' }[x.kind]}${x.leader && x.leader !== 'none' ? ` ${x.leader}` : ''}`).join('\n');
  const tabsOf = (s) => s.split(/\n|;/).map((x) => /^\s*([\d.]+)\s*([RCD]?)\s*(\w*)\s*$/i.exec(x)).filter(Boolean).map((m) => ({ at: Number(m[1]), kind: { R: 'right', C: 'center', D: 'decimal' }[m[2].toUpperCase()] ?? 'left', leader: m[3] || 'none' }));
  function paraFields(p) {
    return [
      tab('basic', T('기본', 'Basic'), 'paraShape'),
      pick('align', T('정렬 방식', 'Alignment'), 'alignJustify', p.align, L.aligns()), n('left', T('왼쪽 여백 (pt)', 'Left margin (pt)'), 'indentMore', p.left, { step: 1 }), n('right', T('오른쪽 여백 (pt)', 'Right margin (pt)'), 'indentLess', p.right, { step: 1 }), n('indent', T('첫 줄 들여쓰기 (pt, 음수: 내어쓰기)', 'First line (pt, negative hangs)'), 'paragraphMark', p.indent, { step: 1 }),
      n('line_spacing', T('줄 간격', 'Line spacing'), 'lineSpacing', p.line_spacing, { min: 0, step: 5 }), pick('line_spacing_kind', T('줄 간격 종류', 'Kind of spacing'), 'paraSpacing', p.line_spacing_kind, L.spacings()), n('before', T('문단 위 (pt)', 'Before (pt)'), 'rowAbove', p.before, { min: 0 }), n('after', T('문단 아래 (pt)', 'After (pt)'), 'rowBelow', p.after, { min: 0 }),
      tab('more', T('확장', 'More'), 'listNumber'),
      pick('head', T('문단 종류', 'Kind of paragraph'), 'listShape', p.head, [['none', T('보통', 'Plain')], ['outline', T('개요', 'Outline')], ['number', T('번호', 'Numbered')], ['bullet', T('글머리표', 'Bullet')]]), pick('level', T('수준', 'Level'), 'outlineLevels', p.level, [0, 1, 2, 3, 4, 5, 6].map((i) => [i, T(`${i + 1} 수준`, `Level ${i + 1}`)])),
      on('widow', T('외톨이줄 보호', 'No single lines'), 'keepLines', p.widow), on('keep_next', T('다음 문단과 함께', 'Keep with the next'), 'keepNext', p.keep_next), on('keep_lines', T('문단 보호', 'Keep lines together'), 'lock', p.keep_lines), on('page_before', T('문단 앞에서 항상 쪽 나눔', 'New page before'), 'pageBreak', p.page_before),
      pick('hangul_break', T('한글 줄 나눔', 'Break Hangul at'), 'textTool', p.hangul_break, [['word', T('어절', 'Words')], ['letter', T('글자', 'Letters')]]), pick('latin_break', T('영어 줄 나눔', 'Break Latin at'), 'hyphenate', p.latin_break, [['word', T('단어', 'Words')], ['hyphen', T('하이픈', 'Hyphens')], ['letter', T('글자', 'Letters')]]),
      n('squeeze', T('최소 공백 줄임 (%)', 'Spaces may shrink (%)'), 'lettersNarrower', p.squeeze, { min: 0, max: 75 }), pick('valign', T('세로 정렬', 'Letters in the line'), 'valignMiddle', p.valign, [['baseline', T('글꼴 기준', 'Baseline')], ['top', T('위', 'Top')], ['center', T('가운데', 'Center')], ['bottom', T('아래', 'Bottom')]]),
      on('grid', T('편집 용지의 줄 격자 사용', 'Use the line grid'), 'grid', p.grid), on('one_line', T('한 줄로 입력', 'On one line'), 'minus', p.one_line), on('auto_latin', T('한글과 영어 간격 자동 조절', 'Space between Hangul and Latin'), 'letterSpacing', p.auto_latin), on('auto_digit', T('한글과 숫자 간격 자동 조절', 'Space between Hangul and digits'), 'percent', p.auto_digit),
      tab('tabs', T('탭', 'Tabs'), 'tabStops'),
      { id: 'tabs', label: T('탭 위치 (pt)', 'Stops (pt)'), icon: 'tabStops', type: 'textarea', rows: 7, value: tabText(p.tabs), placeholder: T('한 줄에 하나: 80 / 200R dot (R 오른쪽, C 가운데, D 소수점, 채움선)', 'One a line: 80 / 200R dot (R right, C center, D decimal, leader)') },
      pick('auto_tab', T('자동 탭', 'Automatic stop'), 'indentMore', p.auto_tab, [[0, T('없음', 'None')], [1, T('내어쓰기용 자동 탭', 'At the hanging indent')], [2, T('문단 오른쪽 끝', 'At the right end')], [3, T('둘 다', 'Both')]]),
      tab('border', T('테두리/배경', 'Border'), 'cellBorders'), ...borderFields('border', p.border),
      ...[0, 1, 2, 3].map((i) => n(`pad.${i}`, [T('왼쪽 간격 (pt)', 'Gap left (pt)'), T('오른쪽 간격 (pt)', 'Gap right (pt)'), T('위쪽 간격 (pt)', 'Gap above (pt)'), T('아래쪽 간격 (pt)', 'Gap below (pt)')][i], ['colLeft', 'colRight', 'rowAbove', 'rowBelow'][i], p.pad?.[i] ?? 0, { min: 0 })),
      on('border_join', T('문단 테두리 연결', 'One border for neighbours'), 'mergeCells', p.border_join),
    ];
  }
  const paraArgs = (r) => {
    const o = deep(r.changed);
    if ('tabs' in o) o.tabs = tabsOf(o.tabs);
    for (const k of ['level', 'auto_tab']) if (k in o) o[k] = Number(o[k]);
    if ('line_spacing_kind' in o) o.line_spacing = r.v.line_spacing;
    if (o.pad) o.pad = [0, 1, 2, 3].map((i) => r.v[`pad.${i}`]);
    if (o.border) o.border = borderOf(o.border, under(r.v, 'border.'));
    return o;
  };
  async function paraShape(first = '') {
    const r = await ask(T('문단 모양', 'Paragraphs'), 'paraShape', paraFields(st().format.para), { width: 600, tab: first, labelWidth: 220 });
    if (r?.any) run('set_para', paraArgs(r));
  }

  // ───────────────────────── styles
  async function editStyle(id = null) {
    const list = app.view.call('styles');
    const s = id === null ? null : list[id];
    const f = st().format;
    const fields = [
      tab('name', T('이름', 'Name'), 'styles'),
      text('name', T('스타일 이름', 'Name'), 'styles', s?.name ?? '', { autofocus: true }), text('name_en', T('영문 이름', 'Name in English'), 'globe', s?.name_en ?? ''),
      ...(s ? [] : [pick('kind', T('종류', 'Kind'), 'paraShape', 'para', [['para', T('문단', 'Paragraph')], ['char', T('글자', 'Letters')]])]),
      pick('next', T('다음 문단 스타일', 'Style of the next paragraph'), 'stepForward', s?.next ?? 0, list.filter((x) => x.kind === 'para').map((x) => [x.id, x.label ?? x.name])),
      ...charFields(s?.char ?? f.char).slice(0, 9).map((x) => (x.type === 'tab' ? { ...x, id: 'char', label: T('글자', 'Letters') } : { ...x, id: `char.${x.id}` })),
      on('char.bold', T('진하게', 'Bold'), 'bold', (s?.char ?? f.char).bold), on('char.italic', T('기울임', 'Italic'), 'italic', (s?.char ?? f.char).italic),
      ...paraFields(s?.para ?? f.para).slice(0, 9).map((x) => (x.type === 'tab' ? { ...x, id: 'para', label: T('문단', 'Paragraph') } : { ...x, id: `para.${x.id}` })),
    ];
    const r = await ask(s ? T('스타일 편집', 'Edit style') : T('새 스타일', 'New style'), 'styles', fields, { width: 560, labelWidth: 220 });
    if (!r) return;
    const c = deep(r.changed);
    if (c.char) for (const k of ['color', 'shade']) if (k in c.char) c.char[k] = orNone(c.char[k]);
    if (c.para && 'line_spacing_kind' in c.para) c.para.line_spacing = r.v['para.line_spacing'];
    if ('next' in c) c.next = Number(c.next);
    run('set_style', s ? { id, ...c } : { name: r.v.name, name_en: r.v.name_en, kind: r.v.kind, next: Number(r.v.next), from_selection: true, char: c.char ?? {}, para: c.para ?? {} });
  }

  // ───────────────────────── the page
  async function pageSetup(first = '') {
    const p = app.view.call('page_info');
    const c = p.columns ?? {};
    const note = (k, name, icon) => { const q = p[k] ?? {}; return [head(name, icon), pick(`${k}.format`, T('번호 모양', 'Numbers'), 'listNumber', q.format ?? 0, L.numbers()), text(`${k}.before`, T('앞 장식 문자', 'Before the number'), 'colLeft', q.before), text(`${k}.after`, T('뒤 장식 문자', 'After the number'), 'colRight', q.after),
      pick(`${k}.numbering`, T('번호 매기기', 'Numbering'), 'refresh', q.numbering ?? 0, [[0, T('앞 구역에 이어서', 'Go on')], [1, T('현재 구역부터 새로', 'Anew in this section')], ...(k === 'footnote' ? [[2, T('쪽마다 새로', 'Anew on every page')]] : [])]), n(`${k}.start`, T('시작 번호', 'First number'), 'goTo', q.start ?? 1, { min: 1 }),
      pick(`${k}.line.kind`, T('구분선', 'Line above'), 'hrule', q.line?.kind ?? 'solid', L.lines()), n(`${k}.line_length`, T('길이 (mm, -1: 단 전체)', 'Length (mm, -1: whole)'), 'sizeWidth', (q.line_length > 1000 ? -1 : q.line_length ?? 50)), n(`${k}.gap_above`, T('구분선 위 (mm)', 'Above the line (mm)'), 'rowAbove', q.gap_above, { min: 0 }), n(`${k}.gap_below`, T('구분선 아래 (mm)', 'Below the line (mm)'), 'rowBelow', q.gap_below, { min: 0 }), n(`${k}.gap_between`, T('주석 사이 (mm)', 'Between notes (mm)'), 'lineSpacing', q.gap_between, { min: 0 })]; };
    const own = p.paper && L.papers().some(([k]) => k === p.paper);
    const fields = [
      tab('paper', T('용지', 'Paper'), 'paperSize'),
      pick('paper', T('용지 종류', 'Paper'), 'paperSize', own ? p.paper : '', [...L.papers(), ['', T('사용자 정의', 'Own size')]]), pick('landscape', T('용지 방향', 'Orientation'), 'orientation', String(Boolean(p.landscape)), [['false', T('세로', 'Portrait')], ['true', T('가로', 'Landscape')]]), n('width', T('폭 (mm)', 'Width (mm)'), 'sizeWidth', p.width, { min: 20, max: 2000 }), n('height', T('길이 (mm)', 'Height (mm)'), 'sizeHeight', p.height, { min: 20, max: 2000 }),
      ...[['top', T('위쪽', 'Top'), 'valignTop'], ['bottom', T('아래쪽', 'Bottom'), 'valignBottom'], ['left', T('왼쪽', 'Left'), 'alignLeft'], ['right', T('오른쪽', 'Right'), 'alignRight'], ['header', T('머리말', 'Header'), 'header'], ['footer', T('꼬리말', 'Footer'), 'footer']].map(([k, name, glyph]) => n(k, `${name} (mm)`, glyph, p[k], { min: 0, max: 500 })),
      pick('binding', T('제본', 'Binding'), 'bookFile', p.binding ?? 0, [[0, T('한쪽', 'One side')], [1, T('맞쪽', 'Facing pages')], [2, T('위로', 'At the top')]]), n('gutter', `${T('제본 여백', 'Gutter')} (mm)`, 'columnLine', p.gutter, { min: 0, max: 500 }),
      pick('where', T('적용 범위', 'For'), 'sectionBreak', 'section', [['section', T('현재 구역', 'This section')], ['all', T('문서 전체', 'The whole document')], ['from_here', T('새 구역으로', 'From here on (new section)')]]),
      tab('columns', T('단', 'Columns'), 'columnSettings'),
      n('columns.count', T('단 개수', 'Columns'), 'columns', c.count ?? 1, { min: 1, max: 20 }), n('columns.gap', T('단 간격 (mm)', 'Gap (mm)'), 'distributeH', c.gap ?? 8, { min: 0, max: 100 }), pick('columns.kind', T('단 종류', 'Kind'), 'layout', c.kind ?? 0, [[0, T('일반 다단', 'Newspaper')], [1, T('배분 다단', 'Balanced')], [2, T('평행 다단', 'Parallel')]]), pick('columns.dir', T('단 방향', 'Order'), 'dirAcross', c.dir ?? 0, [[0, T('왼쪽부터', 'From the left')], [1, T('오른쪽부터', 'From the right')], [2, T('맞쪽', 'Mirrored')]]),
      pick('columns.line.kind', T('구분선', 'Line between'), 'columnLine', c.line?.kind ?? 'none', L.lines()), pick('columns.line.width', T('굵기', 'Width'), 'lineWeight', c.line?.width ?? 0.12, L.widths()),
      tab('section', T('구역', 'Section'), 'sectionSettings'),
      pick('page_start', T('시작 쪽', 'Begins on'), 'goTo', p.page_start ?? 0, [[0, T('이어서', 'The next page')], [1, T('홀수 쪽', 'An odd page')], [2, T('짝수 쪽', 'An even page')]]), n('starts.page', T('쪽 번호 (0: 이어서)', 'Page number (0: go on)'), 'pageNumber', p.starts?.page ?? 0, { min: 0 }), n('starts.picture', T('그림 번호 (0: 이어서)', 'Picture number'), 'picture', p.starts?.picture ?? 0, { min: 0 }), n('starts.table', T('표 번호 (0: 이어서)', 'Table number'), 'table', p.starts?.table ?? 0, { min: 0 }), n('starts.equation', T('수식 번호 (0: 이어서)', 'Equation number'), 'equation', p.starts?.equation ?? 0, { min: 0 }),
      ...[['header', T('첫 쪽에만 머리말 감추기', 'No header on the first page')], ['footer', T('첫 쪽에만 꼬리말 감추기', 'No footer on the first page')], ['master', T('첫 쪽에만 바탕쪽 감추기', 'No master page on the first')], ['border', T('첫 쪽에만 테두리 감추기', 'No border on the first page')], ['number', T('첫 쪽에만 쪽 번호 감추기', 'No number on the first page')]].map(([k, name]) => on(`hide_first.${k}`, name, { header: 'headerFirst', footer: 'footer', master: 'masterAll', border: 'pageBorders', number: 'hideOnPage' }[k], p.hide_first?.[k])),
      n('grid_v', T('줄 격자 (mm)', 'Line grid (mm)'), 'pageGrid', p.grid_v ?? 0, { min: 0 }), n('tab', T('기본 탭 간격 (pt)', 'Tab distance (pt)'), 'tabStops', p.tab ?? 40, { min: 1 }),
      tab('border', T('쪽 테두리', 'Page border'), 'pageBorders'),
      ...borderFields('border.look', p.border?.look, { sides: false }), pick('border.from', T('위치 기준', 'Measured from'), 'position', p.border?.from ?? 'paper', [['paper', T('종이', 'The paper')], ['page', T('쪽', 'The text')]]),
      ...[0, 1, 2, 3].map((i) => n(`border.gap.${i}`, [T('왼쪽 (mm)', 'Left (mm)'), T('오른쪽 (mm)', 'Right (mm)'), T('위쪽 (mm)', 'Top (mm)'), T('아래쪽 (mm)', 'Bottom (mm)')][i], ['colLeft', 'colRight', 'rowAbove', 'rowBelow'][i], p.border?.gap?.[i] ?? 5, { min: 0 })), pick('border.fill_area', T('채울 영역', 'Filled area'), 'pageBackground', p.border?.fill_area ?? 0, [[0, T('종이', 'Paper')], [1, T('쪽', 'Page')], [2, T('테두리', 'Inside the border')]]),
      tab('notes', T('각주/미주', 'Notes'), 'noteShape'), ...note('footnote', T('각주', 'Footnotes'), 'footnote'), ...note('endnote', T('미주', 'Endnotes'), 'endnote'),
    ];
    const r = await ask(T('편집 용지', 'Page setup'), 'pageSetup', fields, { width: 860, tab: first, labelWidth: 190, columns: 2 });
    if (!r?.any) return;
    const o = deep(r.changed);
    if ('landscape' in o) o.landscape = o.landscape === 'true';
    if (o.paper === '') delete o.paper;
    if (o.paper) { delete o.width; delete o.height; }
    for (const k of ['binding', 'page_start']) if (k in o) o[k] = Number(o[k]);
    for (const k of ['footnote', 'endnote']) if (o[k]) for (const q of ['format', 'numbering']) if (q in o[k]) o[k][q] = Number(o[k][q]);
    if (o.columns) { for (const k of ['kind', 'dir']) if (k in o.columns) o.columns[k] = Number(o.columns[k]); if (o.columns.line?.width) o.columns.line.width = Number(o.columns.line.width); }
    if (o.border) { if (o.border.gap) o.border.gap = [0, 1, 2, 3].map((i) => r.v[`border.gap.${i}`]); if (o.border.look) o.border.look = borderOf(o.border.look, under(r.v, 'border.look.')); if ('fill_area' in o.border) o.border.fill_area = Number(o.border.fill_area); }
    const where = r.v.where; delete o.where;
    run('page_setup', { ...o, where });
  }

  // ───────────────────────── tables
  async function newTable() {
    const r = await ask(T('표 만들기', 'Insert table'), 'table', [n('rows', T('줄 개수', 'Rows'), 'rowBelow', 3, { min: 1, max: 1000, autofocus: true }), n('cols', T('칸 개수', 'Columns'), 'colRight', 3, { min: 1, max: 63 }), n('width', T('표 너비 (mm, 0: 단에 맞춤)', 'Width (mm, 0: the column)'), 'sizeWidth', 0, { min: 0 }), n('row_height', T('줄 높이 (mm, 0: 자동)', 'Row height (mm, 0: by itself)'), 'sizeHeight', 0, { min: 0 }), on('header', T('제목 줄', 'Header row'), 'tableHeader', false), on('inline', T('글자처럼 취급', 'In the line of text'), 'imageInline', true)], { width: 460, labelWidth: 220 });
    if (r) run('insert_table', { rows: r.v.rows, cols: r.v.cols, inline: r.v.inline, ...(r.v.header ? { header: true } : {}), ...(r.v.width ? { width: r.v.width } : {}), ...(r.v.row_height ? { row_height: r.v.row_height } : {}) });
  }
  async function tableProps(first = '') {
    const t = st().table;
    if (!t) return;
    const c = t.cell ?? {};
    const o = app.view.call('object_info', { obj: t.obj });
    const fields = [
      tab('table', T('표', 'Table'), 'tableProperties'),
      n('t.width', T('너비 (mm)', 'Width (mm)'), 'sizeWidth', o.width, { min: 5 }), pick('t.split', T('쪽 경계에서', 'At the end of a page'), 'pageBreak', t.split, [['cell', T('나눔', 'Split')], ['row', T('셀 단위로 나눔', 'Split between rows')], ['none', T('나누지 않음', 'Keep whole')]]), on('t.repeat_title', T('제목 줄 자동 반복', 'Repeat the header row'), 'tableHeader', t.repeat_title), n('t.gap', T('셀 간격 (mm)', 'Between cells (mm)'), 'tableSpacing', t.gap, { min: 0 }),
      ...[0, 1, 2, 3].map((i) => n(`t.pad.${i}`, [T('안 여백 왼쪽 (mm)', 'Inside, left (mm)'), T('안 여백 오른쪽 (mm)', 'Inside, right (mm)'), T('안 여백 위 (mm)', 'Inside, top (mm)'), T('안 여백 아래 (mm)', 'Inside, bottom (mm)')][i], ['colLeft', 'colRight', 'rowAbove', 'rowBelow'][i], t.pad?.[i] ?? 0, { min: 0 })),
      on('o.inline', T('글자처럼 취급', 'In the line of text'), 'imageInline', o.inline), pick('o.halign', T('가로 위치', 'Across'), 'textAlignCenter', o.halign, L.haligns()), pick('o.wrap', T('본문과의 배치', 'With the text'), 'imageWrap', o.wrap, L.wraps()),
      tab('cell', T('셀', 'Cells'), 'cellOptions'),
      n('c.width', T('셀 너비 (mm)', 'Width (mm)'), 'sameSize', c.width, { min: 1 }), n('c.height', T('셀 높이 (mm)', 'Height (mm)'), 'rowsEven', c.height, { min: 1 }), pick('c.valign', T('세로 정렬', 'Vertical alignment'), 'valignMiddle', c.valign, L.cellValigns()), on('c.vertical', T('세로쓰기', 'Vertical text'), 'verticalText', c.vertical), on('c.one_line', T('한 줄로 입력', 'On one line'), 'noWrap', c.one_line),
      on('c.own_pad', T('안 여백 따로 지정', 'Own padding'), 'margins', c.own_pad), ...[0, 1, 2, 3].map((i) => n(`c.pad.${i}`, [T('왼쪽 (mm)', 'Left (mm)'), T('오른쪽 (mm)', 'Right (mm)'), T('위 (mm)', 'Top (mm)'), T('아래 (mm)', 'Bottom (mm)')][i], ['alignLeft', 'alignRight', 'alignTop', 'alignBottom'][i], c.pad?.[i] ?? 0, { min: 0 })),
      on('c.title', T('제목 셀', 'Header cell'), 'heading', c.title), on('c.protect', T('셀 보호', 'Protected'), 'lock', c.protect), on('c.editable', T('양식 모드에서 편집 가능', 'Can be filled in form mode'), 'formEdit', c.editable), text('c.name', T('필드 이름', 'Field name'), 'field', c.name),
      tab('border', T('테두리/배경', 'Border'), 'cellBorders'), pick('where', T('적용', 'For'), 'cellBlock', 'each', [['each', T('각 셀마다', 'Each cell')], ['block', T('하나의 셀처럼', 'The block as one')]]), ...borderFields('b', c.border, { diagonal: true }),
      ...captionFields(o),
    ];
    const r = await ask(T('표/셀 속성', 'Table and cells'), 'tableProperties', fields, { width: 860, tab: first, labelWidth: 190, columns: 2 });
    if (!r?.any) return;
    const d = deep(r.changed);
    const list = [];
    if (d.t) { if (d.t.pad) d.t.pad = [0, 1, 2, 3].map((i) => r.v[`t.pad.${i}`]); list.push({ method: 'set_table', args: d.t }); }
    if (d.c) { if (d.c.pad) d.c.pad = [0, 1, 2, 3].map((i) => r.v[`c.pad.${i}`]); list.push({ method: 'set_cells', args: d.c }); }
    if (d.b) { const { fill, ...border } = borderOf(d.b, under(r.v, 'b.')); list.push({ method: 'set_cells', args: { where: r.v.where, ...(Object.keys(border).length ? { border } : {}), ...(fill ? { fill } : {}) } }); }
    const object = { ...(d.o ?? {}), ...captionOf(d, r.v, o) };
    if (Object.keys(object).length) list.push({ method: 'set_object', args: { obj: t.obj, ...object } });
    if (list.length) run('batch', { commands: list });
  }
  async function splitCell() {
    const r = await ask(T('셀 나누기', 'Split cells'), 'splitCell', [n('rows', T('줄 개수', 'Rows'), 'rowBelow', 2, { min: 1, max: 100, autofocus: true }), n('cols', T('칸 개수', 'Columns'), 'colRight', 1, { min: 1, max: 60 }), on('merge_first', T('셀을 합친 후 나누기', 'Merge first'), 'mergeCells', false)], { width: 400 });
    if (r) run('table', { op: 'split', ...r.v });
  }
  async function formula() {
    const r = await ask(T('계산식', 'Formula'), 'tableFormula', [pick('kind', T('쉬운 계산', 'Quick'), 'blockSum', 'formula', [['formula', T('아래 계산식', 'The formula below')], ['sum', T('합계', 'Sum')], ['avg', T('평균', 'Average')], ['product', T('곱', 'Product')]]), text('formula', T('계산식', 'Formula'), 'tableFormula', '=SUM(LEFT)', { autofocus: true }), on('commas', T('세 자리마다 쉼표', 'Thousands with commas'), 'cellThousands', true), n('digits', T('소수 자릿수 (-1: 자동)', 'Decimals (-1: as needed)'), 'cellDecimalMore', -1, { min: -1, max: 10 })], { width: 480, note: T('A1, B2:C5, LEFT, ABOVE 와 SUM, AVG, PRODUCT, MIN, MAX, COUNT, ROUND, IF 등을 쓸 수 있습니다.', 'A1, B2:C5, LEFT, ABOVE with SUM, AVG, PRODUCT, MIN, MAX, COUNT, ROUND, IF and others.') });
    if (r) run('table', { op: 'formula', ...(r.v.kind === 'formula' ? { formula: r.v.formula } : { kind: r.v.kind }), commas: r.v.commas, digits: r.v.digits });
  }
  async function sortTable() {
    const t = st().table;
    const r = await ask(T('줄 정렬', 'Sort rows'), 'tableSort', [pick('col', T('기준 칸', 'By column'), 'colRight', t?.col ?? 0, Array.from({ length: t?.cols ?? 1 }, (_, i) => [i, T(`${i + 1}번째 칸`, `Column ${i + 1}`)])), pick('descending', T('순서', 'Order'), 'sort', 'false', [['false', T('오름차순', 'Ascending')], ['true', T('내림차순', 'Descending')]]), on('header', T('첫 줄은 제목', 'The first row is a header'), 'tableHeader', true)], { width: 400 });
    if (r) run('table', { op: 'sort', col: Number(r.v.col), descending: r.v.descending === 'true', header: r.v.header });
  }
  const TABLE_STYLES = [['#2b579a', '#ffffff', '#eaf1fb'], ['#1f7a55', '#ffffff', '#e8f5ee'], ['#c2571a', '#ffffff', '#fdf0e6'], ['#6b3fa0', '#ffffff', '#f3ecfa'], ['#444b54', '#ffffff', '#f1f3f5'], ['#dce6f4', '#1c2733', ''], ['#fff2cc', '#4a3b00', ''], ['', '#1c2733', '']];
  async function tableStyle() {
    const r = await ask(T('표 마당', 'Table looks'), 'tableStyles', [
      pick('style', T('꾸미기', 'Look'), 'tableStyles', 0, TABLE_STYLES.map((_, i) => [i, [T('파랑', 'Blue'), T('초록', 'Green'), T('주황', 'Orange'), T('보라', 'Purple'), T('회색', 'Grey'), T('옅은 파랑', 'Light blue'), T('옅은 노랑', 'Light yellow'), T('색 없음', 'No colour')][i]])),
      pick('line_kind', T('선 종류', 'Lines'), 'linePattern', 'solid', L.lines()), color('line', T('선 색', 'Line colour'), 'lineColor', '#9aa7b8'), on('band', T('줄무늬', 'Banded rows'), 'rowsEven', true), on('open_sides', T('양옆 열기', 'Open at the sides'), 'colsEven', false), on('total', T('마지막 줄은 합계', 'The last row is a total'), 'blockSum', false)], { width: 440 });
    if (!r) return;
    const [h, t, b] = TABLE_STYLES[Number(r.v.style)];
    run('table', { op: 'style', head: orNone(h), head_text: t, band: r.v.band && b ? b : null, line: r.v.line || '#9aa7b8', line_kind: r.v.line_kind, open_sides: r.v.open_sides, total: r.v.total });
  }
  async function textToTable() {
    const r = await ask(T('문자열을 표로', 'Text to table'), 'table', [pick('separator', T('나눌 문자', 'Divided by'), 'splitCell', 'tab', [['tab', T('탭', 'Tabs')], [',', T('쉼표', 'Commas')], [' ', T('빈칸', 'Spaces')], ['|', '|'], [';', ';']]), on('header', T('첫 줄은 제목', 'The first row is a header'), 'tableHeader', false)], { width: 400 });
    if (r) run('text_to_table', { separator: r.v.separator === 'tab' ? '\t' : r.v.separator, header: r.v.header });
  }

  // ───────────────────────── objects
  function captionFields(o) {
    const c = o.caption;
    return [tab('caption', T('캡션', 'Caption'), 'caption'), on('caption.on', T('캡션 넣기', 'With a caption'), 'caption', c), pick('caption.side', T('위치', 'Side'), 'position', c?.side ?? (o.type === 'table' ? 'top' : 'bottom'), L.captionSides()), text('caption.text', T('내용', 'Words'), 'edit', c?.text ?? ''), n('caption.gap', T('개체와의 간격 (mm)', 'Gap (mm)'), 'distributeV', c?.gap ?? 3, { min: 0 })];
  }
  function captionOf(d, v, o) {
    if (!d.caption) return {};
    if (!v['caption.on']) return o.caption ? { caption: null } : {};
    const c = { side: v['caption.side'], gap: v['caption.gap'] };
    if (!o.caption || 'text' in d.caption) c.text = v['caption.text'];
    return { caption: c };
  }
  async function objectProps(first = '') {
    const s = st();
    if (s.object?.type === 'table' || (!s.object && s.table)) { await tableProps(first); return; }
    const o = s.object;
    if (!o) return;
    if (o.type === 'form') { await formProps(o); return; }
    const p = o.picture; const f = o.fill; const g = f?.gradient; const a = o.textart; const e = o.equation;
    const fields = [
      tab('basic', T('기본', 'Basic'), 'objectProps'),
      n('width', T('너비 (mm)', 'Width (mm)'), 'sizeWidth', o.width, { min: 0.5, step: 1 }), n('height', T('높이 (mm)', 'Height (mm)'), 'sizeHeight', o.height, { min: 0.5, step: 1 }), ...(o.angle !== undefined ? [n('angle', T('회전각 (도)', 'Turned by (°)'), 'rotateRight', o.angle, { min: 0, max: 359 }), on('flip_h', T('좌우 대칭', 'Mirrored across'), 'flipH', o.flip_h), on('flip_v', T('상하 대칭', 'Mirrored down'), 'flipV', o.flip_v)] : []),
      on('inline', T('글자처럼 취급', 'In the line of text'), 'imageInline', o.inline), pick('wrap', T('본문과의 배치', 'With the text'), 'imageWrap', o.wrap, L.wraps()), pick('side', T('본문 위치', 'Text on'), 'columnSettings', o.side, L.sides()),
      pick('hrel', T('가로 기준', 'Across, from'), 'alignLeft', o.hrel, L.hrels()), pick('halign', T('가로 정렬', 'Across, at'), 'textAlignCenter', o.halign, L.haligns()), n('x', T('가로 거리 (mm)', 'Across by (mm)'), 'placeAcross', o.x), pick('vrel', T('세로 기준', 'Down, from'), 'alignTop', o.vrel, L.vrels()), pick('valign', T('세로 정렬', 'Down, at'), 'valignMiddle', o.valign, L.valigns()), n('y', T('세로 거리 (mm)', 'Down by (mm)'), 'placeDown', o.y),
      tab('more', T('여백/설명', 'Margins'), 'margins'),
      ...[0, 1, 2, 3].map((i) => n(`margin.${i}`, [T('바깥 왼쪽 (mm)', 'Outside, left (mm)'), T('바깥 오른쪽 (mm)', 'Outside, right (mm)'), T('바깥 위 (mm)', 'Outside, top (mm)'), T('바깥 아래 (mm)', 'Outside, bottom (mm)')][i], ['colLeft', 'colRight', 'rowAbove', 'rowBelow'][i], o.margin?.[i] ?? 0, { min: 0 })),
      on('protect', T('개체 보호하기', 'Protected'), 'lock', o.protect), on('overlap', T('서로 겹침 허용', 'May overlap'), 'overlap', o.overlap), on('inside', T('쪽 영역 안으로 제한', 'Keep inside the text area'), 'fitPage', o.inside), text('desc', T('설명 (대체 글)', 'Description'), 'altText', o.desc), ...(o.link !== undefined ? [text('link', T('하이퍼링크', 'Link'), 'hyperlink', o.link)] : []),
      ...(o.text ? [head(T('글상자', 'Text box'), 'textBoxIcon'), pick('text.valign', T('세로 정렬', 'Vertical alignment'), 'alignMiddle', o.text.valign, L.cellValigns()), on('text.vertical', T('세로쓰기', 'Vertical text'), 'verticalText', o.text.vertical), n('text.pad.0', T('안 여백 왼쪽 (mm)', 'Inside, left (mm)'), 'alignLeft', o.text.pad[0], { min: 0 }), n('text.pad.1', T('안 여백 오른쪽 (mm)', 'Inside, right (mm)'), 'alignRight', o.text.pad[1], { min: 0 }), n('text.pad.2', T('안 여백 위 (mm)', 'Inside, top (mm)'), 'valignTop', o.text.pad[2], { min: 0 }), n('text.pad.3', T('안 여백 아래 (mm)', 'Inside, bottom (mm)'), 'valignBottom', o.text.pad[3], { min: 0 }), text('text.name', T('필드 이름', 'Field name'), 'field', o.text.name)] : []),
      ...(o.line ? [tab('line', T('선', 'Line'), 'lineStyle'), pick('line.kind', T('종류', 'Kind'), 'linePattern', o.line.kind, L.dashes()), n('line.width', T('굵기 (mm)', 'Width (mm)'), 'lineWeight', o.line.width, { min: 0, max: 20, step: 0.1 }), color('line.color', T('색', 'Colour'), 'lineColor', o.line.color), pick('line.start', T('시작 모양', 'Start'), 'arrowStart', o.line.start, L.ends()), pick('line.end', T('끝 모양', 'End'), 'arrowEnd', o.line.end, L.ends()), ...(o.round !== undefined ? [n('round', T('모서리 곡률 (%)', 'Round corners (%)'), 'rounding', o.round, { min: 0, max: 50 })] : [])] : []),
      ...(f && !p ? [tab('fill', T('채우기', 'Fill'), 'fillColor'), color('fill.color', T('면 색', 'Colour'), 'fillColor', f.color), pick('fill.pattern', T('무늬', 'Pattern'), 'cellPattern', f.pattern, L.patterns()), color('fill.pattern_color', T('무늬 색', 'Pattern colour'), 'eyedropper', f.pattern_color), pick('fill.gradient.kind', T('그러데이션', 'Gradient'), 'palette', g?.kind ?? '', L.gradients()), color('fill.gradient.from', T('시작 색', 'From'), 'textColor', g?.colors?.[0]), color('fill.gradient.to', T('끝 색', 'To'), 'highlight', g?.colors?.at(-1)), n('fill.gradient.angle', T('기울임 (도)', 'Angle'), 'rotateRight', g?.angle ?? 0, { min: 0, max: 360 }), n('fill.alpha', T('투명도 (%)', 'Transparency (%)'), 'opacity', f.alpha, { min: 0, max: 100 })] : []),
      ...(p ? [tab('picture', T('그림', 'Picture'), 'picture'), info('size', T('원래 크기', 'Real size'), 'info', p.pixels ? `${p.pixels[0]} × ${p.pixels[1]} px · ${p.ext}` : ''), pick('picture.effect', T('그림 효과', 'Effect'), 'picTone', p.effect, L.effects()), n('picture.bright', T('밝기 (%)', 'Brightness (%)'), 'picBrightness', p.bright, { min: -100, max: 100 }), n('picture.contrast', T('대비 (%)', 'Contrast (%)'), 'picContrast', p.contrast, { min: -100, max: 100 }), n('picture.alpha', T('투명도 (%)', 'Transparency (%)'), 'picTransparency', p.alpha, { min: 0, max: 100 }),
        ...[0, 1, 2, 3].map((i) => n(`picture.crop.${i}`, [T('왼쪽 자르기 (mm)', 'Cut left (mm)'), T('위쪽 자르기 (mm)', 'Cut top (mm)'), T('오른쪽 자르기 (mm)', 'Cut right (mm)'), T('아래쪽 자르기 (mm)', 'Cut bottom (mm)')][i], ['colLeft', 'rowAbove', 'colRight', 'rowBelow'][i], p.crop?.[i] ?? 0, { min: 0 }))] : []),
      ...(o.shadow ? [tab('shadow', T('그림자', 'Shadow'), 'shadow'), pick('shadow.kind', T('종류', 'Kind'), 'shadow', o.shadow.kind ? 1 : 0, [[0, T('없음', 'None')], [1, T('있음', 'Yes')]]), color('shadow.color', T('색', 'Colour'), 'fillColor', o.shadow.color), n('shadow.x', T('가로 (mm)', 'Across (mm)'), 'sizeWidth', o.shadow.x), n('shadow.y', T('세로 (mm)', 'Down (mm)'), 'sizeHeight', o.shadow.y), n('shadow.alpha', T('투명도 (%)', 'Transparency (%)'), 'opacity', o.shadow.alpha, { min: 0, max: 100 })] : []),
      ...(a ? [tab('textart', T('글맵시', 'Text art'), 'wordArt'), text('textart.text', T('내용', 'Words'), 'edit', a.text), pick('textart.font', T('글꼴', 'Font'), 'font', a.font, fontOptions(a.font)), pick('textart.shape', T('모양', 'Shape'), 'artWarp', a.shape, app.textArtShapes()), n('textart.line_space', T('줄 간격 (%)', 'Line spacing (%)'), 'lineSpacing', a.line_space, { min: 50, max: 300 }), n('textart.char_space', T('글자 간격 (%)', 'Letter spacing (%)'), 'letterSpacing', a.char_space, { min: 50, max: 300 })] : []),
      ...(e ? [tab('equation', T('수식', 'Equation'), 'equation'), text('script', T('수식 문장', 'Script'), 'equationEdit', e.script), n('size', T('크기 (pt)', 'Size (pt)'), 'fontUp', e.size, { min: 1, max: 200 }), color('color', T('색', 'Colour'), 'textColor', e.color)] : []),
      ...captionFields(o),
    ];
    const r = await ask(T('개체 속성', 'Object'), 'objectProps', fields, { width: 860, tab: first, labelWidth: 190, columns: 2 });
    if (!r?.any) return;
    const d = deep(r.changed);
    if (d.margin) d.margin = [0, 1, 2, 3].map((i) => r.v[`margin.${i}`]);
    if (d.text?.pad) d.text.pad = [0, 1, 2, 3].map((i) => r.v[`text.pad.${i}`]);
    if (d.picture?.crop) d.picture.crop = [0, 1, 2, 3].map((i) => r.v[`picture.crop.${i}`]);
    if (d.picture && 'effect' in d.picture) d.picture.effect = Number(d.picture.effect);
    if (d.fill) d.fill = fillOf(d.fill, Object.fromEntries(Object.entries(r.v).filter(([k]) => k.startsWith('fill.'))));
    if (d.line) for (const k of ['start', 'end']) if (k in d.line) d.line[k] = Number(d.line[k]);
    if (d.shadow && 'kind' in d.shadow) d.shadow.kind = Number(d.shadow.kind);
    if (d.textart && 'shape' in d.textart) d.textart.shape = Number(d.textart.shape);
    delete d.size?.info;
    const caption = captionOf(d, r.v, o); delete d.caption;
    run('set_object', { ...d, ...caption });
  }
  async function caption() {
    const s = st();
    const o = s.object ?? (s.table ? app.view.call('object_info', { obj: s.table.obj }) : null);
    if (!o) { app.notice(T('먼저 표나 그림을 선택하세요', 'Select a table or a picture first'), 'warning'); return; }
    const r = await ask(T('캡션 넣기', 'Caption'), 'caption', captionFields(o).slice(2), { width: 460 });
    if (r) run('set_object', { obj: o.obj, caption: { side: r.v['caption.side'], gap: r.v['caption.gap'], ...(o.caption && r.v['caption.text'] === o.caption.text ? {} : { text: r.v['caption.text'] }) } });
  }
  async function formProps(o) {
    const p = o.form?.props ?? {};
    const keys = Object.entries(p).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v));
    const names = { Name: T('이름', 'Name'), Text: T('내용', 'Text'), Caption: T('캡션', 'Caption'), Value: T('값', 'Value'), ForeColor: T('글자 색 (숫자)', 'Text colour (number)'), BackColor: T('배경 색 (숫자)', 'Background (number)'), GroupName: T('묶음 이름', 'Group'), Enabled: T('사용 (1/0)', 'Enabled (1/0)') };
    const r = await ask(T('양식 개체 속성', 'Form object'), 'formProps', [n('width', T('너비 (mm)', 'Width (mm)'), 'sizeWidth', o.width, { min: 2 }), n('height', T('높이 (mm)', 'Height (mm)'), 'sizeHeight', o.height, { min: 2 }), ...keys.map(([k, v]) => text(`form.${k}`, names[k] ?? k, 'field', String(v)))], { width: 480, maxHeight: 420 });
    if (r?.any) run('set_object', deep(r.changed));
  }

  // ───────────────────────── notes, fields, marks
  async function pageNumber() {
    const r = await ask(T('쪽 번호 매기기', 'Page numbers'), 'pageNumber', [pick('place', T('번호 위치', 'Place'), 'position', 'bottom_center', L.places()), pick('format', T('번호 모양', 'Numbers'), 'listNumber', 0, L.numbers()), on('dash', T('줄표 넣기 (- 1 -)', 'With dashes (- 1 -)'), 'minus', true), n('number', T('시작 번호 (0: 그대로)', 'First number (0: as it is)'), 'newPageNumber', 0, { min: 0 })], { width: 440 });
    if (!r) return;
    const list = [{ method: 'insert_misc', args: { what: 'page_number', place: r.v.place, format: Number(r.v.format), dash: r.v.dash } }];
    if (r.v.number > 0) list.push({ method: 'insert_misc', args: { what: 'new_number', kind: 'page', number: r.v.number } });
    run('batch', { commands: list });
  }
  async function newNumber() {
    const r = await ask(T('새 번호로 시작', 'Start with a new number'), 'newPageNumber', [pick('kind', T('번호 종류', 'Which'), 'listNumber', 'page', L.countables()), n('number', T('시작 번호', 'Number'), 'goTo', 1, { min: 1, max: 65535, autofocus: true })], { width: 400 });
    if (r) run('insert_misc', { what: 'new_number', ...r.v });
  }
  async function hideOnPage() {
    const r = await ask(T('현재 쪽만 감추기', 'Hide on this page'), 'hideOnPage', [on('header', T('머리말', 'Header'), 'header', false), on('footer', T('꼬리말', 'Footer'), 'footer', false), on('number', T('쪽 번호', 'Page number'), 'pageNumber', true), on('master', T('바탕쪽', 'Master page'), 'masterAll', false), on('border', T('쪽 테두리', 'Page border'), 'pageBorders', false), on('fill', T('쪽 배경', 'Page background'), 'pageBackground', false)], { width: 380 });
    if (r) run('insert_misc', { what: 'page_hide', ...r.v });
  }
  async function link() {
    const now = app.view.call('link');
    const marks = app.view.call('bookmarks');
    const range = st().range;
    const r = await ask(T('하이퍼링크', 'Link'), 'hyperlink', [text('url', T('주소', 'Address'), 'globe', now?.url ?? '', { autofocus: true, placeholder: 'https://, mailto:, #' }), ...(marks.length ? [pick('mark', T('문서 안 책갈피', 'Bookmark here'), 'bookmark', '', [['', '—'], ...marks.map((m) => [m.name, m.name])])] : []), ...(range || now ? [] : [text('text', T('표시할 글', 'Words'), 'edit', '')])], { width: 500 });
    if (!r) return;
    const url = r.v.mark ? `#${r.v.mark}` : r.v.url.trim();
    if (!url) { if (now) run('remove_field'); return; }
    const full = /^[a-z][a-z\d+.-]*:|^#/i.test(url) ? url : /^[^\s@]+@[^\s@]+$/.test(url) ? `mailto:${url}` : /^[\w-]+(\.[\w-]+)+/.test(url) ? `https://${url}` : url;
    if (now) run('remove_field', {}, { quiet: true });
    run('insert_field', { kind: 'hyperlink', url: full, ...(r.v.text ? { text: r.v.text } : {}) });
  }
  async function bookmark() {
    const r = await ask(T('책갈피', 'Bookmark'), 'bookmark', [text('name', T('책갈피 이름', 'Name'), 'bookmark', app.view.call('selected_text').slice(0, 30), { autofocus: true })], { width: 420 });
    if (r?.v.name) run('insert_misc', { what: 'bookmark', name: r.v.name });
  }
  async function crossRef() {
    const marks = app.view.call('bookmarks').map((m) => [m.name, `${T('책갈피', 'Bookmark')}: ${m.name}`]);
    const count = {};
    for (const o of app.view.call('objects')) { const k = o.kind === 'table' || o.kind === 'equation' ? o.kind : ['picture', 'textbox', 'shape', 'chart'].includes(o.kind) ? 'picture' : ''; const c = k && app.view.call('object_info', { obj: o.obj }).caption; if (c) { count[k] = (count[k] ?? 0) + 1; marks.push([`${k} ${count[k]}`, `${{ table: T('표', 'Table'), picture: T('그림', 'Picture'), equation: T('수식', 'Equation') }[k]} ${count[k]}: ${c.text.slice(0, 30)}`]); } }
    if (!marks.length) { app.notice(T('참조할 책갈피나 캡션이 없습니다', 'There is no bookmark or caption to refer to'), 'warning'); return; }
    const r = await ask(T('상호 참조', 'Cross-reference'), 'crossRef', [pick('name', T('참조 대상', 'To'), 'goToTarget', marks[0][0], marks), pick('what', T('참조 내용', 'Show'), 'eye', 'page', [['page', T('쪽 번호', 'Page number')], ['number', T('번호', 'Number')], ['text', T('내용', 'Words')], ['above', T('위/아래', 'Above or below')]])], { width: 480 });
    if (r) run('insert_field', { kind: 'cross_ref', ...r.v });
  }
  async function pressHere() {
    const r = await ask(T('누름틀', 'Press-here field'), 'field', [text('guide', T('안내문', 'Guide'), 'info', T('이곳을 마우스로 누르고 내용을 입력하세요.', 'Click here and type.'), { autofocus: true }), text('help', T('메모 내용', 'Help'), 'question', ''), text('name', T('필드 이름', 'Field name'), 'field', '')], { width: 500 });
    if (r) run('insert_field', { kind: 'press_here', ...r.v });
  }
  const DATES = ['yyyy년 M월 d일', 'yyyy년 M월 d일 E요일', 'yyyy. M. d.', 'yyyy-MM-dd', 'yyyy/MM/dd', 'MMMM d, yyyy', 'yyyy년 M월 d일 HH시 mm분', 'HH:mm', 'yyyy-MM-dd HH:mm:ss'];
  async function dateTime() {
    const r = await ask(T('날짜/시간 넣기', 'Date and time'), 'dateTime', [pick('format', T('형식', 'Form'), 'calendar', DATES[0], DATES.map((d) => [d, d])), text('own', T('직접 쓰기', 'Own form'), 'edit', '', { placeholder: 'yyyy, MM, dd, E, HH, mm, ss' }), on('field', T('필드로 넣기 (새로 고침 가능)', 'As a field (can be refreshed)'), 'refresh', true)], { width: 460 });
    if (r) run('insert_field', { kind: 'date', format: r.v.own || r.v.format, field: r.v.field });
  }
  async function mergeField() {
    const r = await ask(T('메일 머지 표시 달기', 'Merge field'), 'mergeField', [text('name', T('필드 이름', 'Field name'), 'field', '', { autofocus: true })], { width: 400 });
    if (r) run('insert_field', { kind: 'mail_merge', name: r.v.name });
  }
  async function ruby() {
    const word = app.view.call('selected_text');
    const r = await ask(T('덧말 넣기', 'Ruby text'), 'rubyText', [text('base', T('본말', 'Word'), 'textTool', word), text('note', T('덧말', 'Small words'), 'rubyText', '', { autofocus: true }), pick('place', T('위치', 'Place'), 'position', 'above', [['above', T('위', 'Above')], ['below', T('아래', 'Below')]]), n('ratio', T('덧말 크기 (%)', 'Size (%)'), 'fontSizePick', 50, { min: 20, max: 100 })], { width: 420 });
    if (r) run('insert_misc', { what: 'ruby', ...r.v });
  }
  async function overlap() {
    const r = await ask(T('글자 겹치기', 'Overlapped letters'), 'overlap', [text('text', T('겹쳐 쓸 글자', 'Letters'), 'textTool', app.view.call('selected_text').slice(0, 9), { autofocus: true }), pick('frame', T('겹치기 모양', 'Frame'), 'encloseChars', 1, [[0, T('없음', 'None')], [1, '○'], [2, '●'], [3, '□'], [4, '■'], [5, '△'], [6, '▲'], [7, '☀'], [8, '◇'], [9, '◆'], [10, T('둥근 □', 'Round □')], [11, '♻']]), n('size', T('모양 안 글자 크기', 'Letters inside'), 'fontDown', -3, { min: -10, max: 10 })], { width: 420 });
    if (r) run('insert_misc', { what: 'overlap', text: r.v.text, frame: Number(r.v.frame), size: r.v.size });
  }
  async function indexMark() {
    const r = await ask(T('찾아보기 표시', 'Index mark'), 'indexMark', [text('first', T('첫째 낱말', 'Word'), 'indexMark', app.view.call('selected_text').slice(0, 40), { autofocus: true }), text('second', T('둘째 낱말', 'Second word'), 'indentMore', '')], { width: 420 });
    if (r) run('insert_misc', { what: 'index_mark', ...r.v });
  }
  async function contents() {
    const r = await ask(T('차례 만들기', 'Table of contents'), 'toc', [pick('what', T('만들 차례', 'Of'), 'toc', 'headings', [['headings', T('제목 차례', 'Headings')], ['tables', T('표 차례', 'Tables')], ['pictures', T('그림 차례', 'Pictures')], ['equations', T('수식 차례', 'Equations')]]), n('depth', T('제목 수준', 'Levels'), 'outlineLevels', 3, { min: 1, max: 7 })], { width: 400 });
    if (r) run('insert_toc', r.v);
  }
  async function memo(id = null, now = '') {
    const r = await ask(id === null ? T('메모 넣기', 'New memo') : T('메모 고치기', 'Edit memo'), 'commentAdd', [{ id: 'text', label: T('메모', 'Memo'), icon: 'comment', type: 'textarea', rows: 5, value: now, autofocus: true }], { width: 460, labelWidth: 90 });
    if (r) { if (id === null) run('insert_memo', { text: r.v.text }); else run('set_memo', { id, text: r.v.text }); }
  }
  async function dropCap() {
    const r = await ask(T('문단 첫 글자 장식', 'Drop cap'), 'dropCap', [pick('lines', T('모양', 'Size'), 'dropCap', 2, [[0, T('없음', 'None')], [2, T('2줄', '2 lines')], [3, T('3줄', '3 lines')], [1, T('여백', 'In the margin')]]), pick('font', T('글꼴', 'Font'), 'font', '', [['', T('본문과 같이', 'As the text')], ...fonts().map((f) => [f, f])])], { width: 400 });
    if (r) run('drop_cap', { lines: Number(r.v.lines), ...(r.v.font ? { font: r.v.font } : {}) });
  }
  async function textArt() {
    const r = await ask(T('글맵시', 'Text art'), 'wordArt', [text('text', T('내용', 'Words'), 'edit', app.view.call('selected_text') || T('글맵시', 'Text art'), { autofocus: true }), pick('font', T('글꼴', 'Font'), 'font', (st().format.char.font || fonts()[0]), fonts().map((f) => [f, f])), pick('shape', T('모양', 'Shape'), 'artWarp', 42, app.textArtShapes()), color('color', T('색', 'Colour'), 'textColor', '#2b579a'), n('width', T('너비 (mm)', 'Width (mm)'), 'sizeWidth', 100, { min: 5 }), n('height', T('높이 (mm)', 'Height (mm)'), 'sizeHeight', 25, { min: 5 })], { width: 460 });
    if (r) run('insert_textart', { ...r.v, shape: Number(r.v.shape), color: r.v.color || '#2b579a' });
  }
  async function formObject(kind) {
    const names = { button: T('명령 단추', 'Button'), check: T('선택 상자', 'Check box'), radio: T('라디오 단추', 'Radio button'), combo: T('콤보 상자', 'Combo box'), edit: T('입력 상자', 'Edit box') };
    const r = await ask(names[kind], 'formButton', [text('name', T('이름', 'Name'), 'field', ''), text('text', T('내용', 'Text'), 'edit', kind === 'edit' || kind === 'combo' ? '' : names[kind], { autofocus: true }), ...(kind === 'combo' ? [text('items', T('목록 (쉼표로 구분)', 'Items (with commas)'), 'listBullet', '')] : []), ...(kind === 'radio' ? [text('group', T('묶음 이름', 'Group'), 'groupShapes', '')] : [])], { width: 440 });
    if (r) run('insert_form', { kind, ...r.v, ...(r.v.items !== undefined ? { items: r.v.items.split(',').map((s) => s.trim()).filter(Boolean) } : {}) });
  }

  // ───────────────────────── the whole document
  async function documentInfo() {
    const i = app.view.call('info');
    const m = i.meta; const s = i.stats;
    const when = (x) => (x ? new Date(x * 1000).toLocaleString() : '—');
    const line = (q) => T(`글자 ${q.chars.toLocaleString()} (공백 제외 ${q.chars_no_space.toLocaleString()}) · 낱말 ${q.words.toLocaleString()}`, `${q.chars.toLocaleString()} letters (${q.chars_no_space.toLocaleString()} without spaces) · ${q.words.toLocaleString()} words`);
    const whole = s.whole ?? s.document ?? s;
    const r = await ask(T('문서 정보', 'Document'), 'docProps', [
      tab('facts', T('문서 요약', 'Summary'), 'docProps'), text('title', T('제목', 'Title'), 'heading', m.title), text('subject', T('주제', 'Subject'), 'tag', m.subject), text('author', T('지은이', 'Author'), 'user', m.author), text('keywords', T('키워드', 'Keywords'), 'key', m.keywords), { id: 'comments', label: T('기타', 'Comments'), icon: 'notes', type: 'textarea', rows: 3, value: m.comments ?? '' }, info('created', T('만든 날짜', 'Created'), 'calendar', when(m.created)), info('modified', T('고친 날짜', 'Changed'), 'clock', when(m.modified)), info('last', T('마지막 저장한 사람', 'Last saved by'), 'save', m.last_author || '—'),
      tab('stats', T('문서 통계', 'Statistics'), 'docStats'), info('pages', T('쪽', 'Pages'), 'pagesPanel', String(st().pages)), ...(whole.chars !== undefined ? [info('w', T('전체', 'Whole'), 'wordCount', line(whole)), info('h', T('한글 · 한자 · 영문 · 숫자', 'Hangul · Hanja · Latin · digits'), 'font', `${whole.hangul} · ${whole.hanja} · ${whole.latin} · ${whole.digits}`), info('ms', T('원고지 (200자)', 'Manuscript sheets (200)'), 'manuscript', String(whole.manuscript))] : []),
      ...['paragraphs', 'lines', 'tables', 'pictures', 'equations', 'objects'].filter((k) => s[k] !== undefined).map((k) => info(k, { paragraphs: T('문단', 'Paragraphs'), lines: T('줄', 'Lines'), tables: T('표', 'Tables'), pictures: T('그림', 'Pictures'), equations: T('수식', 'Equations'), objects: T('개체', 'Objects') }[k], { paragraphs: 'paragraphMark', lines: 'lineNumbers', tables: 'table', pictures: 'picture', equations: 'equation', objects: 'shapes' }[k], String(s[k])))], { width: 560 });
    if (r?.any) run('set_meta', r.changed);
  }
  async function password() {
    const r = await formDialog({ title: T('문서 암호', 'Password'), icon: 'fileLock', width: 420, fields: [{ id: 'a', label: T('새 암호', 'New password'), icon: 'key', type: 'password', value: '', autofocus: true }, { id: 'b', label: T('한 번 더', 'Once more'), icon: 'key', type: 'password', value: '' }], note: T('다음 저장부터 HWP, HWPX 파일에 적용됩니다. 비워 두면 암호를 없앱니다.', 'Used from the next save on, in HWP and HWPX files. Leave both empty for none.') });
    if (!r) return;
    if (r.a !== r.b) { await alertDialog({ title: T('문서 암호', 'Password'), message: T('두 암호가 다릅니다.', 'The passwords differ.'), error: true }); return; }
    app.doc.password = r.a; app.doc.touched = true; app.render();
    app.notice(r.a ? T('저장할 때 암호가 걸립니다', 'The password is set when you save') : T('암호를 없앴습니다', 'No password any more'), 'success');
  }
  async function goTo() {
    const marks = app.view.call('bookmarks');
    const r = await ask(T('찾아가기', 'Go to'), 'goTo', [n('page', T('쪽', 'Page'), 'pagesPanel', st().page + 1, { min: 1, max: st().pages, autofocus: true }), ...(marks.length ? [pick('bookmark', T('책갈피', 'Bookmark'), 'bookmark', '', [['', '—'], ...marks.map((m) => [m.name, m.name])])] : [])], { width: 380 });
    if (r) run('goto', r.v.bookmark ? { bookmark: r.v.bookmark } : { page: r.v.page });
  }
  async function markdownIn() {
    const r = await ask(T('Markdown 넣기', 'Insert Markdown'), 'mdFile', [{ id: 'text', label: 'Markdown', icon: 'mdFile', type: 'textarea', rows: 14, value: '', autofocus: true, placeholder: '# …' }], { width: 640, labelWidth: 100 });
    if (r?.v.text) run('insert_markdown', { text: r.v.text });
  }
  async function mailMerge() {
    const fields = app.view.call('fields').filter((f) => f.kind === 'merge' || f.kind === 'press_here').map((f) => f.name).filter(Boolean);
    const names = [...new Set(fields)];
    const r = await ask(T('메일 머지 만들기', 'Mail merge'), 'mergeDoc', [{ id: 'data', label: T('자료 (CSV)', 'Data (CSV)'), icon: 'database', type: 'textarea', rows: 10, value: `${names.join(',')}\n`, autofocus: true }], { width: 640, labelWidth: 110, note: T('첫 줄은 필드 이름, 다음 줄부터 한 사람씩 적습니다. 표 프로그램에서 복사해 붙여도 됩니다.', 'The first line names the fields, each further line is one copy. Cells copied from a spreadsheet work too.') });
    if (!r) return;
    const rows = table(r.v.data);
    const keys = rows.shift() ?? [];
    app.mergeInto(rows.filter((x) => x.some(Boolean)).map((x) => Object.fromEntries(keys.map((k, i) => [k.trim(), x[i] ?? '']))));
  }
  async function fillFields() {
    const list = app.view.call('fields');
    if (!list.length) { app.notice(T('문서에 누름틀이나 이름 붙은 셀이 없습니다', 'The document has no fields'), 'warning'); return; }
    const r = await ask(T('필드 채우기', 'Fill the fields'), 'formEdit', list.slice(0, 200).map((f, i) => text(`f${i}`, f.name || f.guide?.slice(0, 24) || `${i + 1}`, 'field', f.text ?? '', { placeholder: f.guide ?? '' })), { width: 560, maxHeight: 440 });
    if (!r?.any) return;
    run('fill_fields', { values: Object.fromEntries(Object.entries(r.changed).map(([k, v]) => [list[Number(k.slice(1))].name, v])) });
  }
  return { ask, charShape, paraShape, editStyle, pageSetup, newTable, tableProps, splitCell, formula, sortTable, tableStyle, textToTable, objectProps, caption, pageNumber, newNumber, hideOnPage, link, bookmark, crossRef, pressHere, dateTime, mergeField, ruby, overlap, indexMark, contents, memo, dropCap, textArt, formObject, documentInfo, password, goTo, markdownIn, mailMerge, fillFields, confirm: confirmDialog, alert: alertDialog, error: (error) => alertDialog({ title: T('오류', 'Problem'), message: said(error), error: true }) };
}
/** CSV or tab-separated text as rows of cells. */
export function table(s) {
  const sep = s.split('\n')[0].includes('\t') ? '\t' : ',';
  const rows = [[]]; let cell = ''; let quoted = false;
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (quoted) { if (c === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c; continue; }
    if (c === '"' && !cell) quoted = true; else if (c === sep) { rows.at(-1).push(cell); cell = ''; } else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); } else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}
