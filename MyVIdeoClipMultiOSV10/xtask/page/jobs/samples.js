// `cargo xtask samples`: writes every sample project of src/domain/samples.js to samples/ko and
// samples/en (the files the README lists and File › Open can open), with a fixed save date.
import { emit, info } from '../host.js';
import { readdirSync, rmSync, writeFileSync } from '../node/fs.js';
import { join } from '../node/path.js';

const SAVED = '2026-12-15T00:00:00.000Z';

export async function run() {
  const { buildSample, SAMPLE_PROJECTS } = await import('/src/domain/samples.js');
  const { serializeProject } = await import('/src/domain/project.js');
  const root = info.root;
  for (const lang of ['ko', 'en']) {
    const dir = join(root, 'samples', lang);
    const keep = new Set(SAMPLE_PROJECTS.map((s) => `${s.id}.myclip`));
    for (const name of readdirSync(dir)) if (name.endsWith('.myclip') && !keep.has(name)) rmSync(join(dir, name));
    for (const sample of SAMPLE_PROJECTS) {
      const start = performance.now();
      const project = buildSample(sample.id, { language: lang });
      const text = serializeProject(project).replace(/"saved": "[^"]*"/, `"saved": "${SAVED}"`);
      writeFileSync(join(dir, `${sample.id}.myclip`), text);
      emit({ type: 'result', group: `samples ${lang}`, name: `${sample.id}.myclip`, ok: true, skipped: false, ms: performance.now() - start });
    }
  }
}
