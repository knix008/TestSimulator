// The menu bar in the title bar: where it sits, that every title and command
// has an icon, and how the menus open, switch and run commands.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { setLanguage } from '../src/i18n.js';
import MenuBar from '../src/components/MenuBar.jsx';
import TitleBar from '../src/components/TitleBar.jsx';
import { HomeButton } from '../src/components/Toolbar.jsx';
import { appMenus } from '../src/lib/app-menus.js';
import { menuCtx } from './menu-ctx.js';

beforeEach(async () => { await setLanguage('en'); });

describe('menu bar', () => {
  it('sits right after the Home button in the title bar', () => {
    const { container } = render(
      <TitleBar title="a.epub" left={<HomeButton onHome={() => {}} />} menus={appMenus(menuCtx())} />,
    );
    const home = container.querySelector('.titlebar-actions.left');
    expect(home.querySelector('button[aria-label="Home"]')).toBeTruthy();
    expect(home.nextElementSibling.classList.contains('menubar')).toBe(true);
    expect([...container.querySelectorAll('.menubar-item')].map((b) => b.textContent))
      .toEqual(['File', 'Edit', 'View', 'Go', 'Tools', 'Help']);
  });

  it('gives every menu title and every command an icon', () => {
    const menus = appMenus(menuCtx({
      settings: { ...menuCtx().settings, recentFiles: [{ name: 'a.epub', path: '/a.epub' }] },
      bookFontSize: 18, isDesktop: true,
    }));
    for (const m of menus) {
      expect(m.icon, m.id).toBeTruthy();
      for (const it of m.items.filter((x) => x && !x.sep && !x.head)) expect(it.icon, `${m.id}: ${it.label}`).toBeTruthy();
    }
    const { container } = render(<MenuBar menus={menus} />);
    for (const b of container.querySelectorAll('.menubar-item')) expect(b.querySelector('svg')).toBeTruthy();
    for (const m of menus) {
      fireEvent.click(container.querySelector(`[data-menu="${m.id}"]`));
      const rows = document.querySelectorAll('.menubar-pop .dd-item');
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(r.querySelector('.dd-icon svg'), r.textContent).toBeTruthy();
      fireEvent.click(container.querySelector(`[data-menu="${m.id}"]`));
    }
  });

  it('translates every label (no raw keys)', async () => {
    for (const lng of ['en', 'ko']) {
      await setLanguage(lng);
      const menus = appMenus(menuCtx({ bookFontSize: 18, isDesktop: true }));
      for (const m of menus) {
        expect(m.label).not.toMatch(/^[a-z]+\.[a-zA-Z.]+$/);
        for (const it of m.items) {
          const text = it.label || it.head;
          if (text) expect(text, `${lng} ${m.id}`).not.toMatch(/^[a-z]+\.[a-zA-Z.]+…?$/);
        }
      }
    }
  });

  it('opens on click, switches on hover, runs a command and closes', () => {
    const ctx = menuCtx();
    const { container } = render(<MenuBar menus={appMenus(ctx)} />);
    fireEvent.click(screen.getByRole('menuitem', { name: 'File' }));
    expect(document.querySelector('[data-menu-pop="file"]')).toBeTruthy();
    fireEvent.mouseEnter(container.querySelector('[data-menu="view"]'));
    expect(document.querySelector('[data-menu-pop="view"]')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'ArrowRight' });
    expect(document.querySelector('[data-menu-pop="go"]')).toBeTruthy();
    fireEvent.click(screen.getByText('Last Page'));
    expect(ctx.goToPage).toHaveBeenCalledWith(3);
    expect(document.querySelector('.menubar-pop')).toBe(null);
  });

  it('closes on Escape and on a click outside', () => {
    const { container } = render(<div><MenuBar menus={appMenus(menuCtx())} /><p data-outside>x</p></div>);
    fireEvent.click(container.querySelector('[data-menu="edit"]'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.querySelector('.menubar-pop')).toBe(null);
    fireEvent.click(container.querySelector('[data-menu="edit"]'));
    fireEvent.mouseDown(container.querySelector('[data-outside]'));
    expect(document.querySelector('.menubar-pop')).toBe(null);
  });

  it('greys out book commands with nothing open and ticks the current choices', () => {
    const { container } = render(<MenuBar menus={appMenus(menuCtx({ doc: null }))} />);
    fireEvent.click(container.querySelector('[data-menu="file"]'));
    const row = (name) => [...document.querySelectorAll('.menubar-pop .dd-item')].find((b) => b.textContent.includes(name));
    expect(row('Open').disabled).toBe(false);
    expect(row('Print').disabled).toBe(true);
    fireEvent.click(container.querySelector('[data-menu="tools"]'));
    expect(row('Text selection tool').getAttribute('aria-checked')).toBe('true');
  });

  it('lists recent files and the picture-folder opener in the File menu', () => {
    const ctx = menuCtx({ settings: { ...menuCtx().settings, recentFiles: [{ name: 'novel.epub', path: '/x/novel.epub' }] } });
    const { container } = render(<MenuBar menus={appMenus(ctx)} />);
    fireEvent.click(container.querySelector('[data-menu="file"]'));
    fireEvent.click(screen.getByText('novel.epub'));
    expect(ctx.openRecent).toHaveBeenCalledWith(expect.objectContaining({ name: 'novel.epub' }));
    fireEvent.click(container.querySelector('[data-menu="file"]'));
    fireEvent.click(screen.getByText('Open Folder'));
    expect(ctx.openFolder).toHaveBeenCalled();
  });

  it('offers the page-turn effect in the View menu, only for paged layouts', () => {
    const ctx = menuCtx({ settings: { ...menuCtx().settings, pageLayout: 'single', pageEffect: 'flip' } });
    const { container } = render(<MenuBar menus={appMenus(ctx)} />);
    fireEvent.click(container.querySelector('[data-menu="view"]'));
    const row = (name) => [...document.querySelectorAll('.menubar-pop .dd-item')].find((b) => b.textContent.startsWith(name));
    expect(row('Flip').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(row('Slide'));
    expect(ctx.setPageEffect).toHaveBeenCalledWith('slide');
    const scrolled = appMenus(menuCtx()).find((m) => m.id === 'view').items.find((it) => it.label === 'Slide');
    expect(scrolled.disabled).toBe(true);
  });

  it('offers larger and smaller text only for books the reader lays out itself', () => {
    const view = (over) => appMenus(menuCtx(over)).find((m) => m.id === 'view').items.map((it) => it.label);
    expect(view({ bookFontSize: null })).not.toContain('Larger text');
    const ctx = menuCtx({ bookFontSize: 18 });
    const larger = appMenus(ctx).find((m) => m.id === 'view').items.find((it) => it.label === 'Larger text');
    larger.onClick();
    expect(ctx.stepBookFont).toHaveBeenCalledWith(1);
  });

  it('puts About in the Help menu', () => {
    const ctx = menuCtx();
    const { container } = render(<MenuBar menus={appMenus(ctx)} />);
    fireEvent.click(container.querySelector('[data-menu="help"]'));
    fireEvent.click(screen.getByText('About…'));
    expect(ctx.openAbout).toHaveBeenCalled();
  });
});

describe('selection tools', () => {
  it('start as Text at every launch, whatever the last run picked', async () => {
    const { launchSettings, LAUNCH_TOOL } = await import('../src/lib/view.js');
    expect(LAUNCH_TOOL).toBe('text');
    for (const last of ['image', 'region', 'read', 'text']) {
      expect(launchSettings({ tool: last, zoomMode: 'actual', theme: 'nord' })).toEqual({ tool: 'text', zoomMode: 'fit-page', theme: 'nord' });
    }
  });
});
