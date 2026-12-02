// Unit tests for the content library: deck themes, templates and samples (throw on failure).
import { DECK_THEMES, DEFAULT_DECK_THEME, deckTheme, themeForDoc } from '../../src/js/core/deckThemes.js';
import { normalizeDoc, walkElements, SLIDE_SIZES, LAYOUTS } from '../../src/js/core/model.js';
import { SHAPES } from '../../src/js/render/shapes.js';
import { ICONS } from '../../src/js/render/iconLib.js';
import { CHART_KINDS } from '../../src/js/render/charts.js';
import { TEMPLATES, TEMPLATE_CATS } from '../../src/js/content/templates.js';
import { SAMPLES } from '../../src/js/content/samples.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function luminance(hex) {
  const m = /^#([0-9a-f]{6})/i.exec(hex);
  assert(m, `not a colour: ${hex}`);
  const c = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const ELEMENT_TYPES = new Set(['shape', 'text', 'line', 'image', 'table', 'chart', 'media', 'freeform', 'icon', 'group']);
const SHAPE_IDS = new Set(SHAPES.map((s) => s.id));
const CHART_IDS = new Set(CHART_KINDS.map((k) => k.id));
const LAYOUT_IDS = new Set(LAYOUTS.map((l) => l.id));
const TRANSITIONS = new Set('none fade fadeBlack push wipe split reveal cover uncover zoom dissolve cube flip doors gallery transform rotate swap blinds checker clock shape'.split(' '));
const EFFECTS = {
  entrance: new Set('appear fade fly float zoom grow wipe split bounce spin dissolve blur drop pop rise typewriter'.split(' ')),
  emphasis: new Set('pulse spin grow teeter color transparency flash wave jiggle bold'.split(' ')),
  exit: new Set('disappear fade fly float zoom shrink wipe split spin dissolve blur drop'.split(' ')),
  path: new Set('line arc circle custom'.split(' ')),
};
const CAT_IDS = ['business', 'education', 'personal', 'poster', 'card', 'letter', 'event', 'creative'];
const DECK_SIZES = new Set(['16:9', '4:3', '16:10']);

/** Full validation of one built document. */
function checkDoc(item, lang) {
  const where = `${item.id}/${lang}`;
  const doc = item.build(lang);
  normalizeDoc(doc);
  assert(doc.slides.length >= 1, `${where}: no slides`);
  assert(SLIDE_SIZES[doc.size.preset], `${where}: size preset ${doc.size.preset}`);
  assert(doc.size.preset === item.size, `${where}: size ${doc.size.preset} ≠ declared ${item.size}`);
  assert(doc.size.w === SLIDE_SIZES[item.size].w && doc.size.h === SLIDE_SIZES[item.size].h, `${where}: size mismatch`);
  assert(doc.theme.id === item.theme, `${where}: theme ${doc.theme.id} ≠ ${item.theme}`);
  const { w: W, h: H } = doc.size;
  const ids = new Set();
  const slideIds = new Set();
  const seen = (id, what) => { assert(id && !ids.has(id), `${where}: duplicate ${what} id ${id}`); ids.add(id); };
  walkElements(doc.master.elements, (e) => seen(e.id, 'master element'));
  let animations = 0, transforms = 0;
  for (const [si, s] of doc.slides.entries()) {
    const at = `${where} slide ${si + 1}`;
    assert(!slideIds.has(s.id), `${at}: duplicate slide id`); slideIds.add(s.id);
    assert(LAYOUT_IDS.has(s.layout), `${at}: layout ${s.layout}`);
    assert(TRANSITIONS.has(s.transition.effect), `${at}: transition ${s.transition.effect}`);
    if (s.transition.effect === 'transform') {
      transforms++;
      assert(si > 0, `${at}: Transform on the first slide`);
      const prev = doc.slides[si - 1];
      const keys = new Set();
      walkElements(prev.elements, (e) => { keys.add(e.id); if (e.name) keys.add(`n:${e.name}`); });
      let shared = 0;
      walkElements(s.elements, (e) => { if ((e.match && keys.has(e.match)) || (e.name && keys.has(`n:${e.name}`))) shared++; });
      assert(shared >= 2, `${at}: Transform slide shares no elements with the previous slide`);
    }
    walkElements(s.elements, (e, parent) => {
      const en = `${at} element ${e.name || e.id} (${e.type})`;
      seen(e.id, 'element');
      assert(ELEMENT_TYPES.has(e.type), `${en}: unknown type`);
      for (const k of ['x', 'y', 'w', 'h']) assert(Number.isFinite(e[k]), `${en}: ${k} = ${e[k]}`);
      assert(e.w >= 0 && e.h >= 0, `${en}: negative size`);
      if (e.type === 'shape') assert(SHAPE_IDS.has(e.shape), `${en}: unknown shape ${e.shape}`);
      if (e.type === 'icon') assert(ICONS[e.icon], `${en}: unknown icon ${e.icon}`);
      if (e.type === 'chart') {
        assert(CHART_IDS.has(e.chart.kind), `${en}: chart kind ${e.chart.kind}`);
        assert(e.chart.series.length && e.chart.series.every((sr) => sr.values.length === e.chart.categories.length), `${en}: chart series/categories mismatch`);
      }
      if (e.type === 'table') {
        assert(e.rows.length && e.rows.every((r) => r.cells.length === e.cols.length), `${en}: table shape`);
        const sum = e.cols.reduce((a, b) => a + b, 0);
        assert(Math.abs(sum - e.w) < 2, `${en}: column widths ${sum} ≠ ${e.w}`);
      }
      if (e.type === 'image' || e.type === 'media') assert(!e.media, `${en}: refers to media (nothing is bundled)`);
      if (e.type === 'text' || (e.type === 'shape' && e.text)) {
        assert(Array.isArray(e.text.paragraphs) && e.text.paragraphs.length, `${en}: text body`);
        for (const p of e.text.paragraphs) for (const r of p.runs) assert(typeof r.text === 'string' && !/undefined|NaN/.test(r.text), `${en}: bad run text "${r.text}"`);
      }
      if (e.type === 'group') {
        for (const c of e.children) assert(c.x >= e.x - 1 && c.y >= e.y - 1 && c.x + c.w <= e.x + e.w + 1 && c.y + c.h <= e.y + e.h + 1, `${en}: child ${c.name} outside the group box`);
      }
      // inside the slide (decoration may bleed when flagged)
      if (!e.bleed && !(parent && parent.bleed)) {
        const tol = 2;
        assert(e.x >= -tol && e.y >= -tol && e.x + e.w <= W + tol && e.y + e.h <= H + tol,
          `${en}: outside the slide (${Math.round(e.x)},${Math.round(e.y)} ${Math.round(e.w)}×${Math.round(e.h)} on ${W}×${H})`);
      }
    });
    const onSlide = new Set();
    walkElements(s.elements, (e) => onSlide.add(e.id));
    for (const a of s.animations) {
      animations++;
      assert(onSlide.has(a.target), `${at}: animation target ${a.target} missing`);
      assert(EFFECTS[a.kind]?.has(a.effect), `${at}: animation ${a.kind}/${a.effect}`);
      assert(['click', 'with', 'after'].includes(a.start), `${at}: animation start ${a.start}`);
      seen(a.id, 'animation');
    }
  }
  assert(JSON.parse(JSON.stringify(doc)).slides.length === doc.slides.length, `${where}: not JSON-safe`);
  return { doc, animations, transforms };
}

function checkCatalogue(list, what, { min }) {
  assert(list.length >= min, `${what}: only ${list.length}`);
  const ids = new Set();
  for (const it of list) {
    assert(/^[a-z0-9-]+$/.test(it.id) && !ids.has(it.id), `${what}: bad or duplicate id ${it.id}`); ids.add(it.id);
    assert(CAT_IDS.includes(it.cat), `${it.id}: category ${it.cat}`);
    assert(it.ko && it.en && it.descKo && it.descEn, `${it.id}: names / descriptions`);
    assert(SLIDE_SIZES[it.size], `${it.id}: size ${it.size}`);
    assert(DECK_THEMES.some((t) => t.id === it.theme), `${it.id}: theme ${it.theme}`);
    assert(typeof it.build === 'function', `${it.id}: build`);
  }
  const counts = CAT_IDS.map((c) => list.filter((it) => it.cat === c).length);
  assert(counts.every((n) => n === counts[0] && n > 0), `${what}: unequal categories ${counts.join('/')}`);
}

export const tests = [
  {
    name: 'deck themes: 40 unique themes with readable text and title colours',
    run: async () => {
      assert(DECK_THEMES.length === 40, `${DECK_THEMES.length} themes`);
      const ids = new Set(DECK_THEMES.map((t) => t.id));
      assert(ids.size === 40, 'duplicate theme ids');
      for (const keep of ['basic-white', 'basic-black', 'gradient-dusk', 'ocean', 'classic', 'slate', 'showroom', 'fresh', 'corporate', 'sunset', 'mono', 'neon', 'paper', 'aurora', 'blush', 'chalkboard']) assert(ids.has(keep), `missing original theme ${keep}`);
      for (const t of DECK_THEMES) {
        assert(t.ko && t.en, `${t.id}: names`);
        for (const k of ['bg', 'text', 'title', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'link']) assert(/^#[0-9a-f]{6}$/i.test(t.colors[k]), `${t.id}: colour ${k}`);
        assert(t.fonts.heading && t.fonts.body, `${t.id}: fonts`);
        assert(/Malgun Gothic|Batang|Gungsuh/.test(t.fonts.heading) && /Malgun Gothic|Batang/.test(t.fonts.body), `${t.id}: Korean font fallback`);
        assert(['solid', 'gradient'].includes(t.background.type), `${t.id}: background`);
        const ct = contrast(t.colors.text, t.colors.bg), cTitle = contrast(t.colors.title, t.colors.bg);
        assert(ct >= 4.5, `${t.id}: text contrast ${ct.toFixed(2)}`);
        assert(cTitle >= 4.5, `${t.id}: title contrast ${cTitle.toFixed(2)}`);
        for (const d of t.decor || []) assert(d.length >= 5 && d.slice(0, 4).every((v) => v >= 0 && v <= 1), `${t.id}: decor ${d}`);
      }
      // the colour sets are clearly different from each other
      for (let i = 0; i < DECK_THEMES.length; i++) for (let j = i + 1; j < DECK_THEMES.length; j++) {
        const a = DECK_THEMES[i].colors, b = DECK_THEMES[j].colors;
        assert(!(a.bg === b.bg && a.accent1 === b.accent1 && a.title === b.title), `${DECK_THEMES[i].id} and ${DECK_THEMES[j].id} look the same`);
      }
      assert(deckTheme(DEFAULT_DECK_THEME).id === DEFAULT_DECK_THEME, 'default theme');
      assert(deckTheme('no-such-theme').id === DECK_THEMES[0].id, 'fallback theme');
      const td = themeForDoc('hanji');
      assert(td.id === 'hanji' && td.colors.bg && !td.decor, 'themeForDoc');
    },
  },
  {
    name: 'catalogues: at least 40 templates and about 40 samples, equal per category',
    run: async () => {
      assert(TEMPLATE_CATS.map((c) => c.id).join() === CAT_IDS.join(), 'template categories');
      for (const c of TEMPLATE_CATS) assert(c.ko && c.en, `${c.id}: names`);
      checkCatalogue(TEMPLATES, 'templates', { min: 40 });
      checkCatalogue(SAMPLES, 'samples', { min: 40 });
      assert(SAMPLES.length <= 48, `samples: ${SAMPLES.length} (about 40 expected)`);
      const all = [...TEMPLATES, ...SAMPLES];
      assert(new Set(all.map((x) => x.id)).size === all.length, 'template and sample ids overlap');
    },
  },
  {
    name: 'catalogues: required formats (portrait and landscape posters, New Year card, letters, cards)',
    run: async () => {
      for (const [what, list] of [['templates', TEMPLATES], ['samples', SAMPLES]]) {
        const posters = list.filter((x) => x.cat === 'poster');
        const H = (x) => SLIDE_SIZES[x.size].h, W = (x) => SLIDE_SIZES[x.size].w;
        assert(posters.some((p) => H(p) > W(p)), `${what}: no portrait poster`);
        assert(posters.some((p) => W(p) > H(p)), `${what}: no landscape poster`);
        assert(list.some((x) => x.id.includes('newyear') && x.cat === 'card'), `${what}: no New Year card`);
        assert(list.some((x) => x.cat === 'letter' && x.id.includes('letter')), `${what}: no letter`);
        assert(list.filter((x) => x.cat === 'card').every((x) => ['card-landscape', 'card-portrait', 'postcard'].includes(x.size)), `${what}: card sizes`);
        assert(list.filter((x) => x.cat === 'letter').every((x) => ['a4-portrait', 'letter-portrait', 'a4', 'letter'].includes(x.size)), `${what}: letter sizes`);
      }
      for (const id of ['tpl-business-pitch', 'tpl-quarterly-report', 'tpl-project-proposal', 'tpl-marketing-plan', 'tpl-meeting-agenda', 'tpl-lesson-plan', 'tpl-lecture', 'tpl-science-report',
        'tpl-book-report', 'tpl-quiz', 'tpl-resume', 'tpl-travel-journal', 'tpl-family-album', 'tpl-recipe', 'tpl-personal-goals', 'tpl-event-poster', 'tpl-sale-poster', 'tpl-conference-poster',
        'tpl-concert-poster', 'tpl-campaign-poster', 'tpl-newyear-card', 'tpl-birthday-card', 'tpl-wedding-invitation', 'tpl-thankyou-card', 'tpl-christmas-card', 'tpl-formal-letter',
        'tpl-cover-letter', 'tpl-notice', 'tpl-certificate', 'tpl-newsletter', 'tpl-party-invitation', 'tpl-workshop', 'tpl-award-ceremony', 'tpl-webinar', 'tpl-school-festival',
        'tpl-photo-story', 'tpl-storyboard', 'tpl-mood-board', 'tpl-comic-strip', 'tpl-infographic']) assert(TEMPLATES.some((x) => x.id === id), `missing template ${id}`);
      assert(TEMPLATES.find((x) => x.id === 'tpl-conference-poster').size === 'a3-portrait', 'conference poster is A3 portrait');
      assert(TEMPLATES.find((x) => x.id === 'tpl-certificate').size === 'a4', 'certificate is landscape A4');
    },
  },
  {
    name: 'templates: every build in Korean and English is a valid, well-formed document',
    run: async () => {
      for (const t of TEMPLATES) {
        for (const lang of ['ko', 'en']) {
          const { doc } = checkDoc(t, lang);
          const n = doc.slides.length;
          if (DECK_SIZES.has(t.size)) assert(n >= 3 && n <= 9, `${t.id}: ${n} slides (3–8 expected for a deck)`);
          else assert(n >= 1 && n <= 2, `${t.id}: ${n} pages (1–2 expected)`);
        }
        const ko = JSON.stringify(t.build('ko').slides.map((s) => s.elements.length));
        const en = JSON.stringify(t.build('en').slides.map((s) => s.elements.length));
        assert(ko === en, `${t.id}: Korean and English differ in structure`);
      }
    },
  },
  {
    name: 'samples: every build in Korean and English is a valid, finished document',
    run: async () => {
      let transformDecks = 0, animatedDecks = 0, chartKinds = new Set(), shapeKinds = new Set(), iconNames = new Set(), types = new Set();
      for (const s of SAMPLES) {
        for (const lang of ['ko', 'en']) {
          const { doc, animations, transforms } = checkDoc(s, lang);
          if (lang === 'ko') {
            if (transforms) transformDecks++;
            if (animations) animatedDecks++;
            for (const sl of doc.slides) walkElements(sl.elements, (e) => {
              types.add(e.type);
              if (e.type === 'chart') chartKinds.add(e.chart.kind);
              if (e.type === 'shape') shapeKinds.add(e.shape);
              if (e.type === 'icon') iconNames.add(e.icon);
            });
            if (DECK_SIZES.has(s.size)) {
              assert(doc.slides.length >= 4, `${s.id}: only ${doc.slides.length} slides`);
              assert(doc.slides.some((x) => x.notes), `${s.id}: no speaker notes`);
              assert(doc.slides.some((x) => x.transition.effect !== 'none'), `${s.id}: no transitions`);
              assert(animations > 0, `${s.id}: no animations`);
            }
          }
          // finished content: no template guidance left
          const textAll = JSON.stringify(doc.slides.map((x) => x.elements));
          assert(!/(제목을 입력|Click to add|Your headline|Type question|여기에 쓰세요)/.test(textAll), `${s.id}/${lang}: placeholder text left`);
          if (lang === 'en') assert(!/[가-힣]/.test(JSON.stringify(doc.slides.map((x) => x.elements)).replace(/[ㄱ-ㆎ]/g, '')) || s.id === 'smp-hangul-history', `${s.id}: Korean text in the English build`);
        }
      }
      assert(transformDecks >= 3, `only ${transformDecks} samples use Transform`);
      assert(animatedDecks >= 20, `only ${animatedDecks} animated samples`);
      for (const k of ['column', 'bar', 'line', 'area', 'pie', 'doughnut']) assert(chartKinds.has(k), `no ${k} chart in the samples`);
      for (const ty of ['text', 'shape', 'line', 'table', 'chart', 'icon', 'group']) assert(types.has(ty), `no ${ty} element in the samples`);
      assert(shapeKinds.size >= 30, `only ${shapeKinds.size} shape kinds used`);
      assert(iconNames.size >= 60, `only ${iconNames.size} icons used`);
    },
  },
];
