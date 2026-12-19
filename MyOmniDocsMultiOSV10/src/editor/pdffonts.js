// The font files a PDF made in the page embeds: the computer's own, when the browser lets the page
// read them (it asks once), else the ones the user chose before for PDF text. Each text style gets the
// faces of its font list, in order, and then faces that have the letters those lack — as the browser
// itself picks fonts for what it shows.
import { toBase64 } from '../platform/native.js';

/** Where font files the user chose are kept in this browser (the PDF editor fills it). */
const FONT_CACHE = 'myomnidocs-fonts';

/** Names a font list may use for a family the system lists in English. */
const ALSO = { '맑은 고딕': 'malgun gothic', 굴림: 'gulim', 굴림체: 'gulimche', 돋움: 'dotum', 돋움체: 'dotumche', 바탕: 'batang', 바탕체: 'batangche', 궁서: 'gungsuh', 궁서체: 'gungsuhche', 나눔고딕: 'nanumgothic', 나눔명조: 'nanummyeongjo', 함초롬바탕: 'hcr batang', 함초롬돋움: 'hcr dotum' };
/** Families with many letters, tried for what a style's own fonts lack. */
const BROAD = ['malgun gothic', 'apple sd gothic neo', 'noto sans kr', 'noto sans cjk kr', 'nanumgothic', 'segoe ui', 'arial', 'helvetica neue', 'dejavu sans', 'liberation sans', 'microsoft yahei', 'yu gothic', 'meiryo', 'hiragino sans', 'pingfang sc', 'simsun', 'noto sans', 'segoe ui symbol', 'cambria math', 'apple symbols'];
const GENERIC = { serif: ['times new roman', 'batang', 'noto serif', 'dejavu serif'], monospace: ['consolas', 'courier new', 'menlo', 'dejavu sans mono'], 'sans-serif': BROAD, 'system-ui': BROAD };

/** Faces given to the core already: PostScript name → the names of what its file holds. */
const added = new Map();

const familiesOf = (css) => css.split(',').map((f) => f.trim().replace(/^["']|["']$/g, '').toLowerCase()).filter(Boolean);

async function localList() {
  if (typeof globalThis.queryLocalFonts !== 'function') return [];
  try { return await globalThis.queryLocalFonts(); } catch { return []; }
}

/** Keeps a font file the user chose for this and later PDFs. */
export async function keepFont(name, bytes) {
  try { await (await caches.open(FONT_CACHE)).put(`/fonts/${encodeURIComponent(name)}`, new Response(bytes)); return true; } catch { return false; }
}

/** What the fonts at hand are asked through. */
export async function pdfFonts(core) {
  const byFamily = new Map();
  for (const f of await localList()) {
    for (const key of new Set([f.family.toLowerCase(), f.fullName.toLowerCase()])) { if (!byFamily.has(key)) byFamily.set(key, []); byFamily.get(key).push(f); }
  }
  let chosen = null;
  const addFile = async (buffer) => (await core('pdf.fontAdd', { data: toBase64(new Uint8Array(buffer)) })).faces;
  /** The files the user chose before (read when no font of the computer can be). */
  const saved = async () => {
    if (chosen) return chosen;
    chosen = [];
    try {
      const cache = await caches.open(FONT_CACHE);
      for (const req of await cache.keys()) { const res = await cache.match(req); if (res) chosen.push(...await addFile(await res.arrayBuffer())); }
    } catch { /* no cache storage here */ }
    return chosen;
  };
  /** The face of `family` for a weight and slant: its PostScript name in the core (null: none). */
  const faceOf = async (family, bold, italic) => {
    const list = byFamily.get(ALSO[family] ?? family);
    if (!list) return null;
    const score = (f) => {
      const name = `${f.style} ${f.fullName}`;
      const heavy = /\b(bold|black|heavy)\b/i.test(name) && !/semi|demi/i.test(name);
      return (heavy === bold ? 4 : 0) + (/italic|oblique/i.test(name) === italic ? 2 : 0) + (/^(regular|normal|book|bold|italic|bold italic)$/i.test(f.style) ? 1 : 0);
    };
    const best = [...list].sort((a, b) => score(b) - score(a))[0];
    if (!added.has(best.postscriptName)) {
      try {
        const names = await addFile(await (await best.blob()).arrayBuffer());
        added.set(best.postscriptName, names.includes(best.postscriptName) ? best.postscriptName : names[0] ?? null);
      } catch { added.set(best.postscriptName, null); }
    }
    return added.get(best.postscriptName);
  };
  const lacking = async (names, text) => (await core('pdf.fontCover', { faces: names, text })).missing;

  return {
    /** For a style { family (CSS), bold, italic, chars (a Set) }: { names, missing: the letters no font has (a Set) }. */
    async faces({ family, bold, italic, chars }, ask = null) {
      const text = [...chars].join('');
      const names = [];
      const tried = new Set();
      let missing = text ? await lacking([], text) : '';
      const take = async (name) => { if (name && !names.includes(name)) { names.push(name); missing = await lacking(names, text); } };
      const tryAll = async (list) => {
        for (const f of list) {
          if (!missing) return;
          if (tried.has(f)) continue;
          tried.add(f);
          const name = await faceOf(f, bold, italic);
          // (A broad font is kept only when it has some of the letters.)
          if (name && (await lacking([name], missing)).length < [...missing].length) await take(name);
        }
      };
      const own = familiesOf(family);
      await tryAll(own.flatMap((f) => GENERIC[f] ?? [f]));
      await tryAll(BROAD);
      if (missing) for (const name of await saved()) { if (!missing) break; if ((await lacking([name], missing)).length < [...missing].length) await take(name); }
      if (missing && ask && !byFamily.size && await ask(missing)) {
        chosen = null;
        for (const name of await saved()) await take(name);
      }
      return { names, missing: new Set(missing) };
    },
  };
}
