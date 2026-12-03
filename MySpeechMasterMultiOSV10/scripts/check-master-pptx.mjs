// package master: reads a .pptx with the core (wasm) and prints its slide masters, layouts and
// placeholders (names, types) — for checking files other programs saved. node scripts/check-master-pptx.mjs <file.pptx>
import fs from 'node:fs';
import { loadCore } from '../src/js/io/coreWasm.js';
import { decodeBundle } from '../src/js/io/bundle.js';
import { normalizeDoc } from '../src/js/core/model.js';

const core = await loadCore();
const doc = normalizeDoc(JSON.parse(decodeBundle(core.importPptx(new Uint8Array(fs.readFileSync(process.argv[2])))).json));
for (const m of doc.masters) {
  console.log(`MASTER ${m.name ?? m.theme?.name ?? ''} preserve=${m.preserve} layouts=${m.layouts.length} ph=${m.elements.filter((e) => e.phType).map((e) => e.phType).join(',')} title=${m.textStyles.title.font}/${m.textStyles.title.size}`);
  for (const l of m.layouts) console.log(`  LAYOUT ${l.name} type=${l.type} hideMaster=${l.hideMasterShapes} ph=${l.elements.filter((e) => e.phType).map((e) => e.phType).join(',')}`);
}
for (const [i, s] of doc.slides.entries()) {
  const m = doc.masters.findIndex((x) => x.id === s.master);
  console.log(`SLIDE ${i + 1} master=${m + 1} layout=${doc.masters[m].layouts.find((l) => l.id === s.layout)?.name} ph=${s.elements.filter((e) => e.placeholder).map((e) => `${e.placeholder}:${e.phType}`).join(',')}`);
}
console.log(`NOTES ${doc.notesMaster.elements.map((e) => e.placeholder || 'shape').join(',')} size=${doc.notesMaster.textStyle.size}`);
console.log(`HANDOUT ${doc.handoutMaster.elements.map((e) => e.placeholder || 'shape').join(',')}`);
