// Package online: add-in elements (poll, QR code, timer, progress bar) — defaults, normalisation,
// poll answers / tallies / CSV / voter payload, the SVG drawings; the key-less search services
// (Openverse, Wikimedia Commons) — request URLs, parsing, licences, client-side filters, colours,
// attribution; timer clock, progress position, placeholder text.
import assert from 'node:assert/strict';
import { newDoc, makeElement, normalizeDoc } from '../../src/js/core/model.js';
import * as M from '../../src/js/online/onlineModel.js';
import { addinSvg, cloudLayout, wrapText, textWidth, qrMarkup, setVoteUrl, timerSvg } from '../../src/js/online/addinRender.js';
import { STRINGS } from '../../src/js/core/strings.js';
import { encodeQr } from '../../src/js/show/qr.js';

function balanced(xml) {
  const stack = [];
  for (const m of xml.matchAll(/<(\/?)([\w:]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) { const top = stack.pop(); if (top !== m[2]) return `</${m[2]}> closes <${top}>`; } else stack.push(m[2]);
  }
  return stack.length ? `unclosed ${stack.join(',')}` : '';
}
const theme = { colors: { bg: '#ffffff', text: '#222222', title: '#111111', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', link: '#0563c1' }, fonts: { heading: 'Arial', body: 'Arial' } };
const poll = (p = {}) => M.normalizeAddin(makeElement('addin', { addin: 'poll', poll: p })).poll;

const OV = { result_count: 2, page_count: 3, results: [
  { id: 'a1', title: 'Cat bliss', creator: '@Doug', creator_url: 'https://flickr.com/u', url: 'https://live.staticflickr.com/1.jpg', thumbnail: 'https://api.openverse.org/v1/images/a1/thumb/', foreign_landing_url: 'https://flickr.com/p/1', license: 'by-nc-sa', license_version: '2.0', license_url: 'https://creativecommons.org/licenses/by-nc-sa/2.0/', provider: 'flickr', width: 1024, height: 819, filetype: 'jpg' },
  { id: 'a2', title: '', creator: '', url: 'https://x.org/2.svg', license: 'cc0', license_version: '1.0', width: 300, height: 300, filetype: 'svg' },
] };
const WC = { continue: { gsroffset: 20 }, query: { pages: [
  { pageid: 7, ns: 6, title: 'File:Red apple.jpg', index: 2, imageinfo: [{ url: 'https://upload.wikimedia.org/a/ab/Red_apple.jpg', thumburl: 'https://upload.wikimedia.org/thumb/a/ab/Red_apple.jpg/320px-Red_apple.jpg', width: 4000, height: 3000, size: 900000, mime: 'image/jpeg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Red_apple.jpg',
    extmetadata: { Artist: { value: '<a href="//x">Jane&nbsp;Doe</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' }, ObjectName: { value: 'Red apple' } } }] },
  { pageid: 8, ns: 6, title: 'File:Old map.png', index: 1, imageinfo: [{ url: 'https://upload.wikimedia.org/b/Old_map.png', width: 500, height: 800, mime: 'image/png', extmetadata: { LicenseShortName: { value: 'GFDL' } } }] },
] } };

export const tests = [
  { name: '[F:ONL-006] makeElement("addin") gives every kind its defaults and normalizeDoc repairs bad values (slides and masters)', run: () => {
    for (const k of M.ADDIN_KINDS) {
      const e = makeElement('addin', { addin: k });
      assert.equal(e.type, 'addin'); assert.equal(e.addin, k);
      assert.ok(e.w > 0 && e.h > 0);
      assert.ok(e[{ poll: 'poll', qrcode: 'qr', timer: 'timer', progress: 'progress' }[k]], `${k} fields`);
    }
    const d = newDoc();
    d.slides[0].elements.push({ id: 'p1', type: 'addin', addin: 'poll', x: 0, y: 0, w: 10, h: 10, poll: { kind: 'nope', choices: ['a'], correct: [5, 0], scale: 99, chart: 'x', responses: [{ voter: 'v', answer: [0] }, null] } });
    const lists = d.masters?.length ? d.masters[0].elements : d.master.elements;
    lists.push({ id: 't1', type: 'addin', addin: 'timer', x: 0, y: 0, w: 10, h: 10, timer: { seconds: -5, style: 'odd', endAction: 'boom' } });
    normalizeDoc(d);
    const p = d.slides[0].elements.find((e) => e.id === 'p1').poll;
    assert.equal(p.kind, 'choice'); assert.equal(p.choices.length, 2); assert.deepEqual(p.correct, [0]); assert.equal(p.scale, 10); assert.equal(p.chart, 'bar'); assert.equal(p.responses.length, 1);
    const tm = (d.masters?.length ? d.masters[0].elements : d.master.elements).find((e) => e.id === 't1').timer;
    assert.equal(tm.seconds, 1); assert.equal(tm.style, 'digital'); assert.equal(tm.endAction, 'flash');
  } },
  { name: '[F:ONL-017] poll answers: choice / quiz / rating / text replace a voter\'s earlier answer, a word cloud keeps the last words, closed polls take none', run: () => {
    const p = poll({ kind: 'choice', choices: ['A', 'B', 'C'] });
    assert.ok(M.applyAnswer(p, { voter: 'v1', answer: [1] }));
    assert.ok(M.applyAnswer(p, { voter: 'v2', answer: 1 }));
    assert.ok(M.applyAnswer(p, { voter: 'v1', answer: [2] }), 'change of mind');
    assert.ok(!M.applyAnswer(p, { voter: 'v1', answer: [2] }), 'same answer = no change');
    assert.ok(!M.applyAnswer(p, { voter: 'v3', answer: [7] }), 'out of range');
    assert.ok(!M.applyAnswer(p, { voter: '', answer: [0] }), 'no voter');
    let tl = M.tallyPoll(p);
    assert.deepEqual(tl.counts, [0, 1, 1]); assert.equal(tl.voters, 2); assert.deepEqual(tl.percents, [0, 50, 50]);
    p.multiple = true;
    assert.ok(M.applyAnswer(p, { voter: 'v4', answer: [0, 2, 2] }));
    assert.deepEqual(p.responses.at(-1).answer, [0, 2]);
    tl = M.tallyPoll(p);
    assert.deepEqual(tl.counts, [1, 1, 2]); assert.equal(tl.percents[2], 67, 'multiple: % of voters');
    const q = poll({ kind: 'quiz', choices: ['3', '4'], correct: [1] });
    M.applyAnswer(q, { voter: 'a', answer: [1] }); M.applyAnswer(q, { voter: 'b', answer: [0] }); M.applyAnswer(q, { voter: 'c', answer: [1] });
    assert.equal(M.tallyPoll(q).correctVoters, 2);
    const r = poll({ kind: 'rating', scale: 5 });
    M.applyAnswer(r, { voter: 'a', answer: 5 }); M.applyAnswer(r, { voter: 'b', answer: '4' }); assert.ok(!M.applyAnswer(r, { voter: 'c', answer: 6 }));
    assert.equal(M.tallyPoll(r).average, 4.5); assert.deepEqual(M.tallyPoll(r).counts, [0, 0, 0, 1, 1]);
    const w = poll({ kind: 'wordcloud', maxWords: 2 });
    for (const x of ['Fun', 'fun!', 'Fast', 'Cool']) M.applyAnswer(w, { voter: 'a', answer: x });
    M.applyAnswer(w, { voter: 'b', answer: 'COOL' });
    assert.equal(w.responses.filter((x) => x.voter === 'a').length, 2, 'last two words of a');
    assert.deepEqual(M.tallyPoll(w).words[0], ['Cool', 2]);
    const tx = poll({ kind: 'text' });
    M.applyAnswer(tx, { voter: 'a', answer: '  first   question ' }); M.applyAnswer(tx, { voter: 'b', answer: 'second' });
    assert.deepEqual(M.tallyPoll(tx).texts, ['second', 'first question']);
    tx.open = false;
    assert.ok(!M.applyAnswer(tx, { voter: 'c', answer: 'late' }), 'closed');
  } },
  { name: '[F:ONL-008] the voters see the question and choices, the quiz answer only once revealed', run: () => {
    const el = makeElement('addin', { addin: 'poll', poll: { kind: 'quiz', question: 'Q?', choices: ['x', 'y'], correct: [1], responses: [{ voter: 'v', answer: [1] }] } });
    let v = M.pollForVoters(el);
    assert.equal(v.id, el.id); assert.deepEqual(v.choices, ['x', 'y']); assert.deepEqual(v.correct, []); assert.equal(v.responses, undefined);
    el.poll.revealed = true;
    v = M.pollForVoters(el);
    assert.deepEqual(v.correct, [1]);
  } },
  { name: '[F:ONL-010] CSV: one row per answer (choice texts, correct yes / no, time), then the counts per poll; quotes and a BOM', run: () => {
    const el = makeElement('addin', { addin: 'poll', poll: { kind: 'quiz', question: 'Pick, "one"', choices: ['Red', 'Blue'], correct: [0] } });
    M.applyAnswer(el.poll, { voter: 'v1', answer: [0], time: '2026-01-01T00:00:00Z' });
    M.applyAnswer(el.poll, { voter: 'v2', answer: [1], time: '2026-01-01T00:00:01Z' });
    const r = makeElement('addin', { addin: 'poll', poll: { kind: 'rating', question: 'Rate', scale: 3 } });
    M.applyAnswer(r.poll, { voter: 'v1', answer: 3 });
    const csv = M.pollCsv([{ slide: 2, el }, { slide: 3, el: r }]);
    assert.ok(csv.startsWith('﻿Slide,Question,Type,Voter,Answer,Correct,Time\r\n'));
    assert.ok(csv.includes('2,"Pick, ""one""",quiz,v1,Red,yes,2026-01-01T00:00:00Z'));
    assert.ok(csv.includes('2,"Pick, ""one""",quiz,v2,Blue,no,'));
    assert.ok(csv.includes('2,"Pick, ""one""",Red,1,50%'));
    assert.ok(csv.includes('3,Rate,Average,3,'));
    const ko = M.pollCsv([{ slide: 1, el }], { slide: '슬라이드', question: '질문' });
    assert.ok(ko.includes('슬라이드,질문,'));
  } },
  { name: '[F:ONL-017] poll drawing: question, bars / columns / pie / doughnut, rating, word cloud, open text, hidden results, voting QR — balanced SVG', run: () => {
    setVoteUrl('http://192.168.1.5:8730/vote');
    const base = { question: 'Favourite?', choices: ['Apples', 'Pears', '배'] };
    for (const chart of M.POLL_CHARTS) {
      const el = makeElement('addin', { addin: 'poll', w: 760, h: 430, poll: { ...base, chart } });
      M.applyAnswer(el.poll, { voter: 'a', answer: [0] }); M.applyAnswer(el.poll, { voter: 'b', answer: [2] });
      const svg = addinSvg(el, theme, { lang: 'en' });
      assert.equal(balanced(svg), '', chart);
      assert.ok(svg.includes('Favourite?') && svg.includes('Scan to vote') && svg.includes('2 answers'), chart);
      assert.ok(/data-c="0"/.test(svg) && /data-c="2"/.test(svg), `${chart} marks`);
      assert.ok(svg.includes('192.168.1.5:8730/vote'));
    }
    const q = makeElement('addin', { addin: 'poll', poll: { kind: 'quiz', question: 'Q', choices: ['a', 'b'], correct: [1], revealed: true } });
    assert.ok(addinSvg(q, theme, { lang: 'en' }).includes('#16a34a'), 'correct answer green');
    const hidden = makeElement('addin', { addin: 'poll', poll: { ...base, resultsMode: 'reveal' } });
    M.applyAnswer(hidden.poll, { voter: 'a', answer: [0] });
    const hs = addinSvg(hidden, theme, { lang: 'ko' });
    assert.ok(hs.includes(STRINGS['onl.poll.hiddenResults'][0]) && !/data-c=/.test(hs), 'hidden: no bars');
    for (const kind of ['rating', 'wordcloud', 'text']) {
      const el = makeElement('addin', { addin: 'poll', poll: { kind, question: kind } });
      assert.ok(addinSvg(el, theme, { lang: 'en' }).includes(kind === 'rating' ? '–' : 'Waiting for answers'), `${kind} empty`);
      for (const [i, a] of [[1, kind === 'rating' ? 4 : 'great'], [2, kind === 'rating' ? 5 : 'great talk'], [3, kind === 'rating' ? 4 : 'GREAT']].entries()) M.applyAnswer(el.poll, { voter: `v${i}`, answer: a[1] });
      const svg = addinSvg(el, theme, { lang: 'en' });
      assert.equal(balanced(svg), '', kind);
      if (kind === 'rating') assert.ok(svg.includes('4.3'), 'average');
      if (kind === 'wordcloud') assert.ok(svg.includes('>great<'));
      if (kind === 'text') assert.ok(svg.includes('great talk'));
    }
    const off = makeElement('addin', { addin: 'poll', poll: { ...base, showQr: false } });
    assert.ok(!addinSvg(off, theme, { lang: 'en' }).includes('poll-qr'));
  } },
  { name: '[F:ONL-017] word cloud layout: bigger words for more answers, nothing overlaps, all inside', run: () => {
    const words = [['alpha', 9], ['beta', 5], ['gamma', 4], ['delta', 3], ['epsilon', 2], ['zeta', 1], ['eta', 1], ['한국어', 1]];
    const out = cloudLayout(words, 600, 300);
    assert.ok(out.length >= 7, `placed ${out.length}`);
    assert.ok(out[0].size > out.at(-1).size);
    for (const a of out) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 600.01 && a.y + a.h <= 300.01, a.word);
      for (const b of out) if (a !== b) assert.ok(!(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y), `${a.word} / ${b.word}`);
    }
    assert.ok(textWidth('가나', 10) > textWidth('ab', 10));
    assert.deepEqual(wrapText('one two three four', 10, 40, 2).length, 2);
    assert.ok(wrapText('one two three four five six seven', 10, 40, 2)[1].endsWith('…'));
  } },
  { name: '[F:ONL-011] QR code element: the modules of the encoder, square / dots / rounded styles, quiet zone, caption, colours', run: () => {
    const q = encodeQr('https://example.org', { ecl: 'H' });
    const darkCount = q.modules.flat().filter(Boolean).length;
    const dots = qrMarkup('https://example.org', 0, 0, 200, { ecl: 'H', style: 'dots' });
    assert.equal((dots.match(/<circle /g) || []).length, darkCount);
    const rounded = qrMarkup('https://example.org', 0, 0, 200, { ecl: 'H', style: 'rounded' });
    assert.equal((rounded.match(/rx=/g) || []).length, darkCount);
    const el = makeElement('addin', { addin: 'qrcode', w: 220, h: 250, qr: { text: 'https://example.org', caption: 'Our site', dark: '#123456', light: '#fefefe' } });
    const svg = addinSvg(el, theme, {});
    assert.equal(balanced(svg), '');
    assert.ok(svg.includes('#123456') && svg.includes('#fefefe') && svg.includes('Our site'));
    const noQuiet = qrMarkup('x', 0, 0, 100, { quiet: false });
    assert.ok(/M0 0h/.test(noQuiet), 'starts at the edge without the quiet zone');
  } },
  { name: '[F:ONL-018] timer: clock format / parse, countdown and count-up drawings, warning colour, end text', run: () => {
    assert.equal(M.formatClock(75), '01:15'); assert.equal(M.formatClock(3725), '1:02:05'); assert.equal(M.formatClock(0.2), '00:01'); assert.equal(M.formatClock(-3), '00:00');
    assert.equal(M.parseClock('5:00'), 300); assert.equal(M.parseClock('90'), 90); assert.equal(M.parseClock('1:02:03'), 3723); assert.equal(M.parseClock('x'), null); assert.equal(M.parseClock('1:2:3:4'), null);
    for (const style of M.TIMER_STYLES) {
      const el = makeElement('addin', { addin: 'timer', timer: { seconds: 300, style } });
      const svg = timerSvg(el, theme, { remaining: 125, elapsed: 175, running: true, ended: false });
      assert.equal(balanced(svg), '', style); assert.ok(svg.includes('02:05'), style);
      assert.ok(timerSvg(el, theme, { remaining: 10, elapsed: 290, running: true }).includes('#ef4444'), `${style} warn`);
    }
    const up = makeElement('addin', { addin: 'timer', timer: { seconds: 60, mode: 'countup', endText: 'Time!' } });
    assert.ok(timerSvg(up, theme, { remaining: 30, elapsed: 30, running: true }).includes('00:30'));
    assert.ok(timerSvg(up, theme, { remaining: 0, elapsed: 60, running: false, ended: true }).includes('Time!'));
  } },
  { name: '[F:ONL-013] progress bar: position among the shown slides (hidden skipped, first slide optional), every style', run: () => {
    const doc = { slides: [{ id: 'a' }, { id: 'b', hidden: true }, { id: 'c' }, { id: 'd' }] };
    assert.deepEqual(M.progressInfo(doc, { id: 'c' }), { index: 1, count: 3, fraction: 2 / 3, onSlide: true });
    assert.equal(M.progressInfo(doc, { id: 'a' }, { skipFirst: true }).onSlide, false);
    assert.equal(M.progressInfo(doc, { id: 'd' }, { skipFirst: true }).fraction, 1);
    for (const style of M.PROGRESS_STYLES) {
      const el = makeElement('addin', { addin: 'progress', w: 1280, h: 20, progress: { style, showText: true } });
      const svg = addinSvg(el, theme, { doc, slide: doc.slides[2] });
      assert.equal(balanced(svg), '', style);
      assert.ok(svg.includes('data-progress="2/3"'), style);
      if (style === 'dots') assert.equal((svg.match(/<circle /g) || []).length, 3);
      if (style === 'segments') assert.equal((svg.match(/<rect /g) || []).length, 3);
      if (style === 'text' || style === 'bar') assert.ok(svg.includes('2 / 3'));
    }
  } },
  { name: '[F:ONL-016] lorem ipsum: Latin and Korean placeholder paragraphs of n sentences', run: () => {
    const en = M.loremText('en', 2, 3);
    assert.equal(en.length, 2); assert.ok(en[0].startsWith('Lorem ipsum')); assert.equal(en[0].split('.').filter((s) => s.trim()).length, 3);
    const ko = M.loremText('ko', 4, 1);
    assert.equal(ko.length, 4); assert.ok(/[가-힣]/.test(ko[0]));
  } },
  { name: '[F:ONL-001] Openverse: search URL (type, licence, layout, size, paging) and results with licence label, attribution data', run: () => {
    const u = new URL(M.openverseUrl('http://h/ov/v1', 'red car', { type: 'photo', license: 'both', orientation: 'wide', size: 'large', page: 2 }));
    assert.equal(u.pathname, '/ov/v1/images/');
    assert.equal(u.searchParams.get('q'), 'red car'); assert.equal(u.searchParams.get('category'), 'photograph'); assert.equal(u.searchParams.get('license_type'), 'commercial,modification');
    assert.equal(u.searchParams.get('aspect_ratio'), 'wide'); assert.equal(u.searchParams.get('size'), 'large'); assert.equal(u.searchParams.get('page'), '2'); assert.equal(u.searchParams.get('page_size'), '20');
    assert.equal(new URL(M.openverseUrl(null, 'x', { type: 'icon' })).searchParams.get('extension'), 'svg');
    assert.ok(M.openverseUrl(null, 'x').startsWith('https://api.openverse.org/v1/images/?'));
    const r = M.parseOpenverse(OV);
    assert.equal(r.items.length, 2); assert.equal(r.pages, 3);
    assert.deepEqual([r.items[0].license, r.items[0].mime, r.items[0].creator, r.items[0].landing], ['CC BY-NC-SA 2.0', 'image/jpeg', '@Doug', 'https://flickr.com/p/1']);
    assert.equal(r.items[1].license, 'CC0 1.0'); assert.equal(r.items[1].title, 'Untitled'); assert.equal(r.items[1].mime, 'image/svg+xml');
    assert.equal(M.attributionText(r.items[0], 'en'), '"Cat bliss" by @Doug, licensed under CC BY-NC-SA 2.0 (flickr)');
    assert.ok(M.attributionText(r.items[0], 'ko').includes('저작자: @Doug'));
    assert.deepEqual(M.sourceRecord(r.items[0]).provider, 'openverse');
  } },
  { name: '[F:ONL-003] [F:ONL-004] Wikimedia Commons: file search URL per media (images, videos with derivatives, STL models), results in search order, HTML metadata as text', run: () => {
    const u = new URL(M.commonsUrl('http://h/w/api.php', 'apple', { type: 'photo', page: 3 }));
    assert.equal(u.searchParams.get('generator'), 'search'); assert.equal(u.searchParams.get('gsrnamespace'), '6'); assert.equal(u.searchParams.get('gsroffset'), '40');
    assert.ok(u.searchParams.get('gsrsearch').startsWith('apple filetype:bitmap')); assert.equal(u.searchParams.get('origin'), '*'); assert.equal(u.searchParams.get('prop'), 'imageinfo');
    const v = new URL(M.commonsUrl(null, 'ocean', { media: 'video' }));
    assert.ok(v.searchParams.get('gsrsearch').includes('filetype:video')); assert.equal(v.searchParams.get('prop'), 'videoinfo'); assert.ok(v.searchParams.get('viprop').includes('derivatives'));
    assert.ok(new URL(M.commonsUrl(null, 'cube', { media: 'model' })).searchParams.get('gsrsearch').includes('filemime:application/sla'));
    const r = M.parseCommons(WC);
    assert.deepEqual(r.items.map((x) => x.title), ['Old map', 'Red apple']);
    assert.equal(r.items[1].creator, 'Jane Doe'); assert.equal(r.items[1].license, 'CC BY-SA 4.0'); assert.equal(r.more, true);
    const vid = M.parseCommons({ query: { pages: [{ pageid: 1, title: 'File:Sea.webm', videoinfo: [{ url: 'https://u/Sea.webm', width: 1920, height: 1080, mime: 'video/webm', duration: 12.5, derivatives: [{ src: 'https://u/Sea.webm.1080p.vp9.webm', type: 'video/webm', height: 1080 }, { src: 'https://u/Sea.webm.480p.vp9.webm', type: 'video/webm', height: 480 }, { src: 'https://u/Sea.webm.720p.vp9.webm', type: 'video/webm; codecs=vp9', height: 720 }] }] }] } }, 'video');
    assert.equal(vid.items[0].videoUrl, 'https://u/Sea.webm.720p.vp9.webm'); assert.equal(vid.items[0].videoMime, 'video/webm'); assert.equal(vid.items[0].duration, 12.5);
    const ogv = M.parseCommons({ query: { pages: [{ pageid: 2, title: 'File:Old.ogv', videoinfo: [{ url: 'https://u/Old.ogv', mime: 'application/ogg' }] }] } }, 'video');
    assert.equal(ogv.items[0].videoUrl, 'https://u/Old.ogv'); assert.equal(ogv.items[0].videoMime, 'video/ogg');
  } },
  { name: '[F:ONL-019] filters: Creative Commons only, commercial / modify, layout and size; colour names and the colour filter', run: () => {
    assert.deepEqual(M.licenseInfo('CC BY-NC-ND 4.0'), { cc: true, pd: false, commercial: false, modify: false });
    assert.deepEqual(M.licenseInfo('CC BY-SA 3.0'), { cc: true, pd: false, commercial: true, modify: true });
    assert.equal(M.licenseInfo('Public domain').pd, true); assert.equal(M.licenseInfo('CC0').commercial, true); assert.equal(M.licenseInfo('GFDL').cc, false);
    const it = (o) => ({ license: 'CC BY 4.0', width: 1000, height: 500, ...o });
    assert.ok(M.passesFilters(it(), {}));
    assert.ok(!M.passesFilters(it({ license: 'GFDL' }), { ccOnly: true })); assert.ok(M.passesFilters(it({ license: 'GFDL' }), { ccOnly: false }));
    assert.ok(!M.passesFilters(it({ license: 'CC BY-NC 4.0' }), { license: 'commercial' }));
    assert.ok(!M.passesFilters(it({ license: 'CC BY-ND 4.0' }), { license: 'modify' }));
    assert.ok(M.passesFilters(it(), { orientation: 'wide' })); assert.ok(!M.passesFilters(it(), { orientation: 'tall' })); assert.ok(M.passesFilters(it({ height: 980 }), { orientation: 'square' }));
    assert.ok(M.passesFilters(it(), { size: 'medium' })); assert.ok(!M.passesFilters(it(), { size: 'large' })); assert.ok(M.passesFilters(it({ width: 300, height: 200 }), { size: 'small' }));
    const name = (r, g, b) => M.colorName({ r, g, b });
    assert.deepEqual([name(220, 30, 30), name(30, 60, 220), name(40, 180, 60), name(250, 220, 40), name(10, 10, 10), name(250, 250, 250), name(128, 128, 128), name(150, 60, 200), name(110, 70, 30)], ['red', 'blue', 'green', 'yellow', 'black', 'white', 'gray', 'purple', 'brown']);
    assert.ok(M.colorMatches({ dominant: 'red', names: ['red', 'white'] }, 'white'));
    assert.ok(!M.colorMatches({ dominant: 'red', names: ['red'] }, 'blue'));
    assert.ok(M.colorMatches({ dominant: 'gray', names: [], gray: true }, 'bw'));
    assert.ok(M.colorMatches(null, 'any'));
  } },
  { name: '[F:ONL-005] add-ins: the built-in list, every one enabled unless switched off', run: () => {
    assert.deepEqual(M.ADDINS.map((a) => a.id), ['onlinePictures', 'polls', 'qrcode', 'timer', 'progress', 'agenda', 'lorem']);
    assert.equal(Object.values(M.addinsEnabled(null)).every(Boolean), true);
    const e = M.addinsEnabled({ polls: false });
    assert.equal(e.polls, false); assert.equal(e.timer, true);
  } },
  { name: '[F:ONL-001] downloaded bytes are recognised (JPEG, PNG, GIF, WebP, SVG, WebM, Ogg, ASCII STL) and named safely', run: () => {
    const b = (...x) => Uint8Array.from(x);
    assert.equal(M.sniffMime(b(0xff, 0xd8, 0xff, 0)), 'image/jpeg');
    assert.equal(M.sniffMime(b(0x89, 0x50, 0x4e, 0x47)), 'image/png');
    assert.equal(M.sniffMime(b(0x47, 0x49, 0x46, 0x38)), 'image/gif');
    assert.equal(M.sniffMime(b(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45)), 'image/webp');
    assert.equal(M.sniffMime(b(0x1a, 0x45, 0xdf, 0xa3)), 'video/webm');
    assert.equal(M.sniffMime(b(0x4f, 0x67, 0x67, 0x53)), 'video/ogg');
    assert.equal(M.sniffMime(new TextEncoder().encode('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')), 'image/svg+xml');
    assert.equal(M.sniffMime(new TextEncoder().encode('solid cube\nfacet')), 'model/stl');
    assert.equal(M.mediaName({ title: 'a/b:c*?.jpg' }, 'png'), 'a_b_c_.png');
    assert.equal(M.stripHtml('<b>A&amp;B</b><br/>C'), 'A&B C');
  } },
];
