import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { archiveName, conversationText, conversationZip, filePlan, isPicture, safeFileName, uniqueNames } from '../../src/talk/archive.js';
import { cleanTalkSettings, loadTalkSettings, saveTalkSettings, sendsMessage, talkLanguage, talkSettingsHtml, TALK_DEFAULTS, TALK_SETTINGS_KEY } from '../../src/talk/talksettings.js';

const people = [{ id: 'u1', name: 'Kim' }, { id: 'u2', name: 'Lee' }];
const at = (h, m, day = 8) => new Date(2026, 11, day, h, m).toISOString();
const messages = [
  { id: 'm1', userId: 'u1', kind: 'text', body: 'Hello\nsecond line', at: at(9, 5) },
  { id: 'm2', userId: 'u2', kind: 'file', body: 'plan.png', fileId: 'f1', fileName: 'plan.png', at: at(9, 6) },
  { id: 'm3', userId: 'u2', kind: 'file', body: 'plan.png', fileId: 'f2', fileName: 'plan.png', at: at(10, 0, 9) },
  { id: 'm4', userId: 'u1', kind: 'file', body: 'a/b:c?.pdf', fileId: 'f3', fileName: 'a/b:c?.pdf', at: at(10, 1, 9) },
];

/** The names of the entries in a ZIP, read from its central directory. */
function zipNames(bytes) {
  const names = [];
  for (let i = 0; i + 46 < bytes.length; i += 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1 && bytes[i + 3] === 2) {
      const length = bytes[i + 28] | (bytes[i + 29] << 8);
      names.push(new TextDecoder().decode(bytes.slice(i + 46, i + 46 + length)));
    }
  }
  return names;
}

describe('Saving a conversation', () => {
  test('file names lose path signs and control characters; reserved names and empty ones are kept safe', () => {
    assert.equal(safeFileName('a/b:c?.pdf'), 'a_b_c_.pdf');
    assert.equal(safeFileName('  .hidden.  '), 'hidden');
    assert.equal(safeFileName('con.txt'), '_con.txt');
    assert.equal(safeFileName('\u0001'), 'file');
    assert.equal(safeFileName('x'.repeat(300)).length, 120);
  });

  test('repeated names are told apart, ignoring case', () => {
    assert.deepEqual(uniqueNames(['a.png', 'A.png', 'a.png', 'b']), ['a.png', 'A (2).png', 'a (3).png', 'b']);
  });

  test('pictures are known by their extension; the saved name carries the room and the day', () => {
    assert.ok(isPicture('x.JPG') && isPicture('y.webp') && !isPicture('z.pdf'));
    assert.equal(archiveName('Design: team', new Date(2026, 11, 8)), 'Design_ team-2026-12-08');
  });

  test('the files of a conversation get their place in the ZIP in the order they were sent', () => {
    assert.deepEqual(filePlan(messages), [
      { fileId: 'f1', name: 'plan.png', path: 'files/plan.png' },
      { fileId: 'f2', name: 'plan (2).png', path: 'files/plan (2).png' },
      { fileId: 'f3', name: 'a_b_c_.pdf', path: 'files/a_b_c_.pdf' },
    ]);
  });

  test('the text has a head, a line for each new day, the time and name on each message, indented extra lines', () => {
    const paths = new Map(filePlan(messages).map((file) => [file.fileId, file.path]));
    const text = conversationText({ title: 'Design', messages, people, english: true, savedAt: new Date(2026, 11, 9, 11, 30), paths });
    const lines = text.split('\r\n');
    assert.equal(lines[0], 'Room: Design');
    assert.equal(lines[1], 'Saved: 2026-12-09 11:30 · 4 messages');
    assert.ok(lines.includes('[Tuesday, December 8, 2026]'));
    assert.ok(lines.includes('[Wednesday, December 9, 2026]'));
    assert.ok(lines.some((line) => /^9:05\sAM {2}Kim: Hello$/.test(line)));
    assert.ok(lines.includes('    second line'));
    assert.ok(lines.some((line) => line.endsWith('Lee: [file] plan.png (files/plan (2).png)')));
    assert.ok(text.endsWith('\r\n') && !/[^\r]\n/.test(text));
  });

  test('in Korean, and a notice reads as the program words it', () => {
    const text = conversationText({ title: '설계', messages: [{ id: 'n', userId: '', kind: 'notice', body: 'raw', at: at(8, 0) }], people, noticeText: () => 'SHOP-1 · 결제 · 배정' });
    assert.match(text, /^대화방: 설계\r\n저장한 때: .* · 메시지 1개\r\n/);
    assert.match(text, /\[2026년 12월 8일 화요일\]/);
    assert.match(text, /알림: SHOP-1 · 결제 · 배정/);
  });

  test('the ZIP holds the text (with a byte order mark) and every file under files/', () => {
    const zip = conversationZip({ textName: '대화.txt', text: '안녕\r\n', files: [{ path: 'files/plan.png', bytes: new Uint8Array([1, 2, 3]) }] });
    assert.deepEqual(zipNames(zip), ['대화.txt', 'files/plan.png']);
    const at = zip.indexOf(0xef);
    assert.deepEqual([...zip.slice(at, at + 3)], [0xef, 0xbb, 0xbf]);
  });
});

describe('Chat settings', () => {
  const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), data }; };

  test('unknown values take their defaults; what is valid is kept and saved', () => {
    assert.deepEqual(cleanTalkSettings({ language: 'fr', sendKey: 'space', fontSize: 'large', showTime: 'yes', zipFiles: false }), { ...TALK_DEFAULTS, fontSize: 'large', zipFiles: false });
    const storage = memory();
    saveTalkSettings({ language: 'en', picturePreview: false }, storage);
    assert.deepEqual(loadTalkSettings(storage), { ...TALK_DEFAULTS, language: 'en', picturePreview: false });
    assert.ok(storage.data.has(TALK_SETTINGS_KEY));
    assert.deepEqual(loadTalkSettings({ getItem: () => '{broken' }), { ...TALK_DEFAULTS });
  });

  test('the language is the chat window’s own choice, else the program’s', () => {
    assert.equal(talkLanguage({ language: '' }, 'en'), 'en');
    assert.equal(talkLanguage({ language: '' }, 'de'), 'ko');
    assert.equal(talkLanguage({ language: 'ko' }, 'en'), 'ko');
  });

  test('Enter or Ctrl+Enter sends, as chosen; a key that finishes a Hangul letter never sends', () => {
    const key = (extra) => ({ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13, ...extra });
    assert.equal(sendsMessage({ sendKey: 'enter' }, key()), true);
    assert.equal(sendsMessage({ sendKey: 'enter' }, key({ shiftKey: true })), false);
    assert.equal(sendsMessage({ sendKey: 'enter' }, key({ isComposing: true })), false);
    assert.equal(sendsMessage({ sendKey: 'enter' }, key({ keyCode: 229 })), false);
    assert.equal(sendsMessage({ sendKey: 'ctrl-enter' }, key()), false);
    assert.equal(sendsMessage({ sendKey: 'ctrl-enter' }, key({ ctrlKey: true })), true);
  });

  test('the settings page shows every setting with the saved choice, in either language', () => {
    const html = talkSettingsHtml({ ...TALK_DEFAULTS, language: 'en', fontSize: 'xlarge', showTime: false }, 'en', () => '');
    for (const key of ['language', 'sendKey', 'fontSize', 'showTime', 'picturePreview', 'zipFiles']) assert.match(html, new RegExp(`data-talk-setting="${key}"`));
    assert.match(html, /<option value="en" selected>English/);
    assert.match(html, /<option value="xlarge" selected>Extra large/);
    assert.doesNotMatch(html, /data-talk-setting="showTime" checked/);
    assert.match(talkSettingsHtml(TALK_DEFAULTS, 'ko', () => ''), /대화방 설정/);
  });
});
