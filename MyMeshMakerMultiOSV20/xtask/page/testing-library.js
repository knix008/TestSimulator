// render / cleanup / fireEvent for the component tests: React draws at once, into a box of its own.
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

const shown = [];

export function render(element) {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  flushSync(() => root.render(element));
  shown.push({ root, container });
  return { container, rerender: (next) => flushSync(() => root.render(next)) };
}

export function cleanup() {
  for (const { root, container } of shown.splice(0)) {
    flushSync(() => root.unmount());
    container.remove();
  }
}

export const fireEvent = {
  click: (target) => { flushSync(() => target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))); },
};
