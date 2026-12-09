// `cargo xtask samples`: the files installed with the app, written into samples/ by the app's own
// model code: every sample design of the start page in Korean and English (<id>.<language>.mapd) and
// every template of the New menu (<id>.<language>.mapdt), and an example design file of the .fig format
// (example.<language>.fig, written by test/unit/figfile.js) to try opening and editing one. Other files in samples/ stay.
import { emit, info } from '../host.js';
import fs from '../node/fs.js';
import path from '../node/path.js';

export async function run() {
  const { serialize } = await import('/src/design/format.js');
  const { SAMPLE_PROJECTS, buildSample } = await import('/src/domain/samples.js');
  const { TEMPLATES, buildTemplate } = await import('/src/domain/templates.js');

  const files = [];
  for (const language of ['ko', 'en']) {
    for (const { id } of SAMPLE_PROJECTS) files.push([`${id}.${language}.mapd`, () => serialize(buildSample(id, language), { pretty: true })]);
    for (const [id] of TEMPLATES) files.push([`${id}.${language}.mapdt`, () => serialize(buildTemplate(id, { language }), { template: true, pretty: true })]);
  }

  const { exampleNodes, figCanvas } = await import('/test/unit/figfile.js');
  for (const language of ['ko', 'en']) files.push([`example.${language}.fig`, () => figCanvas(exampleNodes(language))]);

  const dir = path.join(info.root, 'samples');
  fs.mkdirSync(dir, { recursive: true });
  // Stale samples go first (a sample or template that was renamed or removed).
  for (const name of fs.readdirSync(dir)) if (/\.(mapd|mapdt)$/i.test(name) || /^example\.[a-z]+\.fig$/i.test(name)) fs.rmSync(path.join(dir, name));
  for (const [name, make] of files) {
    const content = await make();
    fs.writeFileSync(path.join(dir, name), content);
    const size = typeof content === 'string' ? new TextEncoder().encode(content).length : content.length;
    emit({ type: 'log', text: `samples/${name}  ${(size / 1024).toFixed(1)} KB` });
  }
}
