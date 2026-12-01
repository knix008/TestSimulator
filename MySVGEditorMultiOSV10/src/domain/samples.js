// Example drawings on the start page (and in samples/, written by `cargo xtask samples`). The
// drawings themselves are made by the Rust core (crates/svgcore/src/samples.rs).
import { call } from '../editor/rustcore.js';

export const SAMPLE_GROUPS = [
  { id: 'art', icon: 'brush', ko: '그림', en: 'Illustrations' },
  { id: 'design', icon: 'logoBadge', ko: '디자인', en: 'Design' },
  { id: 'data', icon: 'chartBar', ko: '도표·정보', en: 'Charts & information' },
  { id: 'tech', icon: 'ruler', ko: '기술·효과', en: 'Technical & effects' },
];

/** { id, group, file, ko: [name, description], en: [...], icon, make() → SVG text } in start-page order. */
export const SAMPLES = call('sampleList').map((sample) => ({ ...sample, make: () => call('sample', { id: sample.id }) }));

export const sampleById = (id) => SAMPLES.find((s) => s.id === id) ?? null;
export const sampleText = (id) => sampleById(id)?.make() ?? '';
