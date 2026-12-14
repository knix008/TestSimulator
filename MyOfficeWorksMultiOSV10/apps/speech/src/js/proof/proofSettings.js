// Proofing settings (settings key 'proof') and the session state of the spelling checker.
import { settings } from '../core/settings.js';

export const PROOF_DEFAULTS = {
  checkAsYouType: true,     // red squiggles while editing (Settings › Proofing)
  hideErrors: false,        // keep checking, but do not draw squiggles
  ignoreUpper: true,        // skip WORDS IN CAPITALS
  ignoreDigits: true,       // skip words with numbers
  checkNotes: true,         // the Spelling pane also checks speaker notes
  docLang: 'en-US',         // proofing language for text without a language of its own (Latin script)
  customWords: [],          // custom dictionary (Add to Dictionary)
  grammarCheck: true,       // grammar & style checking on / off (View › Check Grammar, Settings › Proofing)
  grammarAsYouType: true,   // blue squiggles for the offline grammar rules while editing
  grammarRules: {},         // { ruleId: bool } — missing = the rule's default (grammar.js GRAMMAR_RULES)
  grammarAi: true,          // allow the AI grammar & style check (Spelling pane, Settings › AI provider)
  grammarAiAuto: false,     // run the AI grammar check of the slide automatically after editing
  koreanAi: true,           // allow the AI Korean spelling & spacing check
  designSuggestAuto: true,       // open design suggestions when a picture is inserted
  dictationEngine: 'browser',   // 'browser' (Web Speech API) | 'whisper' (OpenAI-compatible /audio/transcriptions)
  dictationLang: '',        // '' = the UI language
  whisperUrl: '',           // '' = the OpenAI-compatible URL of Settings › AI
  whisperKey: '',           // '' = the key of Settings › AI
  whisperModel: 'whisper-1',
  readVoice: '',            // speechSynthesis voice name ('' = default for the language)
  readRate: 1,
  readLang: '',
};

export function proofSettings() {
  return { ...PROOF_DEFAULTS, ...(settings.get('proof') || {}) };
}
export function setProof(patch) {
  settings.set('proof', { ...proofSettings(), ...patch });
}

/** Session (per open document): Ignore All words and Ignore Once occurrences. */
export const session = {
  ignored: new Set(),
  ignoredOnce: new Set(),
  aiIssues: [],
  ignoredGrammar: new Set(),  // 'rule|text' Ignore All of grammar findings              // [{ slideId, elId, cell, para, start, end, word, suggestion, reason, kind: 'grammar'|'spelling' }]
  reset() { this.ignored.clear(); this.ignoredOnce.clear(); this.ignoredGrammar.clear(); this.aiIssues = []; },
};

/** Language tag for dictation / read aloud: the setting, else the UI language. */
export function speechLang(kind = 'dictation') {
  const p = proofSettings();
  const v = kind === 'read' ? p.readLang : p.dictationLang;
  if (v) return v;
  return (typeof document !== 'undefined' && document.documentElement.lang === 'en') ? 'en-US' : 'ko-KR';
}
