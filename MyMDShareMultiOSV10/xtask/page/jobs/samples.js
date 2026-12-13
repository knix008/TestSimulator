// `cargo xtask samples`: the sample vaults installed with the app, written into samples/<language>/<vault>/
// by the app's own sample code (src/domain/samples.js), in Korean and English. Each is an ordinary folder
// of notes that File › Open vault opens. samples/ is rewritten from scratch.
import { emit, info } from '../host.js';
import fs from '../node/fs.js';
import path from '../node/path.js';

export async function run() {
  const { SAMPLE_VAULTS, buildSampleVault } = await import('/src/domain/samples.js');
  const dir = path.join(info.root, 'samples');
  fs.rmSync(dir, { recursive: true, force: true });
  let count = 0;
  for (const language of ['ko', 'en']) {
    for (const sample of SAMPLE_VAULTS) {
      const { name, files } = buildSampleVault(sample.id, language);
      let bytes = 0;
      for (const [file, text] of Object.entries(files)) {
        const target = path.join(dir, language, name, ...file.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
        bytes += new TextEncoder().encode(text).length;
        count++;
      }
      emit({ type: 'log', text: `samples/${language}/${name}  ${Object.keys(files).length} files  ${(bytes / 1024).toFixed(1)} KB` });
    }
  }
  emit({ type: 'log', text: `${count} files in samples/` });
}
