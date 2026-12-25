// Three plain screens: the assets a scan found, every rule of the program, and the vulnerability data
// kept for working without the internet.
import { api } from '../core.js';
import { ctx, attempt } from '../context.js';
import { L, getLanguage } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { iconButton, optionsHtml, textButton } from '../ui/formkit.js';
import { headHtml, orderOf, restCell, restHead, sortBy, sorted, wireColumns } from '../ui/columns.js';
import { openCode, startScan } from './actions.js';
import { checkAgain, updateLine, updateNow, updates, updatesHtml } from './updates.js';
import { openDialogKind } from '../dialogs/open.js';
import { clipboardWrite, openExternal } from '../platform/native.js';
import { count, fullTime, severityRank, standardsOf } from '../format.js';
import { severityMark, none, command } from './parts.js';
import { RULE_GROUPS, ruleGroup } from './rulegroups.js';
import { editProject, setRules } from './project.js';

const PAGE = 500;
export const assetKinds = () => ({ system: [L('시스템', 'System'), 'desktop'], software: [L('서버 소프트웨어', 'Server software'), 'server'], program: [L('프로그램', 'Programs'), 'desktop'], package: [L('패키지', 'Packages'), 'package'], library: [L('라이브러리', 'Libraries'), 'package'], language: [L('언어', 'Languages'), 'source'], host: [L('장비', 'Devices'), 'server'], port: [L('포트', 'Ports'), 'plug'], site: [L('사이트', 'Sites'), 'globe'], page: [L('페이지', 'Pages'), 'htmlFile'], database: [L('데이터베이스', 'Databases'), 'database'], cloud: [L('클라우드 자원', 'Cloud resources'), 'online'] });
/** Where it is; for a language, how many files. */
const placeOf = (a) => (a.kind === 'language' ? L(`파일 ${a.location}개`, `${a.location} files`) : a.location);
const has = (text, words) => { const t = text.toLowerCase(); return words.toLowerCase().split(/\s+/).every((w) => t.includes(w)); };

export function createAssetsView(host) {
  let kind = ''; let search = ''; let limit = PAGE; let rows = [];
  host.innerHTML = '<div class="results"><div class="view-bar"></div><div class="list-scroll" tabindex="0"></div></div>';
  const bar = host.querySelector('.view-bar'); const body = host.querySelector('.list-scroll');
  const of = (k) => assetKinds()[k] ?? [k, 'dot'];
  const value = { kind: (a) => of(a.kind)[0], name: (a) => a.name, version: (a) => a.version ?? '', location: (a) => placeOf(a) ?? '', detail: (a) => a.detail ?? '' };
  const columns = wireColumns(body, { list: 'assets', rows: 'tbody tr', first: { kind: 122, name: 220, version: 130, location: 220, detail: 220 }, onSort: (id) => { sortBy('assets', id); draw(); } });
  /** Is the asset named in a file of a source folder? */
  const inFile = (a) => ctx.data?.scan.kind === 'source' && a.kind !== 'language' && Boolean(a.location);
  const open = attempt((a) => openCode({ file: a.location, name: a.name, version: a.version }));
  function draw() {
    const all = ctx.data?.assets ?? [];
    const kinds = [...new Set(all.map((a) => a.kind))];
    if (kind && !kinds.includes(kind)) kind = '';
    const order = orderOf('assets');
    rows = sorted(all.filter((a) => (!kind || a.kind === kind) && (!search || has(`${a.name} ${a.version} ${a.location} ${a.detail}`, search))), value, order);
    bar.innerHTML = kinds.length ? `<div class="chips"><button type="button" class="pane-tab ${kind ? '' : 'on'}" data-kind="">${L('모두', 'All')}<b>${count(all.length)}</b></button>${kinds.map((k) => `<button type="button" class="pane-tab ${kind === k ? 'on' : ''}" data-kind="${k}">${icon(of(k)[1])}<span>${e(of(k)[0])}</span><b>${count(all.filter((a) => a.kind === k).length)}</b></button>`).join('')}</div><span class="grow"></span><span class="muted bar-count">${L(`${count(rows.length)}개`, `${count(rows.length)} items`)}</span>${iconButton('print', 'print', L('자산 목록 인쇄…', 'Print the list…'))}` : '';
    const [top, left] = [body.scrollTop, body.scrollLeft];
    body.innerHTML = !ctx.data ? none('package', L('고른 검사가 없습니다', 'No result chosen'), L('검사에서 찾은 프로그램, 라이브러리, 장비, 서비스가 여기에 나옵니다', 'Programs, libraries, devices and services a check found are listed here'), command('scanHost', 'desktop', L('이 컴퓨터 검사', 'Check this computer')))
      : rows.length ? `<table class="pane-table wide-table"><thead><tr>${[['kind', L('종류', 'Kind')], ['name', L('이름', 'Name')], ['version', L('버전', 'Version')], ['location', L('위치', 'Location')], ['detail', L('설명', 'Details')]].map(([id, name]) => headHtml(id, name, order)).join('')}${restHead}</tr></thead><tbody>${rows.slice(0, limit).map((a, i) => `<tr data-row="${i}"><td class="muted">${icon(of(a.kind)[1])}${e(of(a.kind)[0])}</td><td title="${e(a.name)}"><b>${e(a.name)}</b></td><td>${e(a.version)}</td><td class="muted" title="${e(placeOf(a))}">${e(placeOf(a))}</td><td class="muted" title="${e(a.detail)}">${e(a.detail)}</td>${restCell}</tr>`).join('')}</tbody></table>${rows.length > limit ? `<button type="button" class="small-button more-rows" data-more>${icon('plus')}<span>${L(`${count(rows.length - limit)}개 더 보기`, `${count(rows.length - limit)} more`)}</span></button>` : ''}`
        : none('package', all.length ? L('조건에 맞는 자산이 없습니다', 'Nothing matches') : L('이 검사에서 찾은 자산이 없습니다', 'This check found no assets'));
    columns.apply();
    body.scrollTop = top; body.scrollLeft = left;
  }
  body.addEventListener('dblclick', (event) => { const a = rows[Number(event.target.closest('[data-row]')?.dataset.row ?? -1)]; if (a && inFile(a)) open(a); });
  host.addEventListener('click', (event) => {
    const k = event.target.closest('[data-kind]'); if (k) { kind = k.dataset.kind; limit = PAGE; draw(); }
    if (event.target.closest('[data-more]')) { limit += PAGE; draw(); }
    if (event.target.closest('[data-act="print"]')) ctx.run('print');
  });
  host.addEventListener('contextmenu', (event) => {
    const row = event.target.closest('[data-row]'); if (!row) return;
    event.preventDefault(); event.stopPropagation();
    const a = rows[Number(row.dataset.row)];
    const about = (ctx.data.findings ?? []).filter((f) => f.params?.name === a.name || f.params?.package === a.name || (a.location && f.location === a.location));
    showMenu([...(ctx.data.scan.kind === 'source' ? [{ label: L('코드 열기', 'Open the code'), icon: 'source', disabled: !inFile(a), run: () => open(a) }] : []), { label: L('관련 발견 항목', 'Its findings'), icon: 'warning', disabled: !about.length, run: () => ctx.showFindings(a.name, about.map((f) => f.id)) }, 'sep', { label: L('이름과 버전 복사', 'Copy name and version'), icon: 'copy', run: () => clipboardWrite(`${a.name} ${a.version}`.trim()) }, { label: L('위치 복사', 'Copy the location'), icon: 'copyTo', disabled: !a.location, run: () => clipboardWrite(a.location) }, { label: L('목록 복사', 'Copy the list'), icon: 'paste', run: () => clipboardWrite(rows.map((x) => [x.kind, x.name, x.version, x.location].join('\t')).join('\n')) }, 'sep', { label: L('인쇄…', 'Print…'), icon: 'print', run: () => ctx.run('print') }], { left: event.clientX, top: event.clientY });
  });
  return { el: host, draw, show: draw, chosen: () => [], hasSelection: () => false, setSearch(text) { search = text.trim(); limit = PAGE; draw(); }, settingsChanged: draw, status: () => L(`자산 ${count(rows.length)}개`, `${count(rows.length)} assets`), commands: { print: attempt(async () => { const { printAssets } = await import('../print.js'); await printAssets(ctx.data.scan, rows, of); }) } };
}

export function createRulesView(host) {
  let rules = null; let names = {}; let group = ''; let search = ''; let language = ''; let shown = []; const wide = new Set();
  host.innerHTML = '<div class="results"><div class="view-bar"></div><div class="list-scroll" tabindex="0"></div></div>';
  const bar = host.querySelector('.view-bar'); const body = host.querySelector('.list-scroll');
  const groupOf = ruleGroup;
  const found = (r) => (isOff(r.id) ? -2 : !ctx.data ? -1 : ctx.data.findings.filter((f) => f.rule === r.id).length || (ctx.data.passed.some((p) => p.rule === r.id) ? 0 : -1));
  const value = { severity: (r) => severityRank(r.severity), title: (r) => r.title, id: (r) => r.id, state: found };
  const columns = wireColumns(body, { list: 'rules', rows: '.rule-row', first: { severity: 86, title: 420, id: 190, state: 110 }, onSort: (id) => { sortBy('rules', id, undefined, ['severity', 'state']); draw(); } });
  const isOff = (id) => (ctx.state.project?.rulesOff ?? []).includes(id);
  function draw() {
    if (!rules) { body.innerHTML = none('hourglass', L('불러오는 중…', 'Loading…')); return; }
    const groups = [...new Set(rules.map(groupOf))];
    const order = orderOf('rules');
    shown = sorted(rules.filter((r) => (!group || groupOf(r) === group) && (!search || has(`${r.id} ${r.title} ${r.detail} ${r.cwe} ${standardsOf(r).flatMap(([id, codes]) => [names[id] ?? id, ...codes]).join(' ')}`, search))), value, order);
    const state = (r) => { if (isOff(r.id)) return `<span class="state-mark state-none">${icon('close')}<span>${L('꺼짐', 'Off')}</span></span>`; if (!ctx.data) return ''; const n = ctx.data.findings.filter((f) => f.rule === r.id).length; return n ? `<span class="state-mark state-fail">${icon('error')}<span>${L(`${count(n)}개 발견`, `${count(n)} found`)}</span></span>` : ctx.data.passed.some((p) => p.rule === r.id) ? `<span class="state-mark state-pass">${icon('check')}<span>${L('통과', 'Passed')}</span></span>` : ''; };
    const name = (g) => RULE_GROUPS()[g] ?? [g, 'rules'];
    bar.innerHTML = `<select data-pick="group" data-icon="filter" aria-label="${L('종류', 'Kind')}">${optionsHtml([['', L('모든 규칙', 'Every rule'), 'rules'], ...groups.map((g) => [g, `${name(g)[0]} (${rules.filter((r) => groupOf(r) === g).length})`, name(g)[1]])], group)}</select><span class="grow"></span><span class="muted bar-count">${L(`규칙 ${count(shown.length)}개`, `${count(shown.length)} rules`)}</span>${textButton('choose', 'listCheck', L('쓸 규칙 고르기…', 'Choose rules…'))}`;
    const [top, left] = [body.scrollTop, body.scrollLeft];
    body.innerHTML = (shown.length ? `<div class="rule-head" role="presentation">${[['severity', L('위험도', 'Severity')], ['title', L('규칙', 'Rule')], ['id', L('번호', 'Identifier')], ['state', L('결과', 'Result')]].map(([id, name]) => headHtml(id, name, order, { tag: 'div' })).join('')}</div>` : '') + shown.map((r) => { const on = wide.has(r.id); return `<div class="control ${on ? 'wide' : ''} ${isOff(r.id) ? 'rule-off' : ''}" data-rule="${r.id}"><button type="button" class="control-row rule-row" aria-expanded="${on}"><span class="r-sev">${icon(on ? 'caretDown' : 'caretRight', 'icon tiny')}${severityMark(r.severity)}</span><span class="control-name">${e(r.title)}</span><small class="muted ellipsis">${e(r.id)}</small><span class="r-state">${state(r)}</span></button>${on ? `<div class="control-more"><p>${e(r.detail)}</p><h5>${L('조치', 'What to do')}</h5><p>${e(r.fix).replace(/\n/g, '<br>')}</p>${r.cwe ? `<p class="muted">${e(r.cwe)}</p>` : ''}${standardsOf(r).length ? `<h5>${L('관련 규정·표준', 'Standards')}</h5><div class="codes">${standardsOf(r).map(([id, codes]) => `<b>${e(names[id] ?? id)}</b><span>${e(codes.join(', '))}</span>`).join('')}</div>` : ''}</div>` : ''}</div>`; }).join('') || none('filter', L('조건에 맞는 규칙이 없습니다', 'Nothing matches'));
    columns.apply();
    body.scrollTop = top; body.scrollLeft = left;
  }
  const load = attempt(async () => {
    if (rules && language === getLanguage()) { draw(); return; }
    draw();
    language = getLanguage();
    const [r, s] = await Promise.all([api('rules', { language }), api('standards', { language })]);
    names = Object.fromEntries(s.map((x) => [x.id, x.name]));
    rules = r.sort((a, b) => groupOf(a).localeCompare(groupOf(b)) || severityRank(b.severity) - severityRank(a.severity));
    draw(); ctx.selectionChanged();
  });
  bar.addEventListener('change', (event) => { if (event.target.dataset.pick) { group = event.target.value; draw(); } });
  bar.addEventListener('click', attempt(async (event) => { if (event.target.closest('[data-act="choose"]')) await editProject('rules'); }));
  body.addEventListener('click', (event) => { const id = event.target.closest('.control-row')?.parentElement.dataset.rule; if (id) { if (wide.has(id)) wide.delete(id); else wide.add(id); draw(); body.querySelector(`[data-rule="${CSS.escape(id)}"] .control-row`)?.focus({ preventScroll: true }); } });
  host.addEventListener('contextmenu', (event) => {
    const id = event.target.closest('[data-rule]')?.dataset.rule; if (!id) return;
    event.preventDefault(); event.stopPropagation();
    const r = rules.find((x) => x.id === id);
    const hits = ctx.data?.findings.filter((f) => f.rule === id) ?? [];
    const cwe = /\d+/.exec(r.cwe)?.[0];
    showMenu([{ label: isOff(id) ? L('이 규칙 켜기', 'Turn this rule on') : L('이 규칙 끄기', 'Turn this rule off'), icon: isOff(id) ? 'check' : 'close', run: attempt(() => setRules([id], isOff(id), r.title)) }, { label: L('쓸 규칙 고르기…', 'Choose rules…'), icon: 'listCheck', run: attempt(() => editProject('rules')) }, 'sep', { label: L('이 규칙의 발견 항목', 'Its findings'), icon: 'warning', disabled: !hits.length, run: () => ctx.showFindings(r.title, hits.map((f) => f.id)) }, { label: L('CWE 설명 열기', 'Open the CWE entry'), icon: 'hyperlink', disabled: !cwe, run: () => openExternal(`https://cwe.mitre.org/data/definitions/${cwe}.html`) }, 'sep', { label: L('규칙 복사', 'Copy the rule'), icon: 'copy', run: () => clipboardWrite(`${r.id}\n${r.title}\n${r.detail}\n${r.fix}`) }], { left: event.clientX, top: event.clientY });
  });
  return { el: host, draw, show: load, chosen: () => [], hasSelection: () => false, setSearch(text) { search = text.trim(); draw(); }, settingsChanged: load, status: () => L(`규칙 ${count(shown.length)}개`, `${count(shown.length)} rules`), commands: { print: attempt(async () => { const { printRules } = await import('../print.js'); await printRules(shown, names); }) } };
}

/** What a set of data is for: languages are fetched together, the rest one by one as they are large. */
const setGroup = (x) => (x === 'NVD' ? 'programs' : x in SET_LANGUAGES ? 'languages' : 'systems');
const SET_GROUPS = () => ({ languages: [L('라이브러리', 'Libraries'), 'package'], systems: [L('리눅스 배포판 패키지', 'Linux packages'), 'server'], programs: [L('프로그램과 제품', 'Programs and products'), 'desktop'] });
const SET_LANGUAGES = { npm: 'JavaScript', PyPI: 'Python', 'crates.io': 'Rust', Go: 'Go', Maven: 'Java, Kotlin', NuGet: '.NET', Packagist: 'PHP', RubyGems: 'Ruby', Hex: 'Elixir, Erlang', Pub: 'Dart, Flutter', SwiftURL: 'Swift', CRAN: 'R', 'GitHub Actions': 'CI' };
export const fetching = new Set(); // sets being downloaded
export function createDataView(host) {
  let search = ''; const wide = new Set(); // targets whose news is shown
  const have = (x) => ctx.state.sets.find((s) => s.ecosystem === x);
  const use = (x) => SET_LANGUAGES[x] ?? (x === 'NVD' ? L('설치된 프로그램, 서버, 장비', 'Installed programs, servers, devices') : 'Linux');
  const value = { name: (x) => x, use, entries: (x) => have(x)?.entries ?? -1, at: (x) => have(x)?.at ?? 0 };
  const columns = wireColumns(host, { list: 'data', rows: '.data-table tr[data-set]', first: { name: 200, use: 260, entries: 110, at: 170, acts: 76 }, onSort: (id) => { sortBy('data', id, undefined, ['entries', 'at']); draw(); } });
  function draw() {
    const { sets, ecosystems, settings, nvdKey } = ctx.state;
    const mode = settings.lookup ?? 'online';
    const line = (x) => { const have = sets.find((s) => s.ecosystem === x); const busy = fetching.has(x); return `<tr data-set="${e(x)}"><td>${icon('database')}<b>${e(x)}</b></td><td class="muted">${e(use(x))}</td><td>${busy ? `${icon('sync', 'icon spin')}${L('받는 중…', 'Downloading…')}` : have ? `${count(have.entries)}` : L('없음', 'None')}</td><td class="muted">${have ? e(fullTime(have.at)) : ''}</td><td class="acts">${iconButton(`get:${x}`, have ? 'refresh' : 'download', have ? L('새로 받기', 'Update') : L('내려받기', 'Download'), { disabled: busy })}${iconButton(`remove:${x}`, 'trash', L('지우기', 'Remove'), { disabled: busy || !have })}</td>${restCell}</tr>`; };
    const order = orderOf('data');
    const hit = (x) => !search || has(`${x} ${SET_LANGUAGES[x] ?? ''} ${SET_GROUPS()[setGroup(x)][0]}`, search);
    const rows = Object.entries(SET_GROUPS()).filter(([id]) => ecosystems.some((x) => setGroup(x) === id && hit(x))).map(([id, [name, glyph]]) => `<tr class="set-group"><th colspan="6">${icon(glyph)}<span>${e(name)}</span>${id === 'programs' ? `<small class="muted">${L('NVD의 모든 연도, 실제 악용 목록(KEV), 악용 가능성(EPSS)', 'Every year of the NVD, known exploited (KEV), likelihood (EPSS)')}</small>` : ''}</th></tr>${sorted(ecosystems.filter((x) => setGroup(x) === id && hit(x)), value, order).map(line).join('')}`).join('');
    const [top, left] = [host.firstElementChild?.scrollTop ?? 0, host.querySelector('.table-scroll')?.scrollLeft ?? 0];
    host.innerHTML = `<div class="dash-scroll"><div class="data-page"><h3>${icon('online')}<span>${L('공개 취약점 조회', 'Looking up public vulnerabilities')}</span></h3>
      <div class="choices" role="radiogroup">${[['online', 'online', L('온라인', 'Online'), L('검사할 때마다 OSV와 NVD에 물어봅니다. 라이브러리와 제품의 이름과 버전만 보냅니다.', 'Asks OSV and NVD at every check. Only the names and versions of libraries and products are sent.')], ['offline', 'database', L('오프라인', 'Offline'), L('아래에서 받아 둔 자료만 씁니다. 이 컴퓨터의 정보는 나가지 않습니다.', 'Uses only the data downloaded below. Nothing about this computer leaves it.')], ['off', 'offline', L('조회 안 함', 'Off'), L('알려진 취약점은 찾지 않고 설정과 코드만 점검합니다.', 'Known vulnerabilities are not looked for; only settings and code are checked.')]].map(([id, glyph, name, tip]) => `<button type="button" class="choice ${mode === id ? 'on' : ''}" data-lookup="${id}" role="radio" aria-checked="${mode === id}">${icon(glyph)}<span class="two-lines"><b>${e(name)}</b><small>${e(tip)}</small></span></button>`).join('')}</div>
      ${updatesHtml(wide)}
      <h3>${icon('database')}<span class="grow">${L('오프라인 자료 (OSV, NVD)', 'Offline data (OSV, NVD)')}</span>${textButton('get-all', 'download', L('라이브러리 자료 모두 받기', 'Download all library data'))}</h3><div class="table-scroll"><table class="pane-table data-table"><thead><tr>${[['name', L('생태계', 'Ecosystem')], ['use', L('쓰임새', 'For')], ['entries', L('취약점 수', 'Entries')], ['at', L('받은 때', 'Downloaded')], ['acts', '', 'acts']].map(([id, name, cls]) => headHtml(id, name, order, { cls })).join('')}${restHead}</tr></thead><tbody>${rows || `<tr><td colspan="5" class="muted">${L('조건에 맞는 자료가 없습니다', 'Nothing matches')}</td></tr>`}</tbody></table></div>
      <h3>${icon('key')}<span class="grow">${L('NVD API 키', 'NVD API key')}</span>${textButton('nvd', 'edit', nvdKey ? L('바꾸기…', 'Change…') : L('넣기…', 'Enter…'))}</h3><p class="muted">${nvdKey ? L('키가 저장되어 있습니다. 제품 취약점을 더 빨리 조회합니다.', 'A key is stored: products are looked up faster.') : L('없어도 됩니다. 무료 키를 넣으면 제품 취약점 조회가 빨라집니다.', 'Optional. With a free key, products are looked up faster.')} <button type="button" class="link-button" data-act="nvd-site">nvd.nist.gov</button></p></div></div>`;
    columns.apply();
    host.firstElementChild.scrollTop = top; host.querySelector('.table-scroll').scrollLeft = left;
  }
  const get = attempt(async (x) => { fetching.add(x); draw(); try { await api('getSet', { ecosystem: x }); } catch (error) { fetching.delete(x); draw(); throw error; } });
  const remove = attempt(async (x) => { if (await confirmDialog({ title: L('자료 지우기', 'Remove data'), message: L(`${x} 자료를 지울까요?`, `Remove the ${x} data?`), detail: L('언제든 다시 받을 수 있습니다.', 'It can be downloaded again at any time.'), yes: L('지우기', 'Remove'), danger: true, icon: 'trash' }) === 'yes') { await api('removeSet', { ecosystem: x }); await ctx.reload(); draw(); } });
  host.addEventListener('click', attempt(async (event) => {
    const mode = event.target.closest('[data-lookup]')?.dataset.lookup;
    if (mode) { await api('saveSettings', { settings: { lookup: mode } }); await ctx.reload(); draw(); return; }
    const [what, x] = (event.target.closest('[data-act]')?.dataset.act ?? '').split(/:(.*)/);
    if (what === 'get') await get(x);
    if (what === 'remove') await remove(x);
    if (what === 'get-all') for (const y of ctx.state.ecosystems) if (setGroup(y) === 'languages' && !fetching.has(y)) await get(y);
    if (what === 'update-now') { await updateNow(); draw(); }
    if (what === 'update-settings') await openDialogKind('settings', { tab: 'checks' });
    if (what === 'news-scan-all') await checkAgain();
    if (what === 'news-scan') { event.preventDefault(); const target = ctx.state.targets.find((y) => y.id === Number(x)); if (target) await startScan(target); }
    if (what === 'news-hide') { event.preventDefault(); await api('updateDismiss', { target: Number(x) }); }
    if (what === 'nvd') await ctx.run('nvdKey');
    if (what === 'nvd-site') await openExternal('https://nvd.nist.gov/developers/request-an-api-key');
  }));
  host.addEventListener('contextmenu', (event) => { const x = event.target.closest('[data-set]')?.dataset.set; if (!x) return; event.preventDefault(); event.stopPropagation(); const have = ctx.state.sets.some((s) => s.ecosystem === x); showMenu([{ label: have ? L('새로 받기', 'Update') : L('내려받기', 'Download'), icon: 'download', disabled: fetching.has(x), run: () => get(x) }, { label: L('지우기', 'Remove'), icon: 'trash', danger: true, disabled: !have, run: () => remove(x) }], { left: event.clientX, top: event.clientY }); });
  host.addEventListener('toggle', (event) => { const id = Number(event.target.dataset?.news); if (id) { if (event.target.open) wide.add(id); else wide.delete(id); } }, true);
  return { el: host, draw, show: draw, chosen: () => [], hasSelection: () => false, setSearch(text) { search = text.trim(); draw(); }, settingsChanged: draw, status: () => updates().busy ? updateLine()[0] : L(`오프라인 자료 ${ctx.state.sets.length}종`, `${ctx.state.sets.length} offline sets`) };
}
