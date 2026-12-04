// The emoji palette under the left panel: Unicode emoji and text symbols by category. A click types
// the character into the document; recently used ones come first in their own tab.
// Plain strings (no images, no font): the system's emoji font draws them, so the list costs nothing.

const list = (text) => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.replace(/\s+/g, ''))].map((s) => s.segment);

export const EMOJI_CATEGORIES = [
  { id: 'smileys', sample: '😀', items: list('😀😃😄😁😆😅🤣😂🙂🙃😉😊😇🥰😍🤩😘😗😚😙😋😛😜🤪😝🤑🤗🤭🤫🤔🤐🤨😐😑😶😏😒🙄😬😮‍💨🤥😌😔😪🤤😴😷🤒🤕🤢🤮🥵🥶🥴😵🤯🤠🥳😎🤓🧐😕😟🙁😮😯😲😳🥺😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👻👽🤖😺😸😹😻😼😽🙀😿😾') },
  { id: 'people', sample: '👍', items: list('👋🤚🖐️✋🖖👌🤌🤏✌️🤞🤟🤘🤙👈👉👆👇☝️👍👎✊👊🤛🤜👏🙌👐🤲🤝🙏✍️💅🤳💪🦾👀👁️👄🧠🫀👶🧒👦👧🧑👨👩🧓👴👵🙋🙆🙅🤷🤦🙇💁🧑‍💻👨‍💻👩‍💻🧑‍🏫🧑‍🎓🧑‍🔬🧑‍🍳🧑‍🔧🧑‍⚕️👮🕵️💂🥷👷🤴👸🦸🦹🧙🧚🧛🧜🧝🧞🧟🚶🏃💃🕺👯🧘👪👫👬👭💏💑') },
  { id: 'hearts', sample: '❤️', items: list('❤️🧡💛💚💙💜🤎🖤🤍💔❣️💕💞💓💗💖💘💝💟♥️💋💌💐🌹🥀🌷🌸💮🏵️🌺🌻🌼💍💎🎀🎁✨⭐🌟💫🔥💯💢💥💦💨🕊️') },
  { id: 'nature', sample: '🐶', items: list('🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮🐷🐸🐵🙈🙉🙊🐔🐧🐦🐤🦆🦅🦉🦇🐺🐗🐴🦄🐝🪲🐛🦋🐌🐞🐜🕷️🐢🐍🦎🐙🦑🦐🦀🐡🐠🐟🐬🐳🐋🦈🐊🐅🐆🦓🦍🐘🦛🦏🐪🦒🦘🐃🐄🐎🐖🐏🐑🐐🦌🐕🐈🐓🦃🦚🦜🦢🦩🐇🦝🦔🌲🌳🌴🌵🌱🌿☘️🍀🍁🍂🍃🍄🌾💐🌍🌎🌏🌙🌛⭐☀️⛅☁️🌧️⛈️🌩️❄️☃️⛄🌈☔💧🌊') },
  { id: 'food', sample: '🍎', items: list('🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬🥒🌶️🌽🥕🧄🧅🥔🍠🥐🥯🍞🥖🥨🧀🥚🍳🥞🧇🥓🥩🍗🍖🌭🍔🍟🍕🥪🌮🌯🥗🍝🍜🍲🍛🍣🍱🥟🍤🍙🍚🍘🍥🥮🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🌰🥜🍯🥛☕🍵🧃🥤🍶🍺🍻🥂🍷🥃🍸🍹🧉🍾🧊🥢🍽️🍴🥄') },
  { id: 'activities', sample: '⚽', items: list('⚽🏀🏈⚾🥎🎾🏐🏉🥏🎱🏓🏸🏒🏑🥍🏏⛳🏹🎣🥊🥋🎽🛹⛸️🥌🎿⛷️🏂🏋️🤸⛹️🤺🤾🏌️🏇🧗🚴🏊🏄🏆🥇🥈🥉🏅🎖️🎗️🎫🎟️🎪🎭🎨🎬🎤🎧🎼🎹🥁🎷🎺🎸🪕🎻🎲♟️🎯🎳🎮🕹️🧩🎉🎊🎈🎄🎃🎆🎇🧨') },
  { id: 'travel', sample: '🚗', items: list('🚗🚕🚙🚌🚎🏎️🚓🚑🚒🚐🛻🚚🚛🚜🛵🏍️🚲🛴🚨🚔🚍🚘🚖🚡🚠🚟🚃🚋🚞🚝🚄🚅🚈🚂🚆🚇🚊🚉✈️🛫🛬🛩️💺🛰️🚀🛸🚁🛶⛵🚤🛥️🛳️⛴️🚢⚓⛽🚧🚦🚥🗺️🗿🗽🗼🏰🏯🏟️🎡🎢🎠⛲⛱️🏖️🏝️🏜️🌋⛰️🏔️🗻🏕️⛺🏠🏡🏘️🏚️🏗️🏭🏢🏬🏣🏤🏥🏦🏨🏪🏫🏩💒🏛️⛪🕌🕍🛕⛩️🌅🌄🌠🎇🌆🌇🌃🌉🌁') },
  { id: 'objects', sample: '💡', items: list('⌚📱💻⌨️🖥️🖨️🖱️💽💾💿📀📷📸📹🎥📞☎️📟📠📺📻🎙️⏰⏱️⏲️🕰️⌛⏳📡🔋🔌💡🔦🕯️🧯💸💵💴💶💷🪙💰💳🧾✉️📧📨📩📤📥📦📫📪📬📭📮🗳️✏️✒️🖋️🖊️🖌️🖍️📝💼📁📂🗂️📅📆🗒️🗓️📇📈📉📊📋📌📍📎🖇️📏📐✂️🗃️🗄️🗑️🔒🔓🔏🔐🔑🗝️🔨🪓⛏️⚒️🛠️🗡️⚔️🔫🛡️🔧🔩⚙️🗜️⚖️🔗⛓️🧰🧲🧪🧫🧬🔬🔭📚📖🔖🏷️🧷🧹🧺🧻🧼🧽🛒🎁🎈') },
  { id: 'symbols', sample: '✅', items: list('✅☑️✔️❌❎➕➖➗✖️♾️‼️⁉️❓❔❕❗〰️💲⚠️🚸⛔🚫🚳🚭🚯🚱🚷📵🔞☢️☣️⬆️↗️➡️↘️⬇️↙️⬅️↖️↕️↔️↩️↪️⤴️⤵️🔃🔄🔙🔚🔛🔜🔝🛐⚛️🕉️☸️☯️✝️☦️☪️☮️🕎🔯♈♉♊♋♌♍♎♏♐♑♒♓⛎🔀🔁🔂▶️⏩⏭️⏯️◀️⏪⏮️🔼⏫🔽⏬⏸️⏹️⏺️⏏️🎦🔅🔆📶📳📴♀️♂️⚧️⚕️♻️⚜️🔱📛🔰⭕✳️✴️❇️©️®️™️#️⃣*️⃣0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟🔠🔡🔢🔣🔤🅰️🆎🅱️🆑🆒🆓ℹ️🆔Ⓜ️🆕🆖🅾️🆗🅿️🆘🆙🆚🔴🟠🟡🟢🔵🟣🟤⚫⚪🟥🟧🟨🟩🟦🟪🟫⬛⬜◼️◻️◾◽▪️▫️🔶🔷🔸🔹🔺🔻💠🔘🔳🔲') },
  { id: 'marks', sample: '★', items: list('★☆✦✧✩✪✫✬✭✮✯✰❂☀☁☂☃☄☎☏☐☑☒☓☚☛☜☝☞☟☠☢☣☤☥☦☧☨☩☪☫☬☭☮☯☸☹☺☻☼☽☾♀♁♂♠♡♢♣♤♥♦♧♨♩♪♫♬♭♮♯✁✂✃✄✆✇✈✉✌✍✎✏✐✑✒✓✔✕✖✗✘✙✚✛✜✝✞✟✠✡✢✣✤✥✿❀❁❃❄❅❆❇❈❉❊❋●○◎◉◇◆□■△▲▽▼◁◀▷▶←↑→↓↔↕⇐⇑⇒⇓⇔⇕※〃§¶†‡•…‰′″℃℉№™Ω℮∞≈≠≤≥±×÷√∑∏∫∂∆∇∈∉∩∪⊂⊃⊆⊇∧∨¬∀∃∴∵°¹²³½⅓¼¾①②③④⑤⑥⑦⑧⑨⑩㉠㉡㉢㉣㉤㉥㉦㉧ⓐⓑⓒⓓⓔ「」『』【】〈〉《》') },
  { id: 'flags', sample: '🏁', items: list('🏁🚩🎌🏴🏳️🏳️‍🌈🏴‍☠️🇰🇷🇰🇵🇺🇸🇯🇵🇨🇳🇹🇼🇭🇰🇬🇧🇫🇷🇩🇪🇮🇹🇪🇸🇵🇹🇳🇱🇧🇪🇨🇭🇦🇹🇸🇪🇳🇴🇩🇰🇫🇮🇮🇸🇮🇪🇵🇱🇨🇿🇭🇺🇷🇺🇺🇦🇹🇷🇬🇷🇮🇳🇮🇩🇻🇳🇹🇭🇵🇭🇲🇾🇸🇬🇦🇺🇳🇿🇨🇦🇲🇽🇧🇷🇦🇷🇨🇱🇨🇴🇵🇪🇿🇦🇪🇬🇳🇬🇰🇪🇸🇦🇦🇪🇮🇱🇮🇷🇺🇳🇪🇺') },
];

export const EMOJI_TABS = ['recent', ...EMOJI_CATEGORIES.map((c) => c.id)];

/** "U+1F600" (several code points joined by spaces for sequences such as flags and ZWJ emoji). */
export const codePoints = (text) => [...text].map((ch) => `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ');

const RECENT_KEY = 'mytextmaster.emojiRecent';
const RECENT_MAX = 32;

export function loadRecentEmoji(storage) {
  try {
    const value = JSON.parse(storage?.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v.length <= 16).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

/** The recent list with `emoji` in front (no duplicates), stored. */
export function pushRecentEmoji(storage, recent, emoji) {
  const next = [emoji, ...recent.filter((e) => e !== emoji)].slice(0, RECENT_MAX);
  try { storage?.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
  return next;
}
