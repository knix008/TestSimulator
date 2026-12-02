// Legacy names: documents and settings saved by earlier versions (renamed field names and ids) are
// migrated on load (src/js/core/legacyNames.js). The old spellings come from the module's own table.
import assert from 'node:assert/strict';
import { LEGACY, migrateLegacyDoc, migrateLegacySettings } from '../../src/js/core/legacyNames.js';
import { newDoc, makeElement, normalizeDoc } from '../../src/js/core/model.js';

const oldThemeId = Object.keys(LEGACY.themeSets)[0];

function oldDoc() {
  const d = JSON.parse(JSON.stringify(newDoc()));
  const s = d.slides[0];
  const g = makeElement('group', { name: `${LEGACY.diagramName.source.replace(/^\^|\\b$/g, '')} cycle`, children: [makeElement('shape', { shape: 'ellipse' })] });
  g[LEGACY.diagramField] = { kind: 'cycle', items: ['A', 'B'], levels: [0, 0] };
  const band = makeElement('shape', { shape: 'rect' });
  band[LEGACY.suggestField] = 'decor';
  s.elements.push(g, band);
  s.transition = { ...(s.transition || {}), effect: LEGACY.transition, duration: 1.2 };
  s.recording = { media: null, video: null, duration: 5, steps: [], ink: [], [LEGACY.recordingCamera]: { x: 10, y: 10, w: 100, h: 80 } };
  d.macros = { modules: [{ name: 'Module1', lang: LEGACY.macroLang, kind: 'standard', source: 'Sub A()\r\nEnd Sub\r\n' }], projectName: 'P', codepage: 1252 };
  d.theme.colorSet = oldThemeId; d.theme.colorSetName = LEGACY.themeSetNames[0];
  return d;
}

export const tests = [
  { name: 'old documents: renamed element fields, group names, transition, macro language, recording camera and theme set ids are migrated', run: () => {
    const d = normalizeDoc(oldDoc());
    const s = d.slides[0];
    const g = s.elements.find((e) => e.type === 'group');
    assert.deepEqual(g.diagram.items, ['A', 'B']);
    assert.equal(g[LEGACY.diagramField], undefined);
    assert.equal(g.name, 'Diagram cycle');
    const band = s.elements.find((e) => e.shape === 'rect');
    assert.equal(band.designSuggest, 'decor');
    assert.equal(band[LEGACY.suggestField], undefined);
    assert.equal(s.transition.effect, 'transform');
    assert.equal(d.macros.modules[0].lang, 'basic');
    assert.equal(s.recording.camera?.w, 100);
    assert.equal(s.recording[LEGACY.recordingCamera], undefined);
    assert.equal(d.theme.colorSet, LEGACY.themeSets[oldThemeId][0]);
    assert.equal(d.theme.colorSetName, LEGACY.themeSets[oldThemeId][1]);
  } },
  { name: 'migration leaves current documents alone and is idempotent', run: () => {
    const d = normalizeDoc(oldDoc());
    const once = JSON.stringify(d);
    assert.equal(JSON.stringify(migrateLegacyDoc(JSON.parse(once))), once);
    const fresh = normalizeDoc(JSON.parse(JSON.stringify(newDoc())));
    const before = JSON.stringify(fresh);
    assert.equal(JSON.stringify(migrateLegacyDoc(fresh)), before);
  } },
  { name: 'old settings: local AI provider and fields, voice engine and the design-suggestion flag are migrated', run: () => {
    const saved = migrateLegacySettings({
      ai: { provider: LEGACY.aiProvider, [LEGACY.aiUrl]: 'http://localhost:11434', [LEGACY.aiModel]: 'm1' },
      tts: { engine: LEGACY.ttsEngine }, proof: { [LEGACY.suggestAuto]: false },
    });
    assert.deepEqual(saved.ai, { provider: 'localAi', localAiUrl: 'http://localhost:11434', localAiModel: 'm1' });
    assert.equal(saved.tts.engine, 'neural');
    assert.deepEqual(saved.proof, { designSuggestAuto: false });
    assert.deepEqual(migrateLegacySettings({ ai: { provider: 'claude' } }), { ai: { provider: 'claude' } });
  } },
];
