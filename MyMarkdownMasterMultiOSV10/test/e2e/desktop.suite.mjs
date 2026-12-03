// Desktop E2E: the web cases marked `desktop: true` run unchanged in the real app
// (WebView2, Tauri IPC), plus what only the desktop has: popups as their own OS
// windows (popup-<kind> targets) and the backend answering the page.
import assert from 'node:assert/strict';
import { sleep } from './cdp.mjs';
import { cases } from './web.suite.mjs';

export const desktopCases = [
  {
    group: 'Desktop',
    name: 'PDF export: the file is written, the "export finished" popup offers the folder, and the PDF\'s pages stay shown in an ordinary window (title bar, closable) until the user closes it; a second export leaves the first window open (no "label already exists")',
    async run(app) {
      const os = await import('node:os');
      const fs = await import('node:fs');
      const path = await import('node:path');
      const { Page } = await import('./cdp.mjs');
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mymarkdown-pdf-'));
      const renders = async () => (await app.targets()).filter((x) => /render=1/.test(x.url));
      const exportPdf = async (name) => {
        const out = path.join(dir, name).replace(/\\/g, '/');
        await app.run(`window.__mymarkdownSavePicks = [${JSON.stringify(out)}]; A.run('exportMenu'); return 1;`);
        let clicked = false;
        for (let i = 0; i < 40 && !clicked; i++) {
          await sleep(250);
          const menu = (await app.targets()).find((x) => x.title === 'popup-menu');
          if (!menu) continue;
          const m = await new Page(menu).open();
          clicked = await m.eval(`(() => { const b = document.querySelector('.menu-item[data-id="custom:export:pdf"]'); if (!b) return false; b.click(); return true; })()`).catch(() => false);
        }
        assert.ok(clicked, 'export menu shows PDF');
        let confirm = null;
        for (let i = 0; i < 80 && !confirm; i++) { await sleep(250); const c = (await app.targets()).find((x) => x.title === 'popup-confirm'); if (c && fs.existsSync(out)) { const p = await new Page(c).open(); if (new RegExp(name.replace('.', '\\.')).test(await p.eval('document.body.innerText'))) confirm = p; } }
        assert.ok(fs.existsSync(out) && fs.statSync(out).size > 1000, `PDF ${name} written`);
        assert.ok(confirm, `the "export finished" popup names ${name}`);
        await confirm.eval(`document.querySelector('[data-action="choice"][data-value="cancel"]').click(); 1`);
        await sleep(600);
      };
      /** The render window's own view of itself (its label, shown, title bar, size). */
      const windowOf = async (target) => {
        const p = await new Page(target).open();
        return p.eval(`(async () => { const I = window.__TAURI_INTERNALS__; const label = I.metadata.currentWindow.label;
          const q = (c) => I.invoke('plugin:window|' + c, { label });
          const size = await q('inner_size'); const pos = await q('outer_position');
          return JSON.stringify({ label, visible: await q('is_visible'), decorated: await q('is_decorated'), w: size.width, x: pos.x, pages: document.querySelectorAll('.pagedjs_page').length }); })()`).then(JSON.parse);
      };
      try {
        await app.run('await T.reset({ vault: true }); return 1;');
        await exportPdf('first.pdf');
        let list = await renders();
        assert.equal(list.length, 1, 'the PDF\'s window stays after the export');
        const first = await windowOf(list[0]);
        assert.ok(first.visible && first.decorated && first.x > -10000 && first.w > 400 && first.pages > 0, `an ordinary window on screen with the pages: ${JSON.stringify(first)}`);
        await exportPdf('second.pdf');
        list = await renders();
        assert.equal(list.length, 2, 'a second export leaves the first window open');
        const labels = await Promise.all(list.map(windowOf));
        assert.ok(labels.every((w) => w.visible && w.decorated), JSON.stringify(labels));
        // The user closes them (the title bar's close button = a window close).
        for (const w of labels) await app.run(`await window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: ${JSON.stringify(w.label)} }); return 1;`);
        await sleep(800);
        assert.equal((await renders()).length, 0, 'closed');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
        await app.run('await T.reset(); return 1;').catch(() => {}); // back to the start page (no vault) for the next case
      }
    },
  },
  {
    group: 'Desktop',
    name: 'Backend answers: app info (name, version, OS), first-run detection',
    async run(app) {
      const r = await app.run(`return { info: A.state.info, instance: A.state.instance, title: document.title, desktop: Boolean(window.__TAURI_INTERNALS__) };`);
      assert.ok(r.desktop, 'Tauri IPC present');
      assert.equal(r.info?.name, 'MyMarkdownMaster');
      assert.match(r.info?.version ?? '', /^\d+\.\d+\.\d+/);
      assert.ok(r.instance?.first, 'MYMARKDOWN_MULTI=1: every copy acts as the first');
      assert.match(r.title, /^MyMarkdownMaster v/);
    },
  },
  {
    group: 'Desktop',
    name: 'Sample vaults open (with their pictures, also again while open); a template tile with no vault open makes the note in "My notes"',
    async run(app) {
      const r = await app.run(`await T.reset({ fresh: true });
        if (A.app.state.vault) { await A.app.closeVault?.(); }
        A.app.showStartPage(true); await T.sleep(300);
        A.app.openSample('guide');
        await T.until(() => A.app.state.vault && !A.app.state.showStart && A.app.activePath(), 15000, 'sample vault open');
        await T.until(() => A.index.allPaths().some((p) => /.avif$/.test(p)), 15000, 'sample pictures');
        const sample = { vault: A.app.state.vault.name, path: A.app.activePath(), notes: A.index.notePaths().length, pictures: A.index.allPaths().filter((p) => /.(jpe?g|png|gif|webp|avif|bmp|svg)$/.test(p)).length };
        // The same sample again while it is open (its folder is made fresh under the open vault's watcher), then another one.
        const again = [];
        for (const id of ['guide', 'zettelkasten', 'guide']) {
          A.app.showStartPage(true); await T.sleep(300);
          const before = A.app.state.log.length;
          A.app.openSample(id);
          await T.until(() => !A.app.state.showStart && A.app.activePath(), 15000, 'sample ' + id);
          await T.sleep(400);
          again.push({ id, vault: A.app.state.vault?.name, notes: A.index.notePaths().length, log: A.app.state.log.slice(before).map((e) => e.kind + ':' + e.text) });
        }
        sample.again = again;
        await A.app.closeVault?.();
        const recent = A.app.state.recentVaults; A.app.state.recentVaults = [];
        A.app.showStartPage(true); await T.sleep(300);
        document.querySelector('[data-start="template"][data-value="daily-note"]').click();
        await T.until(() => A.app.state.vault && !A.app.state.showStart && A.app.activePath(), 15000, 'template note');
        const tpl = { vault: A.app.state.vault.name, path: A.app.activePath(), text: (A.docs.get(A.app.activePath())?.text ?? '').slice(0, 80) };
        A.app.state.recentVaults = recent;
        return { sample, tpl };`);
      assert.ok(r.sample.notes > 5, `sample vault opened: ${JSON.stringify(r.sample)}`);
      assert.ok(r.sample.pictures >= 7, `sample pictures (JPG, PNG, GIF, WebP, AVIF, BMP, SVG) written to disk: ${r.sample.pictures}`);
      for (const x of r.sample.again) { assert.ok(x.notes > 3, `sample ${x.id} again: ${JSON.stringify(x)}`); assert.ok(!x.log.some((l) => l.startsWith('error')), `no error: ${JSON.stringify(x.log)}`); }
      assert.match(r.tpl.vault, /내 메모|My notes/);
      assert.ok(r.tpl.text.startsWith('---'), 'template text written');
    },
  },
  {
    group: 'Desktop',
    name: 'Explorer tab: Favorites, the user home and drives from Rust; a folder expands lazily (read-only)',
    async run(app) {
      const r = await app.run(`await T.reset({ vault: true });
        A.app.updateSettings({ favorites: [] });
        const places = await window.__TAURI_INTERNALS__.invoke('explorer_places');
        A.app.setLeftTab('explorer');
        await T.until(() => document.querySelector('#left-panel .xp-place'), 8000, 'places');
        const home = document.querySelector('#left-panel .xp-place');
        home.click();
        await T.until(() => document.querySelectorAll('#left-panel .xp-row').length > places.length, 8000, 'home listed');
        const sections = [...document.querySelectorAll('#left-panel .xp-section')].map((s) => s.dataset.xpSection);
        const rows = document.querySelectorAll('#left-panel .xp-row').length;
        home.click(); A.app.setLeftTab('files');
        return { places: places.map((p) => p.id), sections, rows };`);
      assert.ok(r.places.includes('home'), 'home place');
      assert.ok(r.places.includes('drive'), 'a drive');
      assert.deepEqual(r.sections, ['favorites', 'home', 'drives']);
      assert.ok(r.rows > r.places.length);
    },
  },
  ...cases.filter((c) => c.desktop),
  {
    group: 'Desktop',
    name: 'Every popup is its own OS window: theme drop-down, command palette, name prompt, print',
    async run(app) {
      const opened = {};
      const openers = {
        menu: `A.run('themeMenu'); return 1;`,
        suggest: `A.run('commandPalette'); return 1;`,
        prompt: `A.run('newFolder'); return 1;`,
        print: `A.run('print'); return 1;`,
      };
      await app.run(`await T.reset({ vault: true }); return 1;`);
      for (const [kind, open] of Object.entries(openers)) {
        await app.run(open);
        const end = Date.now() + 15000;
        let found = null;
        while (Date.now() < end && !found) { found = (await app.targets()).find((t) => t.title === `popup-${kind}` || String(t.url).includes(`popup=${kind}`)); if (!found) await sleep(200); }
        const inPage = await app.run(`return Boolean(document.querySelector('.web-popup-${kind}, .suggest-layer'));`);
        opened[kind] = Boolean(found) && !inPage;
        await app.run(`await A.popups.close(${JSON.stringify(kind)}); return 1;`);
        await sleep(300);
      }
      assert.deepEqual(opened, { menu: true, suggest: true, prompt: true, print: true });
    },
  },
  {
    group: 'Desktop',
    name: 'Popups open and close as their own OS windows (popup-about, popup-settings)',
    async run(app) {
      for (const kind of ['about', 'settings']) {
        await app.run(`A.popups.open(${JSON.stringify(kind)}, ${kind === 'settings' ? "{ tab: 'general' }" : '{}'}); return 1;`);
        const end = Date.now() + 15000;
        let found = null;
        while (Date.now() < end && !found) { found = (await app.targets()).find((t) => t.title === `popup-${kind}` || String(t.url).includes(`popup=${kind}`)); if (!found) await sleep(200); }
        assert.ok(found, `popup-${kind} window target`);
        await app.run(`await A.popups.close(${JSON.stringify(kind)}); return 1;`);
      }
    },
  },
];
