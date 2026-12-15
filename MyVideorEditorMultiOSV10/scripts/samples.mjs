// npm run samples: every sample project of src/domain/samples.js → samples/ko and samples/en.
import fs from 'node:fs';
import { at, main } from './lib.mjs';

const SAVED = '2026-12-15T00:00:00.000Z';

main(import.meta.url, async () => {
  const { buildSample, SAMPLE_PROJECTS } = await import('../src/domain/samples.js');
  const { serializeProject } = await import('../src/domain/project.js');
  for (const language of ['ko', 'en']) {
    const dir = at('samples', language);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const sample of SAMPLE_PROJECTS) fs.writeFileSync(`${dir}/${sample.id}.myvideo`, serializeProject(buildSample(sample.id, { language })).replace(/"saved": "[^"]*"/, `"saved": "${SAVED}"`));
    console.log(`samples/${language}: ${SAMPLE_PROJECTS.length} projects`);
  }
});
