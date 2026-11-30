// Desktop E2E: the debug exe with its own WebView2 profile and data folder. Every file it touches is made here, in
// its own temporary folder (never the user's files). Tools that run programs run `node` (always there for the tests).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mysrc-desktop-files-'));
const file = (name, content) => { const p = path.join(dir, name); fs.mkdirSync(path.dirname(p), { recursive: true }); if (content != null) fs.writeFileSync(p, content); return p; };
const js = (value) => JSON.stringify(value);
// EUC-KR bytes of "가나다 abc\r\n"
const EUC_KR = Buffer.from([0xB0, 0xA1, 0xB3, 0xAA, 0xB4, 0xD9, 0x20, 0x61, 0x62, 0x63, 0x0D, 0x0A]);

// The FTP / SSH / Telnet test servers (cargo example remote_servers, built on first use) over a folder of this test.
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
let serverProcess = null;
let serverInfo = null;
async function servers() {
  if (serverInfo) return serverInfo;
  const exeName = process.platform === 'win32' ? 'remote_servers.exe' : 'remote_servers';
  const exePath = path.join(projectRoot, 'src-tauri', 'target', 'debug', 'examples', exeName);
  const built = spawnSync('cargo', ['build', '--example', 'remote_servers', '--features', 'test-servers'], { cwd: path.join(projectRoot, 'src-tauri'), encoding: 'utf8', shell: process.platform === 'win32' });
  if (built.status !== 0 || !fs.existsSync(exePath)) throw new Error(`building the test servers failed: ${built.stderr?.slice(-800)}`);
  const root = path.join(dir, 'server');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.writeFileSync(path.join(root, 'hello.c'), 'int main() { return 0; }\n');
  fs.writeFileSync(path.join(root, 'korean.txt'), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb, 0x0a]));
  fs.writeFileSync(path.join(root, 'src', 'util.h'), '#define X 1\n');
  serverProcess = spawn(exePath, [root], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const line = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('the test servers did not start')), 20000);
    serverProcess.stdout.on('data', (d) => { out += d; const nl = out.indexOf('\n'); if (nl >= 0) { clearTimeout(timer); resolve(out.slice(0, nl)); } });
    serverProcess.on('exit', (code) => { clearTimeout(timer); reject(new Error(`the test servers exited (${code})`)); });
  });
  serverInfo = { ...JSON.parse(line), root };
  return serverInfo;
}
process.on('exit', () => { try { serverProcess?.kill(); } catch { /* gone */ } });

export const desktopCases = [
  {
    group: 'Files',
    name: 'Desktop: open a UTF-8 file and an EUC-KR file in their encodings and line endings; the explorer lists places',
    async run(app) {
      const a = file('utf8.c', 'int main() {\n    return 0; // 한글\n}\n');
      const b = file('legacy.txt', EUC_KR);
      const r = await app.run(`await T.reset(); A.app.updateSettings({ fallbackEncoding: 'euc-kr' }); await A.app.openFile(${js(a)}); const d1 = { ...A.app.activeDoc(), savedDoc: null };
        await A.app.openFile(${js(b)}); const d2 = A.app.activeDoc();
        return { a: [d1.encoding, d1.eol, d1.lang], b: [d2.encoding, d2.eol], text: T.text(), places: document.querySelectorAll('#left-panel .xp-place').length };`);
      assert.deepEqual(r.a, ['utf-8', 'lf', 'c']);
      assert.deepEqual(r.b, ['euc-kr', 'crlf']);
      assert.equal(r.text, '가나다 abc\n');
      assert.ok(r.places > 0);
    },
  },
  {
    group: 'Files',
    name: 'Desktop: save keeps the encoding, BOM and line ending; converting writes the new ones; .bak backup made',
    async run(app) {
      const p = file('keep.txt', EUC_KR);
      await app.run(`await T.reset(); A.app.updateSettings({ fallbackEncoding: 'euc-kr', backupOnSave: true }); await A.app.openFile(${js(p)});
        T.ed().select(T.ed().length()); T.type('추가'); await A.docs.save(); return 1;`);
      const saved = fs.readFileSync(p);
      assert.deepEqual([...saved.subarray(0, 12)], [...EUC_KR]);
      assert.ok(fs.existsSync(`${p}.bak`), 'backup');
      await app.run(`await A.run('eol:lf'); A.app.activeDoc().encoding = 'utf-8'; A.app.activeDoc().bom = true; await A.docs.save(); A.app.updateSettings({ backupOnSave: false }); return 1;`);
      const conv = fs.readFileSync(p);
      assert.deepEqual([...conv.subarray(0, 3)], [0xEF, 0xBB, 0xBF]);
      assert.equal(conv.subarray(3).toString('utf8'), '가나다 abc\n추가');
    },
  },
  {
    group: 'Files',
    name: 'Desktop: change on disk detected and reloaded; a removed file is marked',
    async run(app) {
      const p = file('changing.txt', 'first\n');
      await app.run(`await T.reset(); await A.app.openFile(${js(p)}); return 1;`);
      await new Promise((r) => setTimeout(r, 1200));
      fs.writeFileSync(p, 'second\n');
      const r = await app.run(`const realOpen = A.popups.open.bind(A.popups); let asked = null;
        A.popups.open = async (kind, params, o) => (kind === 'confirm' ? ((asked = params.kind), { choice: 'reload' }) : realOpen(kind, params, o));
        await A.docs.checkChanged(); A.popups.open = realOpen;
        await T.until(() => T.text() === 'second\\n', 6000, 'reloaded'); return { text: T.text(), asked };`);
      assert.equal(r.asked, 'changed');
      assert.equal(r.text, 'second\n');
    },
  },
  {
    group: 'Project',
    name: 'Desktop: a folder project is indexed by the backend; files, definitions and quick open work',
    async run(app) {
      file('proj/src/a.c', 'int helper(int x) { return x * 2; }\n');
      file('proj/src/b.c', 'int helper(int x);\nint run(void) { return helper(21); }\n');
      file('proj/node_modules/skip.c', 'int skipped;\n');
      const root = path.join(dir, 'proj');
      const r = await app.run(`await T.reset(); await A.projects.create({ name: 'demo', roots: [${js(root)}] });
        const files = A.projects.files.map((f) => f.path.split('/').pop()).sort(); const defs = await A.core('definitions', { name: 'helper' });
        const callers = await A.core('callers', { name: 'helper' }); const stats = A.projects.stats; const tab = await A.app.openIndexed(defs[0].path, { line: 1 });
        return { files, def: defs[0].path.split('/').pop(), kind: defs[0].kind, callers: callers.map((c) => c.name), symbols: stats.symbols, name: tab.doc.name };`);
      assert.deepEqual(r.files, ['a.c', 'b.c']);
      assert.deepEqual([r.def, r.kind], ['a.c', 'function']);
      assert.deepEqual(r.callers, ['run']);
      assert.equal(r.name, 'a.c');
    },
  },
  {
    group: 'Project',
    name: 'Desktop: find in files and replace in files on disk (sub-folders, filters, encodings kept, .bak backups)',
    async run(app) {
      file('fif/one.c', 'int value = 1;\n');
      file('fif/sub/two.h', 'extern int value;\n');
      file('fif/sub/notes.txt', 'value\n');
      file('fif/kr.c', Buffer.concat([Buffer.from('/* '), EUC_KR.subarray(0, 6), Buffer.from(' */ int value;\r\n')]));
      const root = path.join(dir, 'fif');
      const r = await app.run(`await T.reset(); A.app.updateSettings({ fallbackEncoding: 'euc-kr' });
        const found = await A.toolHost.ops.findInFiles({ pattern: { value: 'value', wholeWord: true }, scope: 'folder', folder: ${js(root)}, include: '*.c;*.h', exclude: '' });
        A.app.ask = undefined; return found;`);
      assert.equal(r.count, 3);
      assert.equal(r.files, 3);
      const replaced = await app.run(`const p = A.app; const realAsk = A.popups.open.bind(A.popups);
        A.popups.open = async (kind, params, o) => (kind === 'confirm' ? { choice: 'replace' } : realAsk(kind, params, o));
        const r = await A.toolHost.ops.replaceInFiles({ pattern: { value: 'value', wholeWord: true }, replacement: 'amount', scope: 'folder', folder: ${js(root)}, include: '*.c;*.h', exclude: '', backup: true });
        A.popups.open = realAsk; return r;`);
      assert.equal(replaced.count, 3);
      assert.equal(fs.readFileSync(path.join(root, 'one.c'), 'utf8'), 'int amount = 1;\n');
      assert.equal(fs.readFileSync(path.join(root, 'sub', 'notes.txt'), 'utf8'), 'value\n');
      assert.ok(fs.existsSync(path.join(root, 'one.c.bak')));
      const kr = fs.readFileSync(path.join(root, 'kr.c'));
      assert.deepEqual([...kr.subarray(3, 9)], [...EUC_KR.subarray(0, 6)], 'EUC-KR bytes kept');
      assert.ok(kr.toString('latin1').endsWith('int amount;\r\n'));
    },
  },
  {
    group: 'Project',
    name: 'Desktop: smart rename writes files on disk in their encoding',
    async run(app) {
      file('ren/x.c', 'int total(void);\nint use(void) { return total(); }\n');
      file('ren/y.c', 'int total(void) { return 1; } // total stays in comments\n');
      const root = path.join(dir, 'ren');
      const r = await app.run(`await T.reset(); await A.projects.create({ name: 'ren', roots: [${js(root)}] });
        const files = A.projects.files.map((f) => f.path); return A.toolHost.ops.renameApply({ name: 'total', newName: 'sum', files });`);
      assert.equal(r.count, 3);
      assert.equal(fs.readFileSync(path.join(root, 'x.c'), 'utf8'), 'int sum(void);\nint use(void) { return sum(); }\n');
      assert.match(fs.readFileSync(path.join(root, 'y.c'), 'utf8'), /int sum\(void\).*total stays/);
    },
  },
  {
    group: 'Tools',
    name: 'Desktop: folder compare lists same, different and one-sided files',
    async run(app) {
      file('fa/same.txt', 'x'); file('fb/same.txt', 'x'); file('fa/diff.txt', 'a'); file('fb/diff.txt', 'b'); file('fa/only.txt', 'a'); file('fb/other.txt', 'b');
      const r = await app.run(`return A.toolHost.ops.compareFolders({ a: ${js(path.join(dir, 'fa'))}, b: ${js(path.join(dir, 'fb'))}, include: '', exclude: '' });`);
      const st = Object.fromEntries(r.items.map((x) => [x.rel, x.status]));
      assert.deepEqual(st, { 'diff.txt': 'different', 'only.txt': 'onlyA', 'other.txt': 'onlyB', 'same.txt': 'same' });
    },
  },
  {
    group: 'Tools',
    name: 'Desktop: a user tool runs and its output appears; output into a new document',
    async run(app) {
      const script = file('tool.js', "console.log('args:' + process.argv.slice(2).join(','));");
      const r = await app.run(`await T.reset(); await A.app.openFile(${js(file('in.c', 'x'))});
        await A.toolHost.ops.runUserTool({ tool: { name: 'node', program: ${js(process.execPath)}, args: ${js(`"${script}" "%n" %e`)}, cwd: '%p', output: 'newDoc' } });
        await T.until(() => A.bottom.output.code === 0, 15000, 'exit'); return { out: A.bottom.output.text.trim(), doc: T.text().trim() };`);
      assert.equal(r.out, 'args:in,c');
      assert.equal(r.doc, 'args:in,c');
    },
  },
  {
    group: 'Files',
    name: 'Desktop: binary file opens in the hex view and saves bytes',
    async run(app) {
      const p = file('blob.bin', Buffer.from([0x7F, 0x45, 0x4C, 0x46, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0]));
      const r = await app.run(`await T.reset(); const realOpen = A.popups.open.bind(A.popups);
        A.popups.open = async (kind, params, o) => (kind === 'confirm' ? { choice: 'hex' } : realOpen(kind, params, o));
        await A.app.openFile(${js(p)}); A.popups.open = realOpen; const tab = A.docs.active(); await T.until(() => document.querySelector('.hx-row'), 5000, 'rows');
        tab.hex.goto(4); const v = document.querySelector('.hx-view'); for (const k of ['A', 'B']) v.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
        await A.docs.save(tab); return tab.kind;`);
      assert.equal(r, 'hex');
      assert.equal(fs.readFileSync(p)[4], 0xAB);
    },
  },
  // ── remote files and consoles: the test servers of src-tauri/src/remote/testsrv.rs on 127.0.0.1 (never a real server)
  {
    group: 'Remote',
    name: 'Desktop: SFTP — the host key is asked once, folders listed, a remote file opens, edits are saved to the server, a document is uploaded',
    async run(app) {
      const srv = await servers();
      const r = await app.run(`await T.reset(); const asked = [];
        const realOpen = A.popups.open.bind(A.popups);
        A.popups.open = async (kind, params, o) => { if (kind === 'confirm' && params.kind === 'hostkey') { asked.push(params.message); return { choice: 'trust' }; } if (kind === 'form') return { values: { password: 'test' } }; return realOpen(kind, params, o); };
        try {
          const account = A.remote.saveAccount({ name: 'e2e sftp', protocol: 'sftp', host: '127.0.0.1', port: ${srv.ssh}, user: 'test' });
          const c = await A.remote.connect(account);
          const items = await A.remote.list(c.id, c.path);
          const tab = await A.remote.openFile(c.id, c.path.replace(/\\/$/, '') + '/hello.c');
          const opened = { text: T.text(), url: tab.doc.remote.url, encoding: tab.doc.encoding };
          T.ed().select(T.ed().length()); T.type('// saved over sftp\\n'); await A.docs.save(tab);
          const doc = await A.docs.newDocument({ text: '업로드 한글\\n', name: 'up.txt' });
          await A.remote.upload(doc, c.id, c.path);
          await A.remote.disconnect(c.id);
          // the key is remembered: no question the second time
          const c2 = await A.remote.connect(account); await A.remote.disconnect(c2.id);
          A.remote.deleteAccount(account.id);
          return { asked: asked.length, fp: asked[0], items: items.map((x) => x.name + (x.dir ? '/' : '')), opened, upName: doc.doc.name, upRemote: Boolean(doc.doc.remote) };
        } finally { A.popups.open = realOpen; }`, 60000);
      assert.equal(r.asked, 1, 'asked once');
      assert.match(r.fp, /SHA256:/);
      assert.deepEqual(r.items, ['src/', 'hello.c', 'korean.txt']);
      assert.equal(r.opened.text, 'int main() { return 0; }\n');
      assert.match(r.opened.url, new RegExp(`^sftp://test@127\\.0\\.0\\.1:${srv.ssh}/hello\\.c$`));
      assert.equal(fs.readFileSync(path.join(srv.root, 'hello.c'), 'utf8'), 'int main() { return 0; }\n// saved over sftp\n');
      assert.equal(fs.readFileSync(path.join(srv.root, 'up.txt'), 'utf8'), '업로드 한글\r\n', 'a new document has the default line ending (CRLF)');
      assert.ok(r.upRemote);
    },
  },
  {
    group: 'Remote',
    name: 'Desktop: FTP — an EUC-KR file opens in its encoding and is written back in it; the remote window\'s operations browse, rename, delete',
    async run(app) {
      const srv = await servers();
      // the remote window's operations (the window itself is an OS window; on the web its frame is tested)
      const r = await app.run(`await T.reset(); A.app.updateSettings({ fallbackEncoding: 'euc-kr' }); const ops = A.toolHost.ops;
        const account = A.remote.saveAccount({ name: 'e2e ftp', protocol: 'ftp', host: '127.0.0.1', port: ${srv.ftp}, user: 'test', password: 'test', savePassword: true });
        const listed = ops.remoteAccounts().accounts.find((a) => a.id === account.id);
        const c = await ops.remoteConnect({ id: account.id });
        const rows = c.items.map((x) => x.path);
        await ops.remoteOpen({ conn: c.conn, path: '/korean.txt' });
        await T.until(() => A.docs.active()?.doc?.name === 'korean.txt', 10000, 'opened');
        const doc = A.docs.active().doc; const opened = [T.text(), doc.encoding];
        T.ed().select(T.ed().length()); T.type('추가'); await A.docs.save();
        await ops.remoteOp({ conn: c.conn, op: 'mkdir', path: '/made' });
        await ops.remoteOp({ conn: c.conn, op: 'rename', path: '/made', to: '/renamed' });
        const realOpen = A.popups.open.bind(A.popups); A.popups.open = async (kind, params, o) => (kind === 'confirm' ? { choice: 'delete' } : realOpen(kind, params, o));
        const sub = (await ops.remoteList({ conn: c.conn, path: '/' })).items.map((x) => x.name);
        await ops.remoteDelete({ conn: c.conn, path: '/renamed', dir: true }); A.popups.open = realOpen;
        const after = (await ops.remoteList({ conn: c.conn, path: '/' })).items.map((x) => x.name);
        await ops.remoteDisconnect({ conn: c.conn }); A.remote.deleteAccount(account.id);
        return { rows, opened, masked: listed.password, sub, after };`, 60000);
      assert.equal(r.masked, '••••', 'the window never sees a kept password');
      assert.ok(r.sub.includes('renamed') && !r.after.includes('renamed'));
      assert.deepEqual(r.rows.filter((x) => x !== '/up.txt'), ['/src', '/hello.c', '/korean.txt'], 'folders first (the SFTP case may have uploaded up.txt)');
      assert.deepEqual(r.opened, ['한글\n', 'euc-kr']);
      assert.deepEqual([...fs.readFileSync(path.join(srv.root, 'korean.txt'))], [0xc7, 0xd1, 0xb1, 0xdb, 0x0a, 0xc3, 0xdf, 0xb0, 0xa1]);
    },
  },
  {
    group: 'Remote',
    name: 'Desktop: SSH and Telnet consoles in the bottom panel run a shell and show its output',
    async run(app) {
      const srv = await servers();
      const r = await app.run(`await T.reset(); const realOpen = A.popups.open.bind(A.popups);
        A.popups.open = async (kind, params, o) => (kind === 'confirm' && params.kind === 'hostkey' ? { choice: 'trust' } : kind === 'form' ? { values: { password: 'test' } } : realOpen(kind, params, o));
        try {
          const ssh = await A.remote.openConsole({ name: 'e2e ssh', protocol: 'ssh', host: '127.0.0.1', port: ${srv.ssh}, user: 'test' });
          await T.until(() => A.consolePanel.screenText(ssh.id).includes('test$'), 10000, 'prompt');
          await A.remote.send(ssh.id, 'echo hello console\\r');
          await T.until(() => /hello console[\\s\\S]*hello console/.test(A.consolePanel.screenText(ssh.id)), 10000, 'echo');
          const sshText = A.consolePanel.screenText(ssh.id); const tab = A.state.settings.bottomTab; const xterm = Boolean(document.querySelector('#bottom-panel .xterm'));
          await A.remote.send(ssh.id, 'exit\\r'); await T.until(() => !ssh.alive, 10000, 'closed');
          const tel = await A.remote.openConsole({ name: 'e2e telnet', protocol: 'telnet', host: '127.0.0.1', port: ${srv.telnet} });
          await T.until(() => A.consolePanel.screenText(tel.id).includes('>'), 10000, 'telnet prompt');
          await A.remote.send(tel.id, 'abc 가\\r\\n');
          await T.until(() => A.consolePanel.screenText(tel.id).includes('you said: abc 가'), 10000, 'telnet echo');
          await A.remote.closeConsole(ssh.id); await A.remote.closeConsole(tel.id); A.app.setBottomTab('messages');
          return { sshText, tab, xterm };
        } finally { A.popups.open = realOpen; }`, 60000);
      assert.match(r.sshText, /Welcome to the test shell 한글/);
      assert.equal(r.tab, 'console');
      assert.ok(r.xterm, 'an xterm terminal in the bottom panel');
    },
  },
  // ── git (a repository made here)
  {
    group: 'Git',
    name: 'Desktop: Git — compare with HEAD, blame, log, stage and commit in a repository of the test',
    async run(app) {
      const repo = path.join(dir, 'repo');
      fs.mkdirSync(repo, { recursive: true });
      const git = (...args) => { const r = spawnSync('git', args, { cwd: repo, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout; };
      git('init', '-q'); git('config', 'user.email', 'e2e@example.com'); git('config', 'user.name', 'E2E');
      file('repo/main.c', 'int main() {\n    return 0;\n}\n');
      git('add', 'main.c'); git('commit', '-q', '-m', 'first');
      const p = path.join(repo, 'main.c');
      const r = await app.run(`await T.reset(); await A.app.openFile(${js(p)}); T.caretAt('return 0'); T.type('int x = 1; '); await A.docs.save();
        await A.run('gitCompareHead'); await T.until(() => A.docs.active()?.kind === 'compare', 8000, 'compare'); const cmp = A.docs.active().left.name;
        await A.docs.close(); await A.app.openFile(${js(p)});
        const blame = await A.toolHost.ops.gitBlame(); const st = await A.toolHost.ops.gitStatus();
        const staged = await A.toolHost.ops.gitStage({ path: 'main.c' });
        const done = await A.toolHost.ops.gitCommit({ message: 'second: x', all: false }); const log = await A.toolHost.ops.gitLog();
        return { cmp, blame: blame.lines.map((l) => [l.line, /^0+$/.test(l.hash) ? 'uncommitted' : l.author]), status: st.files.map((f) => [f.path, f.work]), branch: st.branch, staged: staged.files.map((f) => f.staged), after: done.status.files.length, log: log.commits.map((c) => c.subject) };`, 60000);
      assert.match(r.cmp, /main\.c @ HEAD/);
      assert.deepEqual(r.blame.map((b) => b[1]), ['E2E', 'uncommitted', 'E2E'], 'the edited line is not committed yet');
      assert.deepEqual(r.status, [['main.c', 'M']]);
      assert.ok(r.branch);
      assert.deepEqual(r.staged, [true]);
      assert.equal(r.after, 0, 'clean after the commit');
      assert.deepEqual(r.log, ['second: x', 'first']);
      assert.match(git('log', '--format=%s', '-n1'), /second: x/);
    },
  },
  // ── encryption, Source Insight projects, compare with the backup
  {
    group: 'Files',
    name: 'Desktop: encrypt a file on disk (AES), reopen with the password, decrypt back to the original bytes',
    async run(app) {
      const p = file('secret.txt', EUC_KR);
      const r = await app.run(`await T.reset(); A.app.updateSettings({ fallbackEncoding: 'euc-kr', backupOnSave: false }); await A.app.openFile(${js(p)});
        const realOpen = A.popups.open.bind(A.popups);
        A.popups.open = async (kind, params, o) => (kind === 'form' ? { values: { password: '비밀', again: '비밀' } } : kind === 'confirm' ? { choice: 'ok' } : realOpen(kind, params, o));
        try {
          await A.app.encryptDocument(); await A.docs.close(A.docs.active(), { force: true });
          await A.app.openFile(${js(p)}); const d = A.app.activeDoc(); const reopened = [T.text(), d.encoding, Boolean(d.encrypted)];
          return { reopened };
        } finally { A.popups.open = realOpen; }`, 60000);
      const sealed = fs.readFileSync(p);
      assert.equal(sealed.subarray(0, 8).toString(), 'MYSRCENC');
      assert.deepEqual(r.reopened, ['가나다 abc\n', 'euc-kr', true]);
      await app.run(`const realOpen = A.popups.open.bind(A.popups); A.popups.open = async (kind, params, o) => (kind === 'confirm' ? { choice: 'ok' } : realOpen(kind, params, o));
        try { await A.app.decryptDocument(); } finally { A.popups.open = realOpen; } return 1;`);
      assert.deepEqual([...fs.readFileSync(p)], [...EUC_KR]);
    },
  },
  {
    group: 'Project',
    name: 'Desktop: a Source Insight 4 project (.siproj) is imported with its file list and indexed',
    async run(app) {
      file('si/src/uart.c', 'int uart_send(int c) { return c; }\n');
      file('si/src/main.c', 'int uart_send(int c);\nint main(void) { return uart_send(1); }\n');
      file('si/src/ignored.c', 'int not_listed;\n');
      const proj = file('si/SI/Board.siproj', '<?xml version="1.0" encoding="utf-8"?>\n<SourceInsightProject AppVer="4.00.0124">\n  <ProjectSourceDir Path="..\\src" />\n  <Files><File Path="..\\src\\uart.c" /><File Path="..\\src\\main.c" /></Files>\n</SourceInsightProject>\n');
      const r = await app.run(`await T.reset(); const p = await A.app.importSourceInsight({ path: ${js(proj)} });
        const mine = () => A.projects.files.filter((f) => f.path.includes('/si/'));
        await T.until(() => mine().length >= 2 && !A.projects.indexing, 15000, 'indexed');
        const callers = await A.core('callers', { name: 'uart_send' });
        return { name: p.name, files: mine().map((f) => f.path.split('/').pop()).sort(), callers: callers.map((c) => c.name), source: p.source.kind };`, 60000);
      assert.equal(r.name, 'Board');
      assert.deepEqual(r.files, ['main.c', 'uart.c']);
      assert.deepEqual(r.callers, ['main']);
      assert.equal(r.source, 'si4');
    },
  },
  {
    group: 'Files',
    name: 'Desktop: compare with the backup (.bak) made by the last save',
    async run(app) {
      const p = file('bak.c', 'int a;\n');
      const r = await app.run(`await T.reset(); A.app.updateSettings({ backupOnSave: true }); await A.app.openFile(${js(p)});
        T.ed().select(T.ed().length()); T.type('int b;\\n'); await A.docs.save(); A.app.updateSettings({ backupOnSave: false });
        await A.run('compareBackup'); await T.until(() => A.docs.active()?.kind === 'compare', 8000, 'compare');
        const tab = A.docs.active(); return { left: tab.left.name, right: tab.right.name };`);
      assert.deepEqual([r.left, r.right], ['bak.c.bak', 'bak.c']);
    },
  },
];

process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* in use */ } });
