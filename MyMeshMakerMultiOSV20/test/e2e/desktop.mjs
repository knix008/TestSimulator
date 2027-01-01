// `cargo xtask test --only desktop`: the real app (a debug build with the page inside), driven through
// its WebView2. It gets a settings folder and a browser profile of its own, so the user's are never
// touched (nor is a running copy), and no engine is started.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { attach, end, freePort } from './cdp.mjs';

const root = process.cwd();
const assert = (c, m) => { if (!c) throw new Error(m); };

export async function run({ exe, step }) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mymeshmaker-app-'));
  const port = await freePort();
  const env = {
    ...process.env, MYMESHMAKER_CONFIG_DIR: path.join(home, 'config'), MYMESHMAKER_NO_ENGINE: '1', WEBVIEW2_USER_DATA_FOLDER: path.join(home, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-allow-origins=*`,
  };
  const app = spawn(exe, [path.join(root, 'samples', 'models', 'robot.glb')], { env, stdio: 'ignore' });
  let b;
  try {
    await step('the window opens with the page that is inside the program', async () => {
      b = await attach(port, () => end(app, home), (t) => !/popup|popout/.test(t.url) && !/^about:/.test(t.url));
      await b.waitFor(`!!document.querySelector('.app .title-bar')`, 30000);
      const href = await b.eval('location.href');
      assert(/tauri\.localhost/.test(href), `the page comes from ${href}`);
    });
    if (!b) return;

    await step('the styles, icon and version are there', async () => {
      const s = await b.eval(`(async () => ({
        styles: [...document.styleSheets].map((s) => s.cssRules.length),
        icon: (await fetch('./icon.svg')).ok && (await (await fetch('./icon.svg')).text()).includes('<svg'),
        info: (await import('/src/build-info.js')).default,
        app: await window.desktopAPI.getInfo(),
      }))()`);
      assert(s.styles.length >= 3 && s.styles.slice(0, 3).every((n) => n > 5), `style sheets: ${s.styles}`);
      assert(s.icon, 'no icon');
      const version = fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8').match(/^version = "([^"]+)"/m)[1];
      assert(s.info.version === version, `the page says ${s.info.version}`);
      assert(s.app.version === version, `the program says ${JSON.stringify(s.app)}`);
    });

    await step('a file given to the program is opened', async () => {
      await b.waitFor(`!!window.__mymeshmakerViewer?.model && document.querySelector('.statusbar').textContent.includes('robot.glb')`, 30000);
    });

    await step('files are written and read through Rust', async () => {
      const file = path.join(home, 'robot.stl');
      const r = await b.eval(`(async () => {
        const f = await import('/src/lib/formats.js');
        const bytes = await f.exportModel(window.__mymeshmakerViewer.exportRoot(), 'stl');
        await window.desktopAPI.writeBinary({ filePath: ${JSON.stringify(file)}, data: bytes });
        const back = await window.desktopAPI.readBinary({ filePath: ${JSON.stringify(file)} });
        return { out: bytes.length, back: back.data.length };
      })()`);
      assert(r.out > 1000 && r.out === r.back && fs.statSync(file).size === r.out, JSON.stringify(r));
    });

    await step('the examples and the user\'s guide are inside the program', async () => {
      const s = await b.eval(`(async () => { const text = async (u) => (await fetch(u)).text(); return { list: JSON.parse(await text('./samples/index.json')).images.length, guide: (await text('./doc/UsersGuide.html')).includes('MyMeshMaker'), draco: (await (await fetch('./codecs/draco/draco_decoder.wasm')).arrayBuffer()).byteLength }; })()`);
      assert(s.list === 45 && s.guide && s.draco > 100000, JSON.stringify(s));
    });

    await step('no console errors', async () => {
      const errors = b.logs.filter((l) => /\[(error|exception)\]/i.test(l) && !/Context Lost/i.test(l));
      assert(!errors.length, errors.join('\n'));
    });
  } finally {
    if (b) await b.close(); else await end(app, home);
  }
}
