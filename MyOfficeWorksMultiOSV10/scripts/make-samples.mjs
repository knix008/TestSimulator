// npm run samples: the start screen's examples — 20 for each program, sorted by program and subject:
//
//   samples/index.json                                   the catalogue (names, descriptions, files, by language)
//   samples/docs/<category>/<id>.<ko|en>.mdoc            MyDocs: its templates, filled in (crates/samples, Rust)
//   samples/speech/<category>/<id>.<ko|en>.spch          MySpeechMaster: copies of its sample presentations
//   samples/chart/<category>/<id>.<ko|en>.mychart        MyChartMaster: its sample charts, written in both languages
//   samples/diagram/<category>/<id>.<ko|en>.mdg          MyDiagram: copies of its sample drawings
//
// Everything comes from the programs' own sample sources under apps/; run again after changing them.
// The installed program carries samples/ (tauri.conf.json resources); the start screen reads index.json,
// and a program opens an example as an untitled copy (action "sample:<file>").
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { root } from './sync-shared.mjs';

const out = path.join(root, 'samples');
const apps = path.join(root, 'apps');
const LANGS = ['ko', 'en'];

/** The chosen examples: program → [category, id]. */
export const CHOSEN = {
  docs: [
    ['letters', 'letter'], ['letters', 'cover-letter'], ['letters', 'thank-you-letter'], ['letters', 'recommendation'],
    ['business', 'memo'], ['business', 'proposal'], ['business', 'business-plan'], ['business', 'invoice'], ['business', 'minutes'], ['business', 'press-release'],
    ['reports', 'report'], ['reports', 'academic'],
    ['personal', 'resume'], ['personal', 'recipe'], ['personal', 'checklist'],
    ['education', 'lesson-plan'],
    ['print', 'newsletter'], ['print', 'flyer'], ['print', 'certificate'],
    ['cards', 'invitation'],
  ],
  speech: [
    ['business', 'smp-company-pitch'], ['business', 'smp-quarterly-results'], ['business', 'smp-product-launch'], ['business', 'smp-esg-report'],
    ['education', 'smp-photosynthesis'], ['education', 'smp-solar-system'], ['education', 'smp-hangul-history'], ['education', 'smp-climate-data'],
    ['personal', 'smp-portfolio'], ['personal', 'smp-jeju-trip'], ['personal', 'smp-bibimbap-recipe'],
    ['poster', 'smp-poster-film-festival'], ['poster', 'smp-poster-research'],
    ['card', 'smp-birthday-card'], ['card', 'smp-wedding-invitation'],
    ['letter', 'smp-newsletter-school'], ['letter', 'smp-certificate-award'],
    ['event', 'smp-year-end-party'], ['event', 'smp-ai-webinar'],
    ['creative', 'smp-infographic-coffee'],
  ],
  chart: [
    ['business', 'monthly-sales'], ['business', 'market-share'], ['business', 'budget-donut'], ['business', 'regional-bars'], ['business', 'quarterly-stacked'],
    ['business', 'revenue-profit-combo'], ['business', 'profit-waterfall'], ['business', 'sales-funnel'], ['business', 'kpi-gauge'],
    ['finance', 'interest-steps'], ['finance', 'stock-candles'], ['finance', 'portfolio-treemap'],
    ['science', 'temperature-line'], ['science', 'height-weight'], ['science', 'energy-sankey'], ['science', 'co2-area'],
    ['society', 'population-area'], ['society', 'countries-bubble'], ['society', 'skills-radar'], ['society', 'weekly-heatmap'],
  ],
  diagram: [
    ['flow', 'order-flowchart'], ['flow', 'login-flow'], ['bpmn', 'purchase-approval'], ['uml', 'library-class'], ['db', 'shop-database'],
    ['network', 'office-network'], ['cloud', 'serverless-api'], ['software', 'c4-context'], ['wireframe', 'login-wireframe'], ['agile', 'sprint-board'],
    ['org', 'company-org'], ['mind', 'swot'], ['floor', 'small-office'], ['timeline', 'product-roadmap'], ['blocks', 'pdca-cycle'],
    ['charts', 'sales-dashboard'], ['electrical', 'half-adder'], ['industry', 'water-treatment'], ['life', 'family-tree'], ['maps', 'delivery-route'],
  ],
};

const DOCS_CATEGORIES = {
  letters: ['편지', 'Letters'], business: ['업무', 'Business'], reports: ['보고서', 'Reports'], personal: ['개인', 'Personal'],
  education: ['교육', 'Education'], print: ['인쇄물', 'Print'], cards: ['카드', 'Cards'],
};

const rel = (file) => path.relative(out, file).replace(/\\/g, '/');
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data); };
const categoriesOf = (chosen, names) => [...new Set(chosen.map(([category]) => category))].map((id) => ({ id, ko: names(id)[0], en: names(id)[1] }));
const item = (program, category, id, ko, en, ext) => ({
  id, category, ko, en,
  files: Object.fromEntries(LANGS.map((lang) => [lang, `${program}/${category}/${id}.${lang}.${ext}`])),
});

// ───────────────────────── MyDocs: the templates, through the document core (Rust)

function makeDocs() {
  const source = fs.readFileSync(path.join(apps, 'docs', 'crates', 'docscore', 'src', 'templates.rs'), 'utf8');
  const defs = new Map([...source.matchAll(/Def \{ id: "([^"]+)", category: "([^"]+)", name: \("([^"]*)", "([^"]*)"\), description: \("([^"]*)", "([^"]*)"\) \}/g)]
    .map(([, id, , nameKo, nameEn, descKo, descEn]) => [id, { ko: { name: nameKo, desc: descKo }, en: { name: nameEn, desc: descEn } }]));
  const result = spawnSync('cargo', ['run', '--quiet', '-p', 'officeworks-samples', '--', path.join(out, 'docs'), ...CHOSEN.docs.map(([c, id]) => `${c}/${id}`)], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
  if (result.status !== 0) throw new Error('the MyDocs examples could not be written (cargo run -p officeworks-samples)');
  return {
    categories: categoriesOf(CHOSEN.docs, (id) => DOCS_CATEGORIES[id] ?? [id, id]),
    items: CHOSEN.docs.map(([category, id]) => {
      const def = defs.get(id);
      if (!def) throw new Error(`MyDocs has no template ${id}`);
      return item('docs', category, id, def.ko, def.en, 'mdoc');
    }),
  };
}

// ───────────────────────── MySpeechMaster: its sample files

function makeSpeech() {
  const dir = path.join(apps, 'speech', 'samples');
  const index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  return {
    categories: categoriesOf(CHOSEN.speech, (id) => { const c = index.categories.find((x) => x.id === id); return [c?.ko ?? id, c?.en ?? id]; }),
    items: CHOSEN.speech.map(([category, id]) => {
      const sample = index.samples.find((s) => s.id === id);
      if (!sample) throw new Error(`MySpeechMaster has no sample ${id}`);
      if (sample.cat !== category) throw new Error(`${id} is in ${sample.cat}, not ${category}`);
      const short = id.replace(/^smp-/, '');
      for (const lang of LANGS) fs.copyFileSync(path.join(dir, sample.files[lang]), mkfile(path.join(out, 'speech', category, `${short}.${lang}.spch`)));
      return item('speech', category, short, { name: sample.ko, desc: sample.descKo }, { name: sample.en, desc: sample.descEn }, 'spch');
    }),
  };
}

function mkfile(file) { fs.mkdirSync(path.dirname(file), { recursive: true }); return file; }

// ───────────────────────── MyChartMaster: its sample charts, built in both languages

async function makeChart() {
  const src = path.join(apps, 'chart', 'src', 'domain');
  const { SAMPLES, SAMPLE_GROUPS } = await import(pathToFileURL(path.join(src, 'chart', 'samples.js')).href);
  const { ChartDoc } = await import(pathToFileURL(path.join(src, 'chart', 'doc.js')).href);
  return {
    categories: categoriesOf(CHOSEN.chart, (id) => { const g = SAMPLE_GROUPS.find((x) => x.id === id); return [g?.ko ?? id, g?.en ?? id]; }),
    items: CHOSEN.chart.map(([category, id]) => {
      const sample = SAMPLES.find((s) => s.id === id);
      if (!sample) throw new Error(`MyChartMaster has no sample ${id}`);
      if (sample.group !== category) throw new Error(`${id} is in ${sample.group}, not ${category}`);
      for (const lang of LANGS) {
        const built = sample.build(lang);
        const doc = new ChartDoc({ name: `${id}.mychart`, table: built.table, chart: built.chart });
        doc.created = '2025-01-01T00:00:00.000Z';
        write(path.join(out, 'chart', category, `${id}.${lang}.mychart`), `${JSON.stringify({ ...doc.toJSON(), modified: '2025-01-01T00:00:00.000Z' }, null, 1)}\n`);
      }
      return item('chart', category, id, { name: sample.ko[0], desc: sample.ko[1] }, { name: sample.en[0], desc: sample.en[1] }, 'mychart');
    }),
  };
}

// ───────────────────────── MyDiagram: its sample drawings

async function makeDiagram() {
  const dir = path.join(apps, 'diagram', 'samples');
  const { SAMPLE_GROUPS } = await import(pathToFileURL(path.join(apps, 'diagram', 'src', 'domain', 'sample-names.js')).href);
  return {
    categories: categoriesOf(CHOSEN.diagram, (id) => { const g = SAMPLE_GROUPS.find((x) => x.id === id); return [g?.name?.ko ?? g?.ko ?? id, g?.name?.en ?? g?.en ?? id]; }),
    items: CHOSEN.diagram.map(([category, id]) => {
      const group = SAMPLE_GROUPS.find((g) => g.id === category);
      const info = group?.items.find((i) => i.id === id);
      if (!info) throw new Error(`MyDiagram has no sample ${category}/${id}`);
      for (const lang of LANGS) {
        const file = path.join(dir, `${id}.${lang}.mdg`);
        if (!fs.existsSync(file)) throw new Error(`missing ${file}`);
        fs.copyFileSync(file, mkfile(path.join(out, 'diagram', category, `${id}.${lang}.mdg`)));
      }
      return item('diagram', category, id, { name: info.name.ko, desc: info.desc.ko }, { name: info.name.en, desc: info.desc.en }, 'mdg');
    }),
  };
}

// ───────────────────────── all

async function main() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const programs = { docs: makeDocs(), speech: makeSpeech(), chart: await makeChart(), diagram: await makeDiagram() };
  const index = { format: 'myofficeworks-samples', version: 1, languages: LANGS, programs };
  write(path.join(out, 'index.json'), `${JSON.stringify(index, null, 1)}\n`);
  let files = 0;
  for (const [program, list] of Object.entries(programs)) {
    for (const entry of list.items) for (const lang of LANGS) if (!fs.existsSync(path.join(out, entry.files[lang]))) throw new Error(`missing ${entry.files[lang]}`); else files += 1;
    console.log(`[samples] ${program.padEnd(8)} ${String(list.items.length).padStart(3)} examples in ${list.categories.length} categories`);
  }
  console.log(`[samples] ${files} files and index.json written to ${rel(out) || 'samples'}/`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'))) await main();
