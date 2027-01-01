// Signatures of PDF files: revocation (a small authority answers from this page's own server, rightly
// and wrongly), the data kept in the file, the setting that turns the questions off, and time stamps
// fetched by the page; and text recognition of Hanja. Authorities and keys are made by the core for each run; nothing goes outside.
// Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, mod, expect, until, exec, dialogBox, press, fill, closeOffice, textPdf, tr, WEB } = h;
  const core = async (method, args) => (await mod('/src/platform/native.js')).core(method, args);
  const ed = () => app().activeEditor('pdf');
  const now = () => Math.floor(Date.now() / 1000);
  const DAY = 86400;
  const at = (name) => `${location.origin}/__fake/keep/get/${name}`;
  const serve = (name, b64) => real(`/__fake/keep/set/${name}`, { method: 'POST', body: Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) });
  const real = globalThis.fetch.bind(globalThis);
  const panel = () => document.querySelector('#left-panel');
  const has = async (key, params) => { const text = (await mod('/src/i18n.js')).t(key, params); await until(() => panel()?.textContent.includes(text), 8000, `"${text}" in the panel: ${panel()?.textContent.slice(0, 900)}`); };
  const lacks = async (key) => { const text = await tr(key); expect(!panel().textContent.includes(text), () => `"${text}" is in the panel`); };

  let made;
  const authorities = () => (made ??= (async () => {
    const make = (name, by, more) => core('pdf.certCreate', { name, password: 'pw', bits: 1024, days: 3650, seed: btoa(name), time: now() - 100 * DAY, ...(by ? { issuerP12: by.p12, issuerPassword: 'pw' } : {}), ...more });
    const root = await make('Panel Root', null, { authority: true });
    const signer = await make('Panel Signer', root, { ocspUrls: [at('ocsp')], crlUrls: [at('crl')] });
    const abroad = await make('Panel Abroad', root, { ocspUrls: ['http://127.0.0.1:9/ocsp'] });
    const clock = await make('Panel Clock', root, { crlUrls: [at('crl')] });
    return { root, signer, abroad, clock };
  })());

  /**
   * Runs fn(a, asked) with a signed file open and authorities that answer: how(url) gives more fields
   * for the OCSP answer and the list. The answers travel through the server, as from a real one.
   */
  async function withAuthority(fn, { how = {}, who = 'signer', settings = {} } = {}) {
    const a = await authorities();
    const before = { pdfRevocation: app().state.settings.pdfRevocation, pdfKeepValidation: app().state.settings.pdfKeepValidation };
    const kept = new Map([['myomnidocs.pdf.trusted', JSON.stringify([{ id: 'r', der: a.root.cert, info: a.root.info }])]]);
    globalThis.__pdfCertStore = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); } };
    const asked = [];
    const answer = { ...how };
    const base = () => ({ p12: a.root.p12, password: 'pw', time: now() });
    globalThis.fetch = async (url, options) => {
      const u = String(url);
      if (u.startsWith(at('ocsp'))) {
        asked.push('ocsp');
        if (answer.silent) return real(at('nobody'));
        await serve('ocsp', await core('pdf.ocspReply', { ...base(), request: decodeURIComponent(u.slice(at('ocsp').length + 1)), ...answer.ocsp }));
      } else if (u.startsWith(at('crl'))) {
        asked.push('crl');
        if (answer.silent) return real(at('nobody'));
        await serve('crl', await core('pdf.crlCreate', { ...base(), ...answer.crl }));
      } else if (u.startsWith(at('tsa'))) {
        asked.push('tsa');
        const bytes = new Uint8Array(await new Response(options.body).arrayBuffer());
        await serve('tsa', await core('pdf.timestampReply', { request: btoa(String.fromCharCode(...bytes)), p12: a.clock.p12, password: 'pw', time: now() }));
      }
      return real(url, options);
    };
    try {
      app().updateSettings({ pdfRevocation: true, ...settings }, { quiet: true });
      await core('pdf.revocationClear', {});
      await closeOffice('pdf');
      await app().openOfficeBytes('signed.pdf', textPdf(['Signed page']));
      await until(() => ed(), 5000, 'the PDF editor');
      if (who) await ed().sign({ p12: a[who].p12, password: 'pw', page: 0, rect: [300, 600, 200, 60], reason: 'Check' });
      await fn(a, asked, answer);
    } finally {
      globalThis.fetch = real;
      delete globalThis.__pdfCertStore;
      app().updateSettings(before, { quiet: true });
      await core('pdf.revocationClear', {});
    }
  }
  const revoked = (a, reason = 1) => ({ revoked: [{ serial: a.signer.info.serial, time: now() - 10 * DAY, reason }] });

  return [
    ['pdf', 'pdf.signatures', 'asks the authority about revocation and shows its answer', () => withAuthority(async (_a, asked) => {
      await exec('pdf.signatures');
      await has('pdf.rev.status.good');
      await has('pdf.rev.source', { kind: await tr('pdf.rev.kind.ocsp'), origin: await tr('pdf.rev.origin.network') });
      expect(asked.includes('ocsp'), () => `asked: ${asked}`);
      expect(panel().querySelector('.pdf-rev-list li.good'), 'no entry for the certificate');
      const text = panel().textContent;
      expect(!/Invalid Date/.test(text) && /\d{4}-\d\d-\d\d \d\d:\d\d/.test(panel().querySelector('.pdf-rev-list li.good').textContent), () => `no readable date: ${text}`);
    }), WEB],
    ['pdf', 'pdf.signatures', 'a revoked certificate makes the signature bad, with the reason', async () => {
      const a = await authorities();
      await withAuthority(async () => {
        await exec('pdf.signatures');
        await has('pdf.sig.revoked');
        await has('pdf.rev.reason.keyCompromise');
        await has('pdf.sig.why.revoked');
        expect(!panel().querySelector('[data-act^="trustSig"]'), 'a revoked certificate can be trusted');
        expect(panel().querySelector('.pdf-sig-state.bad') && panel().querySelector('.pdf-sig-rev.bad'), 'not marked as bad');
      }, { how: { ocsp: revoked(a) } });
    }, WEB],
    ['pdf', 'pdf.signatures', 'answers out of date, wrongly signed or missing never count as good', async () => {
      const cases = [
        [{ ocsp: { time: now() - 60 * DAY }, crl: { time: now() - 60 * DAY } }, 'expired'],
        [{ ocsp: { badSignature: true }, crl: { badSignature: true } }, 'badSignature'],
        [{ ocsp: { wrongNonce: true }, crl: { badSignature: true } }, 'badNonce'],
        [{ silent: true }, 'network'],
      ];
      for (const [how, code] of cases) {
        await withAuthority(async () => {
          await exec('pdf.signatures');
          await has(`pdf.rev.why.${code}`);
          await has('pdf.rev.status.unknown');
          await lacks('pdf.rev.status.good');
        }, { how });
      }
    }, WEB],
    ['pdf', 'pdf.signatures', 'an authority the page cannot reach is named, not taken as good', () => withAuthority(async () => {
      await exec('pdf.signatures');
      await has('pdf.rev.net.crossOrigin');
      await has('pdf.rev.status.unknown');
      await lacks('pdf.rev.status.good');
    }, { who: 'abroad' }), WEB],
    ['pdf', 'pdf.signatures', 'asks nobody when the setting is off', () => withAuthority(async (_a, asked) => {
      await exec('pdf.signatures');
      await has('pdf.rev.why.networkOff');
      await has('pdf.rev.status.unknown');
      expect(!asked.length, () => `asked: ${asked}`);
    }, { settings: { pdfRevocation: false } }), WEB],
    ['pdf', 'pdf.checkAgain', 'asks again after an answer was remembered', () => withAuthority(async (a, asked, answer) => {
      await exec('pdf.signatures');
      await has('pdf.rev.status.good');
      answer.ocsp = revoked(a, 4);
      const n = asked.length;
      await exec('pdf.signatures');
      await has('pdf.rev.status.good');
      expect(asked.length === n, 'a remembered answer was asked for again');
      await exec('pdf.checkAgain');
      await has('pdf.sig.revoked');
      await has('pdf.rev.reason.superseded');
    }), WEB],
    ['pdf', 'pdf.keepValidation', 'the answers go into the file and serve without a network; one undo step', () => withAuthority(async (_a, asked) => {
      const steps = ed().undoStack.length;
      await exec('pdf.keepValidation');
      await has('pdf.rev.status.good');
      await has('pdf.sig.ltvFull');
      expect(ed().undoStack.length === steps + 1, () => `${ed().undoStack.length - steps} undo steps`);
      app().updateSettings({ pdfRevocation: false }, { quiet: true });
      const n = asked.length;
      await exec('pdf.checkAgain');
      await has('pdf.rev.origin.document');
      await has('pdf.rev.status.good');
      expect(asked.length === n, 'asked although the setting is off');
      const list = await core('pdf.signatures', { id: ed().doc.id });
      expect(list[0].valid && list.length === 1, () => JSON.stringify(list));
    }), WEB],
    ['pdf', 'pdf.sign', 'the dialog stamps the time through the page and keeps the validation data', () => withAuthority(async (a, asked) => {
      globalThis.__pdfCertStore.setItem('myomnidocs.pdf.certificates', JSON.stringify([{ id: 'c', name: 'Panel Signer', p12: a.signer.p12, info: a.signer.info }]));
      const sign = async (url) => {
        const done = ed().placeBox('sign', 0, [300, 600, 200, 60]);
        const box = await dialogBox('office');
        fill(box, { password: 'pw', timestamp: true, timestampUrl: url, keep: true });
        press(box, 'ok');
        await done;
      };
      // Nobody answers the page there: a message says so and nothing is signed.
      await sign('http://127.0.0.1:9/tsa');
      const refused = await tr('pdf.sign.timestampBlocked');
      await until(() => document.body.textContent.includes(refused), 4000, 'the message about the refused server');
      expect(!ed().doc.signatures, 'signed without the time stamp');
      await sign(at('tsa'));
      await until(() => ed().doc.signatures === 1, 8000, 'the signature');
      expect(asked.includes('tsa'), 'the time-stamp server was not asked');
      await has('pdf.sig.timestampTrusted');
      await has('pdf.rev.status.good');
      await has('pdf.sig.ltvFull');
    }, { who: null }), WEB],
    ['pdf', 'pdf.sign', 'the first signature can certify the file, saying what may change after it', () => withAuthority(async (a) => {
      globalThis.__pdfCertStore.setItem('myomnidocs.pdf.certificates', JSON.stringify([{ id: 'c', name: 'Panel Signer', p12: a.signer.p12, info: a.signer.info }]));
      const sign = async (values) => {
        const done = ed().placeBox('sign', 0, [300, 600, 200, 60]);
        const box = await dialogBox('office');
        const has = Boolean(box.querySelector('[data-field="certify"]'));
        fill(box, { password: 'pw', ...values });
        press(box, 'ok');
        await done;
        return has;
      };
      expect(await sign({ certify: '2' }), 'the first signature offers Certify');
      await until(() => ed().doc.signatures === 1, 8000, 'the signature');
      const [sig] = await core('pdf.signatures', { id: ed().doc.id });
      expect(sig.kind === 'certification' && sig.certification?.level === 2, () => `certified for forms and signing: ${JSON.stringify({ kind: sig.kind, c: sig.certification })}`);
      expect(!(await sign({})), 'a second signature cannot certify');
    }, { who: null }), WEB],
    ['pdf', 'pdf.ocr', 'reads Hanja beside Hangul on a scanned page, without a font', async () => {
      const lines = ['大韓民國의 主權은 國民에게 있고,', '계약(契約)과 損害賠償의 責任'];
      const canvas = Object.assign(document.createElement('canvas'), { width: 1600, height: 700 });
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 1600, 700);
      g.fillStyle = '#000'; g.font = '60px "Batang", "Noto Serif CJK KR", serif';
      lines.forEach((l, i) => g.fillText(l, 80, 200 + i * 120));
      const png = canvas.toDataURL('image/png').split(',')[1];
      await closeOffice('pdf');
      await app().openOfficeBytes('hanja.pdf', await core('pdf.fromImages', { pages: [{ data: png, kind: 'png', width: 384, height: 168 }] }));
      await until(() => ed(), 5000, 'the PDF editor');
      const done = exec('pdf.ocr');
      const box = await dialogBox('form');
      expect([...box.querySelector('[data-field="lang"]').options].map((o) => o.value).join() === 'auto,ko,zh,ja,en', 'not the five choices');
      fill(box, { lang: 'auto' });
      press(box, 'ok');
      await done;
      const found = await core('pdf.search', { id: ed().doc.id, query: '損害賠償', matchCase: false, wholeWord: false });
      const got = (await core('pdf.toText', { id: ed().doc.id }))[0].replace(/\s+/g, ' ');
      expect(found.length === 1 && got.includes('大韓民國'), () => `read "${got}"`);
      await closeOffice('pdf');
    }, WEB],
    ['pdf', 'pdf.ocr', 'reads simplified Chinese on a scanned page, as Chinese and by itself', async () => {
      const lines = ['新功能可以用于编辑文档和表格', '请提前一天通知负责人'];
      const canvas = Object.assign(document.createElement('canvas'), { width: 800, height: 300 });
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 800, 300);
      g.fillStyle = '#000'; g.font = '30px "SimSun", "Songti SC", "Noto Serif CJK SC", serif';
      lines.forEach((l, i) => g.fillText(l, 60, 100 + i * 60));
      const png = canvas.toDataURL('image/png').split(',')[1];
      for (const lang of ['zh', 'auto']) {
        await closeOffice('pdf');
        await app().openOfficeBytes('chinese.pdf', await core('pdf.fromImages', { pages: [{ data: png, kind: 'png', width: 384, height: 144 }] }));
        const e = await until(() => ed(), 5000, 'the PDF editor');
        await e.recognize([0], null, lang);
        const got = (await core('pdf.toText', { id: e.doc.id }))[0].replace(/\s+/g, '');
        expect(lines.every((l) => got.includes(l)), () => `${lang}: read "${got}"`);
      }
      await closeOffice('pdf');
    }, WEB],
    ['pdf', 'pdf.inkToText', 'handwriting on the page becomes a text note in its place, in one step', async () => {
      const { written } = await import(h.partUrl('penstrokes.js'));
      await closeOffice('pdf');
      await app().openOfficeBytes('ink.pdf', await core('pdf.new', {}).catch(() => textPdf([''])));
      const e = await until(() => ed(), 5000, 'the PDF editor');
      const ink = (x, y, size) => written(x, y, size).map((points) => ({ op: 'addAnnot', annot: e.stampOf({ type: 'ink', page: 0, rect: [x, y, 5 * size, size], points: [points], color: '#1e88e5', width: 2 }) }));
      await e.edit('annot', [...ink(80, 100, 40), ...ink(300, 500, 24)]);
      const notes = async (type) => (await core('pdf.annots', { id: e.doc.id, page: 0 })).filter((a) => a.type === type);
      const all = (await notes('ink')).length;
      // One stroke chosen: the writing it is part of, not what is written elsewhere.
      await until(() => (e.annots.get(0) ?? []).length === all, 5000, 'the strokes');
      e.selectAnnot(e.annots.get(0)[0]);
      await exec('pdf.inkToText');
      const [note, ...more] = await notes('freeText');
      expect(note?.contents === '우리 나라' && !more.length && (await notes('ink')).length === all / 2, () => `${JSON.stringify(note)} ${more.length}`);
      expect(Math.abs(note.rect[0] - 80) < 12 && Math.abs(note.rect[1] - 100) < 12 && note.fontSize > 20, () => JSON.stringify(note));
      e.selectAnnot(null);
      await exec('pdf.inkToText');
      expect((await notes('freeText')).length === 2 && !(await notes('ink')).length, 'the rest was not read');
      await e.undo();
      expect((await notes('ink')).length === all / 2, 'one Undo does not bring the strokes back');
      await closeOffice('pdf');
    }, WEB],
    ['pdf', 'settings', 'PDF signatures: the two switches are kept', async () => {
      const done = exec('settings');
      const box = await dialogBox('settings');
      (await until(() => box.querySelector('[data-settings-tab="pdf"]'), 2000, 'the tab')).click();
      const el = await until(() => box.querySelector('[data-setting="pdfRevocation"]'), 2000, 'the switch');
      expect(el.checked && box.querySelector('[data-setting="pdfKeepValidation"]').checked, 'not on at first');
      el.click();
      await until(() => app().state.settings.pdfRevocation === false, 2000, 'the choice kept');
      app().updateSettings({ pdfRevocation: true }, { quiet: true });
      press(box, 'close');
      await done;
    }, WEB],
  ];
}
