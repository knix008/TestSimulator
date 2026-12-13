// `cargo xtask samples`: the sample projects installed with the app, written into samples/ by the
// app's own model code: the 40 projects of the start page in Korean and English (.myuml), a StarUML
// copy of the Online Shop (.mdj), a model fragment (.mfj, its domain package) and the class-model
// template (.mumlt). The StarUML sample of the interop tests (staruml-sample.mdj) stays.
import { emit, info } from '../host.js';
import fs from '../node/fs.js';
import path from '../node/path.js';

export async function run() {
  const { serialize } = await import('/src/domain/format.js');
  const { buildTemplate } = await import('/src/domain/templates.js');
  const { SAMPLE_PROJECTS, sampleFileName } = await import('/src/domain/samples/index.js');
  const { exportFragment, exportMdj } = await import('/src/domain/interop/staruml.js');
  const { elementsWhere } = await import('/src/domain/model.js');

  const files = SAMPLE_PROJECTS.flatMap((sample) => ['ko', 'en'].map((language) => [sampleFileName(sample.id, language), () => serialize(sample.build(language))]));
  for (const language of ['ko', 'en']) {
    const sample = () => SAMPLE_PROJECTS[0].build(language);
    files.push([`online-shop.${language}.mdj`, () => exportMdj(sample())]);
    files.push([`shop-domain.${language}.mfj`, () => exportFragment(elementsWhere(sample(), (e) => e._type === 'UMLPackage' && e.name === 'domain')[0])]);
    files.push([`class-model.${language}.mumlt`, () => serialize(buildTemplate('classModel', { language }), { template: true })]);
  }

  const dir = path.join(info.root, 'samples');
  fs.mkdirSync(dir, { recursive: true });
  // Stale samples go first; other files in samples/ stay.
  for (const name of fs.readdirSync(dir)) {
    if (/\.(myuml|mumlt|mfj)$/i.test(name) || /^online-shop\..*\.mdj$/i.test(name)) fs.rmSync(path.join(dir, name));
  }
  for (const [name, make] of files) {
    const content = make();
    fs.writeFileSync(path.join(dir, name), content);
    emit({ type: 'log', text: `samples/${name}  ${(new TextEncoder().encode(content).length / 1024).toFixed(1)} KB` });
  }
}
