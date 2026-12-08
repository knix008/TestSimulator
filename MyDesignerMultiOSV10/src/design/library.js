// What the side panel offers to put into a design: graphic icons (24 × 24 line drawings), stickers
// (emoji by category), text styles and text combinations, colours, gradients, background patterns,
// photo filters and fonts.

/** Line icons for designs, drawn with the element's colour and stroke width. */
export const GRAPHIC_ICONS = {
  star: '<path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9z"/>',
  heart: '<path d="M12 20s-7.5-4.6-9-9.3C1.9 7.1 4.3 4 7.5 4c2 0 3.4 1.1 4.5 2.6C13.1 5.1 14.5 4 16.5 4c3.2 0 5.6 3.1 4.5 6.7-1.5 4.7-9 9.3-9 9.3z"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>',
  send: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  location: '<path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  gift: '<rect x="3" y="8" width="18" height="4"/><path d="M5 12v9h14v-9M12 8v13M12 8C10 4 6 4 7 7c.5 1.2 5 1 5 1zM12 8c2-4 6-4 5-1-.5 1.2-5 1-5 1z"/>',
  coffee: '<path d="M4 8h13v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17M8 3v2M12 3v2"/>',
  leaf: '<path d="M5 19C5 9 10 4 20 4c0 10-5 15-15 15z"/><path d="M5 19L14 10"/>',
  drop: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>',
  snowflake: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/><path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5"/>',
  fire: '<path d="M12 21c-4 0-7-3-7-7 0-4 3-6 4-10 2 2 3 4 3 6 1-1 2-2 2-4 3 3 5 6 5 8 0 4-3 7-7 7z"/>',
  wave: '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  rainbow: '<path d="M3 18a9 9 0 0 1 18 0"/><path d="M6.5 18a5.5 5.5 0 0 1 11 0"/><path d="M10 18a2 2 0 0 1 4 0"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  cloud: '<path d="M7 18a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 9a4.5 4.5 0 0 1 0 9z"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.8 3.1-6 7-6s7 2.2 7 6"/><circle cx="17" cy="7" r="2.5"/><path d="M17 12c2.8 0 5 1.6 5 4.5"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  cart: '<path d="M3 4h2l2.5 11h11L21 7H6.5"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
  book: '<path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-5a2 2 0 0 0-2 2"/><path d="M13 20a2 2 0 0 1 2-2h5V4"/>',
  rocket: '<path d="M12 15l-3-3c1-5 5-9 11-9 0 6-4 10-8 12z"/><path d="M9 12l-4 1 2-4 4-1M12 15l-1 4 4-2 1-4"/><circle cx="15" cy="9" r="1.5"/>',
  pin: '<path d="M9 3h6l-1 6 3 3H7l3-3z"/><path d="M12 12v9"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>',
  brush: '<path d="M20 4L10 14"/><path d="M10 14c-3 0-4 2-4 4 0 1-1 2-3 2 4 2 9 1 9-3z"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-8"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  money: '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9v.01M18 15v.01"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 21h8M9 17h6"/>',
  award: '<circle cx="12" cy="9" r="6"/><path d="M8.5 14L7 22l5-3 5 3-1.5-8"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01"/>',
  thumbsUp: '<path d="M7 10v11H3V10z"/><path d="M7 10l4-7a2 2 0 0 1 3 2l-1 5h6a2 2 0 0 1 2 2l-2 7a2 2 0 0 1-2 2H7"/>',
  idea: '<path d="M12 2v2M4.2 5.2l1.4 1.4M2 12h2M20 12h2M18.4 6.6l1.4-1.4"/><circle cx="12" cy="12" r="5"/><path d="M10 19h4"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  car: '<path d="M3 16v-4l2-5h14l2 5v4z"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M3 12h18"/>',
  plane: '<path d="M10 14L3 11l1-2 7 1 5-6 2 1-3 7 5 3v2l-6-1-3 5-2-1z"/>',
  mountain: '<path d="M2 20l7-12 4 6 3-4 6 10z"/>',
  tree: '<path d="M12 3l6 9h-3l4 5H5l4-5H6z"/><path d="M12 17v4"/>',
  flower: '<circle cx="12" cy="9" r="2.5"/><path d="M12 6.5c0-3 3-3 3-1s-1 3-3 3.5M12 6.5c0-3-3-3-3-1s1 3 3 3.5M14.5 9c3 0 3 3 1 3s-3-1-3.5-3M9.5 9c-3 0-3 3-1 3s3-1 3.5-3M12 11.5V21M12 17c-2 0-3-1-4-3M12 18c2 0 3-1 4-3"/>',
  paw: '<circle cx="7" cy="9" r="2"/><circle cx="17" cy="9" r="2"/><circle cx="10" cy="5" r="2"/><circle cx="14" cy="5" r="2"/><path d="M12 12c-3 0-6 3-6 6 0 2 2 3 6 3s6-1 6-3c0-3-3-6-6-6z"/>',
  food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 0-3 3-3 7h3v11"/>',
  cake: '<path d="M4 21V12h16v9M4 16c2 1.5 4 1.5 6 0s4-1.5 6 0 2 1.5 4 0M12 12V8M12 5.5a1.5 1.5 0 0 1 0-3 1.5 1.5 0 0 1 0 3z"/>',
  sparkle: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
  diamond: '<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M9 3l3 18M15 3l-3 18"/>',
  crown: '<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l2 2M18 5l2 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.6M8.2 13.2l7.6 4.6"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  arrowRight: '<path d="M4 12h16M14 6l6 6-6 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  warning: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.01"/>',
  quote: '<path d="M10 11H5V6h5v5c0 3-2 5-4 6M19 11h-5V6h5v5c0 3-2 5-4 6"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M14 4l-4 16"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M2 19h20"/>',
  mobile: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  graduation: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/>',
  briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  health: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  recycle: '<path d="M7 19H4l3-5M17 19h3l-3-5M12 4l2 3-3 1M7 14l-3-5 4-6h6M17 14l3-5-3-5"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3z"/>',
  folder: '<path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/>',
  calculator: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8v3H8zM8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01M16 17h.01"/>',
  umbrella: '<path d="M2 12a10 10 0 0 1 20 0z"/><path d="M12 12v7a2 2 0 0 0 4 0"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><rect x="3" y="14" width="4" height="7" rx="1"/><rect x="17" y="14" width="4" height="7" rx="1"/>',
  planet: '<circle cx="12" cy="12" r="6"/><path d="M4.5 15.5C1 19 2 21 6 19.5c3-1.2 7-4 10-7s5.5-7 4-8.5c-1-1-3 0-5 1.5"/>',
  feather: '<path d="M20 4c-8 0-14 6-14 14v2h2c8 0 14-6 14-14V4z"/><path d="M4 20L16 8M9 15h6"/>',
};

export const ICON_GROUPS = {
  popular: ['star', 'heart', 'check', 'checkCircle', 'sparkle', 'bolt', 'flag', 'bulb', 'target', 'trophy', 'award', 'crown', 'diamond', 'smile', 'thumbsUp', 'quote', 'bookmark', 'eye'],
  contact: ['phone', 'mail', 'location', 'globe', 'chat', 'send', 'share', 'link', 'user', 'users', 'calendar', 'clock', 'bell', 'info', 'warning', 'download', 'upload', 'video'],
  business: ['chart', 'trend', 'money', 'cart', 'bag', 'briefcase', 'key', 'lock', 'shield', 'rocket', 'laptop', 'mobile', 'wifi', 'code', 'search', 'pin', 'folder', 'calculator'],
  life: ['home', 'coffee', 'food', 'cake', 'gift', 'music', 'camera', 'play', 'book', 'graduation', 'health', 'car', 'plane', 'brush', 'idea', 'arrowRight', 'umbrella', 'headphones'],
  nature: ['leaf', 'tree', 'flower', 'sun', 'moon', 'cloud', 'mountain', 'paw', 'drop', 'snowflake', 'fire', 'wave', 'rainbow', 'recycle', 'plus', 'close', 'planet', 'feather'],
};

/** Stickers: emoji by category. */
export const EMOJI_GROUPS = {
  smileys: ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😋', '😎', '🤓', '🥳', '😏', '😌', '😴', '🤔', '🤗', '🤭', '😮', '😢', '😭', '😡', '🤯', '🥶', '🤪', '😜', '🙃', '😬'],
  people: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '💪', '✌️', '🤞', '👋', '👌', '☝️', '👀', '🧠', '👶', '🧒', '👩', '👨', '🧓', '👩‍💻', '👨‍🍳', '👩‍🎨', '🧑‍🏫', '🧑‍🚀'],
  nature: ['🌸', '🌼', '🌻', '🌹', '🌷', '🍀', '🌿', '🌴', '🌵', '🍁', '🍂', '🌈', '☀️', '🌙', '⭐', '🌟', '⚡', '🔥', '❄️', '🌊', '🐶', '🐱', '🐻', '🐼', '🦊', '🐰', '🦁', '🐯', '🐸', '🐧', '🦋', '🐝', '🐨', '🐵', '🐢', '🐬'],
  food: ['🍎', '🍓', '🍒', '🍑', '🍋', '🍉', '🍇', '🥑', '🍕', '🍔', '🍟', '🌮', '🍣', '🍜', '🍝', '🥐', '🍞', '🧁', '🍰', '🎂', '🍩', '🍪', '🍫', '🍦', '☕', '🍵', '🧋', '🍹', '🍷', '🍺'],
  activity: ['🎉', '🎊', '🎈', '🎁', '🎀', '🏆', '🥇', '🎯', '⚽', '🏀', '⚾', '🎾', '🏐', '🎮', '🎲', '🧩', '🎨', '🎬', '🎤', '🎧', '🎸', '🎹', '🎷', '🎺', '🥁', '📚', '✏️', '🖌️', '🏓', '🎳'],
  travel: ['🚗', '🚕', '🚌', '🚲', '🛵', '🚀', '✈️', '🚢', '🏠', '🏢', '🏫', '🏥', '🏰', '🗼', '🗽', '⛰️', '🏖️', '🏕️', '🗺️', '🧳', '⛱️', '🎡', '🎢', '🌍'],
  objects: ['💡', '📱', '💻', '⌚', '📷', '🎥', '📞', '📧', '📦', '📌', '📎', '✂️', '🔑', '🔒', '🛒', '💰', '💳', '📈', '📊', '📅', '⏰', '🔔', '📣', '💬', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🎒', '🧸', '🖊️', '🗂️'],
  symbols: ['✅', '❌', '⭕', '❗', '❓', '💯', '🆕', '🆓', '🔝', '🔥', '✨', '💫', '💥', '💢', '♻️', '⚠️', '➡️', '⬅️', '⬆️', '⬇️', '🔺', '🔻', '🔶', '🔷', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '⚫', '⚪', '🔴', '🟠', '🟡', '🟢'],
};

/** The Text panel's ready-made styles (sizes for a 1080 px wide design; scaled to the page). */
export const TEXT_PRESETS = [
  { id: 'heading', size: 96, bold: true, lineHeight: 1.1 },
  { id: 'subheading', size: 56, bold: true, lineHeight: 1.2 },
  { id: 'body', size: 32, lineHeight: 1.45 },
  { id: 'caption', size: 22, color: '#6b7280', lineHeight: 1.4 },
  { id: 'quote', size: 44, italic: true, font: "Georgia, 'Times New Roman', serif", align: 'center', lineHeight: 1.4 },
  { id: 'list', size: 32, list: 'bullet', lineHeight: 1.5 },
  { id: 'numbered', size: 32, list: 'number', lineHeight: 1.5 },
  { id: 'label', size: 24, bold: true, letterSpacing: 20, case: 'upper' },
];

/** Text combinations: several text boxes styled to go together. Offsets are for a 1080 px page. */
export const TEXT_COMBOS = [
  { id: 'saleCombo', items: [{ key: 'comboSale1', dy: 0, size: 120, bold: true, font: "'Arial Black', Impact, sans-serif", color: '#ef4444', align: 'center' }, { key: 'comboSale2', dy: 150, size: 44, align: 'center', letterSpacing: 30, case: 'upper' }] },
  { id: 'eventCombo', items: [{ key: 'comboEvent1', dy: 0, size: 28, align: 'center', letterSpacing: 40, case: 'upper', color: '#6b7280' }, { key: 'comboEvent2', dy: 50, size: 88, align: 'center', font: "Georgia, 'Times New Roman', serif", bold: true }, { key: 'comboEvent3', dy: 170, size: 32, align: 'center', color: '#6b7280' }] },
  { id: 'neonCombo', items: [{ key: 'comboNeon', dy: 0, size: 110, align: 'center', bold: true, color: '#ffffff', effect: { kind: 'neon', color: '#ec4899' } }] },
  { id: 'quoteCombo', items: [{ key: 'comboQuote1', dy: 0, size: 52, align: 'center', italic: true, font: "Georgia, 'Times New Roman', serif" }, { key: 'comboQuote2', dy: 160, size: 28, align: 'center', color: '#6b7280', letterSpacing: 20 }] },
  { id: 'curvedCombo', items: [{ key: 'comboCurved', dy: 0, size: 64, align: 'center', bold: true, curve: 60 }] },
  { id: 'outlineCombo', items: [{ key: 'comboOutline', dy: 0, size: 120, align: 'center', bold: true, font: "'Arial Black', Impact, sans-serif", effect: { kind: 'hollow', color: '#1f2430', width: 3 } }] },
];

/** Text effects (Effects in the right panel). */
export const TEXT_EFFECTS = ['none', 'shadow', 'lift', 'hollow', 'outline', 'neon', 'echo', 'glitch', 'splice', 'background'];

/** The colour swatches every colour picker shows first. */
export const SWATCHES = ['#000000', '#3f3f46', '#71717a', '#a1a1aa', '#d4d4d8', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#10b981', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#7c2d12', '#1e3a8a', '#14532d', '#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#e9d5ff'];

/** Gradients for backgrounds and fills. */
export const GRADIENTS = [
  ['#ff7a59', '#ffb347', 135], ['#6d28d9', '#db2777', 90], ['#0ea5e9', '#22d3ee', 0], ['#312e81', '#4f46e5', 135], ['#11998e', '#38ef7d', 135],
  ['#fc466b', '#3f5efb', 90], ['#f7971e', '#ffd200', 90], ['#0f2027', '#2c5364', 160], ['#ee9ca7', '#ffdde1', 90], ['#2193b0', '#6dd5ed', 90],
  ['#c94b4b', '#4b134f', 135], ['#fdfc47', '#24fe41', 135], ['#e0eafc', '#cfdef3', 180], ['#141e30', '#243b55', 180], ['#ff9a9e', '#fad0c4', 45],
  ['#a18cd1', '#fbc2eb', 45], ['#fbc2eb', '#a6c1ee', 0], ['#84fab0', '#8fd3f4', 120], ['#000000', '#434343', 180], ['#ffecd2', '#fcb69f', 135],
  ['#43cea2', '#185a9d', 135], ['#f857a6', '#ff5858', 90], ['#e1eec3', '#f05053', 45], ['#8e2de2', '#4a00e0', 135],
];

/** Background patterns: an SVG tile (a data: URL repeated over the page) in two colours. */
export const PATTERNS = ['dots', 'grid', 'stripes', 'diagonal', 'checks', 'waves', 'triangles', 'circles', 'plus', 'hearts',
  'bigDots', 'zigzag', 'chevron', 'honeycomb', 'scales', 'bricks', 'crosses', 'diamonds', 'stars', 'dashes', 'confetti', 'rings', 'herringbone', 'leaves'];

export function patternTile(kind, fg = '#d4d4d8', bg = '#ffffff') {
  const s = 40;
  const body = {
    dots: `<circle cx="10" cy="10" r="4" fill="${fg}"/><circle cx="30" cy="30" r="4" fill="${fg}"/>`,
    grid: `<path d="M0 .5H40M.5 0V40" stroke="${fg}" stroke-width="1.5"/>`,
    stripes: `<rect width="40" height="20" fill="${fg}"/>`,
    diagonal: `<path d="M-10 10L10 -10M0 40L40 0M30 50L50 30" stroke="${fg}" stroke-width="8"/>`,
    checks: `<rect width="20" height="20" fill="${fg}"/><rect x="20" y="20" width="20" height="20" fill="${fg}"/>`,
    waves: `<path d="M0 20Q10 8 20 20T40 20" fill="none" stroke="${fg}" stroke-width="3"/>`,
    triangles: `<path d="M0 40L20 0 40 40z" fill="${fg}"/>`,
    circles: `<circle cx="20" cy="20" r="14" fill="none" stroke="${fg}" stroke-width="3"/>`,
    plus: `<path d="M20 10v20M10 20h20" stroke="${fg}" stroke-width="4"/>`,
    hearts: `<path d="M20 31s-9-5.5-10.5-11C8.3 15.6 11 12 14.5 12c2.4 0 4 1.3 5.5 3.1C21.5 13.3 23.1 12 25.5 12c3.5 0 6.2 3.6 5 8-1.5 5.5-10.5 11-10.5 11z" fill="${fg}"/>`,
    bigDots: `<circle cx="20" cy="20" r="11" fill="${fg}"/>`,
    zigzag: `<path d="M0 26L10 14 20 26 30 14 40 26" fill="none" stroke="${fg}" stroke-width="4" stroke-linejoin="miter"/>`,
    chevron: `<path d="M0 12L20 26 40 12M0 32L20 46 40 32M0 -8L20 6 40 -8" fill="none" stroke="${fg}" stroke-width="5"/>`,
    honeycomb: `<path d="M10 3.5L20 9.3V20.7L10 26.5 0 20.7V9.3zM30 23.5L40 29.3V40.7L30 46.5 20 40.7V29.3zM30 -16.5L40 -10.7V.7L30 6.5 20 .7V-10.7z" fill="none" stroke="${fg}" stroke-width="2"/>`,
    scales: `<path d="M0 20A10 10 0 0 1 20 20A10 10 0 0 1 40 20M-10 40A10 10 0 0 1 10 40A10 10 0 0 1 30 40A10 10 0 0 1 50 40M-10 0A10 10 0 0 1 10 0A10 10 0 0 1 30 0A10 10 0 0 1 50 0" fill="none" stroke="${fg}" stroke-width="2.5"/>`,
    bricks: `<path d="M0 1H40M0 21H40M20 1V21M0 21V41M40 21V41" fill="none" stroke="${fg}" stroke-width="2"/>`,
    crosses: `<path d="M8 8L16 16M16 8L8 16M28 28L36 36M36 28L28 36" stroke="${fg}" stroke-width="2.5" stroke-linecap="round"/>`,
    diamonds: `<path d="M20 4L32 20 20 36 8 20z" fill="${fg}"/>`,
    stars: `<path d="M20 6l3.5 8.7 9.3.6-7.2 6 2.3 9.1L20 25.5l-7.9 4.9 2.3-9.1-7.2-6 9.3-.6z" fill="${fg}"/>`,
    dashes: `<path d="M4 10H16M24 30H36" stroke="${fg}" stroke-width="4" stroke-linecap="round"/>`,
    confetti: `<path d="M6 8l5 3M28 6l-2 6M18 22l6 2M5 30l3 5M32 28l4-3M14 36l5-1" stroke="${fg}" stroke-width="3" stroke-linecap="round"/><circle cx="34" cy="16" r="2" fill="${fg}"/><circle cx="12" cy="20" r="2" fill="${fg}"/>`,
    rings: `<circle cx="10" cy="10" r="6" fill="none" stroke="${fg}" stroke-width="2.5"/><circle cx="30" cy="30" r="6" fill="none" stroke="${fg}" stroke-width="2.5"/>`,
    herringbone: `<path d="M0 10L10 0M10 0L20 10M20 10L30 0M30 0L40 10M0 30L10 20M10 20L20 30M20 30L30 20M30 20L40 30M0 50L10 40M10 40L20 50M20 50L30 40M30 40L40 50" fill="none" stroke="${fg}" stroke-width="3"/>`,
    leaves: `<path d="M10 30C10 18 18 10 30 10C30 22 22 30 10 30z" fill="${fg}"/><path d="M10 30L26 14" stroke="${bg}" stroke-width="1.5"/>`,
  }[kind] ?? '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><rect width="${s}" height="${s}" fill="${bg}"/>${body}</svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/** Photo filters: each is a set of adjustments (−100…100) the Adjust sliders also use. */
export const FILTERS = {
  none: {},
  vivid: { saturation: 45, contrast: 15 },
  mono: { saturation: -100, contrast: 10 },
  noir: { saturation: -100, contrast: 45, brightness: -10 },
  sepia: { sepia: 80 },
  vintage: { sepia: 45, contrast: -10, saturation: -20, vignette: 45 },
  warm: { temperature: 40, saturation: 10 },
  cool: { temperature: -40 },
  fade: { contrast: -30, brightness: 12, saturation: -15 },
  dramatic: { contrast: 50, saturation: -10, vignette: 55 },
  retro: { hue: -15, sepia: 25, saturation: 20 },
  dream: { blur: 8, brightness: 12, saturation: 15 },
  bright: { brightness: 25, contrast: 5 },
  pop: { saturation: 70, contrast: 30, hue: 10 },
};
export const ADJUSTMENTS = ['brightness', 'contrast', 'saturation', 'temperature', 'hue', 'sepia', 'blur', 'vignette'];

/** Fonts every system is likely to have (the system's own fonts are added on the desktop). */
export const BASE_FONTS = ['', 'Arial', "'Arial Black'", 'Georgia', "'Times New Roman'", 'Verdana', 'Tahoma', "'Trebuchet MS'", 'Impact', "'Courier New'", "'Comic Sans MS'", "'Segoe UI'", "'Segoe Script'", "'Brush Script MT'", "'Malgun Gothic'", "'Nanum Gothic'", "'Nanum Myeongjo'", "'Noto Sans KR'", "'Noto Serif KR'", "'Apple SD Gothic Neo'", 'Helvetica'];

/** Lines and arrows of the Elements panel: [startCap, endCap, dash, curve]. */
export const LINE_PRESETS = [
  ['none', 'none', 'solid', 'straight'], ['none', 'none', 'dash', 'straight'], ['none', 'none', 'dot', 'straight'], ['none', 'arrow', 'solid', 'straight'],
  ['arrow', 'arrow', 'solid', 'straight'], ['none', 'triangle', 'solid', 'straight'], ['circle', 'circle', 'solid', 'straight'], ['none', 'arrow', 'solid', 'elbow'],
  ['none', 'arrow', 'solid', 'curve'], ['square', 'square', 'solid', 'straight'], ['none', 'bar', 'solid', 'straight'], ['circle', 'arrow', 'dash', 'curve'],
];
export const CAPS = ['none', 'arrow', 'triangle', 'circle', 'square', 'bar'];

/** Element animations in presentations. */
export const ANIMATIONS = ['none', 'fade', 'rise', 'drop', 'pan', 'pop', 'zoom', 'wipe', 'spin', 'bounce', 'blur', 'typewriter', 'panRight', 'flipIn', 'flipUp', 'wipeDown', 'reveal', 'swing', 'tumble', 'flicker', 'elastic', 'roll', 'drift', 'skew'];
/** Page transitions in presentations. */
export const PAGE_TRANSITIONS = ['none', 'fade', 'slide', 'push', 'zoom', 'flip', 'cover', 'dissolve'];
