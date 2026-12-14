// The menu bar in the title bar: where it sits, that every title and command
// has an icon, and how the menus open, switch and run commands.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { setLanguage } from '../src/i18n.js';
import MenuBar from '../src/components/MenuBar.jsx';
import TitleBar from '../src/components/TitleBar.jsx';
import { appMenus } from '../src/lib/app-menus.js';
import { menuCtx } from './menu-ctx.js';

beforeEach(async () => { await setLanguage('en'); });

describe('menu bar', () => {
  it('sits right after the Home button in the title bar', () => {
    const { container } = render(<TitleBar title="a.pdf" onHome={() => {}} menus={appMenus(menuCtx())} />);
    const home = container.querySelector('[data-titlebar-home]');
    expect(home.nextElementSibling.classList.contains('menubar')).toBe(true);
    expect([...container.querySelectorAll('.menubar-item')].map((b) => b.textContent))
      .toEqual(['File', 'Edit', 'View', 'Go', 'Tools', 'Help']);
  });

  it('gives every menu title and every command an icon', () => {
    const menus = appMenus(menuCtx({ settings: { ...menuCtx().settings, recentFiles: [{ name: 'a.pdf', path: '/a.pdf' }] } }));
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

  it('greys out document commands with nothing open and ticks the current choices', () => {
    const { container } = render(<MenuBar menus={appMenus(menuCtx({ doc: null }))} />);
    fireEvent.click(container.querySelector('[data-menu="file"]'));
    const row = (name) => [...document.querySelectorAll('.menubar-pop .dd-item')].find((b) => b.textContent.includes(name));
    expect(row('Open').disabled).toBe(false);
    expect(row('Print').disabled).toBe(true);
    fireEvent.click(container.querySelector('[data-menu="tools"]'));
    expect(row('Text selection tool').getAttribute('aria-checked')).toBe('true');
  });

  it('lists recent files in the File menu', () => {
    const ctx = menuCtx({ settings: { ...menuCtx().settings, recentFiles: [{ name: 'report.pdf', path: '/x/report.pdf' }] } });
    const { container } = render(<MenuBar menus={appMenus(ctx)} />);
    fireEvent.click(container.querySelector('[data-menu="file"]'));
    fireEvent.click(screen.getByText('report.pdf'));
    expect(ctx.openRecent).toHaveBeenCalledWith(expect.objectContaining({ name: 'report.pdf' }));
  });
});

describe('toolbar file buttons', () => {
  it('has Open, Save and Print directly on the toolbar', async () => {
    const { default: Toolbar } = await import('../src/components/Toolbar.jsx');
    const { DEFAULT_SETTINGS } = await import('../src/lib/settings.js');
    const noop = () => {};
    const onSave = vi.fn();
    render(
      <Toolbar
        settings={DEFAULT_SETTINGS} doc={{ numPages: 1 }} pageNumber={1} numPages={1} scale={1}
        history={{ canUndo: false, canRedo: false }} tool="text" onTool={noop} panel="none"
        onOpen={noop} onOpenUrl={noop} onSave={onSave} onSaveAs={noop} onPrint={noop}
        onTheme={noop} onLang={noop} onOpenRecent={noop} onRemoveRecent={noop} onClearRecent={noop}
      />,
    );
    for (const name of ['Open', 'Save PDF', 'Print']) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'File' })).toBe(null);
    fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }));
    expect(onSave).toHaveBeenCalled();
  });
});

describe('toolbar rotate buttons', () => {
  it('are two plain buttons, rotate right then rotate left, with no drop-down', async () => {
    const { default: Toolbar } = await import('../src/components/Toolbar.jsx');
    const { DEFAULT_SETTINGS } = await import('../src/lib/settings.js');
    const noop = () => {};
    const onRotate = vi.fn();
    const { container } = render(
      <Toolbar
        settings={DEFAULT_SETTINGS} doc={{ numPages: 1 }} pageNumber={1} numPages={1} scale={1}
        history={{ canUndo: false, canRedo: false }} tool="text" onTool={noop} panel="none"
        onOpen={noop} onOpenUrl={noop} onSave={noop} onSaveAs={noop} onPrint={noop} onRotate={onRotate}
        onTheme={noop} onLang={noop} onOpenRecent={noop} onRemoveRecent={noop} onClearRecent={noop}
      />,
    );
    const group = container.querySelector('[data-rotate]');
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Rotate Right', 'Rotate Left']);
    expect(group.querySelector('.chevron, .menu-wrap')).toBe(null);
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect(onRotate.mock.calls).toEqual([[90], [-90]]);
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

  it('are one toggle group: exactly one on, usable with no document open', async () => {
    const { default: Toolbar } = await import('../src/components/Toolbar.jsx');
    const { DEFAULT_SETTINGS } = await import('../src/lib/settings.js');
    const noop = () => {};
    const props = {
      settings: DEFAULT_SETTINGS, doc: null, pageNumber: 1, numPages: 0, scale: 1,
      history: { canUndo: false, canRedo: false }, onTool: vi.fn(), panel: 'none',
      onOpen: noop, onOpenUrl: noop, onSave: noop, onPrint: noop, onRotate: noop,
      onTheme: noop, onLang: noop, onOpenRecent: noop, onRemoveRecent: noop, onClearRecent: noop,
    };
    const { container, rerender } = render(<Toolbar {...props} tool="text" />);
    const radios = () => [...container.querySelectorAll('[data-tool-picker] [role="radio"]')];
    const on = () => radios().filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.getAttribute('aria-label'));
    expect(radios()).toHaveLength(4);
    expect(radios().every((b) => !b.disabled)).toBe(true);
    expect(on()).toEqual(['Text']);
    fireEvent.click(radios()[2]);
    expect(props.onTool).toHaveBeenCalledWith('region');
    rerender(<Toolbar {...props} tool="region" />);
    expect(on()).toEqual(['Area']);
    expect(radios().filter((b) => b.classList.contains('active'))).toHaveLength(1);
  });
});
