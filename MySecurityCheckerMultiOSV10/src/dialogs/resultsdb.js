// Settings › Results database: where every finished check is stored for good. A file (SQLite) needs
// nothing; a server is tried before it is used, and its database can be made here.
import { api, errorCode, errorText } from '../core.js';
import { ctx, attempt } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { confirmDialog } from '../ui/dialog.js';
import { showMenu } from '../ui/menu.js';
import { control, iconButton, optionsHtml, readForm, row, switchHtml, textButton } from '../ui/formkit.js';
import { baseName, chooseFile, chooseSavePath, desktop, dirOf } from '../platform/native.js';
import { count, listDate } from '../format.js';
import { openDialogKind } from './open.js';

const KINDS = () => [['sqlite', L('SQLite 파일 (기본)', 'SQLite file (default)'), 'file'], ['mysql', 'MySQL', 'server'], ['mariadb', 'MariaDB', 'server'], ['postgres', 'PostgreSQL', 'server'], ['mssql', 'Microsoft SQL Server', 'server']];
const PORTS = { mysql: 3306, mariadb: 3306, postgres: 5432, mssql: 1433 };
const FIELDS = ['kind', 'file', 'host', 'port', 'database', 'user', 'anyCertificate', 'caFile'];

export async function resultsDbPane(host) {
  let kept = await api('resultsDb'); // what the engine uses
  let v = { ...kept }; let password = null; // what the form says
  let said = null; let working = false; let drawn = ''; // the kind whose fields are on the screen
  const changed = () => password !== null || FIELDS.some((k) => String(v[k] ?? '') !== String(kept[k] ?? ''));
  const config = () => ({ on: true, ...Object.fromEntries(FIELDS.map((k) => [k, v[k]])), port: Number(v.port) || 0 });
  const others = () => { ctx.reload?.(); };

  function take() {
    const box = host.querySelector('.rdb-form');
    if (!box) return;
    const f = readForm(box);
    if (f.password !== undefined && f.password !== '') password = f.password;
    delete f.password;
    Object.assign(v, f);
  }
  const sayHtml = () => (said ? `<p class="test-line ${said.wait ? '' : said.good ? 'good' : 'bad'}">${icon(said.wait ? 'sync' : said.good ? 'check' : 'error', said.wait ? 'icon spin' : 'icon')}<span>${e(said.text)}</span></p>` : changed() ? `<p class="test-line">${icon('edit')}<span>${L('바꾼 내용은 "적용"을 눌러야 쓰입니다', 'Press “Apply” to use what you changed')}</span></p>` : '');
  function drawFoot() {
    const el = host.querySelector('.rdb-said');
    if (!el) return;
    el.innerHTML = sayHtml();
    host.querySelector('[data-act="apply"]').disabled = working || !changed();
    host.querySelector('[data-act="test"]').disabled = working;
  }
  function draw() {
    const file = v.kind === 'sqlite'; drawn = v.kind;
    const text = (id, label, more = {}) => control({ id, label, value: v[id], ...more });
    const stateWords = !kept.on ? L('저장하지 않음', 'Off') : kept.error ? errorText(kept.error).split('\n')[0] : kept.waiting ? L(`저장을 기다리는 것 ${count(kept.waiting)}개`, `${count(kept.waiting)} waiting to be stored`) : kept.saved ? L(`모두 저장됨 · 마지막 ${listDate(kept.saved)}`, `All stored · last ${listDate(kept.saved)}`) : L('저장할 준비가 됐습니다', 'Ready');
    host.innerHTML = `${row('dbSave', L('검사 결과를 DB에 저장', 'Store results in a database'), switchHtml(`data-on aria-label="${L('검사 결과를 DB에 저장', 'Store results in a database')}"`, kept.on), { tip: L('검사가 끝날 때마다 결과를 저장해 날짜별로 비교하고 추이를 봅니다', 'Every finished check is stored, to compare dates and follow the trend') })}
      <div class="rdb-form form-rows">${row('database', L('데이터베이스', 'Database'), `<select data-f="kind" aria-label="${L('데이터베이스', 'Database')}">${optionsHtml(KINDS(), v.kind)}</select>`)}
      ${file ? row('file', L('파일', 'File'), `${text('file', L('파일', 'File'), { placeholder: kept.defaultFile })}${iconButton('file', 'folderOpen', L('파일 고르기…', 'Choose the file…'))}`, { cls: 'rdb-wide' })
        : `${row('globe', L('서버 주소', 'Server'), text('host', L('서버 주소', 'Server'), { placeholder: 'db.example.com' }))}
        ${row('plug', L('포트', 'Port'), text('port', L('포트', 'Port'), { type: 'text', value: Number(v.port) || '', placeholder: String(PORTS[v.kind]) }))}
        ${row('table', L('데이터베이스 이름', 'Name of the database'), text('database', L('데이터베이스 이름', 'Name of the database'), { placeholder: 'security_results' }))}
        ${row('user', L('계정', 'Account'), text('user', L('계정', 'Account'), { placeholder: v.kind === 'mssql' ? L('비우면 Windows 계정으로', 'Empty: the Windows account') : '' }))}
        ${row('key', L('비밀번호', 'Password'), control({ id: 'password', label: L('비밀번호', 'Password'), type: 'password', value: password ?? '', placeholder: kept.hasPassword ? L('저장되어 있습니다 (바꾸려면 입력)', 'Stored (type to change it)') : '' }))}
        ${row('privateMark', L('발급 기관 인증서 파일 (선택)', 'Issuer’s certificate file (optional)'), `${text('caFile', L('발급 기관 인증서 파일', 'Issuer’s certificate file'))}${iconButton('ca', 'folderOpen', L('파일 고르기…', 'Choose the file…'))}`, { tip: L('회사에서 만든 인증서를 쓰는 서버라면 그 발급 기관의 인증서(PEM)를 고르세요', 'For a server with a certificate of your own organization: the certificate (PEM) of its issuer'), cls: 'rdb-wide' })}
        ${row('shieldBad', L('모든 인증서 받아들이기', 'Accept any certificate'), switchHtml(`data-f="anyCertificate" aria-label="${L('모든 인증서 받아들이기', 'Accept any certificate')}"`, v.anyCertificate), { tip: L('서버가 진짜인지 확인하지 않습니다. 시험용 서버에만 쓰세요', 'The server is not verified. For test servers only') })}`}</div>
      <div class="ai-form-foot rdb-foot">${textButton('test', 'online', L('연결 시험', 'Test the connection'))}${textButton('apply', 'check', L('적용', 'Apply'))}<div class="ai-said rdb-said" aria-live="polite"></div></div>
      ${row(kept.error ? 'warning' : 'info', L('지금', 'Now'), `<span class="ellipsis ${kept.error ? 'danger-text' : ''}" title="${e(kept.on ? kept.place : '')}">${e(stateWords)}</span>`, { cls: 'rdb-wide' })}
      <div class="rdb-buttons">${kept.error || kept.waiting ? textButton('retry', 'refresh', L('지금 다시 저장', 'Store now')) : ''}${textButton('send', 'upload', L('지난 결과 모두 보내기', 'Send all earlier results'))}${textButton('trend', 'trend', L('결함 추이 보기', 'Show the trend'))}</div>
      <p class="settings-note">${icon('lock')}<span>${file ? L('결과는 이 컴퓨터의 파일에 저장합니다. 발견한 문제의 위치와 근거가 들어 있으므로 파일을 안전하게 두세요.', 'Results are kept in a file on this computer. It tells where problems are: keep it safe.') : L('발견한 문제의 위치와 근거가 서버로 갑니다. 사설 네트워크 밖에는 암호화한 연결로만 보내고, 비밀번호는 이 컴퓨터의 키 저장소에 암호화해 둡니다.', 'What was found, and where, goes to the server; outside a private network only over an encrypted connection. The password stays encrypted in this computer’s key store.')}</span></p>`;
    drawFoot();
    const b = host.querySelector('[data-act="send"]'); b.disabled = !kept.on;
  }
  const say = (good, text, wait = false) => { said = { good, text, wait }; drawFoot(); };
  /** Tries what the form says; offers to make a database that is not there. */
  async function test(create = false) {
    const args = { config: config(), ...(password === null ? {} : { password }) };
    try {
      const r = await api('resultsDbTest', { ...args, ...(create ? { create: true } : {}) });
      return `${L('연결됩니다', 'It works')}: ${r.program}${r.fresh ? L(' · 새로 만듭니다', ' · a new file will be made') : L(` · 결과 ${count(r.results)}개`, ` · ${count(r.results)} result(s)`)}${v.kind === 'sqlite' ? '' : r.encrypted ? L(' · 암호화한 연결', ' · encrypted') : L(' · 암호화하지 않은 연결', ' · not encrypted')}`;
    } catch (error) {
      if (create || errorCode(error) !== 'db-unknown') throw error;
      if (await confirmDialog({ title: L('데이터베이스 만들기', 'Make the database'), icon: 'database', message: L(`서버에 "${v.database}" 데이터베이스가 없습니다. 만들까요?`, `The server has no database “${v.database}”. Make it?`), detail: L('이 계정에 데이터베이스를 만들 권한이 있어야 합니다.', 'The account must be allowed to make databases.'), yes: L('만들기', 'Make it') }) !== 'yes') throw error;
      return test(true);
    }
  }
  async function work(what) {
    take(); working = true; say(true, L('연결하는 중…', 'Connecting…'), true);
    try { await what(); } catch (error) { say(false, errorText(error).replace('\n', ' ')); } finally { working = false; drawFoot(); }
  }
  const apply = () => work(async () => {
    const words = await test();
    kept = await api('resultsDbSave', { config: config(), ...(password === null ? {} : { password }) });
    password = null; v = { ...kept };
    others(); draw();
    say(true, `${L('적용했습니다', 'Applied')}. ${words}`);
  });
  host.addEventListener('input', (event) => { event.stopPropagation(); if (!event.target.closest('.rdb-form')) return; take(); if (!working) { said = null; drawFoot(); } });
  host.addEventListener('change', attempt(async (event) => {
    event.stopPropagation();
    if (event.target.matches('[data-on]')) {
      const on = event.target.checked;
      try { kept = await api('resultsDbSave', { config: { ...Object.fromEntries(FIELDS.map((k) => [k, kept[k]])), on } }); } catch (error) { draw(); say(false, errorText(error).replace('\n', ' ')); return; }
      others(); take(); draw();
      return;
    }
    if (!event.target.closest('.rdb-form')) return;
    take(); said = null;
    if (drawn !== v.kind) { v.port = 0; if (v.kind !== 'sqlite' && !v.database) v.database = 'security_results'; draw(); host.querySelector('[data-f="host"], [data-f="file"]')?.focus(); } else drawFoot();
  }));
  const setField = (id, path) => { if (!path) return; v[id] = path; host.querySelector(`[data-f="${id}"]`).value = path; said = null; drawFoot(); };
  host.addEventListener('click', attempt(async (event) => {
    const button = event.target.closest('[data-act]');
    const a = button?.dataset.act;
    if (a === 'test') await work(async () => say(true, await test()));
    if (a === 'apply') await apply();
    if (a === 'retry') { button.disabled = true; try { kept = await api('resultsDbRetry'); } catch { kept = await api('resultsDb'); } take(); draw(); }
    if (a === 'send') { const n = await api('resultsDbSend', {}); kept = await api('resultsDb'); take(); draw(); say(true, n ? L(`지난 결과 ${n}개를 보내고 있습니다`, `Sending ${n} earlier result(s)`) : L('빠진 결과가 없습니다. 모두 저장되어 있습니다', 'Nothing is missing: all are stored')); }
    if (a === 'trend') { const close = host.closest('.dialog')?.querySelector('.dialog-close'); await ctx.run('trend'); close?.click(); }
    if (a === 'ca') setField('caFile', desktop ? await chooseFile([{ name: L('인증서', 'Certificate'), extensions: ['pem', 'crt', 'cer'] }]) : (await openDialogKind('folder', { ending: 'pem' }))?.path);
    if (a === 'file') {
      const now = v.file || kept.defaultFile;
      const filter = [{ name: L('SQLite 데이터베이스', 'SQLite database'), extensions: ['db', 'sqlite'] }];
      showMenu([
        { label: L('새 파일 만들기…', 'Make a new file…'), icon: 'plus', run: attempt(async () => setField('file', desktop ? await chooseSavePath(now, filter) : (await openDialogKind('folder', { ending: 'db', path: dirOf(now), name: baseName(now) }))?.path)) },
        { label: L('있는 파일 쓰기…', 'Use an existing file…'), icon: 'folderOpen', run: attempt(async () => setField('file', desktop ? await chooseFile(filter) : (await openDialogKind('folder', { ending: 'db', path: dirOf(now) }))?.path)) },
        'sep', { label: L('기본 파일로', 'The default file'), icon: 'refresh', disabled: !v.file, run: () => { v.file = ''; host.querySelector('[data-f="file"]').value = ''; said = null; drawFoot(); } },
      ], button);
    }
  }));
  draw();
  // While something waits to be stored, the line says how it goes.
  const watch = setInterval(async () => {
    if (!host.isConnected) { clearInterval(watch); return; }
    if (working) return;
    const now = await api('resultsDb').catch(() => null);
    if (!now || !host.isConnected || [now.waiting, now.error, now.saved, now.on].join() === [kept.waiting, kept.error, kept.saved, kept.on].join()) return;
    kept = { ...kept, waiting: now.waiting, error: now.error, saved: now.saved };
    if (!host.querySelector('.rdb-form')?.contains(document.activeElement)) { take(); draw(); }
  }, 1500);
}
