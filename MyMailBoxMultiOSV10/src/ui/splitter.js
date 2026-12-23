// A line between two panes that is dragged to size one of them. Double click: back to where it was at first.
const value = (v) => (typeof v === 'function' ? v() : v);

export function splitter(line, { get, set, done, min = 100, max = 1000, vertical = false, inverse = false }) {
  let first = null;
  line.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const up = value(vertical);
    const sign = value(inverse) ? -1 : 1;
    const start = up ? event.clientY : event.clientX;
    const from = get();
    first ??= from;
    let size = from;
    document.body.classList.add(up ? 'splitting-v' : 'splitting');
    const move = (e) => {
      size = Math.round(Math.min(Math.max(value(min), value(max)), Math.max(value(min), from + sign * ((up ? e.clientY : e.clientX) - start))));
      set(size);
    };
    const end = () => {
      document.body.classList.remove('splitting', 'splitting-v');
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      if (size !== from) done(size);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
  });
  line.addEventListener('dblclick', () => { if (first !== null) { set(first); done(first); } });
}
