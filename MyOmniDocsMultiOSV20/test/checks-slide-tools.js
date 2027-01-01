// The presentation's dates, links, web video, recordings, themes, sizes, comments, reviewing and exports
// (loaded by test/checks.js, which passes its helpers).
import { kit } from './checks-slide-plus.js';

export default function checks(h) {
  const { expect, until, mod } = h;
  const { app, deck, run, sel, find, same, field, shape, table, settle, near, textOf, reopen, inDialog } = kit(h);
  const G = 'slide tools';
  const node = (e, id = sel().id) => e.canvas.querySelector(`.sp-el[data-id="${id}"]`);
  const act = async (a, side = 'right') => { const b = await until(() => document.querySelector(`#${side}-panel [data-act="${a}"]`), 3000, `${a} in the panel`); b.click(); await settle(); };
  const bottomAct = async (a) => { const b = await until(() => [...document.querySelectorAll(`[data-act="${a}"]`)].find((x) => x.closest('.access-row')), 3000, a); b.click(); await settle(); };
  const key = (k) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
  const show = () => document.querySelector('.slideshow');
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const set = (box, name, value) => { const f = box.querySelector(name); expect(f, () => `no ${name}`); if (f.type === 'checkbox') f.checked = value; else f.value = value; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); };
  /** A quiet microphone and a moving picture: streams without devices. */
  const sound = () => {
    const track = new MediaStreamTrackGenerator({ kind: 'audio' }); const out = track.writable.getWriter(); let n = 0;
    const timer = setInterval(() => { if (track.readyState !== 'live' || n > 3000) { clearInterval(timer); return; } const data = Float32Array.from({ length: 480 }, (_, i) => Math.sin((n * 480 + i) / 12) * 0.2); out.write(new AudioData({ format: 'f32', sampleRate: 48000, numberOfFrames: 480, numberOfChannels: 1, timestamp: n * 10000, data })).catch(() => {}); n += 1; }, 10);
    return new MediaStream([track]);
  };
  const film = () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let n = 0; const t = setInterval(() => { g.fillStyle = `hsl(${(n += 9) % 360} 80% 50%)`; g.fillRect(0, 0, 320, 180); if (n > 3000) clearInterval(t); }, 40); return c.captureStream(25); };
  const titled = (texts) => ({ elements: texts.map((text, i) => ({ id: `t${i}${Math.round(performance.now())}`, type: 'text', placeholder: i ? 'body' : 'title', x: 50, y: 40 + i * 120, w: 700, h: 90, text: { vAlign: 'top', wrap: true, paragraphs: [{ runs: [{ text, size: 28 }] }] } })) });
  const write = (e, list) => { e.change('test', () => list.forEach((texts, i) => { if (texts) e.pres.slides[i].elements = titled(texts).elements; })); };

  /** Every grid of the left panel: six square buttons a row, the first row from edge to edge, one size in every group, every row full. */
  const gridsFull = () => {
      // Every grid: six square buttons a row, the first row from edge to edge, one size in every group.
      const sizes = new Set();
      const short = [];
      for (const g of document.querySelectorAll('#left-panel :is(.insert-tools, .insert-shapes, .tool-shape-grid, .insert-grid)')) {
        const cells = [...g.children].filter((x) => x.getBoundingClientRect().width > 0);
        if (!cells.length) continue;
        const box = g.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(g).paddingLeft) + parseFloat(getComputedStyle(g).paddingRight);
        const cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
        const row = cells.filter((x) => Math.abs(x.getBoundingClientRect().top - cells[0].getBoundingClientRect().top) < 1);
        const q = cells[0].getBoundingClientRect();
        expect(cols === 6 && row.length === Math.min(6, cells.length), () => `${g.className}: ${cols} columns, ${row.length} in the first row`);
        expect(cells.every((x) => { const r = x.getBoundingClientRect(); return Math.abs(r.width - r.height) < 1.5 && Math.abs(r.width - q.width) < 0.5; }), () => `${g.className}: buttons not square or not one size`);
        if (cells.length >= 6) expect(Math.abs(row[5].getBoundingClientRect().right - (box.right - parseFloat(getComputedStyle(g).paddingRight))) < 1.5 && Math.abs(row[0].getBoundingClientRect().left - (box.left + parseFloat(getComputedStyle(g).paddingLeft))) < 1.5, () => `${g.className}: the row does not reach its ends (${pad})`);
        sizes.add(Math.round(q.width)); if (cells.length % 6) short.push(`${g.closest('section')?.querySelector('button')?.textContent.trim() ?? g.className} ${cells.length}`);
      }
      expect(sizes.size === 1, () => `buttons of different sizes in the groups: ${[...sizes]}`);
      expect(!short.length, () => `rows not full (a group of six each): ${short.join(' | ')}`);
  };

  /** Opens the left panel on its Tools tab; returns a getter for the tab's body. */
  async function openTools() {
    app().updateSettings({ leftOpen: true });
    const tab = await until(() => document.querySelector('#left-panel [data-panel-tab="left:tools"]'), 3000, 'the Tools tab');
    tab.click(); await settle();
    await until(() => document.querySelector('#left-panel .tool-panel'), 3000, 'the Tools tab body');
    return () => document.querySelector('#left-panel .tool-panel');
  }

  return [
    [G, 'sl.dateTime', 'a date that stays up to date in the chosen form; another one that stays as it is', async () => {
      const { dateText } = await mod('/src/slide/render.js');
      const e = await deck();
      await run('sl.dateTime', { values: { format: 'datetime10', update: true } });
      const r = sel().text.paragraphs[0].runs[0];
      expect(r.field === 'datetime10', () => JSON.stringify(r));
      expect(/^\d\d:\d\d$/.test(node(e).textContent.trim()), () => node(e).textContent);
      const late = new Date(2031, 0, 5, 16, 7, 9);
      expect(dateText('datetime11', late) === '16:07:09' && dateText('datetime1', late).includes('2031'), () => dateText('datetime11', late));
      await same((p) => p.slides[0].elements.some((x) => x.text?.paragraphs[0]?.runs.some((q) => q.field === 'datetime10')), 'the time field');
      await run('sl.dateTime', { values: { format: 'datetime1', update: false } });
      expect(textOf(sel().text) === dateText('datetime1') && !sel().text.paragraphs[0].runs[0].field, () => JSON.stringify(sel().text));
    }],
    [G, 'sl.link', 'a link with a tip, a sound and what pointing does, from the dialog; e-mail', async () => {
      const e = await deck(3);
      const s = await shape(e);
      const third = e.pres.slides[2].id;
      await h.withForm('sl.link', { place: `#slide=${third}`, tip: 'To the end', hover: '#next', sound: 'b:click' });
      const x = e.find(s.id);
      expect(x.link === `#slide=${third}` && x.linkTip === 'To the end' && x.hover === '#next' && x.clickSound?.name === 'click' && x.clickSound.src.startsWith('data:'), () => JSON.stringify({ ...x, text: 0, clickSound: x.clickSound?.name }));
      await same((p) => { const q = p.slides[0].elements.find((y) => y.type === 'shape'); return (q.link === `#slide=${p.slides[2].id}` && q.linkTip === 'To the end' && q.hover === '#next' && Boolean(q.clickSound?.src)) || { link: q.link, third: p.slides[2].id, tip: q.linkTip, hover: q.hover, sound: q.clickSound?.name }; }, 'the link');
      await run('sl.link', { values: { mail: 'ann@example.com', subject: 'A & B' } });
      expect(e.find(s.id).link === 'mailto:ann@example.com?subject=A%20%26%20B', () => e.find(s.id).link);
    }, h.WEB], // (The desktop's dialog window: xtask/src/test/desktop.rs.)
    [G, 'sl.sectionZoom', 'a zoom shows a whole section and the show comes back', async () => {
      const e = await deck(5);
      e.change('test', () => { e.pres.sections = [{ name: 'One', start: 0 }, { name: 'Two', start: 2 }, { name: 'Three', start: 4 }]; });
      await run('sl.sectionZoom', { values: { section: 1 } });
      const z = sel();
      expect(z.zoom === e.pres.slides[2].id && z.zoomEnd === e.pres.slides[3].id && z.zoomBack, () => JSON.stringify(z));
      await same((p) => { const q = p.slides[0].elements.find((y) => y.type === 'zoom'); return (q.zoom === p.slides[2].id && q.zoomEnd === p.slides[3].id && q.zoomBack === true) || q; }, 'the section zoom', ['pptx', 'odp', 'ppt']);
    }],
    [G, 'sl.object', 'a file on the slide, opened and kept in every format', async () => {
      const e = await deck();
      await run('sl.object', { values: { name: 'numbers.csv', data: b64('a,b\n1,2\n') } });
      const o = sel();
      expect(o.type === 'object' && o.file === 'numbers.csv' && node(e).textContent.includes('numbers.csv'), () => JSON.stringify(o));
      await same((p) => { const q = p.slides[0].elements.find((y) => y.type === 'object'); return (q?.file === 'numbers.csv' && atob(q.src.split(',')[1]) === 'a,b\n1,2\n') || q || 'no object'; }, 'the file');
    }],
    [G, 'sl.openObject', 'opens a file of the slide in its own tab', async () => {
      await deck();
      await run('sl.object', { values: { name: 'numbers.csv', data: b64('a,b\n1,2\n') } });
      const before = app().state.docs.length;
      await run('sl.openObject');
      await until(() => app().state.docs.length > before, 5000, 'the file opened');
      expect(app().activeEditor('sheet'), 'not the spreadsheet');
      await h.closeOffice('sheet');
    }],
    [G, 'sl.openObject', 'a click on a file in the show asks first; then it is saved, nothing starts by itself', async () => {
      await deck();
      await run('sl.object', { values: { name: 'note.zip', data: b64('hello') } });
      const id = sel().id; const s = h.fakeSave();
      try {
        h.exec('sl.showStart');
        const root = await until(() => document.querySelector('.slideshow:has(.show-slide .sp-slide)'), 4000, 'the slide show');
        const click = () => root.querySelector(`.show-slide .sp-el[data-id="${id}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        click();
        const ask = await until(() => root.querySelector('[data-dialog="showObject"]'), 3000, 'the question');
        expect(!s.saved.length && !ask.querySelector('[data-dialog-button="open"]') && ask.textContent.includes('note.zip'), () => ask.textContent);
        ask.querySelector('footer [data-dialog-button="cancel"]').click(); await settle();
        expect(!s.saved.length && root.isConnected, 'something was done without a yes');
        click(); (await until(() => root.querySelector('[data-dialog="showObject"] [data-dialog-button="save"]'), 3000, 'the question')).click();
        await until(() => s.saved.length === 1, 3000, 'the file'); expect(s.saved[0].name === 'note.zip' && root.isConnected, () => JSON.stringify(s.saved));
      } finally { s.restore(); for (let i = 0; i < 4 && document.querySelector('.slideshow'); i += 1) { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle(); } }
    }, h.WEB],
    [G, 'sl.saveObject', 'writes the file of the slide out again', async () => {
      await deck();
      await run('sl.object', { values: { name: 'note.txt', data: b64('hello') } });
      const s = h.fakeSave();
      try { await run('sl.saveObject'); expect(s.saved[0]?.name === 'note.txt' && new TextDecoder().decode(s.bytes(s.saved[0])) === 'hello', () => JSON.stringify(s.saved)); } finally { s.restore(); }
    }, h.WEB],
    [G, 'sl.onlineVideo', 'a video from the web: drawn with where it is from, its player in the show', async () => {
      const { embedUrl, elementHtml } = await mod('/src/slide/render.js');
      const e = await deck();
      await run('sl.onlineVideo', { values: { url: 'https://www.example.org/watch?v=abc123' } });
      expect(sel().media.kind === 'online' && node(e).textContent.includes('example.org'), () => JSON.stringify(sel()));
      expect(embedUrl(sel().src).url === 'https://www.example.org/embed/abc123' && embedUrl('https://a.example/b.mp4').file && embedUrl('javascript:alert(1)') === null, () => JSON.stringify(embedUrl(sel().src)));
      expect(elementHtml(sel(), 1, e.pres.theme, { play: true }).includes('<iframe src="https://www.example.org/embed/abc123"'), 'no player in the show');
      await same((p) => { const q = p.slides[0].elements.find((y) => y.type === 'media'); return (q?.media.kind === 'online' && q.src === 'https://www.example.org/watch?v=abc123') || q || 'no video'; }, 'the web video');
    }],
    [G, 'sl.recordSound', 'records a sound onto the slide', async () => {
      await deck();
      await run('sl.recordSound', { values: { seconds: 1.6 }, stream: sound() });
      const m = sel();
      expect(m?.media?.kind === 'audio' && m.src.length > 500 && m.media.duration > 0.2, () => JSON.stringify({ ...m, src: m?.src?.length }));
    }],
    [G, 'sl.recordScreen', 'records a picture onto the slide', async () => {
      await deck();
      await run('sl.recordScreen', { values: { seconds: 1.6 }, stream: film() });
      const m = sel();
      expect(m?.media?.kind === 'video' && m.src.length > 1000 && m.w === 480, () => JSON.stringify({ ...m, src: m?.src?.length }));
      await field('media:volume', 40); await field('media:fadeIn', 1.5); await field('media:fadeOut', 0.5); await field('media:across', '3'); await field('media:rewind', true); await field('media:fullScreen', true); await field('media:hide', true);
      await act('markAdd'); await field('mark:0:name', 'Here'); await field('mark:0:time', 0.4);
      const good = (x) => near(x.volume, 0.4, 0.02) && near(x.fadeIn, 1.5, 0.02) && near(x.fadeOut, 0.5, 0.02) && x.across === 3 && x.rewind && x.fullScreen && x.hide && x.bookmarks?.[0]?.name === 'Here' && near(x.bookmarks[0].time, 0.4, 0.02);
      expect(good(sel().media), () => JSON.stringify(sel().media));
      await same((p) => { const x = p.slides[0].elements.find((y) => y.type === 'media')?.media; return good(x ?? {}) || x || 'no clip'; }, 'the playback options');
    }],

    // ───────────────────────── design
    [G, 'sl.variants', 'a dark variant turns the paper and the text round', async () => {
      const e = await deck();
      await run('sl.variants', { values: { variant: 'dark' } });
      expect(e.pres.theme.dark && e.pres.theme.background.color === e.pres.theme.colors.dk1, () => JSON.stringify(e.pres.theme));
      await same((p) => (p.theme.dark === true && p.theme.background.color === e.pres.theme.colors.dk1) || p.theme, 'the variant');
    }],
    [G, 'sl.themeColors', 'own theme colours recolour what uses them', async () => {
      const e = await deck();
      const s = await shape(e, { fill: { type: 'solid', color: e.pres.theme.colors.accent1 } });
      await inDialog('sl.themeColors', (box) => set(box, '[data-th="accent1"]', '#0a7f3f'));
      expect(e.pres.theme.colors.accent1 === '#0a7f3f' && e.find(s.id).fill.color === '#0a7f3f', () => JSON.stringify([e.pres.theme.colors, e.find(s.id).fill]));
      await same((p) => p.theme.colors.accent1 === '#0a7f3f' || p.theme.colors, 'the theme colour');
    }],
    [G, 'sl.themeFonts', 'own theme fonts change headings and body', async () => {
      const e = await deck(1, true);
      await run('sl.themeFonts', { values: { majorLatin: 'Georgia', minorLatin: 'Verdana', major: 'Batang', minor: 'Dotum' } });
      const f = e.pres.theme.fonts;
      expect(f.majorLatin === 'Georgia' && f.minor === 'Dotum', () => JSON.stringify(f));
      await same((p) => (p.theme.fonts.majorLatin === 'Georgia' && p.theme.fonts.minor === 'Dotum') || p.theme.fonts, 'the theme fonts');
    }],
    [G, 'sl.saveTheme', 'writes the theme as a file; another presentation takes it', async () => {
      const e = await deck();
      await run('sl.themeColors', { values: { accent2: '#aa00aa' } });
      const s = h.fakeSave();
      let file; try { file = await run('sl.saveTheme'); } finally { s.restore(); }
      expect(file.name.endsWith('.thmx') && file.data.length > 400, () => file.name);
      void e;
      const other = await deck();
      await run('sl.loadTheme', { values: file });
      expect(other.pres.theme.colors.accent2 === '#aa00aa', () => JSON.stringify(other.pres.theme.colors));
    }, h.WEB],
    [G, 'sl.loadTheme', 'takes the theme of a presentation file; a bad file says so', async () => {
      const e = await deck();
      await run('sl.themeColors', { values: { accent3: '#123abc' } });
      const data = await e.bytes('pptx');
      const other = await deck();
      await run('sl.loadTheme', { values: { name: 'x.pptx', data } });
      expect(other.pres.theme.colors.accent3 === '#123abc', () => JSON.stringify(other.pres.theme.colors));
      const before = JSON.stringify(other.pres.theme);
      await run('sl.loadTheme', { values: { name: 'x.thmx', data: b64('nothing') } });
      expect(JSON.stringify(other.pres.theme) === before, 'changed by a bad file');
    }],
    [G, 'sl.size', 'paper sizes, upright slides and filling instead of fitting', async () => {
      const e = await deck(); const s = await shape(e, { x: 430, y: 220, w: 100, h: 100 });
      await run('sl.size', { values: { size: 'a4', turn: 'tall', scale: 'fit' } });
      expect(e.pres.width === 540 && e.pres.height === 780, () => `${e.pres.width} × ${e.pres.height}`);
      const x = e.find(s.id); expect(near(x.w, 56.25, 0.2) && near(x.x + x.w / 2, 270, 1) && near(x.y + x.h / 2, 390, 1), () => JSON.stringify([x.x, x.y, x.w]));
      await run('undo');
      await run('sl.size', { values: { size: '4:3', scale: 'max' } });
      expect(near(e.find(s.id).w, 100, 0.2) && e.pres.width === 720, () => String(e.find(s.id).w));
    }],

    // ───────────────────────── comments and review
    [G, 'sl.replyComment', 'an answer under a comment; both are saved', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'Is this right?' } });
      await run('sl.replyComment', { values: { text: 'Yes' } });
      expect(e.slide.comments[0].replies?.[0]?.text === 'Yes' && document.querySelector('#right-panel .comment-reply')?.textContent.includes('Yes'), () => JSON.stringify(e.slide.comments));
      await same((p) => { const c = p.slides[0].comments; return (c?.length === 1 && c[0].replies?.[0]?.text === 'Yes') || c; }, 'the answer');
    }],
    [G, 'sl.editComment', 'changes a comment', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'One' } });
      await h.withForm('sl.editComment', { text: 'Two' });
      expect(e.slide.comments[0].text === 'Two', () => JSON.stringify(e.slide.comments));
    }, { inPage: true }],
    [G, 'sl.resolveComment', 'a comment is done, and open again', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'One' } });
      await run('sl.resolveComment');
      expect(e.slide.comments[0].resolved && e.canvas.querySelector('.sp-comment.resolved'), 'not resolved');
      await same((p) => p.slides[0].comments[0].resolved === true || p.slides[0].comments, 'the state');
      await act('commentDone:0');
      expect(!e.slide.comments[0].resolved, 'still resolved');
    }],
    [G, 'sl.nextComment', 'goes from comment to comment over the slides', async () => {
      const e = await deck(3);
      await run('sl.comment', { values: { text: 'A' } });
      e.go(2); await run('sl.comment', { values: { text: 'B' } }); e.go(0);
      await run('sl.nextComment'); expect(e.index === 2, () => `slide ${e.index + 1}`);
      await run('sl.nextComment'); expect(e.index === 0, 'not round to the first');
    }],
    [G, 'sl.prevComment', 'goes back to the comment before', async () => {
      const e = await deck(3);
      await run('sl.comment', { values: { text: 'A' } });
      e.go(2); await run('sl.comment', { values: { text: 'B' } });
      await run('sl.prevComment'); expect(e.index === 0, () => `slide ${e.index + 1}`);
    }],
    [G, 'sl.showComments', 'hides and shows the markers', async () => {
      const e = await deck();
      await run('sl.comment', { values: { text: 'A' } });
      expect(e.canvas.querySelector('.sp-comment'), 'no marker');
      await run('sl.showComments'); expect(!e.canvas.querySelector('.sp-comment'), 'still there');
      await run('sl.showComments'); expect(e.canvas.querySelector('.sp-comment'), 'not back');
    }],
    [G, 'sl.accessibility', 'finds missing titles, texts and headers, weak contrast; repairs them', async () => {
      const e = await deck();
      e.change('test', () => { e.slide.elements = []; });
      await table(e); e.updateSelected('t', (x) => { x.table.firstRow = false; });
      await shape(e, { fill: { type: 'solid', color: '#ffffff' }, text: { paragraphs: [{ runs: [{ text: 'pale', size: 18, color: '#dddddd' }] }] } });
      e.insert({ type: 'image', x: 5, y: 5, w: 20, h: 20, src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' });
      await run('sl.accessibility');
      const { accessIssues } = await mod('/src/slide/reviewcheck.js');
      const kinds = () => accessIssues(e.pres).map((x) => x.kind).sort().join();
      expect(kinds() === 'contrast,noAlt,noHeader,noTitle', kinds);
      await until(() => document.querySelectorAll('.access-row').length === 4, 3000, 'the list');
      const at = (k) => accessIssues(e.pres).findIndex((x) => x.kind === k);
      await bottomAct(`accessFix:${at('contrast')}`); await bottomAct(`accessFix:${at('noHeader')}`);
      expect(kinds() === 'noAlt,noTitle', kinds);
    }],
    [G, 'sl.properties', 'the properties and own ones, in every format', async () => {
      const e = await deck();
      await inDialog('sl.properties', (box) => { set(box, '[data-p="company"]', 'Ours'); set(box, '[data-p="status"]', 'Draft'); box.querySelector('[data-own-add]').click(); set(box, '[data-own="name"]', 'Client'); set(box, '[data-own="kind"]', 'number'); set(box, '[data-own="value"]', '7'); });
      expect(e.pres.meta.company === 'Ours' && e.pres.meta.custom?.[0]?.name === 'Client', () => JSON.stringify(e.pres.meta));
      await same((p) => (p.meta.company === 'Ours' && p.meta.status === 'Draft' && p.meta.custom?.[0]?.value === '7' && p.meta.custom[0].kind === 'number') || p.meta, 'the properties');
    }],
    [G, 'sl.inspect', 'takes hidden things out of the file', async () => {
      const e = await deck(3);
      await run('sl.comment', { values: { text: 'secret' } });
      e.change('test', () => { e.pres.slides[0].notes = 'n'; e.pres.slides[2].hidden = true; e.pres.slides[0].elements.push({ id: 'far', type: 'shape', shape: 'rect', x: 5000, y: 0, w: 10, h: 10 }, { id: 'un', type: 'shape', shape: 'rect', x: 5, y: 5, w: 10, h: 10, invisible: true }); e.pres.meta = { ...e.pres.meta, author: 'Someone' }; });
      await inDialog('sl.inspect', (box) => { for (const k of ['comments', 'notes', 'hiddenSlides', 'offSlide', 'invisible', 'props']) set(box, `[data-rm="${k}"]`, true); });
      const p = e.pres;
      expect(p.slides.length === 2 && !p.slides[0].comments?.length && !p.slides[0].notes && !p.slides[0].elements.length && !p.meta.author, () => JSON.stringify([p.slides.length, p.slides[0], p.meta]).slice(0, 400));
      await run('undo'); expect(e.pres.slides.length === 3, 'undo does not bring it back');
    }],
    [G, 'sl.merge', 'takes the changes of another version over, slide by slide', async () => {
      const e = await deck(3);
      write(e, [['First', 'a'], ['Second', 'b'], ['Third', 'c']]);
      const data = await (async () => {
        const back = await reopen('pptx');
        back.slides[1].elements.find((x) => x.placeholder === 'body').text.paragraphs[0].runs[0].text = 'changed';
        back.slides.push({ ...back.slides[2], id: 'n', elements: titled(['Fourth', 'd']).elements });
        return e.ctx.core('slide.export', { pres: back, format: 'pptx' });
      })();
      await run('sl.merge', { values: { file: { name: 'v2.pptx', data }, take: [0, 1] } });
      const texts = e.pres.slides.map((s) => s.elements.map((x) => textOf(x.text)).join('/'));
      const same3 = await e.ctx.core('slide.export', { pres: e.pres, format: 'pptx' });
      await run('sl.merge', { values: { file: { name: 'v3.pptx', data: same3 } } });
      expect(!document.querySelector('.merge-list'), 'a difference with itself');
      expect(texts.length === 4 && texts[1] === 'Second/changed' && texts[3] === 'Fourth/d' && texts[0] === 'First/a', () => texts.join(' | '));
    }],

    [G, 'sl.merge', 'takes only the chosen parts of a changed slide: the text of one shape, not its place', async () => {
      const e = await deck(); const a = shape(e, { x: 60, y: 60, w: 200, h: 80, name: 'Box' }); const b = shape(e, { x: 400, y: 60, w: 200, h: 80, name: 'Other' });
      const say = (id, text) => { const x = e.find(id); x.text = { ...(x.text ?? {}), paragraphs: [{ align: 'left', level: 0, runs: [{ text, font: 'Arial', size: 18, color: '#000000' }] }] }; };
      e.change('test', () => { say(a.id, 'old'); say(b.id, 'old too'); });
      const back = await reopen('pptx'); const of = (n) => back.slides[0].elements.find((x) => x.name === n);
      of('Box').text.paragraphs[0].runs[0].text = 'new'; of('Box').x = 100; of('Other').fill = { type: 'solid', color: '#00ff00', alpha: 1 }; of('Other').text.paragraphs[0].runs[0].text = 'new too';
      const data = await e.ctx.core('slide.export', { pres: back, format: 'pptx' });
      const at = e.slide.elements.findIndex((x) => x.id === a.id);
      const done = run('sl.merge', { values: { file: { name: 'v2.pptx', data } } });
      const box = await until(() => document.querySelector('.merge-parts')?.closest('.dialog'), 8000, 'the parts');
      const parts = [...box.querySelectorAll('[data-part]')].map((x) => x.dataset.part.split('|')[1]);
      expect(parts.includes(`${at}:text`) && parts.includes(`${at}:place`) && parts.includes(`${at + 1}:look`) && parts.length === 4, () => parts.join());
      for (const p of box.querySelectorAll('[data-part]')) if (!p.dataset.part.endsWith(`|${at}:text`) && !p.dataset.part.endsWith(`|${at + 1}:look`)) p.click();
      expect(box.querySelector('[data-take="0"]').indeterminate, 'the slide is ticked whole');
      box.querySelector('footer .primary').click(); await done; await settle();
      const [x, y] = [find(a.id), find(b.id)];
      expect(textOf(x.text) === 'new' && near(x.x, 60) && textOf(y.text) === 'old too' && y.fill.color === '#00ff00', () => JSON.stringify([textOf(x.text), x.x, textOf(y.text), y.fill]));
    }],

    // ───────────────────────── exports
    [G, 'sl.exportPictures', 'other picture kinds, sizes and only some slides', async () => {
      await deck(3);
      const files = await run('sl.exportPictures', { values: { format: 'jpg', width: 400, what: 'range', range: '1,3' }, keep: true });
      expect(files.length === 2 && files[1].name.endsWith('-03.jpg') && files[0].data.startsWith('/9j/'), () => files.map((f) => f.name).join());
    }],
    [G, 'sl.exportVideo', 'a film with transitions, sound and effects plays in the browser', async () => {
      const e = await deck(2);
      e.change('test', () => { e.pres.slides[1].transition = { type: 'fade', duration: 0.5 }; });
      const { formats } = await mod('/src/slide/movie.js');
      const can = await formats(320, 180, 15);
      for (const format of ['mp4', 'webm'].filter((k) => can[k])) {
        const blob = await run('sl.exportVideo', { values: { format, width: 320, fps: 15, seconds: 0.6 }, keep: true });
        const v = document.createElement('video'); v.src = URL.createObjectURL(blob);
        await new Promise((resolve, reject) => { v.onloadedmetadata = resolve; v.onerror = () => reject(new Error(`${format} does not play`)); });
        expect(v.videoWidth === 320 && v.duration > 1 && v.duration < 4, () => `${format}: ${v.videoWidth}, ${v.duration} s`);
      }
    }],
    [G, 'sl.exportGif', 'moving pictures', async () => {
      await deck(2);
      const blob = await run('sl.exportGif', { values: { width: 320, fps: 5, seconds: 0.6, what: 'all' }, keep: true });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      expect(String.fromCharCode(...bytes.slice(0, 6)) === 'GIF89a' && bytes[6] + bytes[7] * 256 === 320, () => String(bytes.length));
      const img = new Image(); img.src = URL.createObjectURL(blob); await img.decode(); expect(img.naturalWidth === 320, 'does not open');
    }],
    [G, 'sl.exportOutline', 'the outline as rich text that opens as a document', async () => {
      const e = await deck(2);
      write(e, [['Plan 계획', 'one'], ['More', 'two']]);
      const rtf = await run('sl.exportOutline', { keep: true });
      const doc = await e.ctx.core('import', { name: 'o.rtf', data: btoa(rtf) });
      const text = JSON.stringify(doc);
      expect(text.includes('Plan 계획') && text.includes('two'), () => rtf.slice(0, 300));
    }],
    [G, 'sl.handoutsToWord', 'handouts with pictures and notes open in the word processor', async () => {
      const e = await deck(2);
      e.change('test', () => { e.pres.slides[0].notes = 'say hello'; });
      await run('sl.handoutsToWord', { values: { layout: 'notesRight' } });
      await until(() => app().state.docs.some((d) => (d.type ?? 'word') === 'word' && d === app().activeDoc?.()) || document.querySelector('#editor-host table img, .doc-page table img, .page table img'), 8000, 'the document');
      const img = document.querySelector('table img');
      expect(img && document.body.textContent.includes('say hello'), 'no picture or notes in the document');
    }],
    [G, 'sl.package', 'packs the file and a show for any browser', async () => {
      await deck(2);
      const files = await run('sl.package', { values: { odp: true, viewer: true, width: 320 }, keep: true });
      const names = files.map((f) => f.name);
      expect(names.some((n) => n.endsWith('.pptx')) && names.some((n) => n.endsWith('.odp')) && names.includes('show.html') && names.filter((n) => n.startsWith('slides/')).length === 2, () => names.join());
    }],

    // ───────────────────────── recording and custom shows
    [G, 'sl.recordShow', 'records the voice and the times of each slide', async () => {
      const e = await deck(2);
      const done = run('sl.recordShow', { values: { from: 'start', camera: false, timings: true, stream: sound() } });
      await until(() => show(), 4000, 'the show');
      await new Promise((r) => { setTimeout(r, 500); });
      key('ArrowRight'); await new Promise((r) => { setTimeout(r, 500); });
      key('Escape'); await done;
      const clips = e.pres.slides.map((s) => s.elements.find((x) => x.media?.narration));
      expect(clips.every((c) => c?.src?.length > 300) && e.pres.slides.every((s) => s.transition?.advanceAfter > 0), () => JSON.stringify(e.pres.slides.map((s) => [s.elements.length, s.transition])));
      await same((p) => p.slides.every((s) => s.elements.some((x) => x.media?.narration)) || p.slides.map((s) => s.elements.map((x) => x.media)), 'the narration');
    }],
    [G, 'sl.clearRecording', 'takes the narration of all slides away', async () => {
      const e = await deck(2);
      e.change('test', () => { for (const s of e.pres.slides) { s.elements = [{ id: `n${s.id}`, type: 'media', x: 0, y: 0, w: 10, h: 10, src: 'data:audio/wav;base64,AAAA', media: { kind: 'audio', mime: 'audio/wav', narration: true } }]; s.transition = { type: 'none', advanceAfter: 2 }; } });
      await run('sl.clearRecording');
      const items = await until(() => { const l = [...document.querySelectorAll('.menu-item, [role="menuitem"]')].filter((x) => x.offsetParent); return l.length >= 4 ? l : null; }, 3000, 'the menu');
      items.at(-1).click(); await settle();
      expect(e.pres.slides.every((s) => !s.elements.length && s.transition.advanceAfter === 2), () => JSON.stringify(e.pres.slides.map((s) => s.elements.length)));
    }, { inPage: true }],
    [G, 'sl.customShows', 'a show of chosen slides in its own order, kept and played', async () => {
      const e = await deck(4);
      const ids = e.pres.slides.map((s) => s.id);
      await inDialog('sl.customShows', (box) => {
        set(box, '[data-cs-name]', 'Short');
        for (const i of [3, 1]) { const o = box.querySelectorAll('[data-cs-from] option'); o.forEach((x, k) => { x.selected = k === i; }); box.querySelector('[data-cs="add"]').click(); }
      });
      expect(JSON.stringify(e.pres.customShows) === JSON.stringify([{ name: 'Short', slides: [ids[3], ids[1]] }]), () => JSON.stringify(e.pres.customShows));
      await same((p) => { const c = p.customShows?.[0]; return (c?.name === 'Short' && c.slides.join() === [p.slides[3].id, p.slides[1].id].join()) || p.customShows; }, 'the custom show');
      const done = run('sl.customShows', { values: { play: 'Short' } });
      await until(() => show()?.querySelector('.show-count')?.textContent === '1 / 2', 4000, 'two slides in the show');
      key('Escape'); await done;
    }],
    [G, 'leftPanel', 'the Tools tab of the left panel: shapes and connectors pick the drawing tool, lit while it is on; commands run; the search filters', async () => {
      const e = await deck();
      const tools = await openTools();
      const shapeButton = await until(() => tools().querySelector('.tool-shape[data-act^="toolShape:"]'), 6000, 'the shapes in the Tools tab');
      const id = shapeButton.dataset.act.slice('toolShape:'.length);
      shapeButton.click(); await settle();
      expect(e.tool?.type === 'shape' && e.tool.shape === id, () => `the tool is ${JSON.stringify(e.tool)}, not the shape ${id}`);
      expect(tools().querySelector(`[data-tool-key="shape:${id}"]`)?.classList.contains('on'), 'the picked shape is not lit');
      tools().querySelector(`[data-tool-key="shape:${id}"]`).click(); await settle();
      expect(!e.tool, 'a second click does not drop the tool');
      tools().querySelector('[data-act="toolConnector:straight:start"]').click(); await settle();
      expect(e.tool?.type === 'line' && e.tool.arrow === 'start', () => `the start-arrow connector is ${JSON.stringify(e.tool)}`);
      tools().querySelector('[data-act="toolConnector:elbow:end"]').click(); await settle();
      expect(e.tool?.type === 'line' && e.tool.shape === 'bentConnector3' && e.tool.arrow === 'end', () => `the connector tool is ${JSON.stringify(e.tool)}`);
      expect(tools().querySelector('[data-tool-key="connector:elbow:end"]')?.classList.contains('on'), 'the connector is not lit');
      e.setTool(null); await settle();
      expect(!tools().querySelector('.on[data-tool-key]'), 'a button stays lit after the tool is dropped');
      const before = e.slide.elements.length;
      // The tools are icons only, square, named by their tooltip.
      const plain = [...tools().querySelectorAll('.insert-tool')];
      // (Words drawn inside a picture, a sign's “!” or “STOP”, are part of it, not a name.)
      expect(plain.length && plain.every((b) => ![...b.childNodes].filter((n) => n.nodeName.toLowerCase() !== 'svg').map((n) => n.textContent).join('').trim() && b.querySelector('svg') && b.title && b.getAttribute('aria-label')), 'a tool shows its name or has none');
      gridsFull();
      // Everything in colour: each group of shapes in its tone, each connector its own picture.
      const grey = [...tools().querySelectorAll('.tool-shape svg')].filter((x) => !/--tone-/.test(x.getAttribute('style') ?? ''));
      expect(!grey.length, () => `${grey.length} shapes without a colour`);
      const links = [...tools().querySelectorAll('[data-act^="toolConnector:"] svg')];
      expect(links.length === 12 && new Set(links.map((x) => x.innerHTML)).size === 12 && links.every((x) => /--tone-/.test(x.getAttribute('style') ?? '')), () => `${links.length} connectors, ${new Set(links.map((x) => x.innerHTML)).size} pictures`);
      tools().querySelector('[data-act="toolRun:sl.textBox"]').click(); await settle();
      await until(() => e.slide.elements.length === before + 1, 3000, 'the text box from the Tools tab');
      // A ready-made picture: an image in the theme's colour.
      const pics = tools().querySelectorAll('[data-act^="toolPicture:"]');
      expect(pics.length >= 120 && [...pics].every((x) => x.querySelector('svg')), () => `${pics.length} pictures`);
      pics[0].click(); await settle();
      await until(() => e.slide.elements.length === before + 2 && e.slide.elements.at(-1).type === 'image' && /^data:image\/svg\+xml/.test(e.slide.elements.at(-1).src), 3000, 'the picture from the Tools tab');
      const all = tools().querySelectorAll('.tool-shape').length;
      const box = tools().querySelector('[data-f="toolQuery"]');
      box.value = 'connector'; box.dispatchEvent(new Event('input', { bubbles: true })); await settle();
      const left = tools().querySelectorAll('.insert-tool, .tool-shape').length;
      expect(left > 0 && tools().querySelectorAll('.tool-shape').length < all, () => `the search left ${left} buttons of ${all} shapes`);
      expect(document.activeElement === tools().querySelector('[data-f="toolQuery"]'), 'the search box lost the caret');
      const again = tools().querySelector('[data-f="toolQuery"]'); again.value = ''; again.dispatchEvent(new Event('input', { bubbles: true })); await settle();
      expect(!document.querySelector('#toolbar [data-command="sl.shape"]'), 'the insert tools are still on the toolbar');
    }],
    [G, 'sh.shape', 'the spreadsheet has the Tools tab too: a shape picks the drawing tool of the sheet; six to a row, every row full', async () => {
      await app().newOffice('sheet');
      const sheet = await until(() => app().activeEditor('sheet'), 5000, 'the spreadsheet');
      const tools = await openTools();
      const shapeButton = await until(() => tools().querySelector('.tool-shape[data-act^="toolShape:"]'), 6000, 'the shapes in the Tools tab');
      shapeButton.click(); await settle();
      expect(sheet.shapes?.tool?.type === 'shape', () => `the sheet's tool is ${JSON.stringify(sheet.shapes?.tool)}`);
      sheet.shapes.setTool(null); await settle();
      expect(tools().querySelector('[data-act="toolRun:sh.chart"]') && tools().querySelector('[data-act="toolRun:sh.insertRowAbove"]'), 'the chart and cell tools are missing');
      gridsFull();
      tools().querySelector('[data-act^="toolPicture:"]').click(); await settle();
      await until(() => sheet.shapes?.selected?.[0]?.type === 'image', 3000, 'the picture on the sheet');
      expect(!document.querySelector('#toolbar [data-command="sh.shape"]'), 'the insert tools are still on the toolbar');
    }],
  ];
}
