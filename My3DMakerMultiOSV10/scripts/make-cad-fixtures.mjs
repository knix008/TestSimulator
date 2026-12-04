// Makes the CAD files of the import tests (test/fixtures/cad: STEP, IGES and their exact volumes) with real
// FreeCAD. Needs FreeCADCmd: FREECAD_CMD, a normal install or a portable copy at a drive root (D:\fc11 …).
// The files are kept in the repository, so the tests do not need FreeCAD.
//   node scripts/make-cad-fixtures.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findFreecad() {
  if (process.env.FREECAD_CMD && fs.existsSync(process.env.FREECAD_CMD)) return process.env.FREECAD_CMD;
  const found = [];
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean)) {
      let names = [];
      try { names = fs.readdirSync(base).filter((n) => /^FreeCAD/i.test(n)); } catch { /* not there */ }
      for (const n of names) found.push(path.join(base, n, 'bin', 'FreeCADCmd.exe'), path.join(base, n, 'bin', 'freecadcmd.exe'));
    }
    for (const drive of 'CDEFGH') {
      let names = [];
      try { names = fs.readdirSync(`${drive}:\\`).filter((n) => /^(freecad|fc)/i.test(n)); } catch { /* no such drive */ }
      for (const n of names.sort().reverse()) found.push(path.join(`${drive}:\\`, n, 'bin', 'freecadcmd.exe'));
    }
  } else found.push('/usr/bin/freecadcmd', '/usr/bin/FreeCADCmd', '/Applications/FreeCAD.app/Contents/Resources/bin/freecadcmd');
  return found.find((f) => fs.existsSync(f)) ?? null;
}

const freecad = findFreecad();
if (!freecad) { console.error('FreeCAD (FreeCADCmd) was not found: install it or set FREECAD_CMD.'); process.exit(1); }
const out = path.join(root, 'test', 'fixtures', 'cad');
fs.mkdirSync(out, { recursive: true });
const r = spawnSync(freecad, [path.join(root, 'scripts', 'freecad', 'step-fixtures.py')], { env: { ...process.env, MYSOLIDANALYZER_FC_OUT: out.replace(/\\/g, '/') }, encoding: 'utf8', windowsHide: true, timeout: 600000 });
process.stdout.write(r.stdout ?? '');
process.stderr.write(r.stderr ?? '');
if (!fs.existsSync(path.join(out, 'volumes.json'))) { console.error('FreeCAD did not write the files.'); process.exit(1); }
console.log(`${fs.readdirSync(out).length} files in ${out}`);
