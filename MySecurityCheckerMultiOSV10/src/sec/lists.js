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
  function draw() {
    const all = ctx.data?.assets ?? [];
    const kinds = [...new Set(all.map((a) => a.kind))];
    if (kind && !kinds.includes(kind)) kind = '';
    rows = all.filter((a) => (!kind || a.kind === kind) && (!search || has(`${a.name} ${a.version} ${a.location} ${a.detail}`, search)));
    bar.innerHTML = kinds.length ? `<div class="chips"><button type="button" class="pane-tab ${kind ? '' : 'on'}" data-kind="">${L('모두', 'All')}<b>${count(all.length)}</b></button>${kinds.map((k) => `<button type="button" class="pane-tab ${kind === k ? 'on' : ''}" data-kind="${k}">${icon(of(k)[1])}<span>${e(of(k)[0])}</span><b>${count(all.filter((a) => a.kind === k).length)}</b></button>`).join('')}</div><span class="grow"></span><span class="muted bar-count">${L(`${count(rows.length)}개`, `${count(rows.length)} items`)}</span>${iconButton('print', 'print', L('자산 목록 인쇄…', 'Print the list…'))}` : '';
    body.innerHTML = !ctx.data ? none('package', L('고른 검사가 없습니다', 'No result chosen'), L('검사에서 찾은 프로그램, 라이브러리, 장비, 서비스가 여기에 나옵니다', 'Programs, libraries, devices and services a check found are listed here'), command('scanHost', 'desktop', L('이 컴퓨터 검사', 'Check this computer')))
      : rows.length ? `<table class="pane-table wide-table"><thead><tr><th>${L('종류', 'Kind')}</th><th>${L('이름', 'Name')}</th><th>${L('버전', 'Version')}</th><th>${L('위치', 'Location')}</th><th>${L('설명', 'Details')}</th></tr></thead><tbody>${rows.slice(0, limit).map((a, i) => `<tr data-row="${i}"><td class="muted">${icon(of(a.kind)[1])}${e(of(a.kind)[0])}</td><td title="${e(a.name)}"><b>${e(a.name)}</b></td><td>${e(a.version)}</td><td class="muted" title="${e(placeOf(a))}">${e(placeOf(a))}</td><td class="muted" title="${e(a.detail)}">${e(a.detail)}</td></tr>`).join('')}</tbody></table>${rows.length > limit ? `<button type="button" class="small-button more-rows" data-more>${icon('plus')}<span>${L(`${count(rows.length - limit)}개 더 보기`, `${count(rows.length - limit)} more`)}</span></button>` : ''}`
        : none('package', all.length ? L('조건에 맞는 자산이 없습니다', 'Nothing matches') : L('이 검사에서 찾은 자산이 없습니다', 'This check found no assets'));
  }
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
    showMenu([{ label: L('관련 발견 항목', 'Its findings'), icon: 'warning', disabled: !about.length, run: () => ctx.showFindings(a.name, about.map((f) => f.id)) }, 'sep', { label: L('이름과 버전 복사', 'Copy name and version'), icon: 'copy', run: () => clipboardWrite(`${a.name} ${a.version}`.trim()) }, { label: L('위치 복사', 'Copy the location'), icon: 'copyTo', disabled: !a.location, run: () => clipboardWrite(a.location) }, { label: L('목록 복사', 'Copy the list'), icon: 'paste', run: () => clipboardWrite(rows.map((x) => [x.kind, x.name, x.version, x.location].join('\t')).join('\n')) }, 'sep', { label: L('인쇄…', 'Print…'), icon: 'print', run: () => ctx.run('print') }], { left: event.clientX, top: event.clientY });
  });
  return { el: host, draw, show: draw, chosen: () => [], hasSelection: () => false, setSearch(text) { search = text.trim(); limit = PAGE; draw(); }, settingsChanged: draw, status: () => L(`자산 ${count(rows.length)}개`, `${count(rows.length)} assets`), commands: { print: attempt(async () => { const { printAssets } = await import('../print.js'); await printAssets(ctx.data.scan, rows, of); }) } };
}

export function createRulesView(host) {
  let rules = null; let names = {}; let group = ''; let search = ''; let language = ''; let shown = []; const wide = new Set();
  host.innerHTML = '<div class="results"><div class="view-bar"></div><div class="list-scroll" tabindex="0"></div></div>';
  const bar = host.querySelector('.view-bar'); const body = host.querySelector('.list-scroll');
  const groupOf = ruleGroup;
  const isOff = (id) => (ctx.state.project?.rulesOff ?? []).includes(id);
  function draw() {
    if (!rules) { body.innerHTML = none('hourglass', L('불러오는 중…', 'Loading…')); return; }
    const groups = [...new Set(rules.map(groupOf))];
    shown = rules.filter((r) => (!group || groupOf(r) === group) && (!search || has(`${r.id} ${r.title} ${r.detail} ${r.cwe} ${standardsOf(r).flatMap(([id, codes]) => [names[id] ?? id, ...codes]).join(' ')}`, search)));
    const state = (r) => { if (isOff(r.id)) return `<span class="state-mark state-none">${icon('close')}<span>${L('꺼짐', 'Off')}</span></span>`; if (!ctx.data) return ''; const n = ctx.data.findings.filter((f) => f.rule === r.id).length; return n ? `<span class="state-mark state-fail">${icon('error')}<span>${L(`${count(n)}개 발견`, `${count(n)} found`)}</span></span>` : ctx.data.passed.some((p) => p.rule === r.id) ? `<span class="state-mark state-pass">${icon('check')}<span>${L('통과', 'Passed')}</span></span>` : ''; };
    const name = (g) => RULE_GROUPS()[g] ?? [g, 'rules'];
    bar.innerHTML = `<select data-pick="group" data-icon="filter" aria-label="${L('종류', 'Kind')}">${optionsHtml([['', L('모든 규칙', 'Every rule'), 'rules'], ...groups.map((g) => [g, `${name(g)[0]} (${rules.filter((r) => groupOf(r) === g).length})`, name(g)[1]])], group)}</select><span class="grow"></span><span class="muted bar-count">${L(`규칙 ${count(shown.length)}개`, `${count(shown.length)} rules`)}</span>${textButton('choose', 'listCheck', L('쓸 규칙 고르기…', 'Choose rules…'))}`;
    body.innerHTML = shown.map((r) => { const on = wide.has(r.id); return `<div class="control ${on ? 'wide' : ''} ${isOff(r.id) ? 'rule-off' : ''}" data-rule="${r.id}"><button type="button" class="control-row" aria-expanded="${on}">${icon(on ? 'caretDown' : 'caretRight', 'icon tiny')}${severityMark(r.severity)}<span class="control-name">${e(r.title)}</span><small class="muted">${e(r.id)}</small>${state(r)}</button>${on ? `<div class="control-more"><p>${e(r.detail)}</p><h5>${L('조치', 'What to do')}</h5><p>${e(r.fix).replace(/\n/g, '<br>')}</p>${r.cwe ? `<p class="muted">${e(r.cwe)}</p>` : ''}${standardsOf(r).length ? `<h5>${L('관련 규정·표준', 'Standards')}</h5><div class="codes">${standardsOf(r).map(([id, codes]) => `<b>${e(names[id] ?? id)}</b><span>${e(codes.join(', '))}</span>`).join('')}</div>` : ''}</div>` : ''}</div>`; }).join('') || none('filter', L('조건에 맞는 규칙이 없습니다', 'Nothing matches'));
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
  body.addEventListener('click', (event) => { const id = event.target.closest('.control-row')?.parentElement.dataset.rule; if (id) { if (wide.has(id)) wide.delete(id); else wide.add(id); draw(); } });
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
  function draw() {
    const { sets, ecosystems, settings, nvdKey } = ctx.state;
    const mode = settings.lookup ?? 'online';
    const line = (x) => { const have = sets.find((s) => s.ecosystem === x); const busy = fetching.has(x); return `<tr data-set="${e(x)}"><td>${icon('database')}<b>${e(x)}</b></td><td class="muted">${e(SET_LANGUAGES[x] ?? (x === 'NVD' ? L('설치된 프로그램, 서버, 장비', 'Installed programs, servers, devices') : 'Linux'))}</td><td>${busy ? `${icon('sync', 'icon spin')}${L('받는 중…', 'Downloading…')}` : have ? `${count(have.entries)}` : L('없음', 'None')}</td><td class="muted">${have ? e(fullTime(have.at)) : ''}</td><td class="acts">${iconButton(`get:${x}`, have ? 'refresh' : 'download', have ? L('새로 받기', 'Update') : L('내려받기', 'Download'), { disabled: busy })}${iconButton(`remove:${x}`, 'trash', L('지우기', 'Remove'), { disabled: busy || !have })}</td></tr>`; };
    const rows = Object.entries(SET_GROUPS()).map(([id, [name, glyph]]) => `<tr class="set-group"><th colspan="5">${icon(glyph)}<span>${e(name)}</span>${id === 'programs' ? `<small class="muted">${L('NVD의 모든 연도, 실제 악용 목록(KEV), 악용 가능성(EPSS)', 'Every year of the NVD, known exploited (KEV), likelihood (EPSS)')}</small>` : ''}</th></tr>${ecosystems.filter((x) => setGroup(x) === id).map(line).join('')}`).join('');
    host.innerHTML = `<div class="dash-scroll"><div class="data-page"><h3>${icon('online')}<span>${L('공개 취약점 조회', 'Looking up public vulnerabilities')}</span></h3>
      <div class="choices" role="radiogroup">${[['online', 'online', L('온라인', 'Online'), L('검사할 때마다 OSV와 NVD에 물어봅니다. 라이브러리와 제품의 이름과 버전만 보냅니다.', 'Asks OSV and NVD at every check. Only the names and versions of libraries and products are sent.')], ['offline', 'database', L('오프라인', 'Offline'), L('아래에서 받아 둔 자료만 씁니다. 아무것도 밖으로 나가지 않습니다.', 'Uses only the data downloaded below. Nothing leaves this computer.')], ['off', 'offline', L('조회 안 함', 'Off'), L('알려진 취약점은 찾지 않고 설정과 코드만 점검합니다.', 'Known vulnerabilities are not looked for; only settings and code are checked.')]].map(([id, glyph, name, tip]) => `<button type="button" class="choice ${mode === id ? 'on' : ''}" data-lookup="${id}" role="radio" aria-checked="${mode === id}">${icon(glyph)}<span class="two-lines"><b>${e(name)}</b><small>${e(tip)}</small></span></button>`).join('')}</div>
      <h3>${icon('database')}<span class="grow">${L('오프라인 자료 (OSV, NVD)', 'Offline data (OSV, NVD)')}</span>${textButton('get-all', 'download', L('라이브러리 자료 모두 받기', 'Download all library data'))}</h3><table class="pane-table data-table"><thead><tr><th>${L('생태계', 'Ecosystem')}</th><th>${L('쓰임새', 'For')}</th><th>${L('취약점 수', 'Entries')}</th><th>${L('받은 때', 'Downloaded')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>
      <h3>${icon('key')}<span class="grow">${L('NVD API 키', 'NVD API key')}</span>${textButton('nvd', 'edit', nvdKey ? L('바꾸기…', 'Change…') : L('넣기…', 'Enter…'))}</h3><p class="muted">${nvdKey ? L('키가 저장되어 있습니다. 제품 취약점을 더 빨리 조회합니다.', 'A key is stored: products are looked up faster.') : L('없어도 됩니다. 무료 키를 넣으면 제품 취약점 조회가 빨라집니다.', 'Optional. With a free key, products are looked up faster.')} <button type="button" class="link-button" data-act="nvd-site">nvd.nist.gov</button></p></div></div>`;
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
    if (what === 'nvd') await ctx.run('nvdKey');
    if (what === 'nvd-site') await openExternal('https://nvd.nist.gov/developers/request-an-api-key');
  }));
  host.addEventListener('contextmenu', (event) => { const x = event.target.closest('[data-set]')?.dataset.set; if (!x) return; event.preventDefault(); event.stopPropagation(); const have = ctx.state.sets.some((s) => s.ecosystem === x); showMenu([{ label: have ? L('새로 받기', 'Update') : L('내려받기', 'Download'), icon: 'download', disabled: fetching.has(x), run: () => get(x) }, { label: L('지우기', 'Remove'), icon: 'trash', danger: true, disabled: !have, run: () => remove(x) }], { left: event.clientX, top: event.clientY }); });
  return { el: host, draw, show: draw, chosen: () => [], hasSelection: () => false, setSearch(text) { if (text) ctx.searchFindings(text); }, settingsChanged: draw, status: () => L(`오프라인 자료 ${ctx.state.sets.length}종`, `${ctx.state.sets.length} offline sets`) };
}
