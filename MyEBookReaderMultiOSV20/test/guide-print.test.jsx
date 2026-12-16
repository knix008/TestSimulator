// The guide's print window: the app's own PrintDialog with the guide's pages
// in it, owned by the guide's window and not by the main one.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { setLanguage } from '../src/i18n.js';
import PrintDialog from '../src/components/PrintDialog.jsx';
import GuidePrint from '../src/components/GuidePrint.jsx';
import { guideContent, guideLanguage, guidePage } from '../src/lib/guide-doc.js';
import * as guideDoc from '../src/lib/guide-doc.js';
import {
  DEFAULT_SETTINGS, PRINT_SETTINGS_KEY, withPrintSettings, writePrintSettings,
} from '../src/lib/settings.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

const mockDoc = (numPages) => ({
  numPages,
  getPage: async () => ({
    rotate: 0, getViewport: ({ scale = 1 } = {}) => ({ width: 72 * scale, height: 105 * scale, scale }),
    render: () => ({ promise: Promise.resolve() }), cleanup() {},
  }),
});

describe('guide pages', () => {
  it('takes the text of both guides, without the contents list, pictures by full address', () => {
    for (const name of guideDoc.GUIDE_PAGES) {
      const { html, title } = guideContent(read('doc', name), 'http://app.test/doc/Guide.html');
      expect(title).toContain('MyEBookReader');
      expect(html).not.toMatch(/<nav|<script/);
      expect(html).toContain('id="print"');
      const srcs = [...html.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1]);
      expect(srcs.length).toBeGreaterThan(10);
      for (const s of srcs) expect(s).toMatch(/^http:\/\/app\.test\/doc\/images\//);
    }
  });

  it('opens only the two guides', () => {
    expect(guidePage('../x.html')).toBe('Guide.html');
    expect([guideLanguage('Guide.html'), guideLanguage('Guide.en.html')]).toEqual(['ko', 'en']);
  });
});

describe('guide print window', () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    await setLanguage('en');
    HTMLCanvasElement.prototype.getContext = () => ({ fillRect() {}, fillStyle: '' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.classList.remove('popout-dialog', 'guide-print');
  });

  it('shows the same print dialog, with no backdrop, on the guide\'s pages', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    render(<GuidePrint page="Guide.en.html" at="print" />);
    // The guide cannot be read here: the window says so instead of staying hidden.
    await waitFor(() => expect(document.querySelector('.err-message').textContent).toContain('HTTP 404'));

    const onPrint = vi.fn();
    const { container } = render(
      <PrintDialog
        open host={{ win: window, label: 'dialog-guide-print' }} doc={mockDoc(21)} numPages={21} pageNumber={17}
        settings={{ ...DEFAULT_SETTINGS }} onChange={() => {}} onPrint={onPrint} onClose={() => {}} busy={false}
      />,
    );
    expect(container.querySelector('.modal.print-modal')).toBeTruthy();
    expect(container.querySelector('.modal-backdrop')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /Current page/ }));
    fireEvent.click(container.querySelector('.btn.primary'));
    expect(onPrint).toHaveBeenCalledWith(expect.objectContaining({ pages: [17] }));
  });

  it('hands the print settings, and only those, to the main page', () => {
    writePrintSettings({ ...DEFAULT_SETTINGS, printScope: 'custom', theme: 'nope', printer: 'x' });
    const value = localStorage.getItem(PRINT_SETTINGS_KEY);
    expect(Object.keys(JSON.parse(value)).every((k) => /^print[A-Z]/.test(k))).toBe(true);
    const next = withPrintSettings({ ...DEFAULT_SETTINGS, theme: 'light' }, value);
    expect([next.printScope, next.theme]).toEqual(['custom', 'light']);
    expect(withPrintSettings(DEFAULT_SETTINGS, 'broken')).toBe(DEFAULT_SETTINGS);
  });

  it('is owned by the guide\'s window, so the main window is not brought forward', () => {
    const host = read('src-tauri', 'src', 'lib.rs');
    const command = host.slice(host.indexOf('async fn win_open_guide_print'), host.indexOf('fn win_set_theme_kind'));
    expect(command).toContain('.parent(&guide)');
    expect(command).not.toContain('MAIN');
    expect(read('src-tauri', 'src', 'popout.rs')).toContain('if label == GUIDE_PRINT { crate::GUIDE } else { crate::MAIN }');
  });
});
