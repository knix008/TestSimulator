// The word processor's review tools (src/reviewtools.js): comments and replies, how the marks are shown,
// filters, locked tracking, reviewers, proofreading signs and the statistics — on the page, in files, on
// paper and in the PDF. Loaded by test/checks.js.
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, setDoc, caretAt, reimport, WEB } = h;
  const tools = () => app().objects;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const $$ = (s) => [...body().querySelectorAll(s)];
  const native = () => mod('/src/platform/native.js');
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const PLAIN = { markupMode: 'all', markupBalloons: false, markupPrint: false, markupByAuthor: false, reviewerColors: {}, trackChanges: false, author: 'Tester' };
  async function page(html) {
    app().updateSettings(PLAIN, { quiet: true });
    await tools().reviewFilter({});
    await exec('new');
    await setDoc(html);
    v().layout();
    await settle();
  }
  const note = (id, text, quote, more = '') => `<span data-comment="${id}" data-comment-text="${text}" data-comment-author="${more.includes('author') ? '' : 'Kim'}" data-comment-date="2026-05-04T09:00:00" ${more}>${quote}</span>`;
  const ins = (text, who = 'Kim') => `<ins data-author="${who}" data-date="2026-05-04T09:00:00">${text}</ins>`;
  const del = (text, who = 'Lee') => `<del data-author="${who}" data-date="2026-05-04T09:00:00">${text}</del>`;
  const MIXED = `<p>One ${ins('added')} two ${del('gone')} three ${ins('more', 'Lee')}.</p><p>${note('c1', 'Look', 'here')} and ${note('c2', 'Again', 'there')}</p>`;
  const shown = (el) => getComputedStyle(el).display !== 'none';
  const at = (id) => caretAt($(`[data-comment="${id}"]`).firstChild, 1);
  const layer = () => v().stack.querySelector('.review-layer');
  async function model() { return app().modelOf(app().activeDoc()); }
  async function roundTrip(format) { const n = await native(); return JSON.parse(await reimport(`x.${format}`, n.fromBase64(await n.core('export', { doc: await model(), format })))); }
  function choose(el, from, to) {
    const r = document.createRange();
    const n = el.firstChild;
    r.setStart(n, from); r.setEnd(n, to);
    body().focus();
    getSelection().removeAllRanges(); getSelection().addRange(r);
    app().view();
    document.dispatchEvent(new Event('selectionchange'));
  }
  async function pdfOps(m) {
    const n = await native();
    const { documentPdf } = await mod('/src/editor/pdfpages.js');
    const ops = [];
    const out = await documentPdf(m, { core: async (k, args) => { ops.push(...(args?.pages ?? []).flatMap((p) => p.ops ?? p)); return n.core(k, args); }, settings: app().state.settings, name: 'x' });
    return { ops, pages: out.pages, text: ops.filter((o) => o.op === 'text').flatMap((o) => o.words.map((w) => w[0])).join(' ') };
  }
  /** Puts a sign on some letters and carries it out. */
  async function corrected(html, sign, text, el, from, to) {
    await page(html);
    choose($(el), from, to);
    const id = await tools().proofSign({ sign, text });
    expect(id, 'the sign was put');
    expect($(`[data-comment-sign="${sign}"]`), 'it is in the text');
    expect(tools().applySign(id), `${sign} was carried out`);
    await settle();
    expect(!$('[data-comment-sign]'), 'the sign is gone');
    return $$('p').map((p) => p.textContent.replace(/\u200b/g, ''));
  }

  return [
    ['review', 'commentNext', 'from comment to comment, round to the first; its card is in the panel', async () => {
      await page(MIXED);
      caretAt($('p').firstChild, 0);
      await exec('commentNext');
      same(getSelection().toString(), 'here');
      await exec('commentNext');
      same(getSelection().toString(), 'there');
      await exec('commentNext');
      same(getSelection().toString(), 'here', 'round');
      expect(document.querySelector('[data-comment-card="c1"]'), 'the card');
    }],
    ['review', 'commentPrev', 'the comment before', async () => { await page(MIXED); at('c2'); await exec('commentPrev'); same(getSelection().toString(), 'here'); }],
    ['review', 'commentReply', 'a reply in the thread, kept natively in .docx and .odt; the panel takes it away again', async () => {
      await page(MIXED);
      at('c1');
      const done = exec('commentReply');
      const box = await dialogBox('form');
      box.querySelector('[data-field="text"]').value = 'Seen';
      await press(box, 'ok');
      await done;
      for (const format of ['docx', 'odt', 'odocx']) {
        const m = await roundTrip(format);
        same(m.comments.map((c) => [c.text, c.replies.map((r) => [r.author, r.text])]), [['Look', [['Tester', 'Seen']]], ['Again', []]], format);
      }
      app().updateSettings({ rightOpen: true, rightTab: 'review' }, { quiet: true });
      (await until(() => document.querySelector('[data-reply-delete="c1"]'), 4000, 'the reply in the panel')).click();
      await settle();
      same(JSON.parse($('[data-comment="c1"]').dataset.commentReplies ?? '[]').length, 0, 'deleted');
    }, { inPage: true }],
    ['review', 'commentResolve', 'resolved and opened again; files keep it', async () => {
      await page(MIXED);
      at('c2');
      await exec('commentResolve');
      for (const format of ['docx', 'odt']) same((await roundTrip(format)).comments.map((c) => c.done), [false, true], format);
      at('c2');
      await exec('commentResolve');
      same((await roundTrip('docx')).comments.map((c) => c.done), [false, false]);
    }],
    ['review', 'markupAll', 'insertions and deletions show, with a line beside the text', async () => {
      await page(MIXED);
      await exec('markupNone');
      await exec('markupAll');
      expect(shown($('del')) && getComputedStyle($('ins')).textDecorationLine === 'underline', 'marked');
      expect(layer().querySelector('.review-bar'), 'the line beside');
    }],
    ['review', 'markupSimple', 'only a line beside changed text and a mark for each comment', async () => {
      await page(MIXED);
      await exec('markupSimple');
      expect(!shown($('del')) && getComputedStyle($('ins')).textDecorationLine === 'none', 'no marks in the text');
      expect(layer().querySelector('.review-bar') && layer().querySelectorAll('.review-note').length === 2, 'the line and two marks');
    }],
    ['review', 'markupNone', 'the text as it will be — also in the PDF', async () => {
      await page(MIXED);
      await exec('markupNone');
      await settle();
      expect(!shown($('del')) && shown($('ins')) && !layer(), 'as accepted');
      const { text } = await pdfOps(await model());
      expect(text.includes('added') && !text.includes('gone'), text);
      expect(tools().paperCss().includes('del[data-author] { display: none;'), 'and on paper');
    }, WEB],
    ['review', 'markupOriginal', 'the text as it was', async () => {
      await page(MIXED);
      await exec('markupOriginal');
      expect(shown($('del')) && !shown($('ins')) && getComputedStyle($('del')).textDecorationLine === 'none', 'as before');
      await exec('markupAll');
    }],
    ['review', 'markupBalloons', 'deletions and comments stand beside the page, not over one another, joined with their place; a press opens the comment', async () => {
      await page(`${MIXED}<p>${note('c3', 'A third one', 'next')} ${note('c4', 'A fourth one', 'to it')}</p>`);
      await exec('markupBalloons');
      await settle();
      const all = [...layer().querySelectorAll('.review-balloon')];
      same(all.length, 5, 'one deletion, four comments');
      expect(!shown($('del')), 'the deleted text is beside the page');
      const sheet = v().stack.getBoundingClientRect();
      const boxes = all.map((b) => b.getBoundingClientRect());
      expect(boxes.every((b) => b.left >= sheet.right), 'beside the page');
      expect(boxes.every((b, i) => !i || b.top >= boxes[i - 1].bottom), 'one under the other');
      same(layer().querySelectorAll('.review-lines path').length, 5, 'lines');
      layer().querySelector('[data-review-comment="c3"]').click();
      same(getSelection().toString(), 'next');
      await exec('markupBalloons');
      expect(!layer().querySelector('.review-balloon'), 'and in the text again');
    }],
    ['review', 'markupPrint', 'comments as a list after the text, signs over it', async () => {
      await page(`${MIXED}<p>Two ${note('s1', '', 'words', 'data-comment-sign="space"')}</p>`);
      const m = await model();
      const plain = await pdfOps(tools().forPaper(m));
      expect(!plain.text.includes('Look'), 'without them');
      await exec('markupPrint');
      const full = await pdfOps(tools().forPaper(m));
      same(full.pages, plain.pages + 1, 'pages');
      expect(full.text.includes('Look') && full.text.includes('Again') && full.ops.some((o) => o.op === 'text' && o.color === '#d0021b' && o.words[0][0] === '∨'), full.text);
      expect(/::before \{ content: "∨"/.test(tools().paperCss()), 'the printed page has the sign too');
      await exec('markupPrint');
    }, WEB],
    ['review', 'reviewFilter', 'one reviewer, one kind: the rest looks as accepted, the lists follow', async () => {
      await page(MIXED);
      const done = exec('reviewFilter');
      const box = await dialogBox('form');
      same(box.querySelectorAll('[data-field^="who-"]').length, 2, 'two reviewers');
      box.querySelector('[data-field="who-1"]').checked = false;
      await press(box, 'ok');
      await done;
      await settle();
      expect(!shown($('del')) && getComputedStyle($$('ins')[1]).textDecorationLine === 'none' && getComputedStyle($('ins')).textDecorationLine === 'underline', 'Lee is not shown');
      same(tools().shownChanges().map((c) => c.text), ['added']);
      await tools().reviewFilter({ kinds: ['del'] });
      same([tools().shownChanges().map((c) => c.text), tools().shownComments().length], [['gone'], 0]);
      expect(getComputedStyle($('ins')).textDecorationLine === 'none', 'insertions are not marked');
      // Kept for the next session: the settings as they are stored and read again.
      const { normalizeSettings } = await mod('/src/domain/settings.js');
      same(normalizeSettings(JSON.parse(JSON.stringify(app().state.settings))).reviewFilter, { hidden: [], without: ['ins', 'comment', 'sign'] }, 'the filter is kept');
      await tools().reviewFilter({});
    }, { inPage: true }],
    ['review', 'acceptShown', 'only what the filter shows is accepted', async () => {
      await page(MIXED);
      await tools().reviewFilter({ hidden: ['Lee'] });
      await exec('acceptShown');
      same([$$('ins').length, $$('del').length, $('p').textContent.includes('added')], [1, 1, true]);
      await tools().reviewFilter({});
      await exec('undo');
      same($$('ins').length, 2, 'undone');
    }],
    ['review', 'rejectShown', 'only what the filter shows is rejected', async () => {
      await page(MIXED);
      await tools().reviewFilter({ hidden: ['Kim'] });
      await exec('rejectShown');
      same([$$('ins').length, $$('del').length, $('p').textContent.includes('gone'), $('p').textContent.includes('more')], [1, 0, true, false]);
      await tools().reviewFilter({});
    }],
    ['review', 'lockTracking', 'with a password tracking stays on and nothing is accepted, until it is unlocked', async () => {
      await page(MIXED);
      const done = exec('lockTracking');
      let box = await dialogBox('form');
      box.querySelector('[data-field="password"]').value = 'pw1';
      box.querySelector('[data-field="confirm"]').value = 'pw1';
      await press(box, 'ok');
      await done;
      await settle();
      expect(tools().trackingLocked() && app().state.settings.trackChanges, 'locked and tracking');
      app().updateSettings({ trackChanges: false }, { quiet: true });
      expect(app().state.settings.trackChanges, 'it cannot be turned off');
      await exec('acceptAll');
      same($$('ins').length, 2, 'nothing was accepted');
      same((await roundTrip('docx')).protection.mode, 'trackedChanges', 'docx');
      expect(!(await tools().lockTracking({ password: 'no' })), 'a wrong password');
      expect(tools().trackingLocked(), 'still locked');
      await tools().lockTracking({ password: 'pw1' });
      expect(!tools().trackingLocked(), 'unlocked');
      app().updateSettings({ trackChanges: false }, { quiet: true });
      expect(!app().state.settings.trackChanges, 'and off');
    }, { inPage: true }],
    ['review', 'reviewer', 'the name on new marks, each reviewer in a colour', async () => {
      await page(MIXED);
      const done = exec('reviewer');
      const box = await dialogBox('form');
      box.querySelector('[data-field="name"]').value = 'Kim';
      box.querySelector('[data-field="color"]').value = '#123456';
      await press(box, 'ok');
      await done;
      await settle();
      same([getComputedStyle($('ins')).color, app().state.settings.author], ['rgb(18, 52, 86)', 'Kim']);
      expect(getComputedStyle($('del')).color === getComputedStyle($$('ins')[1]).color && getComputedStyle($('del')).color !== 'rgb(18, 52, 86)', 'Lee has a colour of their own');
      app().updateSettings(PLAIN, { quiet: true });
    }, { inPage: true }],
    ['review', 'reviewStats', 'how much each reviewer changed and said', async () => {
      await page(MIXED);
      const all = tools().reviewCounts();
      same([all[0].ins, all[0].del, all[0].comments, all.length], [2, 1, 2, 3]);
      const kim = all.find((o) => o.name === 'Kim');
      same([kim.ins, kim.insWords, kim.del, kim.comments], [1, 1, 0, 2]);
      const done = exec('reviewStats');
      const box = await dialogBox('form');
      expect(box.textContent.includes('Kim') && box.textContent.includes('Lee'), 'both are listed');
      await press(box, 'ok');
      await done;
    }, { inPage: true }],
    ['review', 'proofSign', 'sixteen signs; one is put on the chosen letters, shown over them, listed, and kept in files', async () => {
      await page('<p>One two three</p>');
      choose($('p'), 4, 7);
      const done = exec('proofSign');
      const box = await dialogBox('proofsigns');
      same(box.querySelectorAll('[data-sign]').length, 16);
      box.querySelector('[data-sign="change"]').click();
      const field = box.querySelector('[data-sign-text]');
      field.value = 'second';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await press(box, 'ok');
      await done;
      await settle();
      const span = $('[data-comment-sign="change"]');
      same([span.textContent, span.dataset.commentText], ['two', 'second']);
      const mark = layer().querySelector('.review-sign');
      const [a, b] = [mark.getBoundingClientRect(), span.getBoundingClientRect()];
      expect(mark.textContent === '≈' && Math.abs(a.left - b.left) < 2 && a.top < b.top + 4, 'over the word');
      expect(document.querySelector('.insp-sign [data-sign-apply]'), 'in the panel\'s list');
      for (const format of ['docx', 'odt', 'rtf', 'odocx']) same((await roundTrip(format)).comments.map((c) => [c.sign, c.text]), [['change', 'second']], format);
    }, { inPage: true }],
    ['review', 'proofNext', 'from sign to sign, past the comments', async () => {
      await page(`<p>${note('a', '', 'first', 'data-comment-sign="ask"')} ${note('b', 'x', 'second')} ${note('c', '', 'third', 'data-comment-sign="good"')}</p>`);
      caretAt($('[data-comment="a"]').firstChild, 1);
      await exec('proofNext');
      same(getSelection().toString(), 'third');
    }],
    ['review', 'proofPrev', 'the sign before', async () => {
      await page(`<p>${note('a', '', 'first', 'data-comment-sign="ask"')} ${note('b', 'x', 'second')} ${note('c', '', 'third', 'data-comment-sign="good"')}</p>`);
      caretAt($('[data-comment="c"]').firstChild, 1);
      await exec('proofPrev');
      same(getSelection().toString(), 'first');
    }],
    ['review', 'proofApply', 'every sign changes the text the way it says', async () => {
      same(await corrected('<p>onetwo</p>', 'space', '', 'p', 3, 6), ['one two'], 'space');
      same(await corrected('<p>on e</p>', 'close', '', 'p', 0, 4), ['one'], 'close up');
      same(await corrected('<p>on e</p>', 'close', '', 'p', 3, 4), ['one'], 'close up before');
      same(await corrected('<p>a bad word</p>', 'change', 'good', 'p', 2, 5), ['a good word'], 'change');
      same(await corrected('<p>a word</p>', 'insert', 'new ', 'p', 2, 6), ['a newword'], 'insert');
      same(await corrected('<p>a bad word</p>', 'delete', '', 'p', 2, 6), ['a word'], 'delete');
      same(await corrected('<p>one two</p>', 'swap', '', 'p', 0, 7), ['two one'], 'transpose');
      same(await corrected('<p>one two</p>', 'break', '', 'p', 4, 7), ['one ', 'two'], 'new paragraph');
      same(await corrected('<p>one</p><p>two</p>', 'join', '', 'p:nth-of-type(2)', 0, 3), ['onetwo'], 'run on');
      same(await corrected('<p>one</p><p>two</p>', 'blank', '', 'p:nth-of-type(2)', 0, 3), ['one', '', 'two'], 'blank line');
      same(await corrected('<p>one</p><p>two</p>', 'up', '', 'p:nth-of-type(2)', 0, 3), ['two', 'one'], 'up');
      same(await corrected('<p>one</p><p>two</p>', 'down', '', 'p', 0, 3), ['two', 'one'], 'down');
      await corrected('<p>one</p>', 'indent', '', 'p', 0, 3);
      same($('p').style.marginLeft, '10pt');
      await corrected('<p style="margin-left:10pt">one</p>', 'outdent', '', 'p', 0, 3);
      same($('p').style.marginLeft, '');
      // While changes are tracked the correction is a tracked change.
      await page('<p>a bad word</p>');
      app().updateSettings({ trackChanges: true }, { quiet: true });
      choose($('p'), 2, 5);
      const id = await tools().proofSign({ sign: 'change', text: 'good' });
      tools().applySign(id);
      same([$('ins').textContent, $('del').textContent], ['good', 'bad'], 'tracked');
      app().updateSettings({ trackChanges: false }, { quiet: true });
    }],
    ['review', 'proofApplyAll', 'all that can be carried out, in one step back', async () => {
      await page(`<p>x ${note('a', '', 'bad', 'data-comment-sign="delete"')} y ${note('b', 'new', 'old', 'data-comment-sign="change"')} ${note('c', '', 'z', 'data-comment-sign="ask"')}</p>`);
      const before = body().textContent;
      await exec('proofApplyAll');
      same(body().textContent.replace(/\s+/g, ' ').trim(), 'x y new z');
      same($$('[data-comment-sign]').length, 1, 'the question stays');
      await exec('undo');
      same(body().textContent, before);
    }],
  ];
}
