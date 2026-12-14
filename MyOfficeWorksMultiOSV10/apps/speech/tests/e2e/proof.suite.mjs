// Proofing package E2E: spelling (squiggles, right-click, F7 pane), AI grammar / Korean,
// language, translate, word count, thesaurus, lookup, accessibility fixes, reading order (real
// drag), Design Suggestions, dictation and the presenter coach (mock recogniser), read aloud (mock
// synthesis), outline / DOCX import through the real file chooser, AI organize / add slide.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';
import { zipStore } from '../../src/js/io/zip.js';

function fakeAi() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [{ name: 'fake-model:1b' }] })); return; }
      if (!req.url.startsWith('/api/chat')) { res.writeHead(404).end(); return; }
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        const prompt = JSON.parse(body).messages.at(-1).content;
        let answer = 'OK';
        if (/careful proofreader/.test(prompt)) {
          const m = /(\d+): [^\n]*have went/.exec(prompt);
          answer = JSON.stringify({ issues: m ? [{ i: Number(m[1]), text: 'have went', suggestion: 'have gone', reason: 'verb form' }] : [] });
        } else if (/한국어 교정/.test(prompt)) {
          const m = /(\d+): [^\n]*됬습니다/.exec(prompt);
          answer = JSON.stringify({ issues: m ? [{ i: Number(m[1]), text: '됬습니다', suggestion: '됐습니다', reason: '맞춤법' }] : [] });
        } else if (/^Thesaurus for/.test(prompt)) answer = JSON.stringify({ senses: [{ sense: 'very large', synonyms: ['huge', 'enormous', 'vast'] }], antonyms: ['tiny'] });
        else if (/dictionary entry/.test(prompt)) answer = 'adjective /bɪɡ/ 1. large in size.';
        else if (/Translate each string of this JSON array/.test(prompt)) {
          const arr = JSON.parse(prompt.slice(prompt.lastIndexOf('\n[') + 1));
          answer = JSON.stringify({ items: arr.map((s) => (/<r\d+>/.test(s) ? s.replace(/<r(\d+)>([\s\S]*?)<\/r\1>/g, (m0, n, x) => `<r${n}>ES ${x}</r${n}>`) : `ES ${s}`)) });
        } else if (/Organize this presentation/.test(prompt)) answer = JSON.stringify({ sections: [{ name: 'Opening', slides: [1] }, { name: 'Main', slides: [3, 2] }], reason: 'Story order.' });
        else if (/Write one new slide about/.test(prompt)) answer = JSON.stringify({ title: 'Solar power', bullets: ['Cheap', 'Clean'], notes: 'Say it.' });
        else if (/Rank these slide design ideas/.test(prompt)) answer = JSON.stringify({ order: ['dark', 'cards'] });
        else if (/presentation coach/.test(prompt)) answer = '- Slow down\n- Pause';
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        for (const part of answer.match(/[\s\S]{1,16}/g) || ['']) res.write(`${JSON.stringify({ message: { role: 'assistant', content: part }, done: false })}\n`);
        res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true })}\n`);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

function makeDocx(dir) {
  const enc = (s) => new TextEncoder().encode(s);
  const p = (style, text) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const styles = '<w:styles><w:style w:styleId="Heading1"><w:name w:val="heading 1"/></w:style><w:style w:styleId="Heading2"><w:name w:val="heading 2"/></w:style><w:style w:styleId="Title"><w:name w:val="Title"/></w:style></w:styles>';
  const doc = `<w:document><w:body>${p('Title', 'Word Deck')}${p('Heading1', 'First topic')}${p('Heading2', 'Point A')}${p('Heading2', 'Point B')}${p('', 'Body text for the notes.')}${p('Heading1', 'Second topic')}${p('Heading2', 'Point C')}</w:body></w:document>`;
  const bytes = zipStore([{ name: '[Content_Types].xml', data: enc('<Types/>') }, { name: 'word/document.xml', data: enc(doc) }, { name: 'word/styles.xml', data: enc(styles) }]);
  const f = path.join(dir, 'outline-test.docx');
  fs.writeFileSync(f, bytes);
  return f;
}

export async function run(url, test) {
  const ai = await fakeAi();
  const aiUrl = `http://127.0.0.1:${ai.address().port}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-proof-'));
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', ai: { provider: 'localAi', localAiUrl: '${aiUrl}', localAiModel: '' } })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
    const click = async (x, y, extra = {}) => { await mouse('mousePressed', x, y, extra); await mouse('mouseReleased', x, y, extra); };
    const center = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
    const clickSel = async (sel) => { const c = await center(sel); ok(c, `no ${sel}`); await click(c[0], c[1]); await sleep(150); };
    const clickText = async (sel, text) => {
      const c = await E(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find(x => x.textContent.trim().includes(${JSON.stringify(text)})); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      if (!c) throw new Error(`no ${sel} "${text}" — have: ${JSON.stringify(await E(`[...document.querySelectorAll(${JSON.stringify(sel)})].map(x => x.textContent.trim()).slice(0, 12)`))}`);
      await click(c[0], c[1]); await sleep(150);
    };
    const key = async (k, code, vk, modifiers = 0) => {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    };
    // the Spelling pane: step with Next until the given word is the current issue
    const gotoIssue = async (word, max = 12) => {
      for (let i = 0; i < max; i++) {
        if (await E('document.querySelector(".pc-word")?.textContent') === word) return;
        await clickText('.review-body .ibtn', 'Next');
        await sleep(150);
      }
      throw new Error(`issue "${word}" not reached; at "${await E('document.querySelector(".pc-word")?.textContent')}"`);
    };
    const titleText = () => E(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs.map(p => p.runs.map(r => r.text).join('')).join('\\n')`);
    const hlSize = (name) => E(`CSS.highlights.get('${name}')?.size || 0`);
    const typeInto = async (elExpr, text) => {
      // real double-click on the element, then real typing
      const c = await E(`(() => { const e = ${elExpr}; const n = document.querySelector('#canvas-slide-host .el[data-id="' + e.id + '"]'); const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      for (let i = 0; i < 3 && !(await E('!!__msm.canvas.editing')); i++) {
        await click(c[0], c[1]); await sleep(120);
        await click(c[0], c[1], { clickCount: 2 }); await sleep(300);
      }
      ok(await E('!!__msm.canvas.editing'), 'editing after double-click');
      await E('(() => { const s = getSelection(); const r = document.createRange(); r.selectNodeContents(__msm.canvas.editing.el); s.removeAllRanges(); s.addRange(r); })()');
      await p.type(text);
    };

    await test('setup', 'the page boots and a new presentation opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('(__msm.run("new"), 1)');
      await sleep(600);
      ok(await E('__msm.store.doc.slides.length') >= 1, 'doc');
      await p.waitFor('!!window.__msmProof', 5000);
      noErrors();
    });

    await test('spelling', 'misspelled words get red squiggles while typing, also in a new text box', async () => {
      await E('__msm.ops.addSlide("title-content")');
      await sleep(200);
      await typeInto(`__msm.store.slide.elements.find(e => e.placeholder === 'title')`, 'Teh quick brwn fox ');
      await p.waitFor(`(CSS.highlights.get('msm-spell')?.size || 0) >= 2`, 10000);
      await key('Escape', 'Escape', 27);
      await sleep(400);
      ok(await hlSize('msm-spell') === 2, `squiggles ${await hlSize('msm-spell')}`);
      ok(await titleText() === 'Teh quick brwn fox ', await titleText());
      noErrors();
    });

    await test('spelling', 'right-clicking a squiggled word offers suggestions and fixes it', async () => {
      const pt = await E(`(() => { const r = [...CSS.highlights.get('msm-spell')][0].getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt[0], y: pt[1], button: 'right', buttons: 2, clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt[0], y: pt[1], button: 'right', buttons: 0, clickCount: 1 });
      await sleep(300);
      const labels = await E('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].map(x => x.textContent)');
      ok(labels[0] === 'The', `menu ${labels.slice(0, 5)}`);
      ok(labels.includes('Add to Dictionary') && labels.includes('Ignore All'), 'menu rows');
      await clickText('#context-menu .ctx-item', 'The');
      await sleep(300);
      ok((await titleText()).startsWith('The quick'), await titleText());
      noErrors();
    });

    await test('spelling', 'F7 opens the Spelling pane: suggestions, Change, Add to Dictionary, Ignore All', async () => {
      await E(`(() => { const e = __msm.ops.insertText('Kwonsoft makes zorbles'); })()`);
      await sleep(100);
      await E('document.getElementById("canvas-scroll").focus()');
      await key('F7', 'F7', 118);
      await p.waitFor('!!document.querySelector(".review-pane .pc-word")', 8000);
      ok(await E('document.querySelector("#right-tabs .panel-tab.active").dataset.tab') === 'review', 'review tab');
      // first issue in document order on this slide: brwn
      ok(await E('document.querySelector(".pc-word").textContent') === 'brwn', await E('document.querySelector(".pc-word").textContent'));
      ok(await hlSize('msm-spell-current') === 1, 'current word highlighted');
      await clickText('.proof-sug', 'brown');
      await clickText('.review-body .ibtn', 'Change');
      await sleep(400);
      ok(await titleText() === 'The quick brown fox ', await titleText());
      // Kwonsoft → Add to Dictionary
      await gotoIssue('Kwonsoft');
      await clickText('.review-body .ibtn', 'Add to Dictionary');
      await sleep(300);
      ok((await E('JSON.parse(localStorage.getItem("msm.settings")).proof.customWords')).includes('Kwonsoft'), 'saved in the custom dictionary');
      await gotoIssue('zorbles');
      await clickText('.review-body .ibtn', 'Ignore All');
      await sleep(300);
      ok(!(await E('[...(CSS.highlights.get("msm-spell") || [])].map(r => r.toString()).join()')).includes('zorbles'), 'ignored word not squiggled');
      noErrors();
    });

    await test('spelling', 'AI grammar & style and Korean spelling checks add blue findings that can be applied', async () => {
      await E(`__msm.ops.insertText('We have went home')`);
      await E(`__msm.ops.insertText('회의가 끝나게 됬습니다')`);
      await sleep(200);
      await clickText('.review-body .ibtn', 'Grammar & style: this slide');
      await p.waitFor('document.querySelector(".review-body .proof-note.warn")', 8000);
      ok(await hlSize('msm-grammar') >= 1, 'blue squiggle');
      await gotoIssue('have went');
      ok(/AI/.test(await E('document.querySelector(".pc-kind").textContent')), 'AI grammar issue shown');
      await clickText('.review-body .ibtn', 'Change');
      await sleep(300);
      ok(await E(`__msm.store.slide.elements.some(e => e.text && e.text.paragraphs[0].runs.map(r => r.text).join('') === 'We have gone home')`), 'applied');
      await clickText('.review-body .ibtn', 'Korean spelling: this slide');
      await p.waitFor('/found/.test(document.querySelector(".review-body .proof-note.warn")?.textContent || "")', 8000);
      await gotoIssue('됬습니다');
      await clickText('.review-body .ibtn', 'Change');
      await sleep(300);
      ok(await E(`__msm.store.slide.elements.some(e => e.text && e.text.paragraphs[0].runs.map(r => r.text).join('').includes('됐습니다'))`), 'Korean fix applied');
      noErrors();
    });

    await test('language', 'Review › Language marks the selected text; "do not check" removes its squiggles', async () => {
      const id = await E(`__msm.ops.insertText('Bonjour mispelt').id`);
      await sleep(300);
      ok(await E(`[...(CSS.highlights.get('msm-spell') || [])].some(r => r.toString() === 'mispelt')`), 'squiggled before');
      await E(`__msm.store.select(['${id}']); __msm.run('proofLanguage')`);
      await p.waitFor('!!document.querySelector("#proof-lang-overlay.visible")', 5000);
      await clickSel('#proof-lang-overlay .proof-lang-btn');
      await sleep(200);
      await p.type('fran');
      await key('Enter', 'Enter', 13);
      await sleep(150);
      await clickSel('#proof-lang-overlay .dlg-check input');
      await clickSel('#proof-lang-overlay .dialog-footer button.primary');
      await sleep(300);
      const r = await E(`__msm.store.slide.elements.find(e => e.id === '${id}').text.paragraphs[0].runs[0]`);
      ok(r.lang === 'fr-FR' && r.noProof === true, JSON.stringify(r));
      ok(!(await E(`[...(CSS.highlights.get('msm-spell') || [])].some(r => r.toString() === 'mispelt')`)), 'no squiggle after');
      noErrors();
    });

    await test('translate', 'Translate the slide keeps formatting and marks the language', async () => {
      await E(`(() => { __msm.ops.addSlide('title-content'); const t = __msm.store.slide.elements.find(e => e.placeholder === 'title'); __msm.store.change('x', () => { t.text.paragraphs[0].runs = [{ ...t.text.paragraphs[0].runs[0], text: 'Hello ' }, { ...t.text.paragraphs[0].runs[0], text: 'world', i: true }]; }); __msm.store.slide.notes = 'Note text'; })()`);
      await E('(__msm.run("translate"), 1)');
      await p.waitFor('!!document.querySelector("#proof-translate-overlay.visible")', 5000);
      await clickSel('#proof-translate-overlay .proof-lang-btn');
      await p.type('spanish'); await key('Enter', 'Enter', 13); await sleep(100);
      await clickSel('#proof-translate-overlay [data-scope="slide"]');
      await clickSel('#proof-translate-overlay .dialog-footer button.primary');
      await p.waitFor(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs[0].runs.map(r => r.text).join('') === 'ES Hello ES world'`, 8000);
      const runs = await E(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs[0].runs`);
      ok(runs[1].i === true && runs[1].lang === 'es-ES', JSON.stringify(runs));
      ok(await E('__msm.store.slide.notes') === 'ES Note text', 'notes translated');
      await E('(__msm.run("undo"), 1)');
      ok(await titleText() === 'Hello world', 'undo');
      noErrors();
    });

    await test('statistics', 'Word Count shows totals and a row per slide', async () => {
      await E('(__msm.run("wordCount"), 1)');
      await p.waitFor('!!document.querySelector("#proof-stats-overlay.visible")', 5000);
      const n = await E('document.querySelectorAll("#proof-stats-overlay .proof-stat").length');
      ok(n >= 12, `tiles ${n}`);
      ok(await E('document.querySelectorAll("#proof-stats-overlay tbody tr").length') === await E('__msm.store.doc.slides.length'), 'rows');
      await clickSel('#proof-stats-overlay .dialog-close-btn');
      noErrors();
    });

    await test('lookup', 'Thesaurus (Shift+F7) lists synonyms and replaces the selected word; Define answers', async () => {
      const id = await E(`__msm.ops.insertText('a big plan').id`);
      await E(`(() => { __msm.canvas.beginEdit('${id}'); const n = __msm.canvas.editing.el.querySelector('span').firstChild; const r = document.createRange(); r.setStart(n, 2); r.setEnd(n, 5); const s = getSelection(); s.removeAllRanges(); s.addRange(r); })()`);
      await key('F7', 'F7', 118, 8);
      await p.waitFor('document.querySelectorAll(".proof-chip").length >= 3', 8000);
      ok(/Offline thesaurus/.test(await E('document.querySelector(".review-body").textContent')), 'offline thesaurus used');
      // exact chip ("ample", not a longer word containing it); keep the text selection until the click
      // measured until it stays put and is the element under its centre (the pane can still be laying out its chips)
      const chip = await E(`(async () => { let last = null; for (let i = 0; i < 30; i++) { const el = [...document.querySelectorAll('.proof-chip')].find((x) => x.textContent.trim() === 'ample'); if (el) { if (!last) el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const c = [r.left + r.width / 2, r.top + r.height / 2]; const top = document.elementFromPoint(c[0], c[1]); if (last && Math.abs(last[0] - c[0]) < 0.5 && Math.abs(last[1] - c[1]) < 0.5 && top && (top === el || el.contains(top))) return c; last = c; } await new Promise((res) => setTimeout(res, 100)); } return last; })()`);
      ok(chip, 'ample chip');
      const underChip = await E(`(() => { const el = document.elementFromPoint(${chip[0]}, ${chip[1]}); return el ? el.tagName + '.' + el.className + '#' + el.id + ' in ' + (el.closest('[id]')?.id || '') : 'none'; })()`);
      await click(chip[0], chip[1]);
      await p.waitFor(`__msm.store.slide.elements.find(e => e.id === '${id}').text.paragraphs[0].runs.map(r => r.text).join('').includes('ample') || (__msm.canvas.editing && __msm.canvas.editing.el.textContent.includes('ample'))`, 3000).catch(() => {});
      await sleep(200);
      await E('__msm.canvas.endEdit()');
      ok(await E(`__msm.store.slide.elements.find(e => e.id === '${id}').text.paragraphs[0].runs.map(r => r.text).join('')`) === 'a ample plan', `replaced (under: ${underChip}): ${await E(`__msm.store.slide.elements.find(e => e.id === '${id}').text.paragraphs[0].runs.map(r => r.text).join('')`)}`);
      await clickText('.review-body .ibtn', 'Ask the AI for more');
      await p.waitFor('[...document.querySelectorAll(".proof-chip")].some(x => x.textContent === "enormous") && /AI thesaurus/.test(document.querySelector(".review-body").textContent)', 8000);
      await E('(__msm.run("define"), 1)');
      await sleep(100);
      await E(`(() => { const i = document.querySelector('.review-body .proof-input'); i.value = 'big'; })()`);
      await clickText('.review-body .ibtn', 'Define');
      await p.waitFor('/large in size/.test(document.querySelector(".proof-answer")?.textContent || "")', 8000);
      noErrors();
    });

    await test('accessibility', 'the checker lists issues by severity and Fix buttons repair them', async () => {
      await E(`(async () => { __msm.ops.addSlide('title-only'); __msm.ops.insertTable(2, 2); const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4nGP4z8DwnwEJMBHmAABZ2wUDOUnc8QAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)); await __msm.files.addImageBytes(png, 'dot.png'); __msm.store.change('t', () => { const t = __msm.store.slide.elements.find(e => e.type === 'table'); t.style.header = false; }); })()`);
      await sleep(300);
      await E('(__msm.run("accessibility"), 1)');
      await p.waitFor('document.querySelectorAll("#checker-pane .a11y-item").length > 0', 8000);
      const kinds = await E('[...document.querySelectorAll("#checker-pane .a11y-item")].map(x => x.dataset.kind)');
      for (const k of ['altText', 'noTitle', 'tableHeader']) ok(kinds.includes(k), `${k} in ${kinds}`);
      const idx = await E('__msm.store.slideIndex');
      // fix: header row
      await clickSel(`#checker-pane .a11y-item[data-kind="tableHeader"] [data-fix="addHeader"]`);
      await sleep(300);
      ok(await E(`__msm.store.doc.slides[${idx}].elements.find(e => e.type === 'table').style.header`) === true, 'header row');
      // fix: decorative picture
      await clickSel(`#checker-pane .a11y-item[data-kind="altText"] [data-fix="decorative"]`);
      await sleep(300);
      ok(await E(`__msm.store.doc.slides[${idx}].elements.find(e => e.type === 'image').alt.decorative`) === true, 'decorative');
      ok(!(await E('[...document.querySelectorAll("#checker-pane .a11y-item")].some(x => x.dataset.kind === "tableHeader")')), 'checker refreshed');
      noErrors();
    });

    await test('accessibility', 'Reading Order pane: dragging a row changes the reading order but not the z-order', async () => {
      await E(`(() => { __msm.ops.addSlide('title-content'); const s = __msm.store.slide; __msm.store.change('t', () => { s.elements[0].text.paragraphs[0].runs[0].text = 'Order'; s.elements[1].text.paragraphs[0].runs[0].text = 'Body'; }); })()`);
      await E('(__msm.run("readingOrder"), 1)');
      await p.waitFor('document.querySelectorAll(".ro-row").length === 2', 5000);
      const z = await E('__msm.store.slide.elements.map(e => e.id)');
      const [x1, y1] = await center('.ro-row:nth-child(2) .ro-label');
      const [, y0] = await center('.ro-row:nth-child(1) .ro-label');
      await mouse('mousePressed', x1, y1);
      for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x1, y1 + ((y0 - 14 - y1) * i) / 8);
      await mouse('mouseReleased', x1, y0 - 14);
      await sleep(300);
      ok(JSON.stringify(await E('__msm.store.slide.readingOrder')) === JSON.stringify([z[1], z[0]]), `order ${JSON.stringify(await E('__msm.store.slide.readingOrder'))}`);
      ok(JSON.stringify(await E('__msm.store.slide.elements.map(e => e.id)')) === JSON.stringify(z), 'z-order unchanged');
      await clickText('.review-body .ibtn', 'Order by layout');
      await sleep(200);
      ok((await E('__msm.store.slide.readingOrder'))[0] === z[0], 'title first again');
      noErrors();
    });

    await test('designSuggest', 'Design Suggestions shows at least 8 live thumbnails; a click applies one and undo restores', async () => {
      await E(`(() => { __msm.ops.addSlide('title-content'); const s = __msm.store.slide; __msm.store.change('t', () => { s.elements[0].text.paragraphs[0].runs[0].text = 'Plan'; const p0 = s.elements[1].text.paragraphs[0]; s.elements[1].text.paragraphs = ['One', 'Two', 'Three'].map(x => ({ ...p0, runs: [{ ...p0.runs[0], text: x }] })); }); })()`);
      await E('(__msm.run("designSuggest"), 1)');
      await p.waitFor('document.querySelectorAll(".suggest-card .slide-scaled").length >= 8', 8000);
      const before = await E('JSON.stringify(__msm.store.slide.elements)');
      await clickSel('.suggest-card[data-variant="cards"]');
      await sleep(300);
      ok(await E('__msm.store.slide.elements.filter(e => e.designSuggest === "item").length') === 3, 'cards applied');
      await E('(__msm.run("undo"), 1)');
      ok(await E('JSON.stringify(__msm.store.slide.elements)') === before, 'undo');
      await clickText('.review-body .ibtn', 'Rank with AI');
      await p.waitFor('document.querySelector(".suggest-card")?.dataset.variant === "dark"', 8000);
      noErrors();
    });

    await test('designSuggest', 'inserting a picture opens Design Suggestions automatically', async () => {
      await E('(__msm.run("spelling"), 1)');
      await sleep(200);
      await E(`(async () => { const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4nGP4z8DwnwEJMBHmAABZ2wUDOUnc8QAAAABJRU5ErkJggg=='), c => c.charCodeAt(0)); await __msm.files.addImageBytes(png, 'dot.png'); })()`);
      await p.waitFor('document.querySelector(".review-mode.active")?.dataset.mode === "designSuggest"', 5000);
      await p.waitFor('document.querySelectorAll(".suggest-card").length >= 8', 5000);
      noErrors();
    });

    // a recogniser the tests drive (the real Web Speech API has no service in headless browsers)
    const installSpeechMock = () => E(`(() => { window.__msmSpeechMock = { active: null, create(o) { const r = { engine: 'mock', start() { window.__msmSpeechMock.active = o; o.onState?.(true); }, stop() { if (window.__msmSpeechMock.active === o) window.__msmSpeechMock.active = null; o.onState?.(false); } }; return r; }, say(text, final = true) { window.__msmSpeechMock.active?.onText(text, final); } }; return 1; })()`);

    await test('speech', 'Dictate types recognised speech into the text box, with punctuation commands', async () => {
      await installSpeechMock();
      await E(`(() => { const e = __msm.ops.insertText(''); __msm.store.select([e.id]); window.__dictId = e.id; })()`);
      await E('(__msm.run("dictate"), 1)');
      await p.waitFor('!!document.querySelector(".dictation-bar") && !!window.__msmSpeechMock.active', 5000);
      await E(`__msmSpeechMock.say('hello', false)`);
      ok(/hello/.test(await E('document.querySelector(".db-interim").textContent')), 'interim shown');
      await E(`__msmSpeechMock.say('hello world'); __msmSpeechMock.say('period'); __msmSpeechMock.say('new line'); __msmSpeechMock.say('second line')`);
      await sleep(200);
      await clickSel('.dictation-bar .db-stop');
      await E('__msm.canvas.endEdit()');
      const paras = await E(`__msm.store.slide.elements.find(e => e.id === window.__dictId).text.paragraphs.map(p => p.runs.map(r => r.text).join(''))`);
      ok(paras[0] === 'hello world.' && paras[1] === 'second line', JSON.stringify(paras));
      ok(!(await E('!!document.querySelector(".dictation-bar")')), 'bar closed');
      noErrors();
    });

    await test('speech', 'Read Aloud speaks the slide in reading order and highlights the word being read', async () => {
      await E(`(() => {
        const spoken = window.__spoken = [];
        const mock = { speaking: false, getVoices: () => [{ name: 'Mock Voice', lang: 'en-US', localService: true, default: true }], speak(u) { spoken.push(u.text); this.speaking = true; setTimeout(() => { u.onstart?.(); u.onboundary?.({ name: 'word', charIndex: 0, charLength: Math.max(1, u.text.indexOf(' ')) }); window.__readHl = CSS.highlights.get('msm-read')?.size || 0; setTimeout(() => { this.speaking = false; u.onend?.(); }, 30); }, 20); }, cancel() { this.speaking = false; }, pause() {}, resume() {} };
        Object.defineProperty(window, 'speechSynthesis', { value: mock, configurable: true });
        __msm.ops.addSlide('title-content'); const s = __msm.store.slide;
        __msm.store.change('t', () => { s.elements[0].text.paragraphs[0].runs[0].text = 'Reading title'; s.elements[1].text.paragraphs[0].runs[0].text = 'Body words here'; s.readingOrder = [s.elements[1].id, s.elements[0].id]; });
        __msm.store.select([]);
      })()`);
      await E('(__msm.run("readAloudPane"), 1)');
      await p.waitFor('!!document.querySelector(".review-body .proof-range")', 5000);
      await clickText('.review-body .ibtn', 'Read selection / slide');
      await p.waitFor('window.__spoken.length === 2', 5000);
      ok(JSON.stringify(await E('window.__spoken')) === JSON.stringify(['Body words here', 'Reading title']), JSON.stringify(await E('window.__spoken')));
      ok(await E('window.__readHl') === 1, 'word highlighted');
      noErrors();
    });

    await test('coach', 'Rehearse with Coach: live feedback over the show and a report with pace, fillers and reading', async () => {
      await installSpeechMock();
      await E(`(() => { const s = __msm.store.doc.slides[0]; })()`);
      await E('(__msm.run("rehearseCoach"), 1)');
      await p.waitFor('!!document.querySelector("#coach-start-overlay.visible")', 5000);
      await clickSel('#coach-start-overlay .dialog-footer button.primary');
      await p.waitFor('!!document.getElementById("inline-show") && !!window.__msmSpeechMock.active', 8000);
      const slide0 = await E(`__msm.store.doc.slides[0].elements.filter(e => e.text).map(e => e.text.paragraphs.map(p => p.runs.map(r => r.text).join('')).join(' ')).join(' ')`);
      await E(`__msmSpeechMock.say('um so um this is basically the start you know')`);
      await E(`__msmSpeechMock.say(${JSON.stringify(slide0)})`);
      await sleep(1200);
      ok(await E('!!document.querySelector(".coach-hud")'), 'live hud');
      await key('Escape', 'Escape', 27);
      await p.waitFor('!!document.querySelector("#coach-report-overlay.visible")', 8000);
      const vals = await E('[...document.querySelectorAll("#coach-report-overlay .coach-tile .ct-val")].map(x => x.textContent)');
      ok(Number(vals[3]) >= 3, `fillers ${vals}`);
      ok(await E('document.querySelectorAll("#coach-report-overlay .proof-table tbody tr").length') >= 1, 'per-slide rows');
      await clickText('#coach-report-overlay .dialog-footer button', 'AI coaching tips');
      await p.waitFor('/Slow down/.test(document.querySelector("#coach-report-overlay .coach-report").textContent)', 8000);
      await E('document.querySelectorAll(".dialog-overlay.visible").forEach(o => o.querySelector(".dialog-close-btn")?.click())');
      await sleep(200);
      await E('document.querySelectorAll(".dialog-overlay.visible").forEach(o => o.querySelector(".dialog-close-btn")?.click())');
      noErrors();
    });

    await test('outline', 'New from DOCX Document or Outline reads a .docx through the file chooser and builds slides', async () => {
      const file = makeDocx(tmp);
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      const chosen = (() => { const pr = new Promise((res, rej) => { p.on('Page.fileChooserOpened', res); setTimeout(() => rej(new Error('the file chooser did not open')), 15000); }); pr.catch(() => {}); return pr; })();
      // through the File menu with real clicks (a file chooser needs a user gesture)
      await clickSel('#menubar-file');
      await p.waitFor('document.querySelectorAll("#context-menu .ctx-item").length > 3', 5000);
      await clickText('#context-menu .ctx-item', 'New from DOCX Document or Outline');
      const ev = await Promise.race([chosen, sleep(5000).then(() => null)]);
      ok(ev, 'file chooser opened');
      await p.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId });
      await p.waitFor('!!document.querySelector("#outline-import-overlay.visible")', 8000);
      ok(/3 slides/.test(await E('document.querySelector("#outline-import-overlay .proof-count").textContent')), await E('document.querySelector("#outline-import-overlay .proof-count").textContent'));
      await clickSel('#outline-import-overlay .dialog-footer button.primary');
      await p.waitFor('__msm.store.doc.title === "Word Deck"', 8000);
      const titles = await E(`__msm.store.doc.slides.map(s => (s.elements.find(e => e.placeholder === 'title')?.text.paragraphs[0].runs[0].text) || '')`);
      ok(JSON.stringify(titles) === JSON.stringify(['Word Deck', 'First topic', 'Second topic']), JSON.stringify(titles));
      ok(await E('__msm.store.doc.slides[1].notes') === 'Body text for the notes.', 'notes');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
      noErrors();
    });

    await test('ai', 'AI Organize slides sets sections and order; Add a slide about… inserts a slide', async () => {
      await E('(__msm.run("aiOrganize"), 1)');
      await p.waitFor('!!document.querySelector("#ai-organize-overlay.visible")', 8000);
      const ids = await E('__msm.store.doc.slides.map(s => s.id)');
      await clickSel('#ai-organize-overlay .dialog-footer button.primary');
      await sleep(300);
      ok(JSON.stringify(await E('__msm.store.doc.slides.map(s => s.id)')) === JSON.stringify([ids[0], ids[2], ids[1]]), 'order');
      ok(JSON.stringify(await E('__msm.store.doc.sections.map(s => s.name)')) === JSON.stringify(['Opening', 'Main']), 'sections');
      const n = await E('__msm.store.doc.slides.length');
      await E('(__msm.run("aiAddSlide"), 1)');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible input[type=text]")', 5000);
      await E('document.querySelector(".dialog-overlay.visible input[type=text]").focus()');
      await p.type('solar energy');
      await clickSel('.dialog-overlay.visible .dialog-footer button.primary');
      await p.waitFor(`__msm.store.doc.slides.length === ${n + 1}`, 8000);
      ok(await E(`__msm.store.slide.elements.find(e => e.placeholder === 'title').text.paragraphs[0].runs[0].text`) === 'Solar power', 'new slide');
      noErrors();
    });

    await test('grammar', 'View › Check Grammar toggles grammar squiggles; Settings › Proofing follows the same setting', async () => {
      await E(`(() => { __msm.ops.addSlide('blank'); __msm.ops.insertText('They was here and this is is fine'); __msm.store.select([]); })()`);
      await p.waitFor(`(CSS.highlights.get('msm-grammar')?.size || 0) >= 2`, 8000);
      const openView = async () => { await clickSel('#menubar-view'); await p.waitFor('document.querySelectorAll("#context-menu .ctx-item").length > 3', 5000); };
      await openView();
      const row = await E(`(() => { const it = [...document.querySelectorAll('#context-menu .ctx-item')].find(x => x.textContent.includes('Check Grammar')); return it ? { checked: !!it.querySelector('.ctx-checkmark') || it.classList.contains('checked') || /✓/.test(it.textContent), icon: !!it.querySelector('.ctx-icon svg') } : null; })()`);
      ok(row && row.icon, 'Check Grammar row with an icon');
      await clickText('#context-menu .ctx-item', 'Check Grammar');
      await p.waitFor("(__msm.settings.get('proof') || {}).grammarCheck === false", 3000).catch(() => {});
      // headless only: the menu can be closed again just after it opens — open View once more
      if ((__msm => 0)() === 0 && await E("(__msm.settings.get('proof') || {}).grammarCheck !== false")) { await openView(); await clickText('#context-menu .ctx-item', 'Check Grammar'); await p.waitFor("(__msm.settings.get('proof') || {}).grammarCheck === false", 3000).catch(() => {}); }
      await sleep(300);
      ok(await E(`(__msm.settings.get('proof') || {}).grammarCheck`) === false, 'setting off');
      ok(await hlSize('msm-grammar') === 0, 'grammar squiggles gone');
      // the settings tab shows it off, and turning it on there brings the squiggles back
      await E('(__msm.run("proofSettings"), 1)');
      await p.waitFor('!!document.querySelector("#settings-overlay .proof-dict-list")', 5000);
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=grammar]').click()`); await sleep(300);   // Grammar & style is a tab of its own
      const idx = await E(`[...document.querySelectorAll('#settings-overlay .settings-row')].findIndex(r => r.textContent.startsWith('Check grammar'))`);
      ok(idx >= 0, 'grammar row in settings');
      ok(await E(`document.querySelectorAll('#settings-overlay .settings-row')[${idx}].querySelector('input').checked`) === false, 'settings show off');
      await E(`document.querySelectorAll('#settings-overlay .settings-row')[${idx}].querySelector('input').scrollIntoView({ block: 'center' })`);
      const c = await E(`(() => { const r = document.querySelectorAll('#settings-overlay .settings-row')[${idx}].querySelector('input').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await click(c[0], c[1]);
      await sleep(400);
      ok(await E(`(__msm.settings.get('proof') || {}).grammarCheck`) === true, 'setting on again');
      ok(await E(`!!document.querySelector('#settings-overlay .proof-rule-grid')`), 'rule checkboxes shown');
      await clickSel('#settings-overlay .dialog-close-btn');
      await p.waitFor(`(CSS.highlights.get('msm-grammar')?.size || 0) >= 2`, 8000);
      await openView();
      ok(await E(`[...document.querySelectorAll('#context-menu .ctx-item')].some(x => x.textContent.includes('Check Spelling as You Type'))`), 'spelling toggle in View');
      await E('ContextMenu.hide()');
      noErrors();
    });

    await test('settings', 'Settings › Proofing shows the custom dictionary and turning off check-as-you-type removes squiggles', async () => {
      await E(`__msm.ops.insertText('anothr typo')`);
      await sleep(400);
      ok(await hlSize('msm-spell') >= 1, 'squiggles on');
      await E('(__msm.run("proofSettings"), 1)');
      await p.waitFor('!!document.querySelector("#settings-overlay .proof-dict-list")', 5000);
      ok(/Kwonsoft/.test(await E('document.querySelector("#settings-overlay .proof-dict-list").textContent')), 'custom word listed');
      await clickSel('#settings-overlay .settings-row input[type=checkbox]');
      await p.waitFor(`(CSS.highlights.get('msm-spell')?.size || 0) === 0`, 5000).catch(() => {});
      ok(await hlSize('msm-spell') === 0, 'squiggles off');
      await clickSel('#settings-overlay .settings-row input[type=checkbox]');
      await clickSel('#settings-overlay .dialog-close-btn');
      // the check runs again when the page is idle: wait for it instead of a fixed pause
      await p.waitFor(`(CSS.highlights.get('msm-spell')?.size || 0) >= 1`, 8000).catch(() => {});
      ok(await hlSize('msm-spell') >= 1, 'squiggles back');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    ai.close();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* */ }
  }
}
