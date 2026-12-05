// The symbol palette in the left panel (above the emoji palette): text symbols by category — math,
// arrows, units, Greek and accented letters, circled numbers, Hangul jamo, shapes, box drawing …
// A click types the character; recently used ones come first in their own tab (kept apart from emoji).
// Plain strings drawn by the system's text fonts (panels.css asks for the text, not emoji, form).

const list = (text) => [...text.replace(/\s+/g, '')];
/** Every character from `from` to `to` (code points), for runs such as ①…⑳ or Α…Ω. */
const range = (from, to, skip = []) => {
  const out = [];
  for (let c = from.codePointAt(0); c <= to.codePointAt(0); c++) if (!skip.includes(c)) out.push(String.fromCodePoint(c));
  return out;
};

export const SYMBOL_CATEGORIES = [
  { id: 'punct', sample: '※', items: list('…‥·•‧※¶§†‡‰‱′″‴〃‐‑‒–—―¡¿⁂⁎⁑⁕‖‗¦¨ˇ˘˙˚˝¸˛ˆ˜‘’‚‛“”„‟‹›«»、。〜〽') },
  { id: 'brackets', sample: '「', items: list('()[]{}⟨⟩〈〉《》「」『』【】〔〕〖〗〘〙〚〛（）［］｛｝｟｠⦅⦆⌈⌉⌊⌋⟦⟧⟪⟫❨❩❪❫❬❭❮❯❰❱❲❳❴❵') },
  { id: 'math', sample: '∑', items: list('+−±∓×÷=≠≈≒≓≡≢≅≃∼≤≥≦≧≪≫<>∞∝∑∏∐∫∬∭∮∯∰∂∇√∛∜∆∈∉∋∌⊂⊃⊆⊇⊄⊅⊊⊋∪∩∧∨¬⊕⊖⊗⊘⊙⊥∥∦∠∡∢∟⊿⌒∴∵∶∷∀∃∄∅ℵℶ℘ℜℑℕℤℚℝℂ∘∙⋅⋯⋮⋰⋱⁄∕') },
  { id: 'scripts', sample: '½', items: [...list('½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒↉'), ...list('⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱ'), ...range('₀', '₎'), ...list('ₐₑₒₓₔₕₖₗₘₙₚₛₜ')] },
  { id: 'arrows', sample: '→', items: [...range('←', '↻'), ...range('⇄', '⇙'), ...list('⇚⇛⇜⇝⇠⇡⇢⇣⇤⇥⇦⇧⇨⇩⇪⟵⟶⟷⟸⟹⟺⟻⟼➔➘➙➚➛➜➝➞➟➠➢➣➤➥➦➧➨⤴⤵⤶⤷')] },
  { id: 'currency', sample: '₩', items: list('$¢£¤¥₩€₹₽₺₴₦₱₫₪฿₿₡₲₵₸₮₭₼₾₠₣₤₧₨ƒ') },
  { id: 'units', sample: '℃', items: list('°℃℉Å№℡™℠©®℗ℓ℮µΩ℧㎎㎏㎍㎜㎝㎞㎟㎠㎡㎢㎣㎤㎥㎦㎕㎖㎗㎘㏄㎈㎉㏈㎧㎨㎰㎱㎲㎳㎴㎵㎶㎷㎸㎹㎺㎻㎼㎽㎾㎿㎀㎁㎂㎃㎄㎐㎑㎒㎓㎔㏊㏏㏎㏐㏓㏃㏉㏜㏆㎭㎮㎯㏛㎩㎪㎫㎬㏝㏞㏟㎙㎚㎛㏀㏁') },
  { id: 'greek', sample: 'Ω', items: [...range('Α', 'Ω', [0x3a2]), ...range('α', 'ω'), ...list('ϑϕϖϰϱϵϐϒϜϝ')] },
  { id: 'latin', sample: 'É', items: [...range('À', 'ÿ', [0xd7, 0xf7]), ...list('ĀāĂăĄąĆćČčĎďĐđĒēĘęĚěĞğĢģĪīĮįİıĶķĹĺĻļĽľŁłŃńŅņŇňŌōŐőŒœŔŕŘřŚśŞşŠšŢţŤťŪūŮůŰűŲųŸŹźŻżŽžƏəȘșȚț')] },
  { id: 'numbers', sample: '①', items: [...range('①', '⑳'), ...range('㉑', '㉟'), ...range('⑴', '⒇'), ...range('⒈', '⒛'), ...range('❶', '❿'), ...range('Ⅰ', 'Ⅻ'), ...range('ⅰ', 'ⅻ'), ...range('ⓐ', 'ⓩ'), ...range('Ⓐ', 'Ⓩ'), ...range('⒜', '⒵')] },
  { id: 'korean', sample: '㉠', items: [...range('ㄱ', 'ㅎ'), ...range('ㅏ', 'ㅣ'), ...range('㉠', '㉭'), ...range('㉮', '㉻'), ...range('㈀', '㈍'), ...range('㈎', '㈛'), ...list('㈜㉾㉿㈝㈞㏂㏘〒〓々〆〇')] },
  { id: 'shapes', sample: '■', items: [...range('■', '◯'), ...list('★☆✦✧✩✪✫✬✭✮✯✰✱✲✳✴✵✶✷✸✹✺✻✼✽✾✿❀❁❂❃❄❅❆❇❈❉❊❋♠♡♢♣♤♥♦♧⬛⬜⬟⬠⬡⬢⬣⬤⬥⬦⬧⬨⬩⬪⬫⬬⬭⬮⬯')] },
  { id: 'box', sample: '┼', items: [...range('─', '╿'), ...range('▀', '▟')] },
  { id: 'tech', sample: '⌘', items: list('⌘⌥⇧⌃⎋⏎↵⌫⌦⇥⇤⇪⏏⌂⌀⌐⌖⌗⌬⌸⎇⎈⎌⏚⏻⏼⏽⭘✓✔✗✘☐☑☒⚙⚠⚡⚑⚐✉✎✏✐✂✄☎☏⌨⎙⎚') },
  { id: 'music', sample: '♪', items: [...list('♩♪♫♬♭♮♯𝄞𝄢𝄪𝄫'), ...range('♈', '♓'), ...list('☉☽☾☿♀♁♂♃♄♅♆♇☀☁☂☃☄☼'), ...range('♔', '♟'), ...range('⚀', '⚅'), ...list('☯☮☸✝✞✟✠✡☦☧☨☩☪☬☭⚕⚖⚗⚛⚜')] },
];

export const SYMBOL_TABS = ['recent', ...SYMBOL_CATEGORIES.map((c) => c.id)];

const RECENT_KEY = 'mytextmaster.symbolRecent';
const RECENT_MAX = 40;

export function loadRecentSymbols(storage) {
  try {
    const value = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.length <= 4).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** The recent list with `symbol` in front (no duplicates), stored. */
export function pushRecentSymbol(storage, recent, symbol) {
  const next = [symbol, ...recent.filter((e) => e !== symbol)].slice(0, RECENT_MAX);
  try { storage?.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}

export function clearRecentSymbols(storage) {
  try { storage?.removeItem(RECENT_KEY); } catch { /* private mode */ }
}
