// TTS model catalog (package tts). DOM-free.
// Models are NOT shipped with the app: they are downloaded on demand from the model host
// (or from `settings.tts.baseUrl`, e.g. a mirror / the test server) into the app data folder
// (desktop: <app data>/tts-models/<id>/) or the browser (IndexedDB, web build).
// Sizes and SHA-256 hashes are the model host's LFS ids of the pinned revisions.
// Licence: neural voice model weights — OpenRAIL-M (see the model repository); the sherpa-onnx INT8
// conversions by csukuangfj2 ship the model author's MIT LICENSE for the code. The inference code
// here (neural.js) is a port of that MIT example code.
// The model ids below are also the on-disk folder names of installed models, so they stay as they are.

export const NEURAL_VOICE2_LANGS = ['ko', 'en', 'es', 'pt', 'fr'];
export const NEURAL_VOICE3_LANGS = ['ko', 'en', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi'];

const f = (name, size, sha256) => ({ name, size, sha256 });

export const MODELS = [
  {
    id: 'supertonic3-int8', family: 'neural', label: 'Neural Voice 3 INT8',
    repo: 'csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11', revision: 'main',
    langs: NEURAL_VOICE3_LANGS, speakers: 10, sampleRate: 44100, licence: 'OpenRAIL-M (model) · MIT (code)',
    files: [
      f('duration_predictor.int8.onnx', 3700147, 'c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db'),
      f('text_encoder.int8.onnx', 36416150, 'c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff'),
      f('vector_estimator.int8.onnx', 78400833, '20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd'),
      f('vocoder.int8.onnx', 25991073, 'e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152'),
      f('tts.json', 8253, null),
      f('unicode_indexer.bin', 262144, '8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30'),
      f('voice.bin', 517168, '67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8'),
    ],
  },
  {
    id: 'supertonic2-int8', family: 'neural', label: 'Neural Voice 2 INT8',
    repo: 'csukuangfj2/sherpa-onnx-supertonic-tts-int8-2026-03-06', revision: 'main',
    langs: NEURAL_VOICE2_LANGS, speakers: 10, sampleRate: 44100, licence: 'OpenRAIL-M (model) · MIT (code)',
    files: [
      f('duration_predictor.int8.onnx', 1521526, '6d556b3691165c364be91dc0bd894656b5949f5acd2750d8ec2f954010845011'),
      f('text_encoder.int8.onnx', 27431318, 'dd5f535ed629f7df86071043e15f541ce1b2ab7f1bdbce4c7892b307bca79fa3'),
      f('vector_estimator.int8.onnx', 40686657, '9cce89801068dc998719fbc91777f99f3f4d16ee36592281f8703f32e305daa2'),
      f('vocoder.int8.onnx', 25977132, 'db99c36fb871fbfb128b903662995f2e22213e875f2434f319f8d10ee0f10e90'),
      f('tts.json', 8699, null),
      f('unicode_indexer.bin', 262144, '06557ec23778a2c67130a99e28f5f550b9598fc1f04049cbb35d864549913154'),
      f('voice.bin', 517168, '12e0919ffc641ff20858026a4c655fbd9e5c414800bb1b756c9d4011e2536325'),
    ],
  },
];

export const DEFAULT_MODEL = 'supertonic3-int8';

/** The model's voice.bin keeps the speakers in sorted file order: 0–4 = F1–F5, 5–9 = M1–M5. */
export const SPEAKERS = [
  { id: 0, code: 'F1', gender: 'f', ko: '차분한 여성', en: 'Calm female' },
  { id: 1, code: 'F2', gender: 'f', ko: '밝고 경쾌한 여성', en: 'Bright, lively female' },
  { id: 2, code: 'F3', gender: 'f', ko: '아나운서형 여성', en: 'Announcer female' },
  { id: 3, code: 'F4', gender: 'f', ko: '또렷하고 자신감 있는 여성', en: 'Clear, confident female' },
  { id: 4, code: 'F5', gender: 'f', ko: '상냥한 여성', en: 'Kind female' },
  { id: 5, code: 'M1', gender: 'm', ko: '활기찬 남성', en: 'Energetic male' },
  { id: 6, code: 'M2', gender: 'm', ko: '차분한 저음 남성', en: 'Calm deep male' },
  { id: 7, code: 'M3', gender: 'm', ko: '권위 있는 남성', en: 'Authoritative male' },
  { id: 8, code: 'M4', gender: 'm', ko: '부드러운 청년 남성', en: 'Soft young male' },
  { id: 9, code: 'M5', gender: 'm', ko: '따뜻한 내레이션 남성', en: 'Warm narrator male' },
];
export const speakerLabel = (id, lang = 'en') => { const s = SPEAKERS[id]; return s ? `${lang === 'ko' ? s.ko : s.en} (${s.code})` : `Speaker ${id}`; };

/** Language names for the pickers (code → [Korean, English]). */
export const LANG_NAMES = {
  ko: ['한국어', 'Korean'], en: ['영어', 'English'], ja: ['일본어', 'Japanese'], ar: ['아랍어', 'Arabic'], bg: ['불가리아어', 'Bulgarian'], cs: ['체코어', 'Czech'],
  da: ['덴마크어', 'Danish'], de: ['독일어', 'German'], el: ['그리스어', 'Greek'], es: ['스페인어', 'Spanish'], et: ['에스토니아어', 'Estonian'], fi: ['핀란드어', 'Finnish'],
  fr: ['프랑스어', 'French'], hi: ['힌디어', 'Hindi'], hr: ['크로아티아어', 'Croatian'], hu: ['헝가리어', 'Hungarian'], id: ['인도네시아어', 'Indonesian'], it: ['이탈리아어', 'Italian'],
  lt: ['리투아니아어', 'Lithuanian'], lv: ['라트비아어', 'Latvian'], nl: ['네덜란드어', 'Dutch'], pl: ['폴란드어', 'Polish'], pt: ['포르투갈어', 'Portuguese'], ro: ['루마니아어', 'Romanian'],
  ru: ['러시아어', 'Russian'], sk: ['슬로바키아어', 'Slovak'], sl: ['슬로베니아어', 'Slovenian'], sv: ['스웨덴어', 'Swedish'], tr: ['터키어', 'Turkish'], uk: ['우크라이나어', 'Ukrainian'], vi: ['베트남어', 'Vietnamese'],
};

export const modelById = (id) => MODELS.find((m) => m.id === id) || null;
export const modelBytes = (m) => (m?.files || []).reduce((a, x) => a + (x.size || 0), 0);

/** Download URL of one model file ("{base}/{repo}/resolve/{revision}/{file}"). */
export function fileUrl(model, file, base = 'https://huggingface.co') {
  const b = String(base || 'https://huggingface.co').replace(/\/+$/, '');
  return `${b}/${model.repo}/resolve/${model.revision || 'main'}/${encodeURIComponent(file.name || file)}`;
}

/** The model for a language: the wanted one if it speaks it, else the first that does. */
export function modelForLang(lang, wanted = DEFAULT_MODEL) {
  const l = String(lang || 'en').split('-')[0].toLowerCase();
  const w = modelById(wanted);
  if (w && w.langs.includes(l)) return w;
  return MODELS.find((m) => m.langs.includes(l)) || w || MODELS[0];
}

/** "123.4 MB" */
export function fmtSize(n) { return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`; }
