// Dates and times follow the UI language (settings), not the OS locale: an English UI on a Korean Windows printed
// "오전 10:51" in the status bar, the console, cookies, tokens, monitors and reports.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setLanguage, locale } from '../../src/i18n.js';
import { perfReportHtml } from '../../src/runner/perfreport.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const at = new Date(2026, 10, 30, 10, 51, 0);

after(() => setLanguage('ko'));

test('locale() follows the UI language', () => {
  setLanguage('en');
  assert.equal(locale(), 'en-US');
  assert.match(at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), /10:51\s?AM/);
  setLanguage('ko');
  assert.equal(locale(), 'ko-KR');
  assert.match(at.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }), /오전 10:51/);
});

test('the performance HTML report prints its date in the UI language', () => {
  const run = { at: at.getTime(), stats: {}, config: {}, checks: [] };
  setLanguage('en');
  assert.match(perfReportHtml(run, (k) => k), /11\/30\/2026/);
  setLanguage('ko');
  assert.match(perfReportHtml(run, (k) => k), /2026\. 11\. 30\./);
});

test('no date or time in src is formatted with the OS locale', () => {
  const offenders = [];
  for (const file of walk(src).filter((f) => /\.(js|mjs|ts)$/.test(f))) {
    fs.readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
      if (/\.toLocale(Date|Time)?String\(\s*(\)|\[\]|undefined)/.test(line) || /Intl\.(DateTimeFormat|RelativeTimeFormat)\(\s*(\)|\[\]|undefined|document\.)/.test(line)) offenders.push(`${path.relative(src, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(offenders, []);
});
