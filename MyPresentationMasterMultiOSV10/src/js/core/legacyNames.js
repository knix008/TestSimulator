// Legacy names (DOM-free): earlier versions stored a few field names and ids that were renamed.
// Documents (.spch, recovery copies, versions) and saved settings are migrated here on load, so
// old files keep opening; the old spellings below exist only to be read, never written.
//
//   documents: element field  `smartArt` → `diagram`, generated group name prefix → `Diagram`,
//              element field  `designer` → `designSuggest`, transition effect → `transform`,
//              macro module   lang → `basic`,
//              theme colour / font / effect set ids (and their names) → `standard`, `standard2023`, `classic`
//   settings:  ai.provider / ai.*Url / ai.*Model → `localAi`, tts.engine → `neural`,
//              proof.designerAuto → `designSuggestAuto`

const OLD = Object.freeze({
  diagramField: 'smartArt',
  diagramName: /^SmartArt\b/,
  suggestField: 'designer',
  transition: 'morph',
  macroLang: 'vba',
  aiProvider: 'ollama',
  aiUrl: 'ollamaUrl',
  aiModel: 'ollamaModel',
  ttsEngine: 'supertonic',
  suggestAuto: 'designerAuto',
  themeSets: { office: ['standard', 'Standard'], office2023: ['standard2023', 'Standard 2023'], office2007: ['classic', 'Classic'] },
  themeSetNames: ['Office', 'Office 2023', 'Office 2007 - 2010'],
});

function rename(o, from, to) {
  if (Object.prototype.hasOwnProperty.call(o, from)) {
    if (o[to] === undefined) o[to] = o[from];
    delete o[from];
  }
}

function walk(v, fn, depth = 0) {
  if (!v || typeof v !== 'object' || depth > 64 || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return;
  if (Array.isArray(v)) { for (const x of v) walk(x, fn, depth + 1); return; }
  fn(v);
  for (const k of Object.keys(v)) walk(v[k], fn, depth + 1);
}

/** Migrate a loaded document in place (any depth: slides, groups, masters, layouts). Returns it. */
export function migrateLegacyDoc(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  walk(doc, (o) => {
    rename(o, OLD.diagramField, 'diagram');
    if (o.designSuggest === undefined && (o[OLD.suggestField] === 'decor' || o[OLD.suggestField] === 'item')) rename(o, OLD.suggestField, 'designSuggest');
    if (o.type === 'group' && typeof o.name === 'string' && OLD.diagramName.test(o.name)) o.name = o.name.replace(OLD.diagramName, 'Diagram');
    for (const [idKey, nameKey] of [['colorSet', 'colorSetName'], ['fontSet', 'fontSetName'], ['effectSet', null]]) {
      const hit = typeof o[idKey] === 'string' && Object.prototype.hasOwnProperty.call(OLD.themeSets, o[idKey]) ? OLD.themeSets[o[idKey]] : null;
      if (!hit) continue;
      o[idKey] = hit[0];
      if (nameKey && OLD.themeSetNames.includes(o[nameKey])) o[nameKey] = hit[1];
    }
    if (o.effect === OLD.transition && ('duration' in o || 'advance' in o || 'direction' in o || 'speed' in o)) o.effect = 'transform';
  });
  for (const s of doc.slides || []) if (s?.transition?.effect === OLD.transition) s.transition.effect = 'transform';
  for (const m of doc.macros?.modules || []) if (m && m.lang === OLD.macroLang) m.lang = 'basic';
  return doc;
}

/** Migrate saved user settings (the parsed localStorage object) in place. Returns it. */
export function migrateLegacySettings(saved) {
  if (!saved || typeof saved !== 'object') return saved;
  const ai = saved.ai;
  if (ai && typeof ai === 'object') {
    if (ai.provider === OLD.aiProvider) ai.provider = 'localAi';
    rename(ai, OLD.aiUrl, 'localAiUrl');
    rename(ai, OLD.aiModel, 'localAiModel');
  }
  const tts = saved.tts;
  if (tts && typeof tts === 'object' && tts.engine === OLD.ttsEngine) tts.engine = 'neural';
  const proof = saved.proof;
  if (proof && typeof proof === 'object') rename(proof, OLD.suggestAuto, 'designSuggestAuto');
  return saved;
}
