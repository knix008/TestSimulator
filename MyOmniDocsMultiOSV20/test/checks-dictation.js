// Dictation: the bar, what a phrase does in each editor (a stand-in recogniser speaks: the real one needs
// a model of 57 MB and more, which no test downloads), the list of downloads in Settings, and the real
// recogniser's answer to a file that is no model. No check opens a microphone.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, expect, until, settle, exec, dialogBox, press, closeOffice, WEB, caretAt } = h;
  const ex = () => app().extras;
  const D = () => ex().dictation;
  const bar = () => document.querySelector('#dictation-bar:not([hidden])');
  const setDoc = async (html) => { if (app().activeDoc()?.editor) await closeOffice(); return h.setDoc(html); };

  /** A recogniser that says what it is told; `asked` is what it was started with. */
  function standIn() {
    const it = { asked: null, say: null, finished: false, stopped: 0 };
    D().useEngine({
      microphones: async () => [{ id: 'm1', name: 'Desk microphone' }],
      release: () => {},
      start: async (request) => {
        it.asked = request;
        it.say = request.onEvent;
        it.finished = false;
        setTimeout(() => request.onEvent({ type: 'started' }));
        return { finish: () => { it.finished = true; setTimeout(() => request.onEvent({ type: 'done' })); }, stop: () => { it.stopped += 1; } };
      },
    });
    return it;
  }
  /** Runs `fn(speaker, phrase)` with dictation on; phrase(text) is heard and written. */
  async function dictating(fn) {
    const it = standIn();
    try {
      await exec('dictation');
      await until(() => D().status().state === 'on', 3000, 'dictation to start');
      await fn(it, async (text) => { const n = D().status().count; it.say({ type: 'final', text }); await until(() => D().status().count > n || D().status().error, 3000, 'the phrase to be written'); await settle(); expect(!D().status().error, () => D().status().error); });
    } finally { D().close(); D().useEngine(null); }
  }

  /** One second of a tone as a WAV file. */
  function wav(rate = 22050) {
    const n = rate; const bytes = new Uint8Array(44 + n * 2); const d = new DataView(bytes.buffer);
    const text = (at, s) => [...s].forEach((c, i) => d.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, rate, true); d.setUint32(28, rate * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); text(36, 'data'); d.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i += 1) d.setInt16(44 + i * 2, Math.sin(i * 0.1) * 9000, true);
    return bytes;
  }

  /** A small stand-in pack on the test server: [pack, its bytes]. */
  async function fakePack(id, size = 300000) {
    const bytes = new Uint8Array(size).map((_, i) => (i * 31 + (i >> 8)) & 255);
    const base = String(globalThis.__fakeServer).replace(/\/?$/, '/');
    await fetch(`${base}__fake/keep/set/${id}`, { method: 'POST', mode: 'no-cors', body: new Blob([bytes]) });
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return [{ id, kind: 'speech', icon: 'packSpeechBase', name: 'pack.speechBase', tip: 'pack.speechBaseTip', url: `${base}__fake/keep/get/${id}`, size, sha256: sum, licence: 'MIT', source: '127.0.0.1' }, bytes];
  }

  return [
    ['dictation', 'dictation', 'writes phrases at the caret with the space a writer puts, each one undo step; the bar shows level and live text', async () => {
      const view = await setDoc('<p>Hello world</p>');
      caretAt(view.body.firstElementChild, 5);
      await dictating(async (it, phrase) => {
        expect(it.asked.source === 'microphone' && it.asked.options.language === 'auto' && it.asked.options.marks === true, () => JSON.stringify(it.asked));
        expect(bar()?.querySelector('[data-dictation="toggle"]').getAttribute('aria-pressed') === 'true', 'the bar does not show that it listens');
        await until(() => [...bar().querySelectorAll('[data-dictation-setting="dictationDevice"] option')].some((o) => o.textContent === 'Desk microphone'), 2000, 'the microphone in the list');
        it.say({ type: 'level', level: 0.5, speaking: true });
        expect(bar().querySelector('.dictation-level.speaking')?.style.getPropertyValue('--level') === '0.5', 'the level meter does not move');
        it.say({ type: 'partial', text: 'brave' });
        expect(bar().querySelector('.dictation-text.live')?.textContent === 'brave', 'no live text');
        expect(view.body.textContent.trim() === 'Hello world', 'live text must not change the document');
        await phrase('brave');
        expect(view.body.textContent.trim() === 'Hello brave world', () => view.body.textContent);
        await phrase(', new');
        expect(view.body.textContent.trim() === 'Hello brave, new world', () => view.body.textContent);
        app().undo(); await settle();
        expect(view.body.textContent.trim() === 'Hello brave world', () => `after one undo: ${view.body.textContent}`);
        app().undo(); await settle();
        expect(view.body.textContent.trim() === 'Hello world', () => `after two undos: ${view.body.textContent}`);
        await exec('dictation');
        await until(() => it.finished && D().status().state === 'off', 2000, 'dictation to end');
      });
      expect(!bar(), 'the closed bar is still there');
    }],
    ['dictation', 'dictation', 'a spoken line break begins a new paragraph', async () => {
      const view = await setDoc('<p>First</p>');
      caretAt(view.body.firstElementChild, -1);
      await dictating(async (it, phrase) => {
        await phrase('line.\nSecond line.');
        const lines = [...view.body.querySelectorAll('p')].map((p) => p.textContent.trim()).filter(Boolean);
        expect(lines.join('|') === 'First line.|Second line.', () => lines.join('|'));
        app().undo(); await settle();
        expect(view.body.textContent.trim() === 'First', () => `undo: ${view.body.textContent}`);
      });
    }],
    ['dictation', 'dictation', 'fills the selected cell and the cell below, or the cell being edited; a formula is left alone', async () => {
      await closeOffice('sheet');
      await exec('newSheet');
      const e = await until(() => app().activeEditor('sheet'), 5000, 'the spreadsheet');
      const value = (r, c) => String(e.cellInput(r, c) ?? '');
      await dictating(async (it, phrase) => {
        await phrase('Sales report');
        await phrase('2026.\n\nNorth');
        expect(value(0, 0) === 'Sales report 2026.' && value(1, 0) === 'North', () => `${value(0, 0)} | ${value(1, 0)}`);
        expect(e.sel.active.r === 1, 'the selection did not go on to the cell below');
        app().run('undo'); await until(() => value(1, 0) === '', 3000, 'undo');
        expect(value(0, 0) === 'Sales report', () => `one step back: ${value(0, 0)}`);
        e.beginEdit('edit', 'ab');
        e.input.setSelectionRange(1, 1);
        await phrase('x');
        expect(e.input.value === 'a xb' && e.mode !== 'ready', () => `editing: ${e.input.value}`);
        e.cancelEdit();
        await e.apply('check', [{ op: 'set', sheet: 0, r: e.sel.active.r, c: 0, input: '=1+1' }]);
        it.say({ type: 'final', text: 'no' });
        await until(() => D().status().error, 2000, 'the message about the formula');
        expect(value(e.sel.active.r, 0) === '=1+1', 'the formula was changed');
      });
      await closeOffice('sheet');
    }],
    ['dictation', 'dictation', 'writes in a slide’s text, in its notes, and in a new text box when nothing is selected', async () => {
      await closeOffice('slide');
      await exec('newSlide');
      const e = await until(() => app().activeEditor('slide'), 5000, 'the presentation');
      const textOf = (el) => (el.text?.paragraphs ?? []).map((p) => p.runs.map((r) => r.text).join('')).join('|');
      await dictating(async (it, phrase) => {
        e.select([]);
        const count = e.slide.elements.length;
        await phrase('A new box');
        expect(e.slide.elements.length === count + 1, 'no text box was made');
        const id = e.slide.elements.at(-1).id;
        await phrase('goes on.\nNext line');
        const el = () => e.slide.elements.find((x) => x.id === id);
        expect(textOf(el()) === 'A new box goes on.|Next line', () => textOf(el()));
        expect(e.editing, 'the box is no longer being edited');
        e.undo();
        expect(textOf(el()) === 'A new box', () => `one undo: ${textOf(el())}`);
        await exec('sl.notes');
        const field = await until(() => document.querySelector('.slide-notes'), 2000, 'the notes');
        field.value = 'Say this'; field.dispatchEvent(new Event('input', { bubbles: true }));
        field.focus(); field.setSelectionRange(8, 8);
        document.dispatchEvent(new Event('selectionchange'));
        await settle();
        await phrase('slowly');
        await phrase('please.');
        expect(e.slide.notes === 'Say this slowly please.', () => `notes: ${e.slide.notes}`);
        e.undo();
        expect(e.slide.notes === 'Say this slowly', () => `notes after undo: ${e.slide.notes}`);
      });
      await closeOffice('slide');
    }],
    ['dictation', 'dictation.file', 'a sound file takes the microphone’s place, decoded to one channel', async () => {
      const view = await setDoc('<p></p>');
      caretAt(view.body.firstElementChild, 0);
      const it = standIn();
      try {
        D().open();
        await D().dictateBytes(wav());
        expect(it.asked?.source?.rate === 16000 && Math.abs(it.asked.source.sound.length - 16000) < 400, () => `sound: ${it.asked?.source?.rate} ${it.asked?.source?.sound?.length}`);
        it.say({ type: 'final', text: 'From a file.' });
        it.say({ type: 'done' });
        await until(() => view.body.textContent.includes('From a file.'), 2000, 'the text');
        expect(D().status().state === 'off', 'still running');
        await D().dictateBytes(new Uint8Array([1, 2, 3]));
        expect(D().status().error, 'a file that is no sound gives no message');
      } finally { D().close(); D().useEngine(null); }
    }],
    ['dictation', 'dictation.settings', 'the tab lists the models with size and licence; choices are kept', async () => {
      const done = exec('dictation.settings');
      const box = await dialogBox('settings');
      await until(() => box.querySelector('[data-settings-tab="dictation"].active'), 2000, 'the Dictation tab');
      const rows = [...box.querySelectorAll('.pack-row')];
      expect(rows.length >= 2 && rows.every((r) => /MB/.test(r.textContent) && /MIT/.test(r.textContent)), () => rows.map((r) => r.textContent).join(' / '));
      const pause = box.querySelector('[data-setting="dictationPause"]');
      pause.value = '1200'; pause.dispatchEvent(new Event('change', { bubbles: true }));
      expect(app().state.settings.dictationPause === 1200, 'the pause is not kept');
      app().updateSettings({ dictationPause: 700 }, { quiet: true });
      // Asked first, with size, licence and source: Cancel downloads nothing.
      box.querySelector('[data-pack-act="get"]').click();
      const ask = await dialogBox('confirm');
      expect(/MB/.test(ask.textContent) && /MIT/.test(ask.textContent) && /huggingface\.co/.test(ask.textContent), () => ask.textContent);
      press(ask, 'no');
      await settle();
      expect(!ex().packs.progressOf('speech-base.bin'), 'it downloads all the same');
      press(box, 'close');
      await done;
    }, WEB],
    ['dictation', 'dictation.settings', 'a download is checked, kept, checked again and deleted; a wrong file is not kept', async () => {
      const P = ex().packs;
      const [pack] = await fakePack('check-pack.bin');
      await P.download(pack);
      expect((await P.installed()).has(pack.id), 'the pack is not there after the download');
      expect(await P.verify(pack), 'the pack does not pass its check');
      expect(!(await P.verify({ ...pack, sha256: '0'.repeat(64) })), 'a wrong checksum passes');
      await P.remove(pack);
      expect(!(await P.installed()).has(pack.id), 'the pack is still there after Delete');
      let message = '';
      try { await P.download({ ...pack, sha256: '0'.repeat(64) }); } catch (error) { message = error.message; }
      expect(message && !(await P.installed()).has(pack.id), 'a file with another checksum was kept');
      message = '';
      try { await P.download({ ...pack, url: `${pack.url}-missing` }); } catch (error) { message = error.message; }
      expect(message, 'no message for an address that is not there');
    }],
    ['dictation', 'dictation', 'the real recogniser starts and refuses a file that is no model', async () => {
      const [pack] = await fakePack('no-model.bin', 4000);
      await ex().packs.download(pack);
      try {
        const { start, release } = await h.mod('/src/extras/speechengine.js');
        const events = [];
        let error = '';
        try { await start({ pack: pack.id, options: { language: 'en' }, source: { sound: new Float32Array(16000), rate: 16000 }, onEvent: (e) => events.push(e) }); } catch (e) { error = String(e.message ?? e); }
        if (!error) error = (await until(() => events.find((e) => e.type === 'error'), 5000, 'the error')).message;
        expect(/model/i.test(error), () => `message: ${error}`);
        release();
      } finally { await ex().packs.remove(pack); }
    }],
  ];
}
