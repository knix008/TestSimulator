import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditLine, creditTip, normalizeCredit, projectCredits, siteOf } from '../../src/domain/credits.js';
import { normalizeProject } from '../../src/domain/project.js';
import { catalogueUrl, fileNameOf, fromCatalogue, fromRepository, licenseName, PAGE_SIZE, pickDerivative, repositoryUrl, searchStock } from '../../src/media/stock.js';

const catalogue = {
  result_count: 2, page_count: 3, results: [
    { id: 'a1', title: 'Orange &amp; sunset', url: 'https://live.staticflickr.com/1/2_b.jpg', creator: 'Doug', creator_url: 'https://www.flickr.com/photos/1', license: 'by-sa', license_version: '2.0', license_url: 'https://creativecommons.org/licenses/by-sa/2.0/', foreign_landing_url: 'https://www.flickr.com/photos/1/2', thumbnail: 'https://api.openverse.org/v1/images/a1/thumb/', width: 500, height: 375 },
    { id: 'a2', title: 'Not https', url: 'http://example.org/x.jpg' },
  ],
};

const repository = {
  continue: { gsroffset: 18 },
  query: {
    pages: [
      {
        pageid: 7, index: 2, title: 'File:Waves.webm', videoinfo: [{
          url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Waves.webm', mime: 'video/webm', width: 1920, height: 1080, duration: 10, size: 9000000,
          thumburl: 'https://upload.wikimedia.org/thumb/waves.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Waves.webm',
          extmetadata: { Artist: { value: '<a href="//x">Jane <b>Doe</b></a>' }, LicenseShortName: { value: 'CC BY 4.0' }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by/4.0' } },
          derivatives: [
            { src: 'https://upload.wikimedia.org/t/Waves.webm.240p.vp9.webm', transcodekey: '240p.vp9.webm', width: 426, height: 240, bandwidth: 150000 },
            { src: 'https://upload.wikimedia.org/t/Waves.webm.720p.vp9.webm', transcodekey: '720p.vp9.webm', width: 1280, height: 720, bandwidth: 800000 },
            { src: 'https://upload.wikimedia.org/t/Waves.webm.360p.mpeg4.mov', transcodekey: '360p.mpeg4.mov', width: 640, height: 360 },
          ],
        }],
      },
      { pageid: 8, index: 1, title: 'File:Old.ogv', videoinfo: [{ url: 'https://upload.wikimedia.org/old.ogv', mime: 'video/ogg', derivatives: [] }] },
    ],
  },
};

test('catalogue answers become items with credits', () => {
  const items = fromCatalogue('image', catalogue);
  assert.equal(items.length, 1);
  const [it] = items;
  assert.equal(it.title, 'Orange & sunset');
  assert.equal(it.ext, 'jpg');
  assert.equal(fileNameOf(it), 'Orange & sunset.jpg');
  assert.deepEqual(it.credit, {
    title: 'Orange & sunset', creator: 'Doug', creatorUrl: 'https://www.flickr.com/photos/1', license: 'CC BY-SA 2.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/2.0/',
    source: 'flickr.com', url: 'https://www.flickr.com/photos/1/2',
  });
});

test('repository videos use the 720p WebM and skip what cannot play', () => {
  const items = fromRepository('video', repository);
  assert.equal(items.length, 1);
  const [it] = items;
  assert.equal(it.url, 'https://upload.wikimedia.org/t/Waves.webm.720p.vp9.webm');
  assert.equal(it.height, 720);
  assert.equal(it.size, 1000000);
  assert.equal(it.credit.creator, 'Jane Doe');
  assert.equal(it.credit.license, 'CC BY 4.0');
  assert.equal(fileNameOf(it), 'Waves.webm');
  assert.equal(pickDerivative({ mime: 'video/webm', url: 'https://u/x.webm', derivatives: [] }).url, 'https://u/x.webm');
  assert.equal(pickDerivative({ mime: 'video/ogg', url: 'https://u/x.ogv' }), null);
});

test('query URLs ask for changeable licenses and at most 20 a page', () => {
  assert.ok(PAGE_SIZE <= 20 && PAGE_SIZE % 3 === 0);
  const url = new URL(catalogueUrl('audio', 'rain drops', 2));
  assert.equal(url.pathname, '/v1/audio/');
  assert.equal(url.searchParams.get('q'), 'rain drops');
  assert.equal(url.searchParams.get('license_type'), 'modification');
  assert.equal(url.searchParams.get('page'), '2');
  const repo = new URL(repositoryUrl('video', 'sea', 2));
  assert.equal(repo.searchParams.get('origin'), '*');
  assert.equal(repo.searchParams.get('gsrsearch'), 'sea filetype:video');
  assert.equal(repo.searchParams.get('gsroffset'), String(PAGE_SIZE));
  assert.equal(licenseName('cc0', '1.0'), 'CC0 1.0');
});

test('errors carry codes; pictures fall back to the second source', async () => {
  const answer = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });
  await assert.rejects(searchStock('audio', 'x', { fetch: answer(429, {}) }), { code: 'stock.rateLimit' });
  await assert.rejects(searchStock('audio', 'x', { fetch: async () => { throw new TypeError('Failed to fetch'); } }), { code: 'stock.failed' });
  const calls = [];
  const fallback = async (url) => {
    calls.push(new URL(url).hostname);
    return url.includes('openverse') ? { ok: false, status: 503, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ query: { pages: [] } }) };
  };
  const result = await searchStock('image', 'x', { fetch: fallback });
  assert.deepEqual(calls, ['api.openverse.org', 'commons.wikimedia.org']);
  assert.deepEqual(result, { items: [], more: false });
  assert.deepEqual(await searchStock('video', '   '), { items: [], more: false });
});

test('credits: lines, tooltips, kept by the project', () => {
  const credit = { title: 'Waves', creator: 'Jane', license: 'CC BY 4.0', url: 'https://commons.wikimedia.org/wiki/File:Waves.webm', source: 'commons.wikimedia.org' };
  assert.equal(creditLine(credit), '“Waves” by Jane · CC BY 4.0 · https://commons.wikimedia.org/wiki/File:Waves.webm');
  assert.equal(creditLine({ license: 'CC0' }, { by: '-', untitled: '제목 없음', unknown: '?' }), '“제목 없음” - ? · CC0');
  assert.match(creditTip(credit, { creator: 'C', license: 'L' }), /^C: Jane\nL: CC BY 4.0\nhttps:/);
  assert.equal(siteOf('https://www.flickr.com/x'), 'flickr.com');
  assert.equal(normalizeCredit({ title: 'x', url: 'javascript:alert(1)', extra: 1 }).url, '');
  assert.equal(normalizeCredit({}), null);
  const p = normalizeProject({ media: [{ id: 'm1', kind: 'image', name: 'a.jpg', credit }, { id: 'm2', kind: 'image', name: 'b.jpg', credit }, { id: 'm3', kind: 'image', name: 'c.jpg' }] });
  assert.equal(p.media[0].credit.creator, 'Jane');
  assert.equal(p.media[2].credit, null);
  assert.equal(projectCredits(p).length, 1);
});

test('drawings, icons and sound effects are searched in the open collections', async () => {
  const { searchStock, iconColour, iconsUrl } = await import('../../src/media/stock.js');
  assert.match(catalogueUrl('illustration', 'cat'), /\/images\/.*category=illustration/);
  assert.match(catalogueUrl('sound', 'whoosh'), /\/audio\/.*source=freesound.*length=shortest/);
  assert.equal(fromCatalogue('sound', { results: [{ id: 1, url: 'https://x.org/a.mp3' }] })[0].kind, 'audio');
  const json = { icons: ['mdi:heart', 'emoji:cat', 'bad id:<x>'], collections: { mdi: { name: 'M', palette: false, license: { title: 'Apache 2.0' }, author: { name: 'P' } }, emoji: { palette: true } } };
  const { items } = await searchStock('icon', 'heart', { fetch: async (url) => { assert.equal(url, iconsUrl('heart')); return { ok: true, status: 200, json: async () => json }; } });
  assert.deepEqual(items.map((i) => i.title), ['heart', 'cat']);
  assert.match(iconColour(items[0], '#ff0000').url, /color=%23ff0000/);
  assert.equal(iconColour(items[1], '#ff0000').url, items[1].url);
  assert.equal(items[0].credit.license, 'Apache 2.0');
});

test('libraries with a key of the user: the key goes along, their answers become items, a wrong key is told', async () => {
  const { PROVIDERS, searchStock } = await import('../../src/media/stock.js');
  const answers = {
    pexels: [['image', { total_results: 40, photos: [{ id: 1, width: 10, height: 5, alt: 'Sea', photographer: 'A', url: 'https://p/1', src: { original: 'https://i/1.jpg', large2x: 'https://i/1b.jpg', medium: 'https://i/1m.jpg' } }] }],
      ['video', { total_results: 1, videos: [{ id: 2, url: 'https://www.pexels.com/video/blue-sea-123/', duration: 9, user: { name: 'B' }, video_files: [{ file_type: 'video/mp4', height: 2160, link: 'https://v/4k.mp4' }, { file_type: 'video/mp4', height: 1080, link: 'https://v/hd.mp4' }] }] }]],
    pixabay: [['illustration', { totalHits: 3, hits: [{ id: 3, tags: 'cat, pet', largeImageURL: 'https://c/3.png', user: 'C' }] }], ['video', { totalHits: 30, hits: [{ id: 4, tags: 'sea', duration: 7, videos: { large: { url: '' }, medium: { url: 'https://c/m.mp4', height: 1080 }, tiny: { url: 'https://c/t.mp4', height: 360 } } }] }]],
  };
  for (const [source, list] of Object.entries(answers)) {
    for (const [kind, json] of list) {
      assert.ok(PROVIDERS[source].kinds.includes(kind));
      let asked;
      const fetch = async (url, options) => { asked = `${url} ${JSON.stringify(options.headers)}`; return { ok: true, status: 200, json: async () => json }; };
      const { items } = await searchStock(kind, 'sea', { source, key: 'K123', fetch });
      assert.match(asked, /K123/);
      assert.equal(items.length, 1, `${source} ${kind}`);
      assert.ok(items[0].url && items[0].title && items[0].credit.license, `${source} ${kind}`);
      if (kind === 'video') assert.match(items[0].url, /hd|\/m\.mp4/);
    }
  }
  await assert.rejects(searchStock('image', 'x', { source: 'pexels', key: 'no', fetch: async () => ({ ok: false, status: 401 }) }), { code: 'stock.badKey' });
  await assert.rejects(searchStock('image', 'x', { source: 'pixabay', key: 'no', fetch: async () => ({ ok: false, status: 400 }) }), { code: 'stock.badKey' });
});
