// The spelling checker in the three editors: the dialog, the marks, the context menu and the user's
// dictionary (loaded by test/checks.js, which passes its helpers). How well it finds mistakes is measured
// by the core's own tests (crates/spellcore). Each check: [group, command id, what it shows, fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, settle, exec, dialogBox, press, closeOffice, setDoc, WEB } = h;
  const settings = () => app().state?.settings ?? app().settings();
  const marks = () => [...(CSS.highlights.get('myomnidocs-spell') ?? [])].map((r) => (r.startContainer === r.endContainer ? r.startContainer.data?.slice(r.startOffset, r.endOffset) ?? '' : ''));
  const act = async (box, id) => { box.querySelector(`[data-spell="${id}"]`).click(); await settle(); };
  const context = (box) => box.querySelector('.spell-context mark')?.textContent;
  const clean = () => app().updateSettings({ spellcheck: true, spellEngine: 'app', spellLanguages: 'both', userWords: '' }, { quiet: true });

  return [
    ['review', 'spelling', 'goes through a document: change, change all, ignore, add, back; one undo', async () => {
      clean();
      const v = await setDoc('<p>The documnet is redy. The documnet works.</p><p>이렇게 하면 안되요. 몇일 걸렸다.</p><p>Wrold Qwzrt</p>');
      const done = exec('spelling');
      const box = await dialogBox('spelling');
      await until(() => context(box) === 'documnet', 4000, 'the first mistake');
      await until(() => [...box.querySelectorAll('.spell-word')].some((b) => b.textContent === 'document'), 4000, 'the suggestion');
      box.querySelector('[data-spell-to]').value = 'document';
      await act(box, 'changeAll');
      await until(() => context(box) === 'redy', 2000, () => `redy, not ${context(box)}`);
      await act(box, 'ignore');
      await act(box, 'back');
      expect(context(box) === 'redy', 'back goes to it again');
      box.querySelector('[data-spell-to]').value = 'ready';
      await act(box, 'change');
      await until(() => /안되|되요/.test(context(box)), 2000, () => `the Korean mistake, not ${context(box)}`);
      const seen = [];
      for (let i = 0; i < 8 && document.contains(box); i += 1) {
        const word = context(box);
        seen.push(word);
        if (word === 'Qwzrt') await act(box, 'add');
        else if (word === 'Wrold') { box.querySelector('[data-spell-to]').value = 'World'; await act(box, 'change'); } else await act(box, 'change');
        await settle();
      }
      await done;
      await settle();
      const text = v.body.textContent;
      expect(text.includes('The document is ready. The document works.') && text.includes('안 돼요') && text.includes('며칠') && text.includes('World Qwzrt'), () => `${text} · ${seen.join('|')}`);
      expect(String(settings().userWords).split('\n').includes('Qwzrt'), () => settings().userWords);
      await exec('undo');
      expect(v.body.textContent.includes('documnet') && v.body.textContent.includes('몇일'), () => v.body.textContent);
      clean();
    }, WEB],
    ['review', 'spelling', 'the dialog lines up in both languages', async () => {
      clean();
      const { alignmentProblems } = await import(h.partUrl('align.js'));
      const before = app().state.settings.language;
      const out = [];
      const look = (where, name, opts) => out.push(...alignmentProblems(where, opts).map((p) => `${name}: ${p}`));
      for (const language of ['ko', 'en']) {
        app().updateSettings({ language }, { quiet: true });
        await setDoc('<p>A redy text</p>');
        const done = exec('spelling');
        const box = await dialogBox('spelling');
        await until(() => box.querySelector('.spell-word'), 4000, 'the suggestions');
        look('.dialog-overlay .popup', language, { bars: ['.dialog-overlay .popup-head'] });
        press(box, 'cancel');
        await done;
      }
      app().updateSettings({ language: before }, { quiet: true });
      expect(!out.length, () => `${out.length} problems: ${out.slice(0, 10).join(' · ')}`);
    }, WEB],
    ['review', 'spelling', 'cancelling changes nothing; a clean text says so', async () => {
      clean();
      const v = await setDoc('<p>A redy text</p>');
      let done = exec('spelling');
      press(await dialogBox('spelling'), 'cancel');
      await done;
      expect(v.body.textContent.includes('redy'), 'changed');
      await setDoc('<p>This is a clean sentence.</p><p>이 문장은 맞습니다.</p>');
      done = exec('spelling');
      press(await dialogBox('alert'), 'ok');
      await done;
    }, WEB],
    ['review', 'spelling', 'goes through the cells and the shapes of every sheet', async () => {
      clean();
      await closeOffice('sheet');
      await app().newOffice('sheet');
      const e = await until(() => app().activeEditor('sheet'), 6000, 'the sheet');
      await e.apply('test', [{ op: 'set', sheet: 0, r: 0, c: 0, input: 'The totl amount' }, { op: 'set', sheet: 0, r: 1, c: 0, input: '=1+1' }, { op: 'addSheet', at: 1 }, { op: 'shapes', sheet: 1, set: [{ id: 's1', type: 'text', x: 10, y: 10, w: 90, h: 30, text: { paragraphs: [{ runs: [{ text: 'A hous', size: 11 }] }] } }] }]);
      const first = (r) => e.cell(r, 0, 0)?.d;
      const n = await app().commands.spelling.run(null, async (issues) => ({ changes: issues.map((x, index) => ({ index, to: { totl: 'total', hous: 'house' }[x.word] ?? x.word })) }));
      await settle();
      expect(n === 2 && first(0) === 'The total amount' && first(1) === '2', () => `${n}: ${first(0)}`);
      expect(e.book.sheets[1].shapes[0].text.paragraphs[0].runs[0].text === 'A house', () => JSON.stringify(e.book.sheets[1].shapes));
      await e.undo();
      await settle();
      expect(first(0) === 'The totl amount', 'undo');
    }],
    ['review', 'spelling', 'goes through slides, tables and notes', async () => {
      clean();
      await closeOffice('slide');
      await app().newOffice('slide');
      const e = await until(() => app().activeEditor('slide'), 6000, 'the slides');
      e.change('test', () => {
        e.slide.elements = [{ id: 'a', type: 'text', x: 40, y: 40, w: 300, h: 60, rot: 0, text: { paragraphs: [{ runs: [{ text: 'A gre', size: 20 }, { text: 'en aple', size: 20, bold: true }] }] } }];
        e.slide.notes = 'Say helo';
      });
      const words = [];
      await app().commands.spelling.run(null, async (issues) => { words.push(...issues.map((x) => x.word)); return { changes: issues.map((x, index) => ({ index, to: { aple: 'apple', helo: 'hello' }[x.word] ?? x.word })) }; });
      const runs = e.slide.elements[0].text.paragraphs[0].runs;
      expect(runs.map((r) => r.text).join('') === 'A green apple' && runs[1].bold && e.slide.notes === 'Say hello', () => `${words}: ${JSON.stringify(runs)} ${e.slide.notes}`);
    }],
    ['review', 'spellcheck', 'marks mistakes while writing; the context menu corrects them', async () => {
      clean();
      const v = await setDoc('<p>A redy text and 몇일 전</p>');
      await until(() => marks().includes('redy') && marks().some((m) => m.includes('몇일')), 8000, () => `the marks: ${marks()}`);
      expect(v.body.spellcheck === false, 'the system’s checker marks too');
      const p = v.body.querySelector('p');
      const r = document.createRange();
      r.setStart(p.firstChild, 3); r.setEnd(p.firstChild, 5);
      const at = r.getBoundingClientRect();
      p.dispatchEvent(new MouseEvent('contextmenu', { clientX: at.left + 3, clientY: at.top + at.height / 2, bubbles: true, cancelable: true }));
      const item = await until(() => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.textContent.trim() === 'ready'), 5000, 'the correction in the menu');
      item.click();
      await until(() => p.textContent.startsWith('A ready') || v.body.textContent.startsWith('A ready'), 3000, 'the correction');
      await until(() => !marks().includes('redy'), 4000, 'the mark gone');
      app().updateSettings({ spellEngine: 'system' }, { quiet: true });
      await until(() => !marks().length && v.body.spellcheck, 4000, 'the system’s checker alone');
      clean();
      await exec('spellcheck');
      await until(() => !marks().length && !v.body.spellcheck, 4000, 'no checker');
      await exec('spellcheck');
      await until(() => marks().length, 4000, 'the marks again');
    }, WEB],
    ['review', 'settings', 'Settings → Proofing: the Korean dictionary is installed again, offline too; a wrong file changes nothing', async () => {
      const { BUNDLED } = await mod('/src/ui/spelldict.js');
      const site = (tag, name) => ({ tag_name: tag, assets: [{ name: 'ko.zip', size: 900000, browser_download_url: `https://github.com/spellcheck-ko/hunspell-dict-ko/releases/download/${tag}/${name}` }] });
      const done = exec('settings');
      const box = await dialogBox('settings');
      box.querySelector('[data-settings-tab="proofing"]').click();
      const state = () => box.querySelector('[data-dict-state]').textContent;
      const go = (act) => box.querySelector(`[data-dict-act="${act}"]`).click();
      const asked = () => until(() => [...document.querySelectorAll('.dialog')].find((d) => d !== box && d.querySelector('[data-dialog-button="yes"]')), 4000, 'the question');
      const pane = box.querySelector('.settings-pane');
      expect(state().startsWith(BUNDLED), `the version: ${state()}`);
      expect(pane.scrollHeight <= pane.clientHeight + 1, `the tab is ${pane.scrollHeight - pane.clientHeight} px too high`);
      const row = [...box.querySelectorAll('[data-dict] > *')].map((el) => el.getBoundingClientRect());
      expect(row.every((r) => r.right <= pane.getBoundingClientRect().right && Math.abs(r.top + r.height / 2 - row[0].top - row[0].height / 2) < 1), 'the row is cut off or not on one line');
      try {
        for (const latest of [async () => site(BUNDLED, 'ko.zip'), async () => { throw new Error('offline'); }]) {
          globalThis.__myomnidocsDictionary = { latest };
          go('update');
          press(await asked(), 'yes');
          await until(() => state().includes(BUNDLED) && box.querySelector('[data-dict-state].ok'), 20000, 'the dictionary installed again');
        }
        globalThis.__myomnidocsDictionary = { latest: async () => site('99.0', 'ko.zip'), zip: async () => btoa('no archive') };
        go('update');
        const question = await asked();
        expect(question.textContent.includes('99.0') && question.textContent.includes('GPL-3.0'), question.textContent);
        press(question, 'yes');
        await until(() => box.querySelector('[data-dict-state].error'), 20000, 'the wrong file refused');
        expect(!box.querySelector('[data-dict-act="restore"]'), 'the wrong file was installed');
      } finally { delete globalThis.__myomnidocsDictionary; }
      press(box, 'close');
      await done;
      const issues = await app().core?.('spell.check', { texts: ['학교에서 공부했읍니다'] }) ?? null;
      if (issues) expect(issues[0].length === 1, JSON.stringify(issues));
    }, WEB],
  ];
}
