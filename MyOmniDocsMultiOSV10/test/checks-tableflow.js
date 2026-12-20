// Tables on pages as the HWP family has them (src/editor/tableflow.js, tablefx.js): rows that go on on the
// next page between two lines, tables placed from the page, beside each other, lines of finer kinds, areas of
// cells — in the editor, in files and on the PDF's pages. Loaded by test/checks.js.
export default function checks(h) {
  const { app, mod, expect, settle, exec, setDoc, caretAt, reimport, WEB } = h;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const $$ = (s) => [...body().querySelectorAll(s)];
  const native = () => mod('/src/platform/native.js');
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const near = (a, b, what, by = 1.5) => expect(Math.abs(a - b) <= by, () => `${what}: ${Math.round(a * 10) / 10} ≠ ${Math.round(b * 10) / 10}`);
  async function page(html) { await exec('new'); const view = await setDoc(html); await settle(); return view; }
  const words = (n, from = 0) => Array.from({ length: n }, (_, i) => ['line', 'of', 'words', 'that', 'goes', 'on', 'and'][(i + from) % 7]).join(' ');
  const paras = (n, name) => Array.from({ length: n }, (_, i) => `<p>${name} ${i}</p>`).join('');
  const tx = (x) => `data-tx='${JSON.stringify(x)}'`;
  const grid = (rows, attrs = '') => `<table class="grid" data-borders="grid" ${attrs}><tbody>${rows.map((r) => `<tr>${r.map((c) => (/^<td/.test(c) ? c : `<td>${c}</td>`)).join('')}</tr>`).join('')}</tbody></table>`;
  /** Every line of text: { top, bottom, left, right, page, text }. */
  function lines(root = body()) {
    const view = v();
    const origin = view.stack.getBoundingClientRect();
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.data.trim()) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 1) { const top = (r.top - origin.top) / view.zoom; out.push({ top, bottom: (r.bottom - origin.top) / view.zoom, left: (r.left - origin.left) / view.zoom, right: (r.right - origin.left) / view.zoom, page: view.pageAtY(top + 1), text: n.data.slice(0, 24) }); }
    }
    return out;
  }
  function tidy(what) {
    const view = v();
    const all = lines().sort((a, b) => a.top - b.top);
    for (const l of all) { const b = view.boxes[l.page]; expect(l.top >= b.top + b.p.top - 2 && l.bottom <= b.top + b.p.height - b.p.bottom + 3, () => `${what}: a line stands outside the text of page ${l.page + 1}: ${l.text} (${Math.round(l.top - b.top)}–${Math.round(l.bottom - b.top)} of ${Math.round(b.p.top)}–${Math.round(b.p.height - b.p.bottom)})`); }
    for (let i = 0; i < all.length; i += 1) for (let k = i + 1; k < all.length && all[k].top < all[i].bottom - 4; k += 1) expect(Math.min(all[i].right, all[k].right) - Math.max(all[i].left, all[k].left) < 2, () => `${what}: two lines on one another: ${all[i].text} / ${all[k].text}`);
    return all;
  }
  const drawn = () => [...v().under.querySelectorAll('.part-box')].map((b) => ({ top: parseFloat(b.style.top), height: parseFloat(b.style.height), width: parseFloat(b.style.width), bottom: b.style.borderBottomWidth, style: b.getAttribute('style') }));
  async function model() { return app().modelOf(app().activeDoc()); }
  async function roundTrip(format) { const n = await native(); return JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc: await model(), format })))); }
  async function pdfPages() {
    const { documentPdf } = await mod('/src/editor/pdfpages.js');
    const n = await native();
    let pages = [];
    await documentPdf(await model(), { core: async (m, args) => { if (args?.pages) pages = args.pages; return n.core(m, args); }, settings: app().state.settings, name: 'x' });
    return pages;
  }

  return [
    ['tableflow', 'tableStyles', 'every other column is coloured by where it stands, merged cells or not; the file has the same colours', async () => {
      const row = (cells) => `<tr>${cells.map((c) => (typeof c === 'string' ? `<td><p>${c}</p></td>` : `<td colspan="${c[1]}"${c[2] ? ` rowspan="${c[2]}"` : ''}><p>${c[0]}</p></td>`)).join('')}</tr>`;
      const { ALL_TABLE_STYLES, tableStyle } = await mod('/src/editor/tablestyles.js');
      const id = ALL_TABLE_STYLES.find((s) => tableStyle(s)?.c?.fill);
      expect(id, 'a style with coloured columns');
      await page(`<table class="grid" data-borders="grid" data-style="${id}" data-look="c"><tbody>${row(['a', 'b', 'c', 'd'])}${row([['e', 2], 'f', 'g'])}${row([['h', 1, 2], 'i', 'j', 'k'])}${row(['l', 'm', 'n'])}</tbody></table>`);
      const by = Object.fromEntries($$('td').map((c) => [c.textContent.trim(), getComputedStyle(c).backgroundColor]));
      same([by.f, by.g, by.l, by.n], [by.c, by.d, by.b, by.d], 'on the page');
      expect(by.a !== by.b, 'two colours');
      const t = (await roundTrip('hwpx')).blocks.find((x) => x.type === 'table');
      same([t.rows[1].cells[1].shading, t.rows[3].cells[0].shading], [t.rows[0].cells[2].shading, t.rows[0].cells[1].shading], 'in the file');
    }, WEB],
    ['tableflow', 'insertTable', 'a row longer than its page goes on on the next one between two lines, each cell by itself', async () => {
      const view = await page(`<p>before</p>${grid([['<p>head</p>', '<p>b</p>'], [paras(70, 'left'), `<p>${words(420)}</p><p>end of the right</p>`], ['<p>after it</p>', '<p>x</p>']])}<p>after</p>`);
      const all = tidy('the long row');
      expect(view.pages >= 2, () => `${view.pages} pages`);
      expect(new Set(all.filter((l) => /^left/.test(l.text)).map((l) => l.page)).size >= 2, 'its lines stand on both pages');
      expect(all.find((l) => /^left 0/.test(l.text)).page === 0, 'it begins on the first page, under the first row');
      const parts = drawn();
      expect(parts.length >= 4 && parts.every((p) => parseFloat(p.bottom) > 0), () => `each part of each cell is drawn, closed at its foot: ${parts.map((p) => p.style).join(' | ')}`);
      const last = lines($('table').rows[2])[0];
      const end = lines($('table').rows[1]).sort((a, b) => b.bottom - a.bottom)[0];
      expect(last.top > end.bottom - 1 && last.top - end.bottom < 40, () => `the next row follows it: ${last.top} after ${end.bottom}`);
      // Undone and saved it is one row still.
      expect((await model()).blocks.filter((b) => b.type === 'table')[0].rows.length === 3, 'three rows in the file');
      const pages = await pdfPages();
      expect(pages.length === view.pages, 'as many pages in the PDF');
    }],
    ['tableflow', 'insertTable', 'cells over several rows are cut where the page ends; a row in the middle of its cell stays there', async () => {
      const view = await page(`${grid([[`<td rowspan="3" style="vertical-align:middle">${paras(36, 'tall')}</td>`, paras(13, 'a')], [paras(13, 'b')], [paras(12, 'c')], ['<p>last</p>', '<p>last too</p>']])}<p>after</p>`);
      const all = tidy('the spanned rows');
      expect(view.pages === 2, () => `${view.pages} pages`);
      expect(all.filter((l) => /^b /.test(l.text)).some((l) => l.page === 0) && all.filter((l) => /^b /.test(l.text)).some((l) => l.page === 1), 'the second row is on both pages');
    }],
    ['tableflow', 'tableOptions', 'a table that is not to be divided goes to the next page whole; one divided by rows keeps its rows', async () => {
      const rows = Array.from({ length: 6 }, (_, i) => [paras(4, `r${i}`), '<p>x</p>']);
      await page(`${paras(18, 'p')}${grid(rows, tx({ whole: true }))}<p>after</p>`);
      same([...new Set(lines($('table')).map((l) => l.page))], [1], 'whole');
      await page(`${paras(18, 'p')}${grid(rows, tx({ keepRows: true }))}<p>after</p>`);
      for (const row of $('table').rows) same(new Set(lines(row).map((l) => l.page)).size, 1, 'by rows');
      await page(`${paras(21, 'p')}${grid(rows)}<p>after</p>`);
      tidy('by lines');
    }],
    ['tableflow', 'insertTable', 'a table placed from the foot of the page keeps its place, and the text goes round above and below it', async () => {
      const place = { place: { relH: 'paper', relV: 'page', alignV: 'bottom', alignH: 'center' } };
      const view = await page(`<p>first</p>${grid([['<p>foot</p>', '<p>foot too</p>']], `style="width:200pt;table-layout:fixed" ${tx(place)}`)}${paras(60, 'p')}`);
      const all = tidy('round the table');
      const foot = all.find((l) => l.text === 'foot');
      const b = view.boxes[0];
      expect(foot.page === 0 && foot.top > b.p.height - b.p.bottom - 45, () => `at the foot of the first page: ${foot.top}`);
      const t = $('table').getBoundingClientRect();
      const sheet = view.stack.getBoundingClientRect();
      near((t.left + t.right) / 2 - sheet.left, sheet.width / 2, 'in the middle of the paper', 3);
      expect(all.some((l) => /^p /.test(l.text) && l.page === 0) && all.some((l) => /^p /.test(l.text) && l.page === 1), 'the text goes on on the next page');
      const m = (await roundTrip('hwpx')).blocks.find((x) => x.type === 'table');
      same([m.x.place.relH, m.x.place.relV, m.x.place.alignV], ['paper', 'page', 'bottom'], 'in the file');
    }],
    ['tableflow', 'insertTable', 'tables of one line stand beside each other, their feet on one level', async () => {
      const t = (n, x) => grid([[paras(n, 'c')]], `style="width:120pt;table-layout:fixed" ${tx(x)}`);
      await page(`<p>before</p>${t(3, { place: { asChar: true } })}${t(1, { place: { asChar: true, beside: true } })}${t(5, { place: { asChar: true, beside: true } })}<p>after</p>`);
      const r = $$('table').map((x) => x.getBoundingClientRect());
      near(r[0].bottom, r[1].bottom, 'the feet of the first two');
      near(r[0].bottom, r[2].bottom, 'the feet of all');
      expect(r[1].left >= r[0].right - 1 && r[2].left >= r[1].right - 1, 'one after the other');
      const after = $$('p').at(-1).getBoundingClientRect();
      expect(after.top >= r[0].bottom - 1 && after.top < r[0].bottom + 40, 'the text goes on under them');
      tidy('side by side');
    }],
    ['tableflow', 'insertTable', 'the empty paragraph that holds a table takes no line; with text it has one', async () => {
      const x = { place: { anchored: true, relV: 'para', relH: 'column' }, outer: [0, 0, 0, 0] };
      await page(`<p>before</p>${grid([['<p>x</p>']], `style="width:100pt;table-layout:fixed;margin:0" ${tx(x)}`)}<p><br></p><p style="margin:0">after</p>`);
      const gap = () => $$('p').at(-1).getBoundingClientRect().top - $('table').getBoundingClientRect().bottom;
      near(gap(), 0, 'right under the table', 2);
      $$('p').at(-2).textContent = 'text';
      expect(gap() > 10, 'its text has a line');
      // Divided over two pages: what follows stands under its last row.
      await page(`<p>before</p>${grid(Array.from({ length: 60 }, (_, i) => [`<p>row ${i}</p>`]), `style="width:100pt;table-layout:fixed;margin:0" ${tx(x)}`)}<p><br></p><p style="margin:0">after</p>`);
      expect(v().boxes.length > 1, 'over pages');
      near($$('p').at(-1).getBoundingClientRect().top - [...$('table').rows].at(-1).getBoundingClientRect().bottom, 0, 'under its last row', 3);
      tidy('after a divided table');
    }],
    ['tableflow', 'insertTable', 'a table that is divided keeps the width of the text of its cells, so its lines break as they did', async () => {
      const t = (n) => `<p>before</p>${grid(Array.from({ length: n }, () => ['<p>a</p>', `<p>${words(30)}</p>`, '<p>b</p>']), 'style="width:400pt;table-layout:fixed;--cm:2pt 4pt 2pt 4pt"')}<p>after</p>`;
      const wide = () => [...$('tr').querySelectorAll('td p')].map((p) => p.getBoundingClientRect().width);
      await page(t(2));
      const one = wide();
      await page(t(50));
      expect(v().boxes.length > 1 && $('table').dataset.push, 'divided');
      wide().forEach((w, i) => near(w, one[i], `cell ${i + 1}`, 0.06));
    }],
    ['tableflow', 'insertTable', 'hanging paragraphs of a cell that is cut: no letter of the first line stays behind', async () => {
      const p = (i) => `<p style="margin:0;padding-left:30pt;text-indent:-30pt">※ ${i} <span style="font-size:${i % 3 ? 10 : 15}pt">${words(40, i)}</span></p>`;
      await page(`<p>before</p>${grid([[Array.from({ length: 40 }, (_, i) => p(i)).join('')]], 'style="width:300pt;table-layout:fixed"')}<p>after</p>`);
      tidy('hanging');
      const left = $('td p').getBoundingClientRect().left;
      for (const el of $$('td p')) {
        const range = document.createRange();
        range.selectNodeContents(el.firstChild);
        near(range.getClientRects()[0].left, left, `the sign of "${el.textContent.slice(0, 5)}"`);
        expect(range.getBoundingClientRect().height < 40, 'sign and number on one line');
      }
      expect(v().boxes.length > 1, 'over pages');
      // Pieces of different looks in one line and over two: every paragraph shows as many lines as it has.
      const mixed = (i) => `<p style="margin:0;padding-left:30pt;text-indent:-30pt"><span>※ ${i}</span><b><span> </span></b><span>${words(18, i)}</span> and<span style="color:#c00"> more</span><b><u><span>${words(14, i)}</span></u></b></p>`;
      await page(`<p>before</p>${grid([[Array.from({ length: 24 }, (_, i) => mixed(i)).join('')]], 'style="width:300pt;table-layout:fixed"')}<p>after</p>`);
      expect(v().boxes.length > 1, 'over pages (2)');
      tidy('pieces');
      const signs = $$('td p').map((p) => p.querySelector('span').getBoundingClientRect());
      const at = signs[0].left;
      signs.forEach((r, i) => { near(r.left, at, `sign ${i}`); expect(r.height < 40, `sign ${i} on one line`); });
    }],
    ['tableflow', 'insertTable', 'a table as a letter of its line stands between the words before and after it, and spaces before one move it', async () => {
      const t = (name, place, w = 90) => `<table class="grid" data-borders="grid" data-name="${name}" style="width:${w}pt;table-layout:fixed" ${tx({ place: { asChar: true, ...place }, outer: [0, 0, 0, 0] })}><tbody><tr style="height:45pt"><td><p>${name}</p></td></tr></tbody></table>`;
      await page(`<p>under this:</p><p>before</p>${t('one', { beside: true, followed: true })}<p>between</p>${t('two', { beside: true, followed: true })}<p>after it</p><p>below</p>`);
      const place = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
      const word = (text) => {
        const range = document.createRange();
        range.selectNodeContents($$('p').find((x) => x.textContent === text));
        const rects = [...range.getClientRects()].filter((r) => r.width > 2);
        return rects[rects.length - 1];
      };
      const [one, two] = ['one', 'two'].map((n) => place($$('td').find((c) => c.textContent === n).closest('table')));
      const [before, between, after, below] = ['before', 'between', 'after it', 'below'].map(word);
      near(one.left, before.right, 'the first table follows the word before it', 2);
      near(between.left, one.right, 'the words between them', 2);
      near(two.left, between.right, 'the second table', 2);
      near(after.left, two.right, 'the words after them', 2);
      near(one.top, two.top, 'both tables on one line', 1);
      for (const w of [between, after]) near(w.bottom, before.bottom, 'all words on one level', 1.5);
      expect(before.bottom > one.top + (one.bottom - one.top) * 0.7 && before.bottom <= one.bottom + 3, 'the words stand at the foot of the tables');
      expect(below.top >= one.bottom - 1, 'the next paragraph is under the line');
      const texts = (d) => d.blocks.filter((b) => b.type === 'paragraph').map((b) => b.inlines.map((i) => i.text).join('').trim()).filter(Boolean);
      for (const format of ['hwp', 'hwpx']) {
        const back = await roundTrip(format);
        same(back.blocks.filter((b) => b.type === 'table').map((b) => [b.x.place.beside, b.x.place.followed]), [[true, true], [true, true]], format);
        same(texts(back), ['under this:', 'before', 'between', 'after it', 'below'], format);
      }
      const moved = (by) => t('moved', { lead: by }).replace('style="', `style="margin-left:${by}pt;`);
      await page(`<p>x</p>${moved(30)}<p>y</p>`);
      near((place($('table')).left - word('x').left) / v().zoom, 40, 'as far from the margin as its spaces are wide', 3);
      for (const format of ['hwp', 'hwpx']) near((await roundTrip(format)).blocks.find((b) => b.type === 'table').x.place.lead, 30, `its spaces in .${format}`, 3);
    }, WEB],
    ['tableflow', 'insertTable', 'a narrow table placed down the page: the words above it go from margin to margin, those beside it as far as the table', async () => {
      const x = { place: { relH: 'paper', relV: 'page', y: 180, x: 330, side: 'right' }, outer: [0, 0, 0, 0] };
      const many = Array.from({ length: 14 }, (_, i) => `<p>${words(60, i)}</p>`).join('');
      await page(`<table class="grid" data-borders="grid" data-wrap="square" style="float:right;width:160pt;table-layout:fixed" ${tx(x)}><tbody><tr style="height:150pt"><td><p>inside</p></td></tr></tbody></table>${many}`);
      const view = v();
      const o = view.stack.getBoundingClientRect();
      const r = $('table').getBoundingClientRect();
      const t = { top: (r.top - o.top) / view.zoom, bottom: (r.bottom - o.top) / view.zoom, left: (r.left - o.left) / view.zoom };
      const b = view.boxes[0];
      near(t.top - b.top, b.p.top + 240, 'where it was placed', 4);
      const all = lines().filter((l) => l.page === 0 && l.text !== 'inside');
      const over = all.filter((l) => l.bottom <= t.top - 2);
      const beside = all.filter((l) => l.top >= t.top + 2 && l.bottom <= t.bottom - 2);
      const under = all.filter((l) => l.top >= t.bottom + 2);
      expect(over.length > 5 && beside.length > 3 && under.length > 3, () => `${over.length} over, ${beside.length} beside, ${under.length} under`);
      const reach = (list) => Math.max(...list.map((l) => l.right));
      near(reach(over), reach(under), 'the lines over it and under it end at the margin', 30);
      expect(reach(over) > t.left + 60, 'over it the words go on past its left side');
      expect(reach(beside) <= t.left + 1 && reach(beside) > t.left - 60, () => `beside it they end at ${Math.round(reach(beside))}, the table begins at ${Math.round(t.left)}`);
    }],
    ['tableflow', 'lineSpacing', 'lines measured by their letters: as high with two fonts as with one; at 0 % in a cell the next line stands in the same place', async () => {
      const em = (m, text) => `<p style="--em:${m};margin:0">${text}</p>`;
      const two = words(60).replace(/that/g, '<span style="font-family:Georgia">that</span>').replace(/goes/g, '<span style="font-size:8pt">goes</span>');
      await page(`${em('1.6', words(60))}${em('1.6', two)}${grid([[`${em('0.01', 'over')}${em('1.6', 'the next')}`]], 'style="width:240pt;table-layout:fixed"')}<p>end</p>`);
      const [a, b] = $$('p');
      const line = parseFloat(getComputedStyle(a).fontSize) * 1.6;
      for (const [p, name] of [[a, 'one font'], [b, 'two fonts']]) near(p.offsetHeight, Math.round(p.offsetHeight / line) * line, name, 1);
      const [over, next] = $$('td p');
      same(over.offsetHeight, 0, 'no room of its own');
      const middle = (p) => { const range = document.createRange(); range.selectNodeContents(p); const r = range.getBoundingClientRect(); return (r.top + r.bottom) / 2 / v().zoom; };
      near(middle(over), middle(next), 'one over the other', line * 0.4);
    }],
    ['tableflow', 'numbering', 'numbers of a list that stand in the text: no room and no indents but those of the paragraph, in letters of their own', async () => {
      await page('<p>before</p><ol><li><p style="--nz:16pt;--nb:700;--nc:#3366cc">first</p></li><li><p>second</p></li></ol><p>after</p>');
      const { DocView } = await mod('/src/editor/docview.js');
      const m = await model();
      m.look = { ...m.look, x: { ...m.look?.x, listsInText: true } };
      const n = await native();
      const host = document.createElement('div');
      host.className = 'pdf-pages';
      document.body.append(host);
      const view = new DocView(host, { settings: () => app().state.settings, name: () => '', whole: true });
      try {
        view.load(m, await n.core('toEditor', { doc: m }));
        view.layout();
        const ps = [...view.body.querySelectorAll('li p')];
        same(ps.map((p) => p.dataset.lead), ['1.', '2.']);
        near(ps[0].getBoundingClientRect().left, view.body.querySelector('p').getBoundingClientRect().left, 'at the margin', 1);
        const look = getComputedStyle(ps[0], '::marker');
        near(parseFloat(look.fontSize), 16 * 4 / 3, 'the size of its number', 0.2);
        same([look.fontWeight, look.color], ['700', 'rgb(51, 102, 204)']);
      } finally { host.remove(); }
      for (const format of ['hwp', 'hwpx']) {
        const back = JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc: m, format }))));
        const items = back.blocks.filter((b) => b.list);
        same([items.length, items[0]?.x.number, back.look.x.listsInText], [2, '16 700 #3366cc', true], format);
      }
    }, WEB],
    ['tableflow', 'pageBreak', 'two page breaks in a row leave an empty page between them', async () => {
      const at = () => $$('p').map((p) => v().pageAtY((p.getBoundingClientRect().top - v().stack.getBoundingClientRect().top) / v().zoom + 2));
      for (const n of [1, 2, 3]) {
        await page(`<p>one</p>${'<hr class="page-break">'.repeat(n)}<p>two</p>`);
        same(v().boxes.length, n + 1, `pages with ${n} breaks`);
        same(at().join(), `0,${n}`, `where the text stands with ${n} breaks`);
      }
    }],
    ['tableflow', 'columnBreak', 'a column break in text of one column begins a new page', async () => {
      const view = await page('<p>one</p><hr class="column-break"><p>two</p>');
      same(view.boxes.length, 2, 'pages');
      same(lines().map((l) => l.page), [0, 1], 'where the text stands');
    }],
    ['tableflow', 'insertTable', 'a line with a tab is as high as one without; paragraphs with the same borders make one box', async () => {
      const line = (text) => `<p style="--em:1.2;--text-size:10pt;margin:0"><span style="font-size:10pt">${text}</span></p>`;
      await page(`${line('plain')}${line('with<span class="tab" data-tab="1">\t</span>a tab')}<p>x</p>`);
      const [a, b] = $$('p').map((p) => p.getBoundingClientRect().height / v().zoom);
      near(b, a, 'the line with a tab', 0.5);
      const box = (text, px = '') => `<p data-pb="4"${px && ` data-px="${px}"`} style="border:1pt solid #ff0000;padding:4pt">${text}</p>`;
      await page(`${box('first')}${box('second')}${box('third', 'apart')}<p>x</p>`);
      same($$('p').slice(0, 3).map((p) => p.dataset.join ?? ''), ['down', 'up', ''], 'which go on');
      const shown = (p, side) => parseFloat(getComputedStyle(p)[`border${side}Width`]) > 0;
      same($$('p').slice(0, 3).map((p) => [shown(p, 'Top'), shown(p, 'Bottom')]), [[true, false], [false, true], [true, true]], 'lines over and under');
    }],
    ['tableflow', 'pageBreak', 'a page break under a full page leaves no empty page behind', async () => {
      // As many lines as a page takes, and one over or under it: the text after the break starts the very next page.
      await page(paras(90, 'line'));
      const fits = $$('p').findIndex((p) => v().pageAtY((p.getBoundingClientRect().top - v().stack.getBoundingClientRect().top) / v().zoom + 2) > 0);
      for (const n of [fits - 1, fits]) {
        await page(`${paras(n, 'line')}<hr class="page-break"><p>after</p>`);
        same(v().boxes.length, 2, `${n} lines`);
      }
    }],
    ['tableflow', 'insertTable', 'side by side in a cell, with the width of the cell', async () => {
      const t = (x) => grid([['<p>x</p>']], `style="width:100pt;table-layout:fixed" ${tx(x)}`);
      await page(`<p>before</p>${grid([[`<p>in</p>${t({ place: { asChar: true } })}${t({ place: { asChar: true, beside: true } })}`]], 'style="width:400pt;table-layout:fixed"')}<p>after</p>`);
      const r = $$('table table').map((x) => x.getBoundingClientRect());
      near(r[0].bottom, r[1].bottom, 'their feet');
      expect(r[1].left >= r[0].right - 1, 'one after the other');
    }],
    ['tableflow', 'tableOptions', 'a table that is measured from letter to letter counts no space over and under the lines of its cells', async () => {
      const p = '<p style="line-height:2;--lines:2;margin:0">one</p><p style="line-height:2;--lines:2;margin:0">two</p>';
      const t = (x) => `<table class="grid" data-borders="grid" style="width:200pt;table-layout:fixed;--cm:2pt 2pt 2pt 2pt" ${tx({ margins: [2, 2, 2, 2], ...x })}><tbody><tr><td>${p}</td></tr></tbody></table>`;
      await page(`${t({})}<p>between</p>${t({ tight: true })}<p>after</p>`);
      const [a, b] = $$('td');
      const cs = getComputedStyle(b.querySelector('p'));
      const space = parseFloat(cs.lineHeight) - parseFloat(cs.fontSize);
      expect(space > 4, 'lines with a space');
      near(a.getBoundingClientRect().height - b.getBoundingClientRect().height, space, 'how much lower it is', 1);
      expect(b.hasAttribute('data-trim') && !JSON.stringify(await model()).includes('data-trim'), 'the mark is no part of the text');
      const back = (await roundTrip('hwp')).blocks.find((x) => x.type === 'table');
      expect(back.x.tight, 'tables of such files are measured so');
    }],
    ['tableflow', 'footnote', 'a table in a note stands under the text of the note, as wide as it is', async () => {
      await page('<p>text</p>');
      const view = v();
      const note = document.createElement('div');
      note.className = 'note';
      note.dataset.label = '1';
      note.innerHTML = `<p>the note</p>${grid([['<p>n</p>', '<p>m</p>']], 'style="width:240pt;table-layout:fixed"')}`;
      view.notes.append(note);
      view.notesWrap.hidden = false;
      const [text, table] = [note.querySelector('p').getBoundingClientRect(), note.querySelector('table').getBoundingClientRect()];
      near(table.width, 320, 'its width', 3);
      expect(table.top >= text.bottom - 1, 'under the text');
      same(getComputedStyle(note.querySelector('table')).borderCollapse, 'collapse');
      view.notes.replaceChildren();
    }],
    ['tableflow', 'lineSpacing', 'the last line of a page needs room for its letters only, in fonts of their own too', async () => {
      const line = (i, run) => `<p style="--em:1.5;margin:0">${run ? `<span style="font-family:'Arial'">line ${i}</span>` : `line ${i}`}</p>`;
      for (const run of [false, true]) {
        await page(Array.from({ length: 90 }, (_, i) => line(i, run)).join(''));
        const view = v();
        const { p } = view.boxes[0];
        const cs = getComputedStyle($('p'));
        const high = $('p').getBoundingClientRect().height / view.zoom;
        const most = Math.floor((p.height - p.top - p.bottom + high - parseFloat(cs.fontSize) + 0.5) / high);
        same(lines().filter((l) => l.page === 0).length, most, `lines on the first page${run ? ' (a font of its own)' : ''}`);
      }
    }],
    ['tableflow', 'insertTable', 'text does not squeeze in beside a table that leaves it no room', async () => {
      const table = (w) => grid([['<p>a</p>', '<p>b</p>']], `style="width:${w};float:left;table-layout:fixed" data-wrap="square"`);
      await page(`${table('calc(100% - 10px)')}<p>&lt;words under the table&gt;</p>`);
      expect($('p:not(td p)').getBoundingClientRect().top >= $('table').getBoundingClientRect().bottom - 1 && lines().filter((l) => l.text.startsWith('<')).length === 1, 'under it, on one line');
      await page(`${table('200px')}<p>words beside the table</p>`);
      expect(lines().find((l) => l.text.startsWith('words')).top < $('table').getBoundingClientRect().bottom, 'beside a narrow one');
    }],
    ['tableflow', 'pageBreak', 'the pages stay the same however often they are laid out', async () => {
      await page(`${grid(Array.from({ length: 70 }, (_, i) => [`<p style="--cw:95;--em:1.4"><span style="font-family:'Batang'">cell ${i}</span></p>`, '<p>b</p>']), `style="width:300pt;table-layout:fixed" ${tx({ tight: true })}`)}${paras(40, 'after')}`);
      const state = () => `${v().boxes.length} ${Math.round(body().offsetHeight)}`;
      const first = state();
      for (let k = 0; k < 3; k += 1) { v().layout(); same(state(), first, 'laid out again'); }
    }],
    ['tableflow', 'tableProperties', 'the thick outer lines of a table take no room beside what the file says', async () => {
      const at = async (w) => {
        await page(`<p style="margin:0">before</p>${grid([[`<td data-cell-borders="1" style="border:${w} solid #0080c0">a</td>`]], `style="width:300pt;table-layout:fixed" ${tx({ tight: true, outer: [2, 2, 2, 2], place: { asChar: true, gap: 10 } })}`)}<p>after</p>`);
        $('table').rows[0].style.height = '90pt';
        (await mod('/src/editor/tablelook.js')).reframe($('table'));
        v().layout();
        return $('table').nextElementSibling.getBoundingClientRect().top - $('p').getBoundingClientRect().bottom;
      };
      const thin = await at('0.75pt');
      near(await at('9pt'), thin, 'thick lines', 2 * v().zoom);
    }],
    ['tableflow', 'footnote', 'a long footnote goes on at the foot of the next pages, and the text with it', async () => {
      await page(`${paras(8, 'before')}<p>mark<sup class="fn-ref" data-note="long">1</sup> here</p>${paras(30, 'after')}`);
      const view = v();
      const note = document.createElement('div');
      note.className = 'note';
      note.dataset.noteBody = 'long';
      note.dataset.label = '1';
      note.innerHTML = `<p>${words(600)}</p><p>${words(900, 3)}</p>`;
      view.notes.replaceChildren(note);
      view.layout();
      const all = lines(note);
      const pages = [...new Set(all.map((l) => l.page))];
      expect(pages.length >= 2, () => `pages of the note: ${pages}`);
      expect(all.some((l) => l.page === lines().find((x) => x.text.startsWith('mark')).page), 'it begins on the page of its mark');
      for (const l of all) { const b = view.boxes[l.page]; expect(l.top >= b.top + b.p.top - 3 && l.bottom <= b.top + b.p.height - b.p.bottom + 3, () => `a line in the margin: ${JSON.stringify(l)}`); }
      for (const n of pages) expect(Math.max(0, ...lines().filter((l) => l.page === n).map((l) => l.bottom)) <= Math.min(...all.filter((l) => l.page === n).map((l) => l.top)), () => `text over the note on page ${n}`);
      expect(lines().some((l) => l.page === pages[1]), 'the text goes on over the rest of the note');
      const before = view.boxes.length;
      view.layout();
      same(view.boxes.length, before, 'as many pages when it is laid out again');
      view.notes.replaceChildren();
      view.layout();
    }],
    ['tableflow', 'footnote', 'in columns a long footnote goes on at the foot of the next pages too, on the screen and in the PDF', async () => {
      for (const columns of [2, 3]) {
        await page(`${paras(30, 'before')}<p>mark<sup class="fn-ref" data-note="long">1</sup> here</p>${Array.from({ length: 70 }, (_, i) => `<p>after ${i} ${words(16, i)}</p>`).join('')}`);
        app().changeModel('columns', (m) => Object.assign(m.page, { columns, columnGap: 10 }));
        await settle();
        const view = v();
        const note = document.createElement('div');
        note.className = 'note';
        note.dataset.noteBody = 'long';
        note.dataset.label = '1';
        note.innerHTML = `<p>${words(900)}</p><p>${words(1400, 3)}</p>`;
        view.notes.replaceChildren(note);
        view.layout();
        const all = lines(note);
        const pages = [...new Set(all.map((l) => l.page))].sort((a, b) => a - b);
        expect(pages.length >= 3, () => `${columns} columns: pages of the note: ${pages}`);
        same(pages[0], lines().find((x) => x.text.startsWith('mark')).page, `${columns} columns: it begins on the page of its mark`);
        for (const l of all) { const b = view.boxes[l.page]; expect(l.top >= b.top + b.p.top - 3 && l.bottom <= b.top + b.p.height - b.p.bottom + 3, () => `${columns} columns: a line in the margin: ${JSON.stringify(l)}`); }
        const text = lines();
        for (const n of pages) {
          const top = Math.min(...all.filter((l) => l.page === n).map((l) => l.top));
          const low = Math.max(0, ...text.filter((l) => l.page === n).map((l) => l.bottom));
          expect(low > 0 && low <= top, () => `${columns} columns: text and note on page ${n + 1}: ${low} ${top}`);
          expect(drawn().some((d) => /border-top:/.test(d.style) && d.top > low - 2 && d.top < top), () => `${columns} columns: no line over the note on page ${n + 1}`);
        }
        const before = view.boxes.length;
        view.layout();
        same(view.boxes.length, before, 'as many pages when it is laid out again');
        same((await pdfPages()).length, before, 'as many pages in the PDF');
        view.notes.replaceChildren();
        view.layout();
      }
    }],
    ['tableflow', 'new', 'a document that says where its pages began keeps them, and flows on from where its text changes', async () => {
      await page(Array.from({ length: 30 }, (_, i) => `<p data-ln="${i}|${i % 10 ? '|' : '0|0'}|1">line ${i}</p>`).join(''));
      const view = v();
      const starts = () => { const all = lines(); return all.filter((l, i) => !i || all[i - 1].page !== l.page).map((l) => l.text); };
      // (Ten lines fill a third of a page: only their old places keep the pages so.)
      same(starts(), ['line 0', 'line 10', 'line 20'], 'the pages it had');
      same((await pdfPages()).length, 3, 'in the PDF too');
      const typed = () => { view.body.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' })); view.layout(); };
      view.body.children[12].insertAdjacentHTML('afterend', '<p>new</p>');
      typed();
      expect(starts()[1] === 'line 10', () => `the pages before the change stay: ${starts()}`);
      tidy('after a new line');
      same((await pdfPages()).length, view.boxes.length, 'the PDF has the pages of the screen after a change');
      view.body.children[2].insertAdjacentHTML('afterend', '<p>many</p>'.repeat(40));
      typed();
      tidy('after many new lines');
      same((await pdfPages()).length, view.boxes.length, 'and with many new lines');
    }],
    ['tableflow', 'cellBorders', 'an area of cells of a table divided over pages is drawn piece by piece, each page its own part of it', async () => {
      const zones = [{ at: [2, 0, 59, 0], borders: ['1pt solid #ff0000', '', '1pt solid #ff0000', ''], color: '#ffe0e0', x: { diagonalDown: '1pt solid #0000ff' } }];
      await page(`<p>before</p>${grid(Array.from({ length: 62 }, (_, i) => [`<p>a ${i}</p>`, '<p>b</p>']), `style="width:300pt;table-layout:fixed" ${tx({ zones })}`)}<p>after</p>`);
      expect(v().boxes.length > 1, 'more than one page');
      same(getComputedStyle($('table')).backgroundImage, 'none', 'not stretched over the pages');
      const view = v();
      const place = (el) => { const r = el.getBoundingClientRect(); const o = view.stack.getBoundingClientRect(); return { top: (r.top - o.top) / view.zoom, bottom: (r.bottom - o.top) / view.zoom, left: (r.left - o.left) / view.zoom, right: (r.right - o.left) / view.zoom }; };
      const parts = [...view.under.querySelectorAll('.part-box')].filter((b) => /background-size/.test(b.getAttribute('style'))).map((b) => ({ ...place(b), at: parseFloat(b.style.backgroundPositionY), whole: parseFloat(getComputedStyle(b).backgroundSize.split(' ')[1]) }));
      const rows = [...$('table').rows].slice(2, 60).map((r) => ({ ...place(r.cells[0]), page: view.pageAtY(place(r).top + 2) }));
      const pages = [...new Set(rows.map((r) => r.page))];
      same(parts.length, pages.length, 'a piece on every page');
      pages.forEach((p, k) => {
        const mine = rows.filter((r) => r.page === p);
        near(parts[k].top, mine[0].top, `where piece ${k + 1} begins`, 2);
        near(parts[k].bottom, mine[mine.length - 1].bottom, `where piece ${k + 1} ends`, 2);
        near(parts[k].left, mine[0].left, 'its left side', 2);
        near(parts[k].right, mine[0].right, 'its right side', 2);
        near(-parts[k].at, parts.slice(0, k).reduce((sum, q) => sum + q.bottom - q.top, 0), 'it goes on where the one before it ended', 3);
      });
      near(parts[0].whole, parts.reduce((sum, q) => sum + q.bottom - q.top, 0), 'the whole area', 3);
    }],
    ['tableflow', 'cellBorders', 'lines of finer kinds and an area of cells with its own fill are drawn, and kept in .hwp and .hwpx', async () => {
      const zones = [{ at: [0, 0, 1, 1], borders: ['1pt solid #ff0000', '', '', ''], x: { gradient: { angle: 90, colors: ['#ffffff', '#3366cc'] } } }];
      await page(grid([['<p>a</p>', '<p>b</p>'], ['<p>c</p>', '<p>d</p>']], `style="width:300pt;table-layout:fixed" ${tx({ zones })}`));
      const { setCellX, setTableX } = await mod('/src/editor/tablelook.js');
      const { setCellBorder } = await mod('/src/editor/tabledraw.js');
      app().edit('table', () => { const c = $('td'); setCellBorder(c, 'top', '3pt double #008000', 'thin-thick'); setCellBorder(c, 'left', '2pt solid #008000', 'wave'); setCellX(c, { diagonalDown: '1pt solid #0000ff', bent: true }); setTableX($('table'), {}); return true; });
      await settle();
      const c = $('td');
      same(c.dataset.kinds, 'top left');
      same(getComputedStyle(c).borderTopColor, 'rgba(0, 0, 0, 0)', 'its plain line is not shown');
      expect(/svg/.test(getComputedStyle(c, '::after').backgroundImage) && /gradient/.test($('table').style.backgroundImage), 'drawn over it');
      // The core writes the same.
      const n = await native();
      const again = document.createElement('div');
      again.innerHTML = (await n.core('toEditor', { doc: await model() })).body;
      const norm = (el) => { const d = document.createElement('div'); d.setAttribute('style', el.getAttribute('style')); return [...d.style].sort().map((k) => `${k}:${d.style.getPropertyValue(k)}`).join(';\n'); };
      expect(norm(again.querySelector('td')) === norm(c), () => `${norm(again.querySelector('td'))}\n≠ ${norm(c)}`);
      for (const format of ['hwpx', 'hwp']) {
        const t = (await roundTrip(format)).blocks.find((x) => x.type === 'table');
        const x = t.rows[0].cells[0].x;
        same([x.kinds?.[0], x.kinds?.[3], x.bent, t.x.zones?.[0]?.at, t.x.zones?.[0]?.x?.gradient?.colors], ['thin-thick', 'wave', true, [0, 0, 1, 1], ['#ffffff', '#3366cc']], format);
      }
      const ops = (await pdfPages()).flatMap((p) => p.ops ?? p.layers?.flat() ?? []);
      expect(ops.filter((o) => o.op === 'image').length >= 2, () => `the area and the lines are in the PDF: ${ops.map((o) => o.op).join()}`);
      void caretAt;
    }, WEB],
    ['tableflow', 'insertTable', 'a table in a cell goes on over the pages too, longer than a page or not, in the PDF as on the screen', async () => {
      const inner = (n, name) => grid(Array.from({ length: n }, (_, i) => [`<p>${name} ${i}</p>`, `<p>${i}</p>`]));
      const view = await page(`<p>before</p>${grid([['<p>top</p>'], [`<p>over it</p>${inner(90, 'row')}<p>under it</p>${inner(12, 'more')}<p>end of the cell</p>`], ['<p>last row</p>']])}<p>after</p>`);
      const all = tidy('a table in a cell');
      expect(view.pages >= 3, () => `${view.pages} pages`);
      const rows = all.filter((l) => /^row \d/.test(l.text));
      same(rows.map((l) => Number(l.text.slice(4))), Array.from({ length: 90 }, (_, i) => i), 'its rows in their order');
      expect(new Set(rows.map((l) => l.page)).size >= 2, 'they stand on several pages');
      expect(all.find((l) => l.text === 'over it').page === 0 && rows[0].page === 0, 'it begins on the first page');
      const order = ['over it', 'row 0', 'row 89', 'under it', 'more 0', 'more 11', 'end of the cell', 'last row', 'after'].map((x) => all.find((l) => l.text === x).top);
      expect(order.every((y, i) => !i || y > order[i - 1]), () => `one under the other: ${order.map(Math.round)}`);
      expect(drawn().length >= view.pages, () => `the cell round it is drawn on every page: ${drawn().length}`);
      same((await pdfPages()).length, view.boxes.length, 'as many pages in the PDF');
    }, WEB],
    ['tableflow', 'letterShape', 'narrower and wider letters take the room they show, also after a change of their size', async () => {
      const view = await page('<p><span style="--cw: 80">가나다 wide words 가나</span></p><p style="text-align: justify"><span style="--cw: 120; font-size: 18pt">라마바 12 사아</span></p>');
      const boxes = () => $$('span[data-cw]:not([data-cw=""])');
      const right = () => { for (const b of boxes()) { const s = Number(b.dataset.cw); near(parseFloat(b.style.marginInlineEnd), (b.getBoundingClientRect().width / view.zoom / s) * (s - 1), b.textContent, 0.05); } };
      expect(boxes().length >= 10, () => `${boxes().length} boxes of letters`);
      right();
      const wide = boxes()[0].getBoundingClientRect().width;
      $('span[style*="--cw"]').style.fontSize = '24pt';
      view.layout();
      expect(boxes()[0].getBoundingClientRect().width > wide * 1.5, 'larger letters');
      right();
      expect(!/content-visibility/.test(body().getAttribute('style') ?? ''), 'nothing is left on the page');
    }, WEB],
    ['tableflow', 'insertTable', 'a row with room to spare ends where its page ends when all of its text is there', async () => {
      const place = { tight: true, margins: [1.4, 1.4, 1.4, 1.4], outer: [1.4, 1.4, 1.4, 1.4], place: { anchored: true, relH: 'column', relV: 'para' } };
      const form = (high) => `${paras(4, 'p')}${grid([['<p>form</p>'], [`<td style="vertical-align:middle">${paras(6, 'in')}</td>`]], `style="width:400pt;table-layout:fixed" ${tx(place)}`).replace(/<tr>(?=<td style)/, `<tr style="height:${high}pt">`)}`;
      let view = await page(form(300));
      expect(view.pages === 1, 'a low one');
      const room = () => { const b = view.boxes[0]; return (b.top + b.p.height - b.p.bottom) * view.zoom + view.stack.getBoundingClientRect().top - $('table').getBoundingClientRect().bottom; };
      const high = Math.round(300 + (room() / view.zoom) * 0.75 + 25);
      view = await page(form(high));
      expect(view.pages === 1, () => `${view.pages} pages for a row 25 pt higher than the page`);
      expect(room() >= 0 && room() < 12, () => `it ends at the foot of the page: ${room()}`);
      same($('tr:last-child').style.height, `${high}pt`, 'what the document says stays');
      // Text that has no room does go on.
      view = await page(form(300).replace(paras(6, 'in'), paras(45, 'in')));
      expect(view.pages === 2 && new Set(lines($('table')).map((l) => l.page)).size === 2, () => `a long one is divided: ${view.pages}, ${lines($('table')).map((l) => l.page).join('')}`);
    }],
    ['tableflow', 'insertTable', 'a table in front of the text goes on over the pages, and so does one in front of the text of its cell', async () => {
      const place = { tight: true, margins: [1.4, 1.4, 1.4, 1.4], outer: [2, 2, 2, 2], place: { anchored: true, relH: 'para', relV: 'para' } };
      const over = (rows, w) => grid(rows, `data-wrap="front" style="position:absolute;z-index:1;width:${w}pt;table-layout:fixed" ${tx(place)}`);
      const rows = (n, name) => Array.from({ length: n }, (_, i) => [`<p>${name} ${i}</p>`]);
      let view = await page(`<p>host</p>${over(rows(70, 'row'), 400)}<p>after</p>`);
      const on = (text) => lines().find((l) => l.text === text);
      const inside = (l) => { const b = view.boxes[l.page]; return l.top >= b.top + b.p.top - 2 && l.bottom <= b.top + b.p.height - b.p.bottom + 3; };
      expect(view.pages === 2, () => `${view.pages} pages`);
      same([on('after').page, on('row 0').page, on('row 69').page], [0, 0, 1], 'the text stays, the rows go on');
      expect(lines($('table')).every(inside), 'every row stands within its page');
      view = await page(`<p>host</p>${over([['<p>top</p>'], [`${over(rows(60, 'in'), 380)}<p><br></p>`], ['<p>tail</p>']], 400)}<p>after</p>`);
      same([on('in 0').page, on('in 59').page, on('tail').page], [0, 1, 1], 'the inner one');
      expect(on('tail').top > on('in 59').top && on('in 0').top > on('top').top && lines($('table')).every(inside), 'in their order, within the pages');
    }],
    ['tableflow', 'insertTable', 'lines closer than their letters are not covered by a table in the next line', async () => {
      await page(grid([[`<p style="--em:0.25;">above</p>${grid([['<p>in it</p>']], tx({ place: { asChar: true } }))}<p>below</p>`]]));
      const [p, t] = [$('td > p'), $('td table')].map((el) => el.getBoundingClientRect());
      expect(p.height > 10 && t.top >= p.bottom - 1, () => `${p.height} high, the table ${t.top - p.bottom} under it`);
      expect($('td > p').style.getPropertyValue('--em') === '0.25', 'its own spacing is kept');
    }, WEB],
  ];
}
