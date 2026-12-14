// Settings › Proofing: spelling options, the custom dictionary, dictation (browser / Whisper),
// read aloud and design suggestions.
import { settings } from '../core/settings.js';
import { t, getLang } from '../core/i18n.js';
import { h, check, select, ibtn } from '../editor/controls.js';
import { toast } from '../editor/dialogs.js';
import { proofSettings, setProof } from './proofSettings.js';
import { langPicker } from './proofUi.js';
import { addToDictionary, removeFromDictionary, hasDictionary } from './spell.js';
import { GRAMMAR_RULES } from './grammar.js';

/** srow(label, hint, ...controls) and frow(label, ...controls) come from the settings dialog. */
export function proofSettingsRows({ srow, frow, redraw }) {
  const p = proofSettings();
  const field = (v, on, type = 'text', ph = '') => { const i = h('input', { type, value: v ?? '', placeholder: ph }); i.addEventListener('change', () => on(i.value.trim())); i.addEventListener('keydown', (e) => e.stopPropagation()); return i; };
  // custom dictionary
  const list = h('div', { class: 'proof-dict-list' });
  const fill = () => {
    list.innerHTML = '';
    const words = proofSettings().customWords;
    if (!words.length) list.appendChild(h('div', { class: 'dlg-hint', text: t('proof.dictEmpty') }));
    for (const w of words) {
      const row = h('div', { class: 'proof-dict-row' }, h('span', { text: w }), ibtn('trash', t('btn.delete'), () => { removeFromDictionary(w); fill(); }));
      list.appendChild(row);
    }
  };
  fill();
  const add = h('input', { type: 'text', placeholder: t('proof.dictAddPh') });
  const doAdd = () => { const w = add.value.trim(); if (!w) return; addToDictionary(w); add.value = ''; fill(); toast(t('proof.added', { w })); };
  add.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') doAdd(); });
  const docLang = langPicker(p.docLang, (v) => setProof({ docLang: v }));
  const dictLang = langPicker(p.dictationLang || (getLang() === 'ko' ? 'ko-KR' : 'en-US'), (v) => setProof({ dictationLang: v }));
  const whisper = p.dictationEngine === 'whisper';
  return [
    h('div', { class: 'gallery-head', text: t('proof.sec.spelling') }),
    srow(t('proof.set.asYouType'), t('proof.set.asYouTypeHint'), check('', p.checkAsYouType && settings.get('spell') !== false, (v) => { setProof({ checkAsYouType: v }); settings.set('spell', v); })),
    srow(t('proof.set.hide'), '', check('', p.hideErrors, (v) => setProof({ hideErrors: v }))),
    srow(t('proof.set.upper'), '', check('', p.ignoreUpper, (v) => setProof({ ignoreUpper: v }))),
    srow(t('proof.set.digits'), '', check('', p.ignoreDigits, (v) => setProof({ ignoreDigits: v }))),
    srow(t('proof.set.notes'), '', check('', p.checkNotes, (v) => setProof({ checkNotes: v }))),
    srow(t('proof.set.docLang'), hasDictionary(p.docLang) ? t('proof.dictYes') : t('proof.dictNo'), docLang),
    h('div', { class: 'gallery-head', text: t('proof.sec.grammar') }),
    srow(t('proof.set.grammar'), t('proof.set.grammarHint'), check('', p.grammarCheck, (v) => { setProof({ grammarCheck: v }); redraw?.('proofing'); })),
    ...(p.grammarCheck ? [
      srow(t('proof.set.grammarAsYouType'), '', check('', p.grammarAsYouType, (v) => setProof({ grammarAsYouType: v }))),
      ...['grammar', 'punctuation', 'style'].map((g) => srow(t(`gram.group.${g}`), '', h('div', { class: 'proof-rule-grid' }, ...GRAMMAR_RULES.filter((r) => r.group === g).map((r) => check(t(`gram.${r.id}`), (p.grammarRules || {})[r.id] ?? r.on, (v) => setProof({ grammarRules: { ...(proofSettings().grammarRules || {}), [r.id]: v } })))))),
      srow(t('proof.set.grammarAi'), t('proof.set.grammarAiHint'), check('', p.grammarAi, (v) => setProof({ grammarAi: v }))),
      srow(t('proof.set.grammarAiAuto'), t('proof.set.grammarAiAutoHint'), check('', p.grammarAiAuto, (v) => setProof({ grammarAiAuto: v }))),
    ] : []),
    srow(t('proof.set.koreanAi'), '', check('', p.koreanAi, (v) => setProof({ koreanAi: v }))),
    h('div', { class: 'gallery-head', text: t('proof.customDict') }),
    h('div', { class: 'proof-dict-add' }, add, ibtn('plus', t('btn.add'), doAdd)),
    list,
    h('div', { class: 'gallery-head', text: t('cmd.dictate') }),
    srow(t('proof.set.engine'), t('proof.set.engineHint'), select([{ value: 'browser', label: t('proof.set.engineBrowser') }, { value: 'whisper', label: t('proof.set.engineWhisper') }], p.dictationEngine, (v) => { setProof({ dictationEngine: v }); redraw?.('proofing'); })),
    srow(t('speech.dictLang'), '', dictLang),
    ...(whisper ? [
      frow(t('proof.set.whisperUrl'), field(p.whisperUrl, (v) => setProof({ whisperUrl: v }), 'text', settings.get('ai')?.openaiUrl || 'https://api.openai.com/v1')),
      frow(t('set.aiKey'), field(p.whisperKey, (v) => setProof({ whisperKey: v }), 'password', t('proof.set.keyPh'))),
      frow(t('set.aiModel'), field(p.whisperModel, (v) => setProof({ whisperModel: v || 'whisper-1' }))),
      h('div', { class: 'dlg-hint', text: t('proof.set.whisperHint') }),
    ] : []),
    h('div', { class: 'gallery-head', text: t('cmd.designSuggest') }),
    srow(t('designSuggest.auto'), '', check('', p.designSuggestAuto, (v) => setProof({ designSuggestAuto: v }))),
  ];
}
