// Coloured icons (after MyPDFViewer's): every icon has a colour family with
// a dark and a light shade, and takes the text colour on accent backgrounds.
import { describe, it, expect } from 'vitest';
import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import * as Icons from '../src/components/Icons.jsx';
import { applyTheme } from '../src/lib/settings.js';
import '../src/i18n.js';

const css = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'src', 'App.css'), 'utf8');

// Icons drawn in the text colour on purpose: window buttons and small marks.
const PLAIN = new Set(['IconChevron', 'IconMore', 'IconMinimize', 'IconMaximize', 'IconRestore']);
// Already in full colour: the language flags.
const FLAGS = new Set(['IconFlag']);

describe('coloured icons', () => {
  const icons = Object.entries(Icons).filter(([name, C]) => /^Icon/.test(name) && typeof C === 'function' && !FLAGS.has(name));

  it('gives every icon a colour family', () => {
    expect(icons.length).toBeGreaterThan(80);
    for (const [name, Icon] of icons) {
      const { container, unmount } = render(<Icon />);
      const hue = container.querySelector('svg').getAttribute('data-hue');
      if (PLAIN.has(name)) expect(hue, name).toBeNull();
      else expect(Icons.ICON_HUES, name).toContain(hue);
      unmount();
    }
  });

  it('colours the start-screen background buttons too', () => {
    for (const [id, Icon] of Object.entries(Icons.BG_ICONS)) {
      const { container, unmount } = render(<Icon />);
      expect(Icons.ICON_HUES, id).toContain(container.querySelector('svg').getAttribute('data-hue'));
      unmount();
    }
  });

  it('has a dark and a light shade for every family', () => {
    for (const hue of Icons.ICON_HUES) {
      expect(css, hue).toMatch(new RegExp(`svg\\[data-hue='${hue}'\\]\\s*\\{\\s*color: var\\(--ic-${hue}\\)`));
      expect(css.match(new RegExp(`--ic-${hue}:`, 'g')), hue).toHaveLength(2);
    }
    expect(css).toMatch(/:root\[data-theme-kind='light'\]\s*\{[^}]*--ic-blue/);
  });

  it('takes the text colour on accent backgrounds', () => {
    for (const sel of ['.tbtn.active svg[data-hue]', '.btn.primary svg[data-hue]', '.bg-chip.active svg[data-hue]', '.modal-x:hover svg[data-hue]']) {
      expect(css, sel).toContain(sel);
    }
  });

  it('marks the theme dark or light for the icon shades', () => {
    applyTheme('light');
    expect(document.documentElement.getAttribute('data-theme-kind')).toBe('light');
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme-kind')).toBe('dark');
  });
});
