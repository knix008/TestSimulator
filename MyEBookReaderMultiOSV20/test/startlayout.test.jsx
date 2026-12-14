// The start screen's card board (after MyPDFViewer's): a fixed title card,
// cards one under another that can be moved and resized, Auto arrange, the
// get-started tiles, and the item menus.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '../src/i18n.js';
import { setLanguage } from '../src/i18n.js';
import StartScreen from '../src/components/StartScreen.jsx';
import { DEFAULT_SETTINGS, normalize } from '../src/lib/settings.js';

const renderStart = (props = {}) => {
  const onSettings = vi.fn();
  const utils = render(<StartScreen settings={DEFAULT_SETTINGS} entries={[]} onSettings={onSettings} {...props} />);
  return { ...utils, onSettings };
};

describe('StartScreen card board', () => {
  beforeEach(async () => { await setLanguage('ko'); });

  it('has a fixed title card with no move handle and no resize corner', () => {
    const { container } = renderStart();
    const hero = container.querySelector('.start-hero');
    expect(hero).toBeTruthy();
    expect(hero.closest('.start-board')).toBeNull();
    expect(hero.querySelector('[data-card-handle], .card-handle, [data-card-resize], .card-resize')).toBeNull();
    expect(hero.hasAttribute('data-card')).toBe(false);
  });

  it('puts every other section on the card board, one under another by default', () => {
    const { container } = renderStart();
    const cards = [...container.querySelectorAll('.start-board > .start-card')];
    expect(cards.map((c) => c.dataset.card)).toEqual(['begin', 'recent', 'library', 'background', 'tips']);
    let lastRow = -1;
    for (const card of cards) {
      expect(card.querySelector(`[data-card-handle="${card.dataset.card}"]`), card.dataset.card).toBeTruthy();
      expect(card.querySelector(`[data-card-resize="${card.dataset.card}"]`), card.dataset.card).toBeTruthy();
      expect(card.style.gridColumn, card.dataset.card).toBe('1 / span 3');
      const row = Number(card.style.gridRow.split('/')[0]);
      expect(row, card.dataset.card).toBeGreaterThan(lastRow);
      lastRow = row;
    }
  });

  it('starts over from a layout saved by the old screen', () => {
    const old = {
      hero: { x: 0, y: 0, w: 1000, h: 110 }, begin: { x: 0, y: 126, w: 300, h: 400 },
      library: { x: 316, y: 126, w: 400, h: 450 }, bg: { x: 732, y: 126, w: 268, h: 600 },
    };
    const { container } = renderStart({ settings: { ...DEFAULT_SETTINGS, startLayout: old } });
    const cards = [...container.querySelectorAll('.start-board > .start-card')];
    expect(cards.map((c) => c.dataset.card)).toEqual(['begin', 'recent', 'library', 'background', 'tips']);
    for (const card of cards) expect(card.style.gridColumn).toBe('1 / span 3');
  });

  it('has an auto-arrange button that puts the cards back one under another', () => {
    const saved = { version: 1, cards: { tips: { col: 0, row: 0, w: 3, h: 8, fit: true } } };
    const { onSettings } = renderStart({ settings: { ...DEFAULT_SETTINGS, startLayout: saved } });
    const button = screen.getByRole('button', { name: /자동 정렬/ });
    expect(button.closest('.start-tools')).toBeTruthy();
    fireEvent.click(button);
    const layout = onSettings.mock.calls.at(-1)[0]().startLayout;
    expect(layout.version).toBe(1);
    const order = ['begin', 'recent', 'library', 'background', 'tips'];
    for (const id of order) expect(layout.cards[id]).toMatchObject({ col: 0, w: 3 });
    for (let i = 1; i < order.length; i++) expect(layout.cards[order[i]].row).toBeGreaterThan(layout.cards[order[i - 1]].row);
  });

  it('keeps cards full width when moved or resized', async () => {
    const { place, cardsOf } = await import('../src/lib/startlayout.js');
    const ids = ['begin', 'recent', 'library'];
    const cards = cardsOf(null, ids, { begin: 1, recent: 1, library: 1 });
    for (const id of ids) expect(cards[id]).toMatchObject({ col: 0, w: 3 });
    const moved = place(cards, 'library', { col: 2, row: 0 });
    expect(moved.library).toMatchObject({ col: 0, row: 0, w: 3 });
    expect(moved.begin.row).toBeGreaterThanOrEqual(moved.library.h);
    const resized = place(cards, 'begin', { w: 1, h: 12, fit: false });
    expect(resized.begin).toMatchObject({ col: 0, w: 3, h: 12 });
  });

  it('keeps the arrangement in settings, dropping junk', () => {
    expect(DEFAULT_SETTINGS.startLayout).toBeNull();
    expect(normalize({ startLayout: 'x' }).startLayout).toBeNull();
    expect(normalize({ startLayout: [1] }).startLayout).toBeNull();
    expect(normalize({ startLayout: { version: 1, cards: {} } }).startLayout).toEqual({ version: 1, cards: {} });
  });

  it('opens Settings from the top-right tools', () => {
    const onOpenSettings = vi.fn();
    renderStart({ onOpenSettings });
    fireEvent.click(document.querySelector('[data-start-settings]'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('fills the get-started row with tiles that each do something', () => {
    const spies = {
      onOpenFile: vi.fn(), onOpenFolder: vi.fn(), onOpenUrl: vi.fn(), onOpenEntry: vi.fn(), onShowGallery: vi.fn(),
      onShowLibrary: vi.fn(), onBrowseFolders: vi.fn(), onOpenTheme: vi.fn(),
    };
    const entries = [{ path: '/a.epub', name: 'a.epub', openedAt: Date.now() }];
    const { container } = renderStart({ entries, ...spies });
    const tiles = [...container.querySelectorAll('.start-card-begin .start-tile')];
    expect(tiles).toHaveLength(8);
    for (const tile of tiles) { expect(tile.querySelector('svg[data-hue]')).toBeTruthy(); fireEvent.click(tile); }
    for (const [name, fn] of Object.entries(spies)) expect(fn, name).toHaveBeenCalled();
  });
});

describe('StartScreen item menus', () => {
  beforeEach(async () => { await setLanguage('ko'); });

  it('opens a menu for a recent row (as recent) and for a library book', () => {
    const entries = [{ path: 'C:/books/a.epub', name: 'a.epub', dir: 'C:/books', openedAt: 5, favorite: true }];
    const onEntryMenu = vi.fn();
    const { container } = render(<StartScreen settings={DEFAULT_SETTINGS} entries={entries} onEntryMenu={onEntryMenu} />);
    fireEvent.contextMenu(container.querySelector('.start-row'));
    expect(onEntryMenu).toHaveBeenLastCalledWith(expect.anything(), entries[0], { recent: true });
    fireEvent.contextMenu(container.querySelector('.start-library .book'));
    expect(onEntryMenu).toHaveBeenLastCalledWith(expect.anything(), entries[0]);
  });
});
