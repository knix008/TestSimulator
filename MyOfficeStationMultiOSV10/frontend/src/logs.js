// What administrators did, at the server and at our own terminals: searched and exported.
import { L, actionName, eventName, methodName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, esc, say, showMenu } from './ui.js';
import { get, post, query } from './api.js';
import { badge, csv, empty, saveFile, table, today } from './kit.js';

export const KINDS = () => ({ visit: L('출입', 'Visit'), admin: L('관리자 작업', 'Administrator'), system: L('동작', 'System') });
export const whatName = (r) => (r.kind === 'visit' ? eventName(Number(r.what)) : actionName(r.what));
export const detailName = (r) => (r.kind === 'visit' ? methodName(r.detail) : r.detail);
let kind = 'audit'; let f = {};
const COLUMNS = {
  audit: () => [{ label: L('시각', 'Time'), cls: 'time', cell: (r) => esc(r.at), text: (r) => r.at }, { label: L('누가', 'Who'), cell: (r) => esc(r.operator || '–'), text: (r) => r.operator }, { label: L('무엇을', 'What'), cell: (r) => esc(actionName(r.action)), text: (r) => actionName(r.action) }, { label: L('대상', 'On'), cls: 'wrap', cell: (r) => esc(r.detail), text: (r) => r.detail }],
  logs: () => [{ label: L('시각', 'Time'), cls: 'time', cell: (r) => esc(r.at), text: (r) => r.at }, { label: L('단말기', 'Terminal'), cell: (r) => esc(r.device), text: (r) => r.device }, { label: L('종류', 'Kind'), cell: (r) => badge(r.kind === 'admin' ? 'denied' : 'info', KINDS()[r.kind] ?? r.kind), text: (r) => KINDS()[r.kind] ?? r.kind }, { label: L('내용', 'What'), cell: (r) => esc(whatName(r)), text: whatName }, { label: L('사용자', 'Person'), cell: (r) => esc(r.name || r.pin || '–'), text: (r) => [r.pin, r.name].filter(Boolean).join(' ') }, { label: L('자세히', 'Detail'), cls: 'wrap', cell: (r) => esc(detailName(r) || '–'), text: detailName }],
};

export async function draw(at) {
  const about = await get(`${kind}/about`); if (!at.isConnected) return;
  const cols = COLUMNS[kind](); let rows = []; let timer; let asked = 0;
  const pick = (k, label, all, name) => `<label><span>${label}</span><select data-f="${k}"><option value="">${L('모두', 'All')}</option>${all.map((v) => `<option value="${esc(v)}" ${f[k] === v ? 'selected' : ''}>${esc(name(v))}</option>`).join('')}</select></label>`;
  const input = (k, label, type) => `<label><span>${label}</span><input type="${type}" data-f="${k}" value="${esc(f[k])}"></label>`;
  at.innerHTML = `<h2>${L('감사 로그', 'Audit log')}</h2><p class="hint">${kind === 'audit' ? L('관리자와 운영자가 언제 무엇을 했는지입니다. 출입 기록과 따로 저장하며, 여기서 고치거나 지울 수 없습니다.', 'What administrators and operators did, and when. Kept apart from the events of doors; nothing here can be changed or deleted.') : L('얼굴 인식기가 스스로 남긴 로그입니다. 서버 없이 일한 동안의 출입도 연결되면 올라옵니다.', 'What our face terminals wrote down. Visits from the time they worked without the server come too, once connected.')}</p>
    <div class="pair"><span class="segment">${button('kind-audit', 'monitor', L('서버', 'Server'), { on: kind === 'audit' })}${button('kind-logs', 'face', L('얼굴 인식기', 'Face terminals'), { on: kind === 'logs' })}</span>${button('out', 'export', L('내보내기', 'Export'), { cls: 'primary' })}<output class="hint"></output></div>
    <div class="filters labelled">${input('from', L('시작일', 'From'), 'date')}${input('to', L('종료일', 'To'), 'date')}${kind === 'audit' ? pick('who', L('누가', 'Who'), about.who, (v) => v) + pick('what', L('무엇을', 'What'), about.what, actionName) : pick('who', L('단말기', 'Terminal'), about.who, (v) => v) + pick('what', L('종류', 'Kind'), about.what, (v) => KINDS()[v] ?? v)}${input('text', L('찾는 말', 'Text'), 'search')}</div><div class="scroll logs"></div>`;
  const paint = () => { $('.logs', at).innerHTML = rows.length ? `${table(cols, rows)}${rows.length % 300 === 0 ? `<div class="pair">${button('more', 'down', L('더 보기', 'More'))}</div>` : ''}` : empty('list', L('조건에 맞는 로그가 없습니다.', 'Nothing matches.')); };
  const load = async (more) => {
    const mine = ++asked;
    const [next, n] = await Promise.all([get(`${kind}?${query({ ...f, ...(more ? { before: rows.at(-1).id } : {}) })}`), get(`${kind}/about?${query(f)}`)]);
    if (mine !== asked || !at.isConnected) return;
    rows = more ? [...rows, ...next] : next; $('output', at).textContent = L(`${n.total}건`, `${n.total} entries`); paint();
  };
  const out = async (json) => { const all = await post(`${kind}/export`, f); const name = `${kind === 'audit' ? 'audit' : 'terminal-log'}-${today()}`; if (json) await saveFile(`${name}.json`, JSON.stringify(all, null, 1)); else await saveFile(`${name}.csv`, csv([[...cols.map((c) => c.label), L('코드', 'Code')], ...all.map((r) => [...cols.map((c) => c.text(r)), r.action ?? r.what])])); await load(); };
  const safe = (run) => run().catch((x) => say(problem(x), true));
  at.oninput = (e) => { const k = e.target.dataset.f; if (!k) return; f[k] = e.target.value; clearTimeout(timer); timer = setTimeout(() => safe(load), 250); };
  at.onclick = (e) => {
    const b = e.target.closest('[data-act]'); const a = b?.dataset.act;
    if (a?.startsWith('kind-')) { kind = a.slice(5); f = {}; safe(() => draw(at)); }
    if (a === 'more') safe(() => load(true));
    if (a === 'out') showMenu([{ icon: 'export', label: L('CSV (엑셀에서 열기)', 'CSV (for spreadsheets)'), run: () => safe(() => out(false)) }, { icon: 'export', label: L('JSON (다른 프로그램)', 'JSON (for programs)'), run: () => safe(() => out(true)) }], b);
  };
  await load();
}

const size = (n) => (n > 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const EVERY = () => [[1, L('1분마다', 'Every minute')], [10, L('10분마다', 'Every 10 minutes')], [30, L('30분마다', 'Every 30 minutes')], [60, L('1시간마다', 'Every hour')], [360, L('6시간마다', 'Every 6 hours')], [720, L('12시간마다', 'Every 12 hours')], [1440, L('하루마다', 'Every day')], [10080, L('일주일마다', 'Every week')]];
/** How often, how large, how many: also for the camera program. A value set elsewhere stays in the list. */
export const fileChoices = (v, key = (k) => `data-k="${k}"`) => {
  const pick = (k, all, chosen, other) => `<select ${key(k)}>${(all.some(([n]) => n === chosen) ? all : [...all, [chosen, other(chosen)]]).map(([n, t]) => `<option value="${n}" ${n === chosen ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  return { minutes: pick('minutes', EVERY(), v.minutes, (n) => L(`${n}분마다`, `Every ${n} minutes`)), megabytes: pick('megabytes', [1, 2, 5, 10, 20, 50, 100, 500].map((n) => [n, `${n} MB`]), v.megabytes, (n) => `${n} MB`), keep: pick('keep', [[10, L('10개', '10')], [30, L('30개', '30')], [60, L('60개', '60')], [90, L('90개', '90')], [365, L('365개', '365')], [0, L('모두 (지우지 않음)', 'All (never delete)')]], v.keep, (n) => L(`${n}개`, String(n))) };
};
/** The page of the settings for logs as files. */
export async function filePage(at, { title, field, acts, saved, put }) {
  const v = await get('logfiles'); if (!at.isConnected) return;
  const c = fileChoices(v); const kinds = { events: L('출입 기록', 'Events of doors'), audit: L('관리자 감사 로그', 'Audit log'), terminals: L('얼굴 인식기 로그', 'Logs of face terminals') };
  at.innerHTML = `${title(L('로그 파일', 'Log files'), L('로그는 늘 데이터베이스에 저장됩니다. 켜면 정한 주기마다 새 로그를 CSV 파일로도 저장합니다. 날짜마다 새 파일을 만들고, 정한 크기를 넘으면 다음 번호의 파일로 넘어갑니다.', 'Logs are always kept in the database. Turned on, what is new is also written to CSV files at the interval chosen: a new file for each day, and the next number when a file is full.'))}
    <label class="tick"><input type="checkbox" data-k="on" ${v.on ? 'checked' : ''}><span>${L('로그를 파일로 주기적으로 저장', 'Write logs to files regularly')}</span></label>
    ${field(L('저장 주기', 'How often'), c.minutes)}${field(L('파일 하나의 크기', 'Size of a file'), c.megabytes)}${field(L('종류마다 남길 파일', 'Files to keep of each'), c.keep)}${field(L('폴더', 'Folder'), `<input data-k="folder" value="${esc(v.folder)}" placeholder="${esc(v.where)}" spellcheck="false">`)}<p class="hint">${L('서버 컴퓨터의 폴더입니다. 비우면 서버의 데이터 폴더 안 logs에 저장합니다. 파일에는 이름이 들어 있고 암호화되지 않으니, 볼 사람을 정한 폴더를 쓰세요.', 'A folder at the server; empty: logs in the server’s data folder. The files hold names and are not encrypted: choose a folder with fitting permissions.')}</p>
    ${field(L('저장할 로그', 'Which logs'), `<span class="kinds">${Object.entries(kinds).map(([k, t]) => `<label class="tick"><input type="checkbox" data-kind="${k}" ${v.kinds.includes(k) ? 'checked' : ''}><span>${t}</span></label>`).join('')}</span>`)}
    <div class="pair foot">${button('save', 'save', L('저장', 'Save'), { cls: 'primary' })}${button('now', 'logfile', L('지금 파일로 저장', 'Write now'))}</div>
    <h3>${L('저장된 파일', 'Files')}</h3><p class="hint ${v.problem ? 'warn' : ''}">${v.problem ? `${icon('info')}<span>${L('쓰지 못했습니다', 'Could not be written')}: ${esc(v.problem)}</span>` : L(`${v.count}개, ${size(v.size)} · 마지막 저장: ${v.last ?? '아직 없음'}`, `${v.count} files, ${size(v.size)} · last written: ${v.last ?? 'never'}`)}</p>${v.files.length ? table([{ label: L('파일', 'File'), cell: (r) => esc(r.name) }, { label: L('크기', 'Size'), cls: 'n', cell: (r) => size(r.size) }], v.files, 'name') : ''}`;
  acts(at, {
    save: async () => { const n = (k) => Number($(`[data-k=${k}]`, at).value); await put('logfiles', { on: $('[data-k=on]', at).checked, minutes: n('minutes'), megabytes: n('megabytes'), keep: n('keep'), folder: $('[data-k=folder]', at).value, kinds: [...at.querySelectorAll('[data-kind]:checked')].map((i) => i.dataset.kind) }); await filePage(at, { title, field, acts, saved, put }); return saved(); },
    now: async () => { await post('logfiles/write'); await filePage(at, { title, field, acts, saved, put }); return L('파일로 저장했습니다.', 'Written to the files.'); },
  });
}
