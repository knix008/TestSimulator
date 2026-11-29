// Pictures for the user's guide and the tutorial document: the web build in headless Edge (the E2E harness), each
// tutorial step and each guide scene captured in Korean and English, saved as WebP in doc/images/{ko,en}/.
// Samples only (built-in generated files) — never the user's files; the print window is only shown, never printed.
//   npm run docs:images            all pictures, then npm run build:docs puts them in the pages
//   npm run docs:images -- --only guide|tutorial
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebApp } from '../test/e2e/web.harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const WIDTH = 1440;
const HEIGHT = 900;

/** Guide scenes: name → page script (A = app, T = test helpers), run after a reset. */
const GUIDE = {
  start: `await T.reset(); await T.frames(4);`,
  overview: `await T.reset({ sample: 'c' }); A.app.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: true }); A.app.setRightTab('symbols'); T.caretAt('fill(list'); A.app.setBottomTab('context'); await A.intel.updateContext(A.docs.active(), 'fill'); await T.sleep(400);`,
  editing: `await T.reset({ sample: 'clist' }); T.caretAt('sum', { select: true }); await A.run('selectAllMatches'); await T.sleep(300);`,
  column: `await T.reset({ sample: 'korean' }); T.caretAt('홍길동'); await A.run('cursorBelow'); await A.run('cursorBelow'); A.app.state.columnMode = true; A.app.renderAll(); await T.sleep(300);`,
  symbols: `await T.reset({ sample: 'java' }); A.app.setRightTab('symbols'); T.caretAt('public double total'); await T.sleep(400);`,
  references: `await T.reset({ sample: 'c' }); await A.app.showReferences('list_sum'); await T.sleep(400);`,
  relations: `await T.reset({ sample: 'clist' }); A.right.setRelationMode('callers'); A.app.setRightTab('relations'); await A.right.loadRelation('node_new'); document.querySelector('.rel-row [data-rel-toggle]')?.click(); await T.sleep(600);`,
  classes: `await T.reset({ sample: 'cpp' }); A.right.setRelationMode('types'); A.app.setRightTab('relations'); await A.right.loadRelation('Rect'); await T.sleep(400);`,
  context: `await T.reset({ sample: 'python' }); A.app.setBottomTab('context'); T.caretAt('summarize(reader'); await A.intel.updateContext(A.docs.active(), 'summarize'); await T.sleep(400);`,
  browse: `await T.reset({ sample: 'c' }); A.app.openTool('symbols', { query: 'list' }); await T.popupReady('symbols'); await T.until(() => T.popupDoc('symbols').querySelectorAll('tr[data-tw-sym]').length, 8000, 'rows');`,
  find: `await T.reset({ sample: 'clist' }); A.app.openTool('find', { value: 'list' }); await T.popupReady('find'); T.click('find', '[data-tw-act="find-mark"]'); await T.sleep(400);`,
  findfiles: `await T.reset({ sample: 'c' }); await A.toolHost.ops.findInFiles({ pattern: { value: 'count' }, scope: 'project', include: '', exclude: '' }); A.app.openTool('findfiles', { value: 'count' }); await T.popupReady('findfiles'); await T.sleep(300);`,
  rename: `await T.reset({ sample: 'clist' }); A.app.openTool('rename', { name: 'list_sum' }); await T.popupReady('rename'); T.fill('rename', '[data-tw="newName"]', 'list_total'); T.click('rename', '[data-tw-act="ren-preview"]'); await T.until(() => T.popupDoc('rename').querySelectorAll('[data-tw-ren]').length, 8000, 'files');`,
  sort: `await T.reset({ sample: 'korean' }); A.app.openTool('sort'); await T.popupReady('sort'); await T.sleep(300);`,
  columns: `await T.reset({ sample: 'korean' }); A.app.openTool('columns'); await T.popupReady('columns'); T.fill('columns', '[data-tw="op"]', 'numberColumn'); await T.sleep(300);`,
  encoding: `await T.reset({ sample: 'korean' }); A.app.openTool('encoding'); await T.popupReady('encoding'); await T.until(() => T.popupDoc('encoding').querySelector('[data-tw="encoding"]'), 5000, 'list'); await T.sleep(200);`,
  hex: `await T.reset({ sample: 'korean' }); await A.run('hexMode'); await T.until(() => document.querySelector('.hx-row'), 5000, 'rows'); await T.sleep(300);`,
  compare: `await T.reset(); const a = await A.docs.newDocument({ text: 'int main() {\\n    int x = 1;\\n    return x;\\n}\\n', lang: 'c' }); const b = await A.docs.newDocument({ text: 'int main(void) {\\n    int x = 2;\\n    printf("%d", x);\\n    return x;\\n}\\n', lang: 'c' }); await A.app.openCompare(a, b); await T.until(() => document.querySelector('.cm-mergeView'), 8000, 'merge'); await T.sleep(800);`,
  macros: `await T.reset({ sample: 'c' }); A.app.openTool('macros'); await T.popupReady('macros'); await T.sleep(400);`,
  script: `await T.reset({ sample: 'c' }); A.app.openTool('script'); await T.popupReady('script'); await T.sleep(400);`,
  usertools: `await T.reset({ sample: 'c' }); A.app.openTool('usertools'); await T.popupReady('usertools'); T.fill('usertools', '[data-tw="name"]', 'gcc'); T.fill('usertools', '[data-tw="program"]', 'gcc'); T.fill('usertools', '[data-tw="args"]', '-Wall "%f" -o "%n"'); await T.sleep(300);`,
  snippets: `await T.reset({ sample: 'c' }); A.app.openTool('snippets', { add: 'for (int i = 0; i < $CURSOR$; i++) {\\n    $SELECTION$\\n}' }); await T.popupReady('snippets'); T.fill('snippets', '[data-tw="sname"]', 'for loop'); T.fill('snippets', '[data-tw="trigger"]', 'fori'); await T.sleep(300);`,
  charmap: `await T.reset({ sample: 'korean' }); A.app.openTool('charmap'); await T.popupReady('charmap'); await T.sleep(300);`,
  preview: `await T.reset({ sample: 'markdown' }); await A.run('preview'); await T.until(() => document.querySelector('.doc-pane:not([hidden]) .preview-frame')?.srcdoc, 8000, 'preview'); await T.sleep(800);`,
  print: `await T.reset({ sample: 'c' }); A.run('print'); await T.popupReady('print'); await T.until(() => T.popupDoc('print').querySelector('.print-frame'), 10000, 'preview'); await T.sleep(1500);`,
  settings: `await T.reset(); A.popups.open('settings', { tab: 'view' }); await T.popupReady('settings'); await T.sleep(300);`,
  split: `await T.reset({ sample: 'go' }); await A.run('splitView'); await T.sleep(400);`,
  // the remote window as on the desktop: example accounts and a folder listing (the browser cannot connect, so the
  // listing comes from a stand-in answer; the note about the desktop app is left out of the picture)
  remote: `await T.reset({ sample: 'c' }); localStorage.setItem('mysrc.remote.v1', JSON.stringify([{ id: 'r1', name: 'build server', protocol: 'sftp', host: 'build.example.com', port: 22, user: 'dev' }, { id: 'r2', name: 'web host', protocol: 'ftps', host: 'ftp.example.com', port: 21, user: 'site' }, { id: 'r3', name: 'router', protocol: 'telnet', host: '192.168.0.1', port: 23, user: '' }]));
    const ops = A.toolHost.ops; const keep = ops.remoteConnect; const now = Date.now(); const f = (name, dir, size, ago) => ({ name, path: '/home/dev/firmware/' + name, dir, size, mtime: now - ago * 3600000 });
    ops.remoteConnect = async () => ({ conn: 1, path: '/home/dev/firmware', label: 'SFTP dev@build.example.com', items: [f('drivers', true, 0, 30), f('include', true, 0, 50), f('main.c', false, 2140, 2), f('Makefile', false, 812, 26), f('README.md', false, 1650, 74), f('uart.c', false, 4380, 5)] });
    A.app.openTool('remote'); await T.popupReady('remote'); await T.until(() => T.popupDoc('remote').querySelector('[data-tw-act="rem-connect:r1"]'), 6000, 'accounts');
    const b = T.popupDoc('remote').querySelector('[data-tw-act="rem-connect:r1"]'); b.disabled = false; b.click();
    await T.until(() => T.popupDoc('remote').querySelector('[data-tw-rfile]'), 6000, 'files'); ops.remoteConnect = keep;
    T.popupDoc('remote').querySelector('.tw > .tw-message')?.remove(); await T.sleep(300);`,
  console: `await T.reset({ sample: 'c' }); localStorage.removeItem('mysrc.remote.v1');
    const g = '\\x1b[1;32mdev@build\\x1b[0m:\\x1b[1;34m~/firmware\\x1b[0m$ ';
    A.remote.consoles.splice(0, A.remote.consoles.length, { id: 9001, title: 'SSH dev@build.example.com', alive: true, buffer: g + 'make\\r\\ncc -O2 -Wall -c main.c\\r\\ncc -O2 -Wall -c uart.c\\r\\n\\x1b[33muart.c:41: warning: unused variable \\'tmp\\'\\x1b[0m\\r\\ncc -o firmware main.o uart.o\\r\\n' + g + 'ls -l firmware\\r\\n-rwxr-xr-x 1 dev dev 48216 Nov 28 10:12 firmware\\r\\n' + g, onData: null, onExit: null });
    A.consolePanel.show({ id: 9001 }); A.app.setBottomTab('console'); await T.sleep(900);`,
  git: `await T.reset({ sample: 'c' }); A.remote.consoles.splice(0, A.remote.consoles.length); const ops = A.toolHost.ops;
    ops.gitStatus = async () => ({ root: 'D:/work/firmware', branch: 'main', ahead: 1, behind: 0, files: [{ path: 'src/main.c', index: ' ', work: 'M', staged: false }, { path: 'src/uart.c', index: 'M', work: ' ', staged: true }, { path: 'include/board.h', index: ' ', work: 'M', staged: false }, { path: 'docs/notes.md', index: '?', work: '?', untracked: true }] });
    A.app.openTool('git', { tab: 'status' }); await T.popupReady('git'); await T.until(() => T.popupDoc('git').querySelectorAll('.tw-table tbody tr').length >= 4, 6000, 'rows');
    T.popupDoc('git').querySelector('.tw > .tw-message')?.remove(); await T.sleep(300);`,
  languages: `await T.reset(); const sample = await A.toolHost.ops.userLangSample(); const saved = A.toolHost.ops.userLangSave({ id: null, text: sample });
    await A.docs.openText('# a small script\\nproc main do\\n  print "hello"\\n  len $items\\nend\\nclass Shape\\n  proc area\\nend\\n', 'game.mini');
    A.app.openTool('languages'); await T.popupReady('languages'); await T.until(() => T.popupDoc('languages').querySelector('[data-tw-act^="ul-edit"]'), 6000, 'list');
    T.click('languages', '[data-tw-act^="ul-edit"]'); await T.sleep(400);`,
  encrypt: `await T.reset({ sample: 'c' }); for (const e of A.userLangs.list()) A.userLangs.remove(e.id);
    A.app.askPassword({ name: 'main.c', confirm: true }); await T.popupReady('form');
    T.fill('form', '[data-tw-field="password"]', 'correct horse'); T.fill('form', '[data-tw-field="again"]', 'correct horse'); await T.sleep(300);`,
  changes: `await T.reset({ sample: 'c' }); A.app.updateSettings({ overview: true, changeBar: true }); await T.frames(3);
    T.caretAt('list_push'); T.type('/* checked */ '); T.ed().markSaved(); T.caretAt('return 0'); T.type('/* exit */ '); T.caretAt('list_sum'); T.type('my_'); T.key('Escape'); A.app.setBottomTab('messages'); await T.sleep(500);`,
};

async function shot(app, file) {
  const response = await app.main.send('Page.captureScreenshot', { format: 'webp', quality: 82 });
  if (response.error) throw new Error(response.error.message);
  const { data } = response.result;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(data, 'base64'));
}

const app = new WebApp({ width: WIDTH, height: HEIGHT });
const made = [];
try {
  await app.start();
  for (const lang of ['ko', 'en']) {
    const dir = path.join(root, 'doc', 'images', lang);
    await app.run(`await T.reset(); A.app.updateSettings({ language: ${JSON.stringify(lang)}, theme: 'paper', animationSpeed: 0 }); await T.frames(3);`);
    if (only !== 'tutorial') {
      for (const [name, script] of Object.entries(GUIDE)) {
        // MYSRC_DOC_SCENES=<regex>: only these guide pictures (e.g. after fixing one scene)
        if (process.env.MYSRC_DOC_SCENES && !new RegExp(process.env.MYSRC_DOC_SCENES).test(name)) continue;
        try {
          await app.run(script, 30000);
          await app.run('await T.frames(4); await T.sleep(250);');
          await shot(app, path.join(dir, `guide-${name}.webp`));
          made.push(`${lang}/guide-${name}`);
        } catch (error) { console.error(`[docs:images] ${lang} guide ${name}: ${error.message}`); process.exitCode = 1; }
      }
    }
    if (only !== 'guide') {
      const total = await app.run('await T.reset(); return (await import("/src/ui/tutorial.js")).STEPS.map((s) => s.id);');
      await app.run(`A.state.settings.tutorialDone = false; A.run('tutorial'); await T.until(() => A.tutorial()?.state().active, 15000, 'tutorial'); return 1;`);
      for (const [index, id] of total.entries()) {
        try {
          await app.run(`const tu = A.tutorial(); await tu.start({ index: ${index} }); await T.until(() => !tu.state().busy && tu.state().index === ${index}, 20000, 'step'); await T.sleep(700);`, 30000);
          await shot(app, path.join(dir, `tutorial-${id}.webp`));
          made.push(`${lang}/tutorial-${id}`);
        } catch (error) { console.error(`[docs:images] ${lang} tutorial ${id}: ${error.message}`); process.exitCode = 1; }
      }
      await app.run('if (A.tutorial()?.state().active) await A.tutorial().stop();');
    }
  }
} finally {
  await app.stop();
}
console.log(`[docs:images] ${made.length} pictures in doc/images/{ko,en}/`);
