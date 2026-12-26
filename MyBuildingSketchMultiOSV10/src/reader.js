// The row at the top of the guide, the tutorial and the print window: size of the text, language, print.
import { L, lang } from './i18n.js';
import { button } from './ui.js';
import { icon } from './icons.js';
import { flagOf } from './flags.js';

export const SIZE = [60, 200];
const KEY = 'mybuildingsketch.reader';
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) ?? '{}') ?? {}; } catch { return {}; } };
export const settings = read('mybuildingsketch.settings');
const own = settings.language ?? (navigator.language.startsWith('ko') ? 'ko' : 'en');

/** What was chosen last in these windows. A language chosen here lasts until the program changes its own. */
export const reader = { size: 100, ...read(KEY) };
if (reader.of !== own || !reader.language) Object.assign(reader, { language: own, of: own });
export function keepReader(patch) { Object.assign(reader, patch); localStorage.setItem(KEY, JSON.stringify(reader)); }

/** `middle` stands between the choices and the button that prints. */
export const topBar = (size, middle = '') => `<label class="field size">${icon('font')}<span>${L('글자 크기', 'Text size')}</span><input type="number" data-k="size" data-unit="%" min="${SIZE[0]}" max="${SIZE[1]}" step="10" value="${size}"></label>
<i class="line"></i><span class="segment" role="group" aria-label="${L('언어', 'Language')}">${[['ko', '한국어'], ['en', 'English']].map(([id, name]) => `<button type="button" class="btn ${lang() === id ? 'on' : ''}" data-language="${id}" aria-pressed="${lang() === id}" title="${name}">${flagOf(id)}<span>${name}</span></button>`).join('')}</span>
<span class="grow"></span>${middle}${button('print', 'print', L('인쇄', 'Print'), { cls: 'primary', tip: `${L('인쇄', 'Print')} (Ctrl+P)` })}`;
