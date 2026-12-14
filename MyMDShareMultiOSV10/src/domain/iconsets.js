// The icons and emoji a file, folder or bookmark of the left panel can wear (the icon picker), in
// categories. Program icons are sorted into categories by their names; emoji are listed by hand.
// An item's choice is { kind: 'icon' | 'emoji', value, color? } (vault config app.itemIcons).
import { ICON_NAMES, icon } from '../icons.js';

/** Program icon categories, first match wins; whatever matches none goes to "other". */
const ICON_RULES = [
  ['files', /^(file|folder|doc|note|page|template|pdf|csv|html|svg|vsdx|report|save|export|import|attach|recent|vault|archive|card(Note|Text)|copyPath|samples?$|sample$|imageNote|audioFile|videoFile|emptyTrash|trash)/i],
  ['writing', /(bold|italic|underline|strike|text|font|heading|list|bulleted|numbered|quote|code|math|highlight|footnote|callout|tableInsert|hr$|embed|wikilink|link|tag|mention|spell|lineNumbers|readable|fold|unfold|insert|edit|pencil|format|clearFormat|comment|checklist|tasks?$)/i],
  ['data', /(chart|graph|data|database|db|sort|filter|percent|table|column|query|search|report|layer|group|merge|extract)/i],
  ['media', /(image|picture|audio|video|play|pause|stop|record|step(Back|Forward)|slides|presentation|camera|tutorial|transparent|whiteBg|quality)/i],
  ['arrows', /(arrow|chevron|caret|nav(Back|Forward)|move|route|flip|rotate|reverse|distribute|bring|send|align|valign|redo|undo|refresh|random|unique|swap)/i],
  ['shapes', /(shape|rect|ellipse|line|polyline|connector|point|dot|grid|guide|ruler|snap|container|stencil|^st[A-Z]|^tpl[A-Z]|myShapes|titleBlock|minimap|fitPage|fitWidth|zoom|glue|rounding|shadow|opacity|fill|pattern|weight)/i],
  ['diagrams', /(^anim[A-Z]|^mm[A-Z]|bpmn|xmi|org|uml|diagram|flow|swimlane|timeline|network|floor|circuit|blueprint|sequence|states|activity|erd|gantt|gitgraph|dataflow)/i],
  ['code', /(^lang[A-Z]|terminal|bug|problems|plug|key|server|launcher|hotkeys|keyboard|code|gear|tools|puzzle)/i],
  ['app', /(panel|status|window|win[A-Z]|tab|split|pin|workspace|fullscreen|menu|palette|switcher|theme|sun|moon|globe|language|home|exit|close|minus|plus|check|info|question|warning|error|clear|hide|eye|lock|bookmark|star|flag|bulb|sparkles|dice|clock|calendar|daily|hourglass|time|date|user|money|speed|drop|share|website|history|recovery|backlinks|outgoing|outline|properties|orphan|unresolved|duplicate|copy|cut|paste|select|replace|goTo|deselect)/i],
];

export const ICON_CATEGORY_IDS = [...ICON_RULES.map(([id]) => id), 'other'];

/** { category: [icon names] } of every program icon. */
export function iconCategories(names = ICON_NAMES) {
  const out = Object.fromEntries(ICON_CATEGORY_IDS.map((id) => [id, []]));
  for (const name of names) {
    if (/^recentDir\d+$/.test(name)) continue;
    const rule = ICON_RULES.find(([, re]) => re.test(name));
    out[rule ? rule[0] : 'other'].push(name);
  }
  return out;
}

const list = (text) => [...new Set([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.replace(/\s+/g, ''))].map((s) => s.segment))];

/** Emoji by category; the first one is the category's own glyph. */
export const EMOJI = {
  smileys: list(`😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😏😒🙄😬🤥😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁☹️😮😯😲😳🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾🙈🙉🙊💋💌💘💝💖💗💓💞💕💟❣️💔❤️🧡💛💚💙💜🤎🖤🤍🩷🩵🩶💯💢💥💫💦💨🕳️💬👁️‍🗨️🗨️🗯️💭💤`),
  people: list(`👋🤚🖐️✋🖖🫱🫲🫳🫴👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆🖕👇☝️🫵👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍️💅🤳💪🦾🦿🦵🦶👂🦻👃🧠🫀🫁🦷🦴👀👁️👅👄👶🧒👦👧🧑👱👨🧔👩🧓👴👵🙍🙎🙅🙆💁🙋🧏🙇🤦🤷🧑‍⚕️🧑‍🎓🧑‍🏫🧑‍⚖️🧑‍🌾🧑‍🍳🧑‍🔧🧑‍🏭🧑‍💼🧑‍🔬🧑‍💻🧑‍🎤🧑‍🎨🧑‍✈️🧑‍🚀🧑‍🚒👮🕵️💂🥷👷🤴👸👳👲🧕🤵👰🤰🫄🤱👼🎅🤶🦸🦹🧙🧚🧛🧜🧝🧞🧟🧌💆💇🚶🧍🧎🏃💃🕺👯🧖🧗🤺🏇⛷️🏂🏌️🏄🚣🏊⛹️🏋️🚴🚵🤸🤼🤽🤾🤹🧘🛀🛌👭👫👬💏💑👪🗣️👤👥🫂👣`),
  animals: list(`🐶🐱🐭🐹🐰🦊🐻🐼🐻‍❄️🐨🐯🦁🐮🐷🐽🐸🐵🐔🐧🐦🐤🐣🐥🦆🦅🦉🦇🐺🐗🐴🦄🐝🪱🐛🦋🐌🐞🐜🪰🪲🪳🦟🦗🕷️🕸️🦂🐢🐍🦎🦖🦕🐙🦑🦐🦞🦀🪼🐡🐠🐟🐬🐳🐋🦈🦭🐊🐅🐆🦓🦍🦧🦣🐘🦛🦏🐪🐫🦒🦘🦬🐃🐂🐄🐎🐖🐏🐑🦙🐐🦌🐕🐩🦮🐕‍🦺🐈🐈‍⬛🪶🐓🦃🦤🦚🦜🦢🦩🕊️🐇🦝🦨🦡🦫🦦🦥🐁🐀🐿️🦔🐾🐉🐲🌵🎄🌲🌳🌴🪵🌱🌿☘️🍀🎍🪴🎋🍃🍂🍁🪺🪹🍄🐚🪸🪨🌾💐🌷🌹🥀🪷🌺🌸🌼🌻🌞🌝🌛🌜🌚🌕🌖🌗🌘🌑🌒🌓🌔🌙🌎🌍🌏🪐💫⭐🌟✨⚡☄️💥🔥🌪️🌈☀️🌤️⛅🌥️☁️🌦️🌧️⛈️🌩️🌨️❄️☃️⛄🌬️💨💧💦🫧☔☂️🌊🌫️`),
  food: list(`🍏🍎🍐🍊🍋🍌🍉🍇🍓🫐🍈🍒🍑🥭🍍🥥🥝🍅🍆🥑🥦🥬🥒🌶️🫑🌽🥕🫒🧄🧅🥔🍠🫘🥐🥯🍞🥖🥨🧀🥚🍳🧈🥞🧇🥓🥩🍗🍖🦴🌭🍔🍟🍕🫓🥪🥙🧆🌮🌯🫔🥗🥘🫕🥫🍝🍜🍲🍛🍣🍱🥟🦪🍤🍙🍚🍘🍥🥠🥮🍢🍡🍧🍨🍦🥧🧁🍰🎂🍮🍭🍬🍫🍿🍩🍪🌰🥜🍯🥛🍼🫖☕🍵🧃🥤🧋🍶🍺🍻🥂🍷🥃🍸🍹🧉🍾🧊🥄🍴🍽️🥣🥡🥢🧂`),
  travel: list(`🚗🚕🚙🚌🚎🏎️🚓🚑🚒🚐🛻🚚🚛🚜🦯🦽🦼🛴🚲🛵🏍️🛺🚨🚔🚍🚘🚖🛞🚡🚠🚟🚃🚋🚞🚝🚄🚅🚈🚂🚆🚇🚊🚉✈️🛫🛬🛩️💺🛰️🚀🛸🚁🛶⛵🚤🛥️🛳️⛴️🚢⚓🛟🪝⛽🚧🚦🚥🚏🗺️🗿🗽🗼🏰🏯🏟️🎡🎢🛝🎠⛲⛱️🏖️🏝️🏜️🌋⛰️🏔️🗻🏕️⛺🛖🏠🏡🏘️🏚️🏗️🏭🏢🏬🏣🏤🏥🏦🏨🏪🏫🏩💒🏛️⛪🕌🕍🛕🕋⛩️🛤️🛣️🗾🎑🏞️🌅🌄🌠🎇🎆🌇🌆🏙️🌃🌌🌉🌁🧳🌐🧭🏁🚩🎌`),
  activities: list(`⚽🏀🏈⚾🥎🎾🏐🏉🥏🎱🪀🏓🏸🏒🏑🥍🏏🪃🥅⛳🪁🏹🎣🤿🥊🥋🎽🛹🛼🛷⛸️🥌🎿🏆🥇🥈🥉🏅🎖️🏵️🎗️🎫🎟️🎪🤹🎭🩰🎨🎬🎤🎧🎼🎹🥁🪘🎷🎺🪗🎸🪕🎻🪈🎲♟️🎯🎳🎮🕹️🎰🧩🎉🎊🎈🎁🎀🪅🪆🎏🎐🧧🎃🎄🎆🎇🧨✨🎋🎍🎎🎑🔮🪄🧿🪬🎴🀄🃏`),
  objects: list(`⌚📱📲💻⌨️🖥️🖨️🖱️🖲️🕹️🗜️💽💾💿📀📼📷📸📹🎥📽️🎞️📞☎️📟📠📺📻🎙️🎚️🎛️🧭⏱️⏲️⏰🕰️⌛⏳📡🔋🪫🔌💡🔦🕯️🪔🧯🛢️💸💵💴💶💷🪙💰💳🪪💎⚖️🪜🧰🪛🔧🔨⚒️🛠️⛏️🪚🔩⚙️🪤🧱⛓️🧲🔫💣🧨🪓🔪🗡️⚔️🛡️🚬⚰️🪦⚱️🏺🔭🔬🕳️🩹🩺🩻🩼💊💉🩸🧬🦠🧫🧪🌡️🧹🪠🧺🧻🚽🚰🚿🛁🛀🧼🪥🪒🧽🪣🧴🛎️🔑🗝️🚪🪑🛋️🛏️🛌🧸🪆🖼️🪞🪟🛍️🛒🎁🎈🎏🎀🪄🪅🎊🎉🪩✉️📩📨📧💌📥📤📦🏷️🪧📪📫📬📭📮📯📜📃📄📑🧾📊📈📉🗒️🗓️📆📅🗑️📇🗃️🗳️🗄️📋📁📂🗂️🗞️📰📓📔📒📕📗📘📙📚📖🔖🧷🔗📎🖇️📐📏🧮📌📍✂️🖊️🖋️✒️🖌️🖍️📝✏️🔍🔎🔏🔐🔒🔓👓🕶️🥽🥼🦺👔👕👖🧣🧤🧥🧦👗👘🥻👙👚👛👜👝🎒🩴👞👟🥾🥿👠👡🩰👢👑👒🎩🎓🧢🪖⛑️📿💄💍`),
  symbols: list(`❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💟☮️✝️☪️🕉️☸️✡️🔯🕎☯️☦️🛐⛎♈♉♊♋♌♍♎♏♐♑♒♓🆔⚛️🉑☢️☣️📴📳🈶🈚🈸🈺🈷️✴️🆚💮🉐㊙️㊗️🈴🈵🈹🈲🅰️🅱️🆎🆑🅾️🆘❌⭕🛑⛔📛🚫💯💢♨️🚷🚯🚳🚱🔞📵🚭❗❕❓❔‼️⁉️🔅🔆〽️⚠️🚸🔱⚜️🔰♻️✅🈯💹❇️✳️❎🌐💠Ⓜ️🌀💤🏧🚾♿🅿️🛗🈳🈂️🛂🛃🛄🛅🚹🚺🚼⚧️🚻🚮🎦📶🈁🔣ℹ️🔤🔡🔠🆖🆗🆙🆒🆕🆓0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟🔢#️⃣*️⃣⏏️▶️⏸️⏯️⏹️⏺️⏭️⏮️⏩⏪⏫⏬◀️🔼🔽➡️⬅️⬆️⬇️↗️↘️↙️↖️↕️↔️↪️↩️⤴️⤵️🔀🔁🔂🔄🔃🎵🎶➕➖➗✖️🟰♾️💲💱™️©️®️〰️➰➿🔚🔙🔛🔝🔜✔️☑️🔘🔴🟠🟡🟢🔵🟣⚫⚪🟤🔺🔻🔸🔹🔶🔷🔳🔲▪️▫️◾◽◼️◻️🟥🟧🟨🟩🟦🟪⬛⬜🟫🔈🔇🔉🔊🔔🔕📣📢💬💭🗯️♠️♣️♥️♦️🃏🎴🀄🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛`),
  flags: list(`🏁🚩🎌🏴🏳️🏳️‍🌈🏳️‍⚧️🏴‍☠️🇰🇷🇰🇵🇯🇵🇨🇳🇹🇼🇭🇰🇲🇴🇲🇳🇻🇳🇹🇭🇱🇦🇰🇭🇲🇲🇲🇾🇸🇬🇮🇩🇵🇭🇧🇳🇮🇳🇵🇰🇧🇩🇱🇰🇳🇵🇧🇹🇲🇻🇦🇫🇮🇷🇮🇶🇸🇾🇱🇧🇮🇱🇵🇸🇯🇴🇸🇦🇾🇪🇴🇲🇦🇪🇶🇦🇧🇭🇰🇼🇹🇷🇬🇪🇦🇲🇦🇿🇰🇿🇺🇿🇹🇲🇰🇬🇹🇯🇺🇸🇨🇦🇲🇽🇬🇹🇨🇺🇯🇲🇭🇹🇩🇴🇵🇷🇨🇷🇵🇦🇨🇴🇻🇪🇪🇨🇵🇪🇧🇷🇧🇴🇵🇾🇺🇾🇦🇷🇨🇱🇬🇧🇮🇪🇫🇷🇪🇸🇵🇹🇮🇹🇩🇪🇦🇹🇨🇭🇧🇪🇳🇱🇱🇺🇩🇰🇳🇴🇸🇪🇫🇮🇮🇸🇪🇪🇱🇻🇱🇹🇵🇱🇨🇿🇸🇰🇭🇺🇸🇮🇭🇷🇧🇦🇷🇸🇲🇪🇦🇱🇲🇰🇬🇷🇧🇬🇷🇴🇲🇩🇺🇦🇧🇾🇷🇺🇨🇾🇲🇹🇪🇬🇱🇾🇹🇳🇩🇿🇲🇦🇸🇩🇪🇹🇰🇪🇹🇿🇺🇬🇷🇼🇳🇬🇬🇭🇨🇮🇸🇳🇨🇲🇦🇴🇿🇲🇿🇼🇲🇿🇲🇬🇿🇦🇳🇦🇧🇼🇦🇺🇳🇿🇫🇯🇵🇬🇼🇸🇹🇴🇪🇺🇺🇳`),
};

export const EMOJI_CATEGORY_IDS = Object.keys(EMOJI);

/** Colours an icon may take (an emoji keeps its own). '' is the theme's own colour. */
export const ICON_COLORS = ['', '#e5484d', '#f76b15', '#ffb224', '#30a46c', '#12a594', '#0090ff', '#3e63dd', '#8e4ec6', '#d6409f', '#8d8d8d', '#6e56cf'];

/** A program icon in a chosen colour (instead of its own tone); '' keeps the tone. */
export function tintedIcon(name, color = '', className = 'icon') {
  const svg = icon(name, className);
  return color && ICON_COLORS.includes(color) ? svg.replace(/data-tone="[^"]*"/, 'data-tone="custom"').replace('<svg ', `<svg style="color:${color}" `) : svg;
}

/** A choice as stored, cleaned (null when it is not one). */
export function cleanItemIcon(choice, hasIcon = () => true) {
  if (!choice || typeof choice !== 'object') return null;
  const color = ICON_COLORS.includes(choice.color) ? choice.color : '';
  if (choice.kind === 'icon' && typeof choice.value === 'string' && hasIcon(choice.value)) return { kind: 'icon', value: choice.value, ...(color ? { color } : {}) };
  if (choice.kind === 'emoji' && typeof choice.value === 'string' && choice.value.length > 0 && choice.value.length <= 16 && !/[<>&"']/.test(choice.value)) return { kind: 'emoji', value: choice.value };
  return null;
}

/** The item icons after files moved: [from, to] pairs, folders carrying what is inside them. */
export function moveItemIcons(map, moved) {
  const out = { ...map };
  for (const [from, to] of moved) {
    for (const key of Object.keys(map)) {
      if (key === from) { out[to] = map[key]; delete out[key]; }
      else if (key.startsWith(`${from}/`)) { out[`${to}${key.slice(from.length)}`] = map[key]; delete out[key]; }
    }
  }
  return out;
}
