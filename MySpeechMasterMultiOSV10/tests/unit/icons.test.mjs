// Unit tests for src/js/render/iconLib.js (no framework: throw on failure).
import { ICONS, ICON_CATS, iconSvg } from '../../src/js/render/iconLib.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

function balanced(svg, where) {
  const stack = [];
  const re = /<(\/?)([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"<]*")*)\s*(\/?)>/g;
  let last = 0, m;
  while ((m = re.exec(svg))) {
    assert(!/[<>]/.test(svg.slice(last, m.index)), `${where}: stray markup`);
    last = re.lastIndex;
    if (m[4]) continue;
    if (m[1]) assert(stack.pop() === m[2], `${where}: mismatched </${m[2]}>`);
    else stack.push(m[2]);
  }
  assert(last === svg.length && !stack.length, `${where}: unbalanced`);
}

export const tests = [
  {
    name: 'icon catalogue: about 120+ icons, every icon has svg, category and ko/en names',
    run: async () => {
      const names = Object.keys(ICONS);
      assert(names.length >= 120, `only ${names.length} icons`);
      const cats = new Set(ICON_CATS.map((c) => c.id));
      for (const c of ICON_CATS) assert(c.ko && c.en, `category ${c.id} names`);
      const used = new Set();
      for (const n of names) {
        const ic = ICONS[n];
        assert(/^[a-z0-9-]+$/.test(n), `${n}: name format`);
        assert(cats.has(ic.cat), `${n}: unknown category ${ic.cat}`);
        assert(ic.ko && ic.en, `${n}: names`);
        assert(typeof ic.svg === 'string' && ic.svg.startsWith('<') && ic.svg.length > 10, `${n}: svg`);
        assert(!/NaN|undefined/.test(ic.svg), `${n}: bad value`);
        used.add(ic.cat);
      }
      for (const c of cats) assert(used.has(c), `empty category ${c}`);
      for (const req of ['user', 'team', 'chat', 'mail', 'phone', 'calendar', 'clock', 'check', 'cross', 'star', 'heart', 'flag', 'home',
        'building', 'globe', 'map-pin', 'car', 'plane', 'ship', 'rocket', 'lightbulb', 'gear', 'chart-bar', 'chart-line', 'chart-pie',
        'target', 'trophy', 'money', 'cart', 'lock', 'key', 'shield', 'cloud', 'database', 'server', 'laptop', 'phone-mobile', 'wifi',
        'battery', 'camera', 'image', 'video', 'music', 'mic', 'book', 'graduation', 'pencil', 'document', 'folder', 'search', 'filter',
        'link', 'share', 'download', 'upload', 'refresh', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'play', 'pause', 'leaf',
        'tree', 'sun', 'moon', 'water', 'fire', 'bolt', 'puzzle', 'handshake', 'idea', 'warning', 'info', 'question', 'bell', 'gift',
        'coffee', 'medical'])
        assert(ICONS[req], `missing ${req}`);
    },
  },
  {
    name: 'iconSvg builds a balanced svg with colour and size',
    run: async () => {
      for (const n of Object.keys(ICONS)) {
        const s = iconSvg(n, '#ff0000', 48);
        assert(s.startsWith('<svg') && s.includes('viewBox="0 0 24 24"') && s.includes('stroke="#ff0000"') && s.includes('width="48"'), `${n}: wrapper`);
        balanced(s, n);
      }
      assert(iconSvg('user', '#000', '100%').includes('width="100%"'), 'percent size');
      assert(iconSvg('does-not-exist').includes(ICONS.question.svg), 'fallback icon');
      assert(!iconSvg('user', '"><script>').includes('<script>'), 'colour sanitised');
    },
  },
];
