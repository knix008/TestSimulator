// The insert palette (left panel › Insert): ready-made things to put into a note with one click, in groups
// that fold and unfold. Groups: Markdown input tools, callouts, diagrams and charts, emoji (nine kinds of 100
// each), symbols (character tables), pictures (stamps, badges, shapes and line icons written as SVG files
// into the vault) and the user's own items (settings.paletteCustom).
//
// An item is { id, label, glyph?, char?, text?, image? }:
//   char  — one character (emoji, symbol) inserted as it is, shown as the tile itself
//   text  — a Markdown snippet; "‸" marks where the cursor goes
//   image — { name, svg } written into the attachment folder, then linked
import { ICON_NAMES, icon } from '../icons.js';

/** Splits a string into user-visible characters (emoji with modifiers stay whole), unique, in order. */
export function graphemes(text) {
  const seg = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
  const parts = seg ? [...seg.segment(text)].map((s) => s.segment) : [...text];
  return [...new Set(parts.filter((c) => c.trim()))];
}
const take = (list, n = 100) => [...new Set(list)].slice(0, n);
/** Tools and callouts write the cursor as their first "|" (tables, which start with "|", have none); diagrams as their last. */
const CURSOR = '‸';
const markFirst = (text) => (text.startsWith('|') ? text : text.replace('|', CURSOR));
const markLast = (text) => text.replace(/\|$/, CURSOR);
const range = (from, to, skip = () => false) => { const out = []; for (let c = from; c <= to; c++) if (!skip(c)) out.push(String.fromCodePoint(c)); return out; };

// ───────────────────────── Markdown input tools
const TOOLS = [
  ['h1', 'heading1', '# |'], ['h2', 'heading2', '## |'], ['h3', 'heading3', '### |'], ['h4', 'heading4', '#### |'], ['h5', 'heading5', '##### |'], ['h6', 'heading6', '###### |'],
  ['bold', 'bold', '**|**'], ['italic', 'italic', '*|*'], ['strike', 'strike', '~~|~~'], ['highlight', 'highlighter', '==|=='], ['inlineCode', 'inlineCode', '`|`'], ['comment', 'comment', '%%|%%'],
  ['sup', 'fontUp', '<sup>|</sup>'], ['sub', 'fontDown', '<sub>|</sub>'], ['kbd', 'keyboard', '<kbd>|</kbd>'], ['underline', 'underline', '<u>|</u>'],
  ['bullet', 'bulletList', '- |\n- \n- '], ['numbered', 'orderedList', '1. |\n2. \n3. '], ['task', 'taskList', '- [ ] |\n- [ ] \n- [x] '], ['nested', 'listBullet', '- |\n  - \n    - '],
  ['quote', 'quote', '> |'], ['rule', 'horizontalRule', '\n---\n|'], ['codeBlock', 'codeBlock', '```|\n\n```'], ['codeJs', 'codeBlock', '```js\n|\n```'], ['codePy', 'codeBlock', '```python\n|\n```'],
  ['table2', 'insertTable', '| | |\n| --- | --- |\n| | |'], ['table3', 'insertTable', '| 항목 | 내용 | 비고 |\n| --- | --- | --- |\n| | | |\n| | | |'], ['tableAlign', 'table', '| 왼쪽 | 가운데 | 오른쪽 |\n| :--- | :---: | ---: |\n| | | |'],
  ['link', 'insertLink', '[|](https://)'], ['wikiLink', 'hyperlink', '[[|]]'], ['wikiAlias', 'hyperlink', '[[|노트|보일 글]]'], ['headingLink', 'hyperlink', '[[|노트#제목]]'], ['embed', 'embed', '![[|]]'],
  ['image', 'insertImage', '![|](image.png)'], ['imageSized', 'insertImage', '![[|image.png|300]]'], ['footnote', 'footnote', '[^1]|\n\n[^1]: '], ['inlineFootnote', 'footnote', '^[|]'],
  ['mathInline', 'math', '$|$'], ['mathBlock', 'math', '$$\n|\n$$'], ['fraction', 'math', '$\\frac{|}{}$'], ['matrix', 'math', '$$\n\\begin{pmatrix} | & \\\\ & \\end{pmatrix}\n$$'], ['sum', 'math', '$\\sum_{i=1}^{n} |$'], ['integral', 'math', '$\\int_{a}^{b} | \\,dx$'],
  ['tag', 'tag', '#|'], ['blockId', 'link', ' ^|'], ['toc', 'structureTree', '[TOC]\n|'], ['details', 'chevronDown', '<details>\n<summary>|</summary>\n\n\n</details>'], ['center', 'textAlignCenter', '<center>|</center>'],
  ['color', 'textColor', '<span style="color:#e5484d">|</span>'], ['mark', 'highlight', '<mark>|</mark>'], ['br', 'chapterBreak', '<br>|'], ['pageBreak', 'pageBreaks', '\n<div style="page-break-after: always"></div>\n|'],
  ['frontmatter', 'docProperties', '---\ntitle: |\ntags: []\n---\n'], ['date', 'calendar', '{{date}}|'], ['dateTime', 'clock', '{{date}} {{time}}|'], ['abbr', 'info', '<abbr title="|">약어</abbr>'],
  ['definition', 'notes', '용어\n: |'], ['slides', 'presentation', '# 첫 장\n|\n\n---\n\n# 둘째 장\n'], ['query', 'search', '```query\n|\n```'],
];

// ───────────────────────── callouts
const CALLOUTS = ['note', 'abstract', 'info', 'todo', 'tip', 'success', 'question', 'warning', 'failure', 'danger', 'bug', 'example', 'quote'];

// ───────────────────────── diagrams and charts
const F = '```';
const DIAGRAMS = [
  ['flowchart', 'diagram', `${F}mermaid\nflowchart LR\n  A[시작] --> B{조건?}\n  B -- 예 --> C[처리]\n  B -- 아니오 --> D[끝]\n${F}\n|`],
  ['flowchartTD', 'diagram', `${F}mermaid\nflowchart TD\n  A[입력] --> B[처리] --> C[출력]\n${F}\n|`],
  ['sequence', 'diagram', `${F}mermaid\nsequenceDiagram\n  participant 사용자\n  participant 서버\n  사용자->>서버: 요청\n  서버-->>사용자: 응답\n${F}\n|`],
  ['gantt', 'viewReports', `${F}mermaid\ngantt\n  title 일정\n  dateFormat YYYY-MM-DD\n  section 계획\n  조사 :a1, 2026-01-01, 5d\n  설계 :after a1, 7d\n${F}\n|`],
  ['classDiagram', 'diagram', `${F}mermaid\nclassDiagram\n  class 동물 {\n    +이름\n    +먹다()\n  }\n  동물 <|-- 개\n${F}\n|`],
  ['stateDiagram', 'diagram', `${F}mermaid\nstateDiagram-v2\n  [*] --> 대기\n  대기 --> 실행\n  실행 --> [*]\n${F}\n|`],
  ['erDiagram', 'database', `${F}mermaid\nerDiagram\n  고객 ||--o{ 주문 : 한다\n  주문 ||--|{ 품목 : 담는다\n${F}\n|`],
  ['mindmap', 'diagram', `${F}mermaid\nmindmap\n  root((주제))\n    생각 1\n    생각 2\n      세부\n${F}\n|`],
  ['timeline', 'clock', `${F}mermaid\ntimeline\n  title 연혁\n  2024 : 시작\n  2025 : 성장\n  2026 : 확장\n${F}\n|`],
  ['pieMermaid', 'percent', `${F}mermaid\npie title 비율\n  "가" : 40\n  "나" : 35\n  "다" : 25\n${F}\n|`],
  ['journey', 'person', `${F}mermaid\njourney\n  title 하루\n  section 아침\n    일어나기: 3: 나\n    출근: 2: 나\n${F}\n|`],
  ['gitGraph', 'versionTag', `${F}mermaid\ngitGraph\n  commit\n  branch 기능\n  commit\n  checkout main\n  merge 기능\n${F}\n|`],
  ['quadrant', 'grid', `${F}mermaid\nquadrantChart\n  title 우선순위\n  x-axis 낮은 노력 --> 높은 노력\n  y-axis 낮은 효과 --> 높은 효과\n  A: [0.3, 0.8]\n  B: [0.7, 0.4]\n${F}\n|`],
  ['chartBar', 'viewReports', `${F}chart\ntype: bar\nlabels: [1월, 2월, 3월]\nseries:\n  - title: 값\n    data: [3, 5, 4]\n${F}\n|`],
  ['chartLine', 'trendDown', `${F}chart\ntype: line\nlabels: [1, 2, 3, 4]\nseries:\n  - title: 추세\n    data: [2, 4, 3, 6]\n${F}\n|`],
  ['chartPie', 'percent', `${F}chart\ntype: pie\nlabels: [A, B, C]\nseries:\n  - title: 비율\n    data: [50, 30, 20]\n${F}\n|`],
];

// ───────────────────────── emoji: nine kinds, 100 each
const EMOJI_TEXT = {
  smileys: '😀😃😄😁😆😅🤣😂🙂🙃🫠😉😊😇🥰😍🤩😘😗☺️😚😙🥲😋😛😜🤪😝🤑🤗🤭🫢🫣🤫🤔🫡🤐🤨😐😑😶🫥😏😒🙄😬🤥🫨😌😔😪🤤😴😷🤒🤕🤢🤮🤧🥵🥶🥴😵🤯🤠🥳🥸😎🤓🧐😕🫤😟🙁☹️😮😯😲😳🥺🥹😦😧😨😰😥😢😭😱😖😣😞😓😩😫🥱😤😡😠🤬😈👿💀☠️💩🤡👹👺👻👽👾🤖😺😸😹😻😼😽🙀😿😾',
  people: '👋🤚🖐️✋🖖🫱🫲🫳🫴👌🤌🤏✌️🤞🫰🤟🤘🤙👈👉👆🖕👇☝️🫵👍👎✊👊🤛🤜👏🙌🫶👐🤲🤝🙏✍️💅🤳💪🦾🦿🦵🦶👂🦻👃🧠🫀🫁🦷🦴👀👁️👅👄🫦👶🧒👦👧🧑👱👨🧔👩🧓👴👵🙍🙎🙅🙆💁🙋🧏🙇🤦🤷👮🕵️💂🥷👷🫅🤴👸👳👲🧕🤵👰🤰🫃🤱👼🎅🤶🦸🦹🧙🧚🧛🧜🧝🧞🧟🧌💆💇🚶🧍🧎🏃💃🕺👯🧖🧗',
  animals: '🐵🐒🦍🦧🐶🐕🦮🐩🐺🦊🦝🐱🐈🦁🐯🐅🐆🐴🫎🫏🐎🦄🦓🦌🦬🐮🐂🐃🐄🐷🐖🐗🐽🐏🐑🐐🐪🐫🦙🦒🐘🦣🦏🦛🐭🐁🐀🐹🐰🐇🐿️🦫🦔🦇🐻🐨🐼🦥🦦🦨🦘🦡🐾🦃🐔🐓🐣🐤🐥🐦🐧🕊️🦅🦆🦢🦉🦤🪶🦩🦚🦜🪽🐸🐊🐢🦎🐍🐲🐉🦕🦖🐳🐋🐬🦭🐟🐠🐡🦈🐙🐚🪸🪼🐌🦋🐛🐜🐝🪲🐞🦗🌸🌹🌻🌼🌷🌱🌲🌳🌴🌵🍀🍁🍂🍃',
  food: '🍇🍈🍉🍊🍋🍌🍍🥭🍎🍏🍐🍑🍒🍓🫐🥝🍅🫒🥥🥑🍆🥔🥕🌽🌶️🫑🥒🥬🥦🧄🧅🥜🫘🌰🫚🫛🍞🥐🥖🫓🥨🥯🥞🧇🧀🍖🍗🥩🥓🍔🍟🍕🌭🥪🌮🌯🫔🥙🧆🥚🍳🥘🍲🫕🥣🥗🍿🧈🧂🥫🍱🍘🍙🍚🍛🍜🍝🍠🍢🍣🍤🍥🥮🍡🥟🥠🥡🦀🦞🦐🦑🦪🍦🍧🍨🍩🍪🎂🍰🧁🥧🍫🍬🍭🍮🍯🍼🥛☕🫖🍵🍶🍾🍷🍸🍹🍺🍻🥂🥃🫗🥤🧋🧃🧉',
  travel: '🌍🌎🌏🌐🗺️🗾🧭🏔️⛰️🌋🗻🏕️🏖️🏜️🏝️🏞️🏟️🏛️🏗️🧱🪨🪵🛖🏘️🏚️🏠🏡🏢🏣🏤🏥🏦🏨🏩🏪🏫🏬🏭🏯🏰💒🗼🗽⛪🕌🛕🕍⛩️🕋⛲⛺🌁🌃🏙️🌄🌅🌆🌇🌉♨️🎠🛝🎡🎢💈🎪🚂🚃🚄🚅🚆🚇🚈🚉🚊🚝🚞🚋🚌🚍🚎🚐🚑🚒🚓🚔🚕🚖🚗🚘🚙🛻🚚🚛🚜🏎️🏍️🛵🦽🦼🛺🚲🛴🛹🛼🚏🛣️🛤️⛽🛞🚨🚥🚦🛑🚧⚓🛟⛵🛶🚤🛳️⛴️🛥️🚢✈️🛩️🛫🛬🪂💺🚁🚟🚠🚡🛰️🚀🛸',
  activities: '🎃🎄🎆🎇🧨✨🎈🎉🎊🎋🎍🎎🎏🎐🎑🧧🎀🎁🎗️🎟️🎫🎖️🏆🏅🥇🥈🥉⚽⚾🥎🏀🏐🏈🏉🎾🥏🎳🏏🏑🏒🥍🏓🏸🥊🥋🥅⛳⛸️🎣🤿🎽🎿🛷🥌🎯🪀🪁🔫🎱🔮🪄🎮🕹️🎰🎲🧩🧸🪅🪩🪆♠️♥️♦️♣️♟️🃏🀄🎴🎭🖼️🎨🧵🪡🧶🪢🏋️🤼🤸⛹️🤺🤾🏌️🏇🧘🏄🏊🤽🚣🧗🚵🚴🎤🎧🎷🪗🎸🎹🎺🎻🪕🥁🪘🪇🪈',
  objects: '⌚📱📲💻⌨️🖥️🖨️🖱️🖲️🕹️🗜️💽💾💿📀📼📷📸📹🎥📽️🎞️📞☎️📟📠📺📻🎙️🎚️🎛️🧭⏱️⏲️⏰🕰️⌛⏳📡🔋🪫🔌💡🔦🕯️🪔🧯🛢️💸💵💴💶💷🪙💰💳💎⚖️🪜🧰🪛🔧🔨⚒️🛠️⛏️🪚🔩⚙️🪤🧱⛓️🧲🔫💣🔪🗡️⚔️🛡️🚬⚰️🪦⚱️🏺🔭🔬🩺🩹💊💉🩸🧬🦠🧪🌡️🧹🪠🧺🧻🚽🚰🚿🛁🧼🪥🪒🧽🪣🧴🛎️🔑🗝️🚪🪑🛋️🛏️🧸🖼️🪞🪟🛍️🛒🎁📦📫📮✏️✒️🖋️🖊️🖌️🖍️📝📁📂📅📆📇📈📉📊📋📌📍📎🖇️📏📐✂️🗃️🗄️🗑️🔒🔓🔏🔐',
  symbols: '❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💟☮️✝️☪️🕉️☸️✡️🔯🕎☯️☦️🛐⛎♈♉♊♋♌♍♎♏♐♑♒♓🆔⚛️🉑☢️☣️📴📳🈶🈚🈸🈺🈷️✴️🆚💮🉐㊙️㊗️🈴🈵🈹🈲🅰️🅱️🆎🆑🅾️🆘❌⭕🛑⛔📛🚫💯💢♨️🚷🚯🚳🚱🔞📵🚭❗❕❓❔‼️⁉️🔅🔆〽️⚠️🚸🔱⚜️🔰♻️✅🈯💹❇️✳️❎🌐💠Ⓜ️🌀💤🏧🚾♿🅿️🛗🈳🈂️🛂🛃🛄🛅🚹🚺🚼⚧️🚻🚮🎦📶🈁🔣ℹ️🔤🔡🔠🆖🆗🆙🆒🆕🆓0️⃣1️⃣2️⃣3️⃣4️⃣5️⃣6️⃣7️⃣8️⃣9️⃣🔟🔢#️⃣*️⃣⏏️▶️⏸️⏯️⏹️⏺️⏭️⏮️⏩⏪⏫⏬◀️🔼🔽➡️⬅️⬆️⬇️↗️↘️↙️↖️↕️↔️↪️↩️⤴️⤵️🔀🔁🔂🔄🔃🎵🎶➕➖➗✖️🟰♾️💲💱™️©️®️〰️➰➿🔚🔙🔛🔝🔜✔️☑️🔘🔴🟠🟡🟢🔵🟣⚫⚪🟤🔺🔻🔸🔹🔶🔷🔳🔲▪️▫️◾◽◼️◻️🟥🟧🟨🟩🟦🟪⬛⬜🟫',
  nature: '☀️🌤️⛅🌥️☁️🌦️🌧️⛈️🌩️🌨️❄️☃️⛄🌬️💨💧💦🫧☔☂️🌊🌫️🌪️🌈⚡🔥🌙🌛🌜🌚🌝🌞🌝⭐🌟🌠🌌☄️🪐🌑🌒🌓🌔🌕🌖🌗🌘🌡️🌀🌁🌋🗻🏔️⛰️🏜️🏝️🏞️🌅🌄🌇🌆🌃🌉🌱🌿☘️🍀🎍🪴🎋🍃🍂🍁🍄🐚🪨🪵🌾💐🌷🌹🥀🌺🌸🪷🌼🌻🪻🌲🌳🌴🌵🎄🪹🪺🦋🐞🐝🐛🐌🐜🪲🦗🕷️🕸️🦂🦟🪰🪱🦠',
};
// Country flags from their ISO codes (regional indicator pairs).
const FLAG_CODES = 'KR US JP CN GB FR DE IT ES PT NL BE CH AT SE NO DK FI IS IE PL CZ SK HU RO BG GR TR UA RU CA MX BR AR CL CO PE VE UY PY BO EC CU JM DO PR AU NZ FJ PG ID MY SG TH VN PH KH LA MM IN PK BD LK NP BT MN KZ UZ KG TJ AF IR IQ SA AE QA KW BH OM YE JO IL LB SY EG LY TN DZ MA SD ET KE TZ UG RW NG GH CI SN ML ZA ZW ZM AO MZ MG HR SI RS BA ME MK AL LT LV EE BY MD GE AM AZ CY MT LU MC LI'.split(' ');
const flag = (code) => String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
export const EMOJI_KINDS = ['smileys', 'people', 'animals', 'nature', 'food', 'travel', 'activities', 'objects', 'symbols', 'flags'];
const EMOJI = Object.fromEntries(EMOJI_KINDS.map((kind) => [kind, take(kind === 'flags' ? FLAG_CODES.map(flag) : graphemes(EMOJI_TEXT[kind]))]));

// ───────────────────────── symbols (character tables), 100 each
const SYMBOLS = {
  arrows: take([...range(0x2190, 0x21ff), ...range(0x27f0, 0x27ff)]),
  math: take([...'±×÷√∛∜∞≈≠≡≤≥≪≫∑∏∫∬∮∂∇∆∈∉∋⊂⊃⊆⊇∪∩∧∨¬∀∃∄∅∝∠∟⊥∥∣∴∵∶∷′″‰‱°℃℉µΩ℧ℵℏ⊕⊖⊗⊘⊙⌈⌉⌊⌋⟨⟩⟦⟧∘∙⋅⋯⋮⋰⋱≅≃≌≐≑≒≓≔≕≖≗≘≙≚≛≜≝≞≟⊢⊣⊤⊨⊩⊪⊫⊬⊭∤∦≮≯≰≱⊄⊅⊈⊉⊊⊋']),
  shapes: take([...range(0x25a0, 0x25ff), ...'★☆✦✧✩✪✫✬✭✮✯✰❖◈◉']),
  box: take(range(0x2500, 0x257f)),
  greek: take([...range(0x0391, 0x03a9, (c) => c === 0x03a2), ...range(0x03b1, 0x03c9), ...'ϑϕϖϰϱϵϐϒϚϛϜϝϞϟϠϡ', ...range(0x0400, 0x042f)]),
  currency: take([...'$¢£¤¥€₩₹₽₺₴₦₱₫₪₡₲₵₸₭₮₳₠₢₣₤₥₧₨₯₰₶₷₻₼₾₿', ...'℃℉㎎㎏㎜㎝㎞㎡㎥㎖㎗㎘㏄㎐㎑㎒㎓㎾㎿㏈㎳㏝㏃㏊㏎㏏㏐㏓㏔㏕㎂㎃㎄㎅㎆㎇㎈㎉㎊㎋㎌㎍㎙㎚㎛㎟㎠㎢㎣㎤㎦㎧㎨㎩㎪㎫㎬㎭㎮㎯㎰㎱㎲㎴㎵㎶㎷㎸㎹㎺㎻㎼㎽', ...'№℡™℠Ⓒ®©℗']),
  enclosed: take([...range(0x2460, 0x2473), ...range(0x3251, 0x325f), ...range(0x32b1, 0x32bf), ...range(0x24b6, 0x24cf), ...range(0x2776, 0x277f), ...range(0x3260, 0x326d)]),
  roman: take([...range(0x2160, 0x2188), ...range(0x2474, 0x249b), ...range(0x249c, 0x24b5)]),
  marks: take([...'✓✔✗✘☐☑☒⊠⊡●○◎◐◑◒◓◔◕◖◗♠♣♥♦♤♧♡♢☀☁☂☃☄☎☏☜☝☞☟♨♩♪♫♬♭♮♯⚐⚑⚠⚡✁✂✃✄✆✇✈✉✌✍✎✏✐✑✒❛❜❝❞❢❣❤❥❦❧☙☚☛✓…‥·‧•◦‣⁃※¶§†‡〃〆〇〈〉《》「」『』【】〔〕〖〗〘〙〚〛']),
};
export const SYMBOL_KINDS = Object.keys(SYMBOLS);

// ───────────────────────── pictures (SVG files)
const svgDoc = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>\n`;
const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const STAMPS = [
  ['done', '완료', 'DONE', '#16a34a'], ['approved', '승인', 'APPROVED', '#2563eb'], ['urgent', '긴급', 'URGENT', '#dc2626'], ['review', '검토', 'REVIEW', '#d97706'],
  ['draft', '초안', 'DRAFT', '#64748b'], ['important', '중요', 'IMPORTANT', '#db2777'], ['hold', '보류', 'ON HOLD', '#7c3aed'], ['checked', '확인', 'CHECKED', '#0d9488'],
  ['rejected', '반려', 'REJECTED', '#b91c1c'], ['confidential', '대외비', 'CONFIDENTIAL', '#991b1b'], ['sample', '견본', 'SAMPLE', '#0284c7'], ['new', '새 글', 'NEW', '#ea580c'],
  ['paid', '지급 완료', 'PAID', '#15803d'], ['copy', '사본', 'COPY', '#475569'], ['final', '최종', 'FINAL', '#1d4ed8'], ['secret', '비밀', 'SECRET', '#7f1d1d'],
];
const stamp = (label, color) => {
  const w = Math.max(140, 40 + [...label].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 26 : 15), 0));
  return svgDoc(w, 64, `<g transform="rotate(-6 ${w / 2} 32)"><rect x="6" y="8" width="${w - 12}" height="48" rx="8" fill="none" stroke="${color}" stroke-width="4"/><rect x="12" y="14" width="${w - 24}" height="36" rx="5" fill="none" stroke="${color}" stroke-width="1.5"/><text x="${w / 2}" y="41" text-anchor="middle" font-family="'Malgun Gothic','Apple SD Gothic Neo','Noto Sans KR',sans-serif" font-size="22" font-weight="800" fill="${color}" letter-spacing="2">${xml(label)}</text></g>`);
};
const BADGES = [
  ['status', '상태', '진행 중', '#2563eb'], ['done', '상태', '완료', '#16a34a'], ['todo', '상태', '할 일', '#64748b'], ['blocked', '상태', '막힘', '#dc2626'],
  ['priorityHigh', '우선순위', '높음', '#dc2626'], ['priorityMid', '우선순위', '보통', '#d97706'], ['priorityLow', '우선순위', '낮음', '#16a34a'], ['version', 'version', '1.0.1', '#7c3aed'],
  ['build', 'build', 'passing', '#16a34a'], ['license', 'license', 'MIT', '#0284c7'], ['docs', 'docs', 'latest', '#0d9488'], ['beta', 'stage', 'beta', '#db2777'],
];
const badge = (left, right, color) => {
  const wl = 12 + [...left].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 13 : 7), 0);
  const wr = 12 + [...right].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 13 : 7), 0);
  return svgDoc(wl + wr, 22, `<rect width="${wl + wr}" height="22" rx="4" fill="#555"/><rect x="${wl}" width="${wr}" height="22" rx="4" fill="${color}"/><rect x="${wl}" width="6" height="22" fill="${color}"/><g font-family="Verdana,'Malgun Gothic',sans-serif" font-size="12" fill="#fff" text-anchor="middle"><text x="${wl / 2}" y="15">${xml(left)}</text><text x="${wl + wr / 2}" y="15">${xml(right)}</text></g>`);
};
const SHAPES = {
  circle: '<circle cx="50" cy="50" r="44" fill="#60a5fa" stroke="#1d4ed8" stroke-width="4"/>',
  square: '<rect x="8" y="8" width="84" height="84" rx="6" fill="#34d399" stroke="#047857" stroke-width="4"/>',
  triangle: '<path d="M50 8 92 88H8z" fill="#fbbf24" stroke="#b45309" stroke-width="4" stroke-linejoin="round"/>',
  star: '<path d="M50 6l12.9 27.3 29.8 3.6-22 20.6 5.6 29.6L50 72.4 23.7 87.1l5.6-29.6-22-20.6 29.8-3.6z" fill="#facc15" stroke="#a16207" stroke-width="4" stroke-linejoin="round"/>',
  heart: '<path d="M50 88S10 62 10 34a20 20 0 0 1 40-6 20 20 0 0 1 40 6c0 28-40 54-40 54z" fill="#f87171" stroke="#b91c1c" stroke-width="4" stroke-linejoin="round"/>',
  hexagon: '<path d="M50 6l38 22v44L50 94 12 72V28z" fill="#a78bfa" stroke="#6d28d9" stroke-width="4" stroke-linejoin="round"/>',
  diamond: '<path d="M50 6l44 44-44 44L6 50z" fill="#f472b6" stroke="#be185d" stroke-width="4" stroke-linejoin="round"/>',
  arrowRight: '<path d="M8 38h52V18l32 32-32 32V62H8z" fill="#38bdf8" stroke="#0369a1" stroke-width="4" stroke-linejoin="round"/>',
  arrowLeft: '<path d="M92 38H40V18L8 50l32 32V62h52z" fill="#38bdf8" stroke="#0369a1" stroke-width="4" stroke-linejoin="round"/>',
  arrowUp: '<path d="M38 92V40H18L50 8l32 32H62v52z" fill="#4ade80" stroke="#15803d" stroke-width="4" stroke-linejoin="round"/>',
  arrowDown: '<path d="M38 8v52H18l32 32 32-32H62V8z" fill="#fb923c" stroke="#c2410c" stroke-width="4" stroke-linejoin="round"/>',
  speech: '<path d="M10 14h80v52H42L22 86V66H10z" fill="#fff" stroke="#334155" stroke-width="4" stroke-linejoin="round"/>',
  thought: '<ellipse cx="54" cy="40" rx="40" ry="28" fill="#fff" stroke="#334155" stroke-width="4"/><circle cx="22" cy="78" r="7" fill="#fff" stroke="#334155" stroke-width="3"/><circle cx="10" cy="92" r="4" fill="#fff" stroke="#334155" stroke-width="3"/>',
  check: '<circle cx="50" cy="50" r="44" fill="#22c55e"/><path d="M28 52l15 15 30-32" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>',
  cross: '<circle cx="50" cy="50" r="44" fill="#ef4444"/><path d="M33 33l34 34M67 33 33 67" stroke="#fff" stroke-width="10" stroke-linecap="round"/>',
  warning: '<path d="M50 8 94 88H6z" fill="#facc15" stroke="#a16207" stroke-width="4" stroke-linejoin="round"/><path d="M50 36v26" stroke="#422006" stroke-width="9" stroke-linecap="round"/><circle cx="50" cy="75" r="5" fill="#422006"/>',
  info: '<circle cx="50" cy="50" r="44" fill="#3b82f6"/><circle cx="50" cy="30" r="6" fill="#fff"/><path d="M50 45v30" stroke="#fff" stroke-width="10" stroke-linecap="round"/>',
  question: '<circle cx="50" cy="50" r="44" fill="#8b5cf6"/><path d="M37 38a13 13 0 1 1 18 12c-4 2-5 5-5 9v3" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"/><circle cx="50" cy="76" r="5" fill="#fff"/>',
  pin: '<path d="M50 94S20 60 20 38a30 30 0 0 1 60 0c0 22-30 56-30 56z" fill="#ef4444" stroke="#991b1b" stroke-width="4"/><circle cx="50" cy="38" r="11" fill="#fff"/>',
  flag: '<path d="M20 92V10" stroke="#334155" stroke-width="6" stroke-linecap="round"/><path d="M23 12h56l-12 18 12 18H23z" fill="#ef4444" stroke="#991b1b" stroke-width="3" stroke-linejoin="round"/>',
  bulb: '<path d="M50 8a28 28 0 0 0-16 51v13h32V59A28 28 0 0 0 50 8z" fill="#fde047" stroke="#a16207" stroke-width="4"/><path d="M36 82h28M40 92h20" stroke="#475569" stroke-width="6" stroke-linecap="round"/>',
  cloud: '<path d="M28 78h46a18 18 0 0 0 0-36 26 26 0 0 0-50 6 15 15 0 0 0 4 30z" fill="#e0f2fe" stroke="#0369a1" stroke-width="4" stroke-linejoin="round"/>',
  sun: '<circle cx="50" cy="50" r="20" fill="#facc15" stroke="#ca8a04" stroke-width="4"/><g stroke="#f59e0b" stroke-width="6" stroke-linecap="round"><path d="M50 6v12M50 82v12M6 50h12M82 50h12M19 19l8 8M73 73l8 8M19 81l8-8M73 27l8-8"/></g>',
  moon: '<path d="M64 10a40 40 0 1 0 26 66A34 34 0 0 1 64 10z" fill="#fde68a" stroke="#a16207" stroke-width="4" stroke-linejoin="round"/>',
};
const LINE_ICON_COLORS = ['#2563eb', '#16a34a', '#dc2626', '#d97706', '#7c3aed', '#0d9488', '#db2777', '#475569'];
const lineIconSvg = (name, color) => {
  const inner = icon(name).replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  return svgDoc(48, 48, `<g transform="scale(2)" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`);
};
const LINE_ICONS = () => take(ICON_NAMES.filter((n) => !/^(anim|mat|st|tpl|win|report|view|panel|bpmn|mm|xmi|page|route|align|distribute|arrow|valign|text|font|bring|send|select|layer|line|stencil|db|ai|sort|caret|chevron)/.test(n)));

/** The groups, built once per language (labels come from the texts). */
export function paletteGroups(t, custom = []) {
  const groups = [];
  groups.push({ id: 'tools', glyph: 'edit', items: TOOLS.map(([id, glyph, text]) => ({ id: `tool:${id}`, label: t(`palette.tool.${id}`), glyph, text: markFirst(text) })) });
  groups.push({ id: 'callouts', glyph: 'callout', items: CALLOUTS.map((type) => ({ id: `callout:${type}`, label: type, glyph: 'callout', text: `> [!${type}] ${CURSOR}\n> ` })) });
  groups.push({ id: 'diagrams', glyph: 'diagram', items: DIAGRAMS.map(([id, glyph, text]) => ({ id: `diagram:${id}`, label: t(`palette.diagram.${id}`), glyph, text: markLast(text) })) });
  for (const kind of EMOJI_KINDS) groups.push({ id: `emoji-${kind}`, glyph: 'sparkles', title: `${t('palette.emoji')} · ${t(`palette.emoji.${kind}`)}`, chars: true, items: EMOJI[kind].map((ch, i) => ({ id: `emoji:${kind}:${i}`, label: ch, char: ch })) });
  for (const kind of SYMBOL_KINDS) groups.push({ id: `symbol-${kind}`, glyph: 'font', title: `${t('palette.symbol')} · ${t(`palette.symbol.${kind}`)}`, chars: true, items: SYMBOLS[kind].map((ch, i) => ({ id: `symbol:${kind}:${i}`, label: `U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`, char: ch })) });
  const ko = t('palette.lang') === 'ko';
  groups.push({ id: 'stamps', glyph: 'check', pictures: true, items: STAMPS.map(([id, kor, eng, color]) => ({ id: `stamp:${id}`, label: ko ? kor : eng, image: { name: `stamp-${id}.svg`, svg: stamp(ko ? kor : eng, color) } })) });
  groups.push({ id: 'badges', glyph: 'tag', pictures: true, items: BADGES.map(([id, l, r, color]) => ({ id: `badge:${id}`, label: `${l} ${r}`, image: { name: `badge-${id}.svg`, svg: badge(l, r, color) } })) });
  groups.push({ id: 'shapes', glyph: 'star', pictures: true, items: Object.entries(SHAPES).map(([id, body]) => ({ id: `shape:${id}`, label: t(`palette.shape.${id}`), image: { name: `shape-${id}.svg`, svg: svgDoc(100, 100, body) } })) });
  groups.push({ id: 'lineIcons', glyph: 'picture', pictures: true, items: LINE_ICONS().map((name, i) => ({ id: `icon:${name}`, label: name, image: { name: `icon-${name}.svg`, svg: lineIconSvg(name, LINE_ICON_COLORS[i % LINE_ICON_COLORS.length]) } })) });
  groups.push({ id: 'custom', glyph: 'user', custom: true, items: custom.map((c) => ({ id: `custom:${c.id}`, label: c.label, custom: true, ...(c.image ? { image: c.image } : c.char ? { char: c.char } : { text: c.text }) })) });
  return groups;
}

/** A picture item's preview (an <img> of its SVG). */
export const pictureSrc = (image) => (image.dataUrl ? image.dataUrl : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(image.svg)}`);

/** The snippet without its cursor mark, and where the cursor goes (the end when it has none). */
export function snippet(text) {
  const at = text.indexOf(CURSOR);
  return at < 0 ? { text, cursor: text.length } : { text: text.slice(0, at) + text.slice(at + CURSOR.length), cursor: at };
}
