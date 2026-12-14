// Every button in every popup window carries an icon. Each dialog is
// rendered in every state that shows different buttons (all Settings tabs,
// the password dialog for a protected and a plain PDF, an error with its
// details open, …) and each <button> must hold an <svg> — or, for a theme
// chip, its colour swatch, which is that button's picture.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { setLanguage } from '../src/i18n.js';
import {
  ErrorDialog, ProgressDialog, PromptDialog, PropertiesDialog, UnsavedDialog, SecurityDialog,
} from '../src/components/Dialogs.jsx';
import PrintDialog from '../src/components/PrintDialog.jsx';
import SettingsDialog from '../src/components/SettingsDialog.jsx';
import AboutDialog from '../src/components/AboutDialog.jsx';
import CaptureDialog from '../src/components/CaptureDialog.jsx';
import { DEFAULT_SETTINGS } from '../src/lib/settings.js';

beforeAll(async () => {
  await setLanguage('ko');
  if (typeof HTMLCanvasElement !== 'undefined') {
    HTMLCanvasElement.prototype.getContext = () => ({
      fillRect() {}, drawImage() {}, save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      strokeRect() {}, setLineDash() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData() {},
      fillStyle: '', strokeStyle: '', lineWidth: 1,
    });
  }
});

const noop = () => {};
const mockDoc = () => ({
  numPages: 3,
  getPage: vi.fn(async () => ({
    rotate: 0,
    getViewport: ({ scale = 1 } = {}) => ({ width: 80 * scale, height: 110 * scale, scale }),
    render: () => ({ promise: Promise.resolve() }),
    cleanup: vi.fn(),
  })),
  getMetadata: async () => ({ info: { Title: 't' } }),
});

// Buttons with no icon, named so a failure says which.
function bare() {
  return [...document.body.querySelectorAll('button')]
    .filter((b) => !b.querySelector('svg, .theme-swatch, img'))
    .map((b) => (b.getAttribute('aria-label') || b.textContent || b.title || b.className).trim());
}

const customTheme = { id: 'custom-lake', name: 'Lake', kind: 'dark', colors: { bg: '#102030', panel: '#1a3040', text: '#e8f0f8', accent: '#3aa0d8' } };

const CASES = [
  ['error', () => <ErrorDialog error={{ op: 'open', message: 'boom', detail: 'stack line' }} onClose={noop} />, () => {
    const more = [...document.body.querySelectorAll('button')].find((b) => /자세히|details/i.test(b.textContent));
    if (more) fireEvent.click(more);
  }],
  ['progress', () => <ProgressDialog task={{ kind: 'open', name: 'a.pdf', done: 1, total: 3 }} onCancel={noop} />],
  ['prompt url', () => <PromptDialog open kind="url" error="" onSubmit={noop} onClose={noop} />],
  ['prompt password', () => <PromptDialog open kind="password" error="" onSubmit={noop} onClose={noop} />],
  ['properties', () => <PropertiesDialog open doc={mockDoc()} onClose={noop} />],
  ['unsaved', () => <UnsavedDialog open onSave={noop} onDiscard={noop} onCancel={noop} />],
  ['security (protected)', () => <SecurityDialog open encrypted protection={{ mode: 'keep' }} onApply={noop} onClose={noop} />],
  ['security (plain)', () => <SecurityDialog open encrypted={false} protection={{ mode: 'keep' }} onApply={noop} onClose={noop} />],
  ['print', () => (
    <PrintDialog open doc={mockDoc()} numPages={3} pageNumber={1} settings={DEFAULT_SETTINGS}
      onChange={noop} onPrint={noop} onClose={noop} listPrinters={async () => [{ name: 'P1', isDefault: true }]} />
  )],
  ['about', () => <AboutDialog open onClose={noop} />],
  ['capture', () => (
    <CaptureDialog capture={{ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', page: 1, width: 10, height: 10 }}
      settings={DEFAULT_SETTINGS} onChange={noop} onCopy={noop} onSave={noop} onAddClip={noop} onClose={noop} />
  )],
  ['settings: theme editor open', () => (
    <SettingsDialog open initialTab="theme" settings={{ ...DEFAULT_SETTINGS, customThemes: [customTheme] }}
      onChange={noop} onClose={noop} onPickOpenDir={noop} onClearDirs={noop} onReset={noop} />
  ), () => {
    const add = [...document.body.querySelectorAll('[data-custom-theme-settings] button')].find((b) => b.title === '추가');
    fireEvent.click(add);
    expect(document.body.querySelector('.theme-editor-actions')).toBeTruthy();
  }],
  ...['appearance', 'theme', 'viewer', 'start', 'copy', 'files'].map((tab) => [`settings: ${tab}`, () => (
    <SettingsDialog open initialTab={tab}
      settings={{ ...DEFAULT_SETTINGS, customThemes: [customTheme], recentDirs: ['C:/docs'], recentFiles: [{ name: 'a.pdf', path: 'C:/a.pdf' }] }}
      onChange={noop} onClose={noop} onPickOpenDir={noop} onClearDirs={noop} onReset={noop} />
  )]),
];

describe('popup windows', () => {
  for (const [name, el, then] of CASES) {
    it(`${name}: every button has an icon`, async () => {
      render(el());
      await new Promise((r) => setTimeout(r, 30));
      then?.();
      expect(bare()).toEqual([]);
      cleanup();
    });
  }
});
