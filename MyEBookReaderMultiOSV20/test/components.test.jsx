import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '../src/i18n.js';
import { setLanguage } from '../src/i18n.js';
import TitleBar from '../src/components/TitleBar.jsx';
import TabBar from '../src/components/TabBar.jsx';
import StatusBar from '../src/components/StatusBar.jsx';
import Toolbar, { HomeButton, AppButtons } from '../src/components/Toolbar.jsx';
import { PromptDialog, ErrorDialog, UnsavedDialog } from '../src/components/Dialogs.jsx';
import {
  IconOpen, IconPrint, IconSelectText, IconImage, IconMarquee, IconFlag, FlagKo, FlagEn,
  IconPageSingle, IconPageContinuous, IconPageSpread,
} from '../src/components/Icons.jsx';
import { THEMES, nextTheme, THEME_OPEN_SETTINGS } from '../src/lib/themes.js';
import ThemePopup from '../src/components/ThemePopup.jsx';
import { DEFAULT_SETTINGS, persistSettings } from '../src/lib/settings.js';
import buildInfo from '../src/build-info.json';

describe('TitleBar', () => {
  it('shows the product name, version and document title', () => {
    render(<TitleBar title="report.pdf •" />);
    expect(screen.getByText('MyEBookReader')).toBeTruthy();
    expect(screen.getByText(`v${buildInfo.version}`)).toBeTruthy();
    expect(screen.getByText('report.pdf •')).toBeTruthy();
  });

  it('hides window controls on the web', () => {
    const { container } = render(<TitleBar title="" />);
    expect(container.querySelector('.titlebar-controls')).toBe(null);
  });
});

describe('TabBar', () => {
  const tabs = [
    { id: 'a', name: 'one.pdf', path: '/one.pdf', dirty: false },
    { id: 'b', name: 'two.pdf', path: '/two.pdf', dirty: true },
  ];

  it('renders nothing when no documents are open', () => {
    const { container } = render(<TabBar tabs={[]} activeId={null} />);
    expect(container.querySelector('.tabbar')).toBe(null);
  });

  it('marks the active tab and shows a dirty dot', async () => {
    await setLanguage('en');
    render(<TabBar tabs={tabs} activeId="b" />);
    const items = screen.getAllByRole('tab');
    expect(items).toHaveLength(2);
    expect(items[1].className).toMatch(/active/);
    expect(items[1].className).toMatch(/dirty/);
    expect(items[1].textContent).toContain('two.pdf');
    expect(items[1].textContent).toContain('•');
  });

  it('selects a tab on click and closes from the close button', async () => {
    await setLanguage('en');
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<TabBar tabs={tabs} activeId="a" onSelect={onSelect} onClose={onClose} />);
    fireEvent.click(screen.getByText('two.pdf'));
    expect(onSelect).toHaveBeenCalledWith('b');
    fireEvent.click(screen.getAllByTitle(/Close this document/)[0]);
    expect(onClose).toHaveBeenCalledWith('a');
  });

  it('closes a tab on middle-click', () => {
    const onClose = vi.fn();
    render(<TabBar tabs={tabs} activeId="a" onClose={onClose} />);
    fireEvent(
      screen.getByText('one.pdf').closest('[role="tab"]'),
      new MouseEvent('auxclick', { button: 1, bubbles: true }),
    );
    expect(onClose).toHaveBeenCalledWith('a');
  });

  it('hides the overflow buttons when every tab fits', async () => {
    await setLanguage('en');
    render(<TabBar tabs={tabs} activeId="a" />);
    expect(document.querySelector('.tabbar-nav')).toBe(null);
  });

  function overflowStrip(scroller, { scrollWidth = 900, clientWidth = 240, scrollLeft = 0 } = {}) {
    let left = scrollLeft;
    Object.defineProperty(scroller, 'scrollWidth', { configurable: true, get: () => scrollWidth });
    Object.defineProperty(scroller, 'clientWidth', { configurable: true, get: () => clientWidth });
    Object.defineProperty(scroller, 'scrollLeft', {
      configurable: true,
      get: () => left,
      set: (v) => { left = v; },
    });
    scroller.scrollBy = vi.fn(({ left: delta }) => {
      left += delta;
      fireEvent.scroll(scroller);
    });
    scroller.scrollTo = vi.fn(({ left: next }) => {
      left = next;
      fireEvent.scroll(scroller);
    });
    fireEvent.scroll(scroller);
    return {
      get left() { return left; },
    };
  }

  it('shows < > on the right when tabs overflow and scrolls the strip', async () => {
    await setLanguage('en');
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), name: `doc-${i}.pdf`, path: `/${i}.pdf`, dirty: false,
    }));
    render(<TabBar tabs={many} activeId="0" />);
    const scroller = document.querySelector('.tabbar-scroll');
    const state = overflowStrip(scroller);
    const prev = screen.getByTitle('Previous tabs');
    const next = screen.getByTitle('Next tabs');
    expect(document.querySelector('.tabbar-nav')).toBeTruthy();
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(scroller.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: 168, behavior: 'smooth' }));
    expect(state.left).toBeGreaterThan(0);
    expect(screen.getByTitle('Previous tabs').disabled).toBe(false);
  });

  it('disables the next button at the right end and scrolls back with <', async () => {
    await setLanguage('en');
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), name: `doc-${i}.pdf`, path: `/${i}.pdf`, dirty: false,
    }));
    render(<TabBar tabs={many} activeId="7" />);
    const scroller = document.querySelector('.tabbar-scroll');
    overflowStrip(scroller, { scrollLeft: 660 });
    expect(screen.getByTitle('Previous tabs').disabled).toBe(false);
    expect(screen.getByTitle('Next tabs').disabled).toBe(true);
    fireEvent.click(screen.getByTitle('Previous tabs'));
    expect(scroller.scrollBy).toHaveBeenCalledWith(expect.objectContaining({ left: -168 }));
  });

  it('labels the overflow buttons in Korean', async () => {
    await setLanguage('ko');
    const many = Array.from({ length: 6 }, (_, i) => ({
      id: String(i), name: `문서${i}.pdf`, path: `/${i}.pdf`, dirty: false,
    }));
    render(<TabBar tabs={many} activeId="0" />);
    overflowStrip(document.querySelector('.tabbar-scroll'));
    expect(screen.getByTitle('이전 탭')).toBeTruthy();
    expect(screen.getByTitle('다음 탭')).toBeTruthy();
    expect(screen.getByRole('tablist').getAttribute('aria-label')).toBe('열린 문서');
  });

  it('does not select a tab when its close button is clicked', () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<TabBar tabs={tabs} activeId="a" onSelect={onSelect} onClose={onClose} />);
    fireEvent.click(screen.getAllByTitle(/Close this document|이 문서를 닫습니다/)[1]);
    expect(onClose).toHaveBeenCalledWith('b');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('ignores a right-button aux click', () => {
    const onClose = vi.fn();
    render(<TabBar tabs={tabs} activeId="a" onClose={onClose} />);
    fireEvent(
      screen.getByText('one.pdf').closest('[role="tab"]'),
      new MouseEvent('auxclick', { button: 2, bubbles: true }),
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('exposes the file path as the tab title', () => {
    render(<TabBar tabs={tabs} activeId="a" />);
    expect(screen.getByText('one.pdf').closest('[role="tab"]').title).toBe('/one.pdf');
  });

  it('scrolls the active tab into view when it sits off-screen', async () => {
    await setLanguage('en');
    const many = Array.from({ length: 8 }, (_, i) => ({
      id: String(i), name: `doc-${i}.pdf`, path: `/${i}.pdf`, dirty: false,
    }));
    const { rerender } = render(<TabBar tabs={many} activeId="0" />);
    const scroller = document.querySelector('.tabbar-scroll');
    overflowStrip(scroller, { scrollLeft: 0 });
    const last = [...scroller.querySelectorAll('[role="tab"]')].at(-1);
    Object.defineProperty(last, 'offsetLeft', { configurable: true, get: () => 720 });
    Object.defineProperty(last, 'offsetWidth', { configurable: true, get: () => 80 });
    rerender(<TabBar tabs={many} activeId="7" />);
    expect(scroller.scrollTo).toHaveBeenCalledWith({ left: 568 });
  });

  it('renders nothing when tabs is omitted', () => {
    const { container } = render(<TabBar />);
    expect(container.querySelector('.tabbar')).toBe(null);
  });
});

describe('StatusBar', () => {
  it('renders a ready status without a document', async () => {
    await setLanguage('en');
    render(
      <StatusBar
        file={null}
        doc={null}
        pageNumber={1}
        scale={1}
        selectionChars={0}
        dirty={false}
        history={{ depth: 0 }}
        message=""
      />,
    );
    expect(screen.getByText('Ready')).toBeTruthy();
    expect(screen.getByText('No document')).toBeTruthy();
  });
});

describe('PromptDialog URL validation', () => {
  it('rejects a non-http address', async () => {
    await setLanguage('en');
    const onSubmit = vi.fn();
    render(<PromptDialog open kind="url" error="" onSubmit={onSubmit} onClose={() => {}} />);
    const input = screen.getByPlaceholderText(/example.com/);
    fireEvent.change(input, { target: { value: 'ftp://x' } });
    fireEvent.click(screen.getByText('Open'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText(/http:\/\/ or https:\/\//)).toBeTruthy();
  });

  it('submits a trimmed https URL', async () => {
    await setLanguage('en');
    const onSubmit = vi.fn();
    render(<PromptDialog open kind="url" error="" onSubmit={onSubmit} onClose={() => {}} />);
    fireEvent.change(screen.getByPlaceholderText(/example.com/), {
      target: { value: '  https://cdn.example.com/a.pdf  ' },
    });
    fireEvent.click(screen.getByText('Open'));
    expect(onSubmit).toHaveBeenCalledWith('https://cdn.example.com/a.pdf');
  });
});

describe('UnsavedDialog', () => {
  it('asks Save / Don’t save / Cancel and reports the choice', async () => {
    await setLanguage('en');
    const onSave = vi.fn();
    const onDiscard = vi.fn();
    const onCancel = vi.fn();
    render(<UnsavedDialog open onSave={onSave} onDiscard={onDiscard} onCancel={onCancel} />);
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByText(/Highlights, bookmarks, comments/)).toBeTruthy();
    fireEvent.click(screen.getByText("Don't save"));
    expect(onDiscard).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Save'));
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('stays closed when open is false', () => {
    const { container } = render(
      <UnsavedDialog open={false} onSave={() => {}} onDiscard={() => {}} onCancel={() => {}} />,
    );
    expect(container.querySelector('.unsaved-modal')).toBe(null);
  });
});

describe('ErrorDialog', () => {
  it('shows the operation and the stripped message', async () => {
    await setLanguage('en');
    render(
      <ErrorDialog
        error={{ context: 'open', message: 'file is damaged', details: 'stack' }}
        onClose={() => {}}
      />,
    );
    expect(screen.getByText('file is damaged')).toBeTruthy();
    expect(document.querySelector('.err-context')?.textContent).toMatch(/opening a file/i);
  });
});

describe('Icons', () => {
  it('renders the selection-tool icons as SVG', () => {
    const { container } = render(
      <>
        <IconOpen />
        <IconPrint />
        <IconSelectText />
        <IconImage />
        <IconMarquee />
      </>,
    );
    expect(container.querySelectorAll('svg').length).toBe(5);
  });

  it('draws Korean and English flags for the language button', () => {
    const { container } = render(<><FlagKo /><FlagEn /><IconFlag lang="en" /></>);
    expect(container.querySelectorAll('svg.lang-flag').length).toBe(3);
    expect(container.innerHTML).toContain('#CD2E3A');
    expect(container.innerHTML).toContain('#012169');
    expect(container.innerHTML).toContain('#C8102E');
    expect(container.innerHTML).not.toContain('#3C3B6E');
  });

  it('gives single-page, continuous and two-page their own drawings', () => {
    const { container } = render(
      <>
        <IconPageSingle />
        <IconPageContinuous />
        <IconPageSpread />
      </>,
    );
    const svgs = [...container.querySelectorAll('svg')];
    expect(svgs).toHaveLength(3);
    const marks = svgs.map((s) => s.innerHTML);
    expect(new Set(marks).size).toBe(3);
  });
});

// Home sits in the title bar (with the menu bar — see menubar.test.jsx);
// theme, language, settings and About are at the toolbar's right end.
function TopButtons(props) {
  return (<><HomeButton {...props} /><AppButtons {...props} /></>);
}

describe('Toolbar theme split button', () => {
  const noop = () => {};
  const history = {
    canUndo: false, canRedo: false, undo: noop, redo: noop,
  };

  function renderBar(onTheme = vi.fn()) {
    render(
      <TopButtons
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }}
        doc={null}
        pageNumber={1}
        numPages={0}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={history}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={noop}
        onBookmarks={noop}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={noop}
        onSearch={noop}
        onTogglePanel={noop}
        onTheme={onTheme}
        onLang={noop}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
      />,
    );
    return onTheme;
  }

  it('cycles to the next theme when the theme icon is clicked', async () => {
    await setLanguage('en');
    const onTheme = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Theme' }));
    expect(onTheme).toHaveBeenCalledWith(nextTheme('dark'));
    expect(screen.queryByRole('option', { name: /nord/i })).toBeNull();
  });

  it('opens a picker from the chevron so a theme can be chosen', async () => {
    await setLanguage('en');
    const onTheme = renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a colour theme from the list' }));
    expect(screen.getByRole('option', { name: /nord/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: /nord/i }));
    expect(onTheme).toHaveBeenCalledWith('nord');
  });

  it('closes the picker when the pointer moves away', async () => {
    await setLanguage('en');
    renderBar();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a colour theme from the list' }));
    expect(screen.getByRole('option', { name: /nord/i })).toBeTruthy();
    fireEvent.pointerMove(document.body);
    await waitFor(() => {
      expect(screen.queryByRole('option', { name: /nord/i })).toBeNull();
    });
  });
});

describe('Toolbar language flags', () => {
  it('toggles the language when the flag is clicked, without a picker', async () => {
    await setLanguage('en');
    const onLang = vi.fn();
    const noop = () => {};
    render(
      <TopButtons
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark', lang: 'en' }}
        doc={null}
        pageNumber={1}
        numPages={0}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={noop}
        onBookmarks={noop}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={noop}
        onSearch={noop}
        onTogglePanel={noop}
        onTheme={noop}
        onLang={onLang}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
      />,
    );
    expect(document.querySelector('.lang-flag')).toBeTruthy();
    // English UI shows the Korean flag (the language you switch to).
    expect(document.body.innerHTML).toContain('#CD2E3A');
    expect(document.body.innerHTML).not.toContain('#012169');
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    expect(onLang).toHaveBeenCalledTimes(1);
    expect(onLang).toHaveBeenCalledWith();
    expect(screen.queryByRole('option', { name: /한국어/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Choose a language/ })).toBeNull();
  });

  it('shows the Union Jack while the UI is Korean', async () => {
    await setLanguage('ko');
    const noop = () => {};
    render(
      <TopButtons
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark', lang: 'ko' }}
        doc={null}
        pageNumber={1}
        numPages={0}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={noop}
        onBookmarks={noop}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={noop}
        onSearch={noop}
        onTogglePanel={noop}
        onTheme={noop}
        onLang={noop}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
      />,
    );
    expect(document.body.innerHTML).toContain('#012169');
    expect(document.body.innerHTML).not.toContain('#CD2E3A');
  });
});

describe('Toolbar panel buttons', () => {
  it('leaves comments, bookmarks and search to the left panel and offers gallery and library, with no separate favorites button', async () => {
    await setLanguage('en');
    const onComments = vi.fn();
    const onBookmarks = vi.fn();
    const onSearch = vi.fn();
    const onGallery = vi.fn();
    const onLibrary = vi.fn();
    const noop = () => {};
    render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }}
        doc={{ numPages: 2 }}
        pageNumber={1}
        numPages={2}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={onComments}
        onBookmarks={onBookmarks}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={noop}
        onSearch={onSearch}
        onTogglePanel={noop}
        onTheme={noop}
        onLang={noop}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
        onGallery={onGallery}
        onLibrary={onLibrary}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Comments' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bookmarks' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Find' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Opened files' }));
    expect(screen.queryByRole('button', { name: 'Library list' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Library' }));
    expect(onGallery).toHaveBeenCalledTimes(1);
    expect(onLibrary).toHaveBeenCalledTimes(1);
    expect(onComments).not.toHaveBeenCalled();
    expect(onBookmarks).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    // Print is a toolbar button too, right after the selection tools.
    expect(screen.getByRole('button', { name: 'Print' })).toBeTruthy();
    // The panel fold buttons moved to the title bar.
    expect(screen.queryByRole('button', { name: 'Document info' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sidebar' })).toBeNull();
  });

  it('lets the toolbar pick single page, continuous or two-page view', async () => {
    await setLanguage('en');
    const onLayout = vi.fn();
    const noop = () => {};
    render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'continuous' }}
        doc={{ numPages: 4 }}
        pageNumber={1}
        numPages={4}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={noop}
        onBookmarks={noop}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={onLayout}
        onSearch={noop}
        onTogglePanel={noop}
        onTheme={noop}
        onLang={noop}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Single page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuous' }));
    fireEvent.click(screen.getByRole('button', { name: 'Two pages' }));
    expect(onLayout).toHaveBeenNthCalledWith(1, 'single');
    expect(onLayout).toHaveBeenNthCalledWith(2, 'continuous');
    expect(onLayout).toHaveBeenNthCalledWith(3, 'spread');
    expect(screen.getAllByRole('button', { name: 'Single page' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Continuous' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Two pages' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Reading' })).toBeNull();
    expect(screen.queryByRole('button', { name: '읽기' })).toBeNull();
  });

  it('leaves the page-turn effect to the View menu', async () => {
    await setLanguage('en');
    const onPageEffect = vi.fn();
    const noop = () => {};
    render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'single', pageEffect: 'flip' }}
        doc={{ numPages: 4 }}
        pageNumber={1}
        numPages={4}
        scale={1}
        hasSelection={false}
        dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text"
        onTool={noop}
        panel="none"
        onOpen={noop}
        onOpenUrl={noop}
        onOpenRecent={noop}
        onRemoveRecent={noop}
        onClearRecent={noop}
        onSave={noop}
        onSaveAs={noop}
        onCopyText={noop}
        onSelectPage={noop}
        onExtractImages={noop}
        onExportText={noop}
        onHighlight={noop}
        onComment={noop}
        onComments={noop}
        onBookmarks={noop}
        onBookmark={noop}
        onGoToPage={noop}
        onZoom={noop}
        onZoomMode={noop}
        onRotate={noop}
        onLayout={noop}
        onPageEffect={onPageEffect}
        onSearch={noop}
        onTogglePanel={noop}
        onTheme={noop}
        onLang={noop}
        onSettings={noop}
        onAbout={noop}
        onPrint={noop}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Flip' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Page turn' })).toBeNull();
    expect(onPageEffect).not.toHaveBeenCalled();
  });

  it('shows the page-turn arrows only in paged layouts, and never a page-turn control', async () => {
    await setLanguage('en');
    const noop = () => {};
    const props = {
      doc: { numPages: 4 },
      pageNumber: 1,
      numPages: 4,
      scale: 1,
      hasSelection: false,
      dirty: false,
      history: { canUndo: false, canRedo: false, undo: noop, redo: noop },
      tool: 'text',
      onTool: noop,
      panel: 'none',
      onOpen: noop,
      onOpenUrl: noop,
      onOpenRecent: noop,
      onRemoveRecent: noop,
      onClearRecent: noop,
      onSave: noop,
      onSaveAs: noop,
      onCopyText: noop,
      onSelectPage: noop,
      onExtractImages: noop,
      onExportText: noop,
      onHighlight: noop,
      onComment: noop,
      onComments: noop,
      onBookmarks: noop,
      onBookmark: noop,
      onGoToPage: noop,
      onZoom: noop,
      onZoomMode: noop,
      onRotate: noop,
      onLayout: noop,
      onPageEffect: noop,
      onSearch: noop,
      onTogglePanel: noop,
      onTheme: noop,
      onLang: noop,
      onSettings: noop,
      onAbout: noop,
      onPrint: noop,
    };
    const { rerender } = render(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'continuous', pageEffect: 'flip' }} />,
    );
    expect(screen.queryByRole('group', { name: 'Page turn' })).toBeNull();
    // The row must not change with the view, or the window's minimum width does.
    expect(screen.getByRole('button', { name: 'Previous Page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next Page' })).toBeTruthy();
    rerender(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'single', pageEffect: 'flip' }} />,
    );
    expect(screen.queryByRole('group', { name: 'Page turn' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Previous Page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next Page' })).toBeTruthy();
    rerender(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'spread', pageEffect: 'flip' }} />,
    );
    expect(screen.queryByRole('group', { name: 'Page turn' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Previous Page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next Page' })).toBeTruthy();
  });

  it('locks window-fit zoom in single-page view and offers fit modes while scrolling', async () => {
    await setLanguage('ko');
    const noop = () => {};
    const props = {
      doc: { numPages: 4 },
      pageNumber: 1,
      numPages: 4,
      scale: 1,
      hasSelection: false,
      dirty: false,
      history: { canUndo: false, canRedo: false, undo: noop, redo: noop },
      tool: 'text',
      onTool: noop,
      panel: 'none',
      onOpen: noop,
      onOpenUrl: noop,
      onOpenRecent: noop,
      onRemoveRecent: noop,
      onClearRecent: noop,
      onSave: noop,
      onSaveAs: noop,
      onCopyText: noop,
      onSelectPage: noop,
      onExtractImages: noop,
      onExportText: noop,
      onHighlight: noop,
      onComment: noop,
      onComments: noop,
      onBookmarks: noop,
      onBookmark: noop,
      onGoToPage: noop,
      onZoom: noop,
      onZoomMode: noop,
      onRotate: noop,
      onLayout: noop,
      onPageEffect: noop,
      onSearch: noop,
      onTogglePanel: noop,
      onTheme: noop,
      onLang: noop,
      onSettings: noop,
      onAbout: noop,
      onPrint: noop,
    };
    const { rerender } = render(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'continuous' }} />,
    );
    const zoom = screen.getByLabelText('확대 비율');
    expect(zoom.disabled).toBe(false);
    expect(screen.getByRole('option', { name: '화면 맞춤' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '폭 맞춤' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '높이 맞춤' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '원본 크기' })).toBeTruthy();
    rerender(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'single', zoomMode: 'fit-page' }} />,
    );
    expect(screen.getByLabelText('확대 비율').disabled).toBe(false);
    rerender(
      <Toolbar {...props} settings={{ ...DEFAULT_SETTINGS, theme: 'dark', pageLayout: 'spread', zoomMode: 'fit-page' }} />,
    );
    expect(screen.getByLabelText('확대 비율').disabled).toBe(false);
  });
});

describe('ThemePopup', () => {
  beforeEach(() => {
    persistSettings({ ...DEFAULT_SETTINGS });
  });

  afterEach(() => {
    delete window.desktopAPI;
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.cssText = '';
    document.documentElement.classList.remove('theme-popup');
    document.body.classList.remove('theme-popup');
  });

  it('lists every theme without a scrolling container', () => {
    const pickTheme = vi.fn();
    window.desktopAPI = { isDesktop: true, win: { pickTheme, setPopupSize: vi.fn() } };
    const { container } = render(<ThemePopup current="nord" />);
    expect(screen.getAllByRole('option')).toHaveLength(THEMES.length);
    // Custom (with Settings) on top, then Dark, then Light — one under the other.
    const order = [...container.querySelectorAll('[data-theme-sec]')].map((e) => e.dataset.themeSec);
    expect(order).toEqual(['custom', 'dark', 'light']);
    expect(container.querySelector('[data-theme-sec="dark"] .dd-list.two').querySelectorAll('[role=option]')).toHaveLength(20);
    expect(container.querySelector('[data-theme-sec="light"] .dd-list.two').querySelectorAll('[role=option]')).toHaveLength(20);
    fireEvent.click(container.querySelector('[data-theme-settings]'));
    expect(pickTheme).toHaveBeenCalledWith(THEME_OPEN_SETTINGS);
    fireEvent.click(screen.getByRole('option', { name: /ember/i }));
    expect(pickTheme).toHaveBeenCalledWith('ember');
  });

  it('lists saved custom themes under Custom', () => {
    persistSettings({
      ...DEFAULT_SETTINGS,
      customThemes: [{
        id: 'custom-lake',
        name: 'Lake',
        kind: 'dark',
        colors: { bg: '#102030', panel: '#1a3040', text: '#e8f0f8', accent: '#3aa0d8' },
      }],
    });
    const pickTheme = vi.fn();
    window.desktopAPI = { isDesktop: true, win: { pickTheme, setPopupSize: vi.fn() } };
    const { container } = render(<ThemePopup current="custom-lake" />);
    expect(screen.getAllByRole('option')).toHaveLength(THEMES.length + 1);
    expect(container.querySelectorAll('[data-theme-sec="custom"] [role=option]')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Lake' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: 'Lake' }));
    expect(pickTheme).toHaveBeenCalledWith('custom-lake');
  });
});

describe('theme swatches stay unique', () => {
  it('does not reuse the same 3-stop bar triple', () => {
    const keys = THEMES.map((t) => t.bars.join(','));
    expect(new Set(keys).size).toBe(THEMES.length);
  });
});

describe('Toolbar recent files', () => {
  it('adds a recent PDF to the library, or takes it out, from the Open drop-down', async () => {
    await setLanguage('ko');
    const noop = () => {};
    const onToggleFavorite = vi.fn();
    const recentFiles = [
      { path: 'C:\\d\\a.pdf', name: 'a.pdf', dir: 'C:\\d' },
      { path: 'C:\\d\\b.pdf', name: 'b.pdf', dir: 'C:\\d' },
      { path: 'C:\\d\\w.pdfvw', name: 'w.pdfvw', dir: 'C:\\d' },
    ];
    render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark', recentFiles }}
        doc={null} pageNumber={1} numPages={0} scale={1} hasSelection={false} dirty={false}
        history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text" onTool={noop} panel="none"
        onOpen={noop} onOpenUrl={noop} onOpenRecent={noop} onRemoveRecent={noop} onClearRecent={noop}
        onSave={noop} onSaveAs={noop} onCopyText={noop} onSelectPage={noop} onExtractImages={noop}
        onExportText={noop} onHighlight={noop} onComment={noop} onBookmark={noop} onGoToPage={noop}
        onZoom={noop} onZoomMode={noop} onRotate={noop} onLayout={noop} onTogglePanel={noop}
        onTheme={noop} onLang={noop} onSettings={noop} onAbout={noop} onPrint={noop}
        isFavoritePath={(p) => p.endsWith('a.pdf')}
        onToggleFavorite={onToggleFavorite}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '최근 파일' }));
    const stars = document.querySelectorAll('.dd-list .row-fav');
    expect(stars).toHaveLength(2); // not for the .pdfvw workspace
    expect(stars[0].getAttribute('aria-label')).toBe('서재에서 빼기');
    expect(stars[1].getAttribute('aria-label')).toBe('서재에 추가');
    fireEvent.click(stars[1]);
    expect(onToggleFavorite).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'b.pdf' }), true);
    fireEvent.click(stars[0]);
    expect(onToggleFavorite).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'a.pdf' }), false);
  });
});

describe('title bar and toolbar split the app-level buttons', () => {
  const noop = () => {};
  const common = {
    settings: { ...DEFAULT_SETTINGS, theme: 'dark' }, doc: null, pageNumber: 1, numPages: 0, scale: 1,
    hasSelection: false, dirty: false, history: { canUndo: false, canRedo: false, undo: noop, redo: noop },
    tool: 'text', onTool: noop, panel: 'none', onCopyText: noop, onSelectPage: noop, onExtractImages: noop,
    onHighlight: noop, onComment: noop, onComments: noop, onBookmarks: noop, onBookmark: noop,
    onGoToPage: noop, onZoom: noop, onZoomMode: noop, onRotate: noop, onLayout: noop, onSearch: noop,
    onTogglePanel: noop, onToggleInfo: noop, onTheme: noop,
  };

  const appButtons = (onAbout = noop) => (
    <AppButtons settings={DEFAULT_SETTINGS} onTheme={noop} onLang={noop} onAbout={onAbout} onSettings={noop} />
  );

  it('puts theme, language, settings and About at the right end of the toolbar, and keeps Home and the menus out', async () => {
    await setLanguage('en');
    const onAbout = vi.fn();
    const { container } = render(<Toolbar {...common} appButtons={appButtons(onAbout)} />);
    const right = container.querySelector('.toolbar-right');
    const labels = [...right.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label'));
    for (const name of ['Theme', 'Language', 'Settings', 'About']) expect(labels, name).toContain(name);
    expect(labels.indexOf('Settings')).toBeLessThan(labels.indexOf('About'));
    for (const name of ['Home', 'File', 'Help']) {
      expect(container.querySelector(`button[aria-label="${name}"]`)).toBe(null);
    }
    fireEvent.click(right.querySelector('button[aria-label="About"]'));
    expect(onAbout).toHaveBeenCalled();
  });

  it('shows Home and the menu bar in the title bar, with the two panel fold buttons last before the window buttons', async () => {
    await setLanguage('en');
    const menus = [{ id: 'file', label: 'File', items: [] }, { id: 'help', label: 'Help', items: [] }];
    const onTogglePanel = vi.fn();
    const onToggleInfo = vi.fn();
    const { container, rerender } = render(
      <TitleBar title="book.epub" left={<HomeButton onHome={noop} />} menus={menus} panelOpen onTogglePanel={onTogglePanel} onToggleInfo={onToggleInfo} />,
    );
    const left = container.querySelector('.titlebar-actions.left');
    expect(left.querySelector('button[aria-label="Home"]')).toBeTruthy();
    expect(left.nextElementSibling.classList.contains('menubar')).toBe(true);
    expect([...container.querySelectorAll('.menubar-item')].map((b) => b.textContent)).toEqual(['File', 'Help']);
    for (const name of ['Theme', 'Language', 'Settings', 'About']) {
      expect(container.querySelector(`.titlebar button[aria-label="${name}"]`)).toBe(null);
    }
    const fold = container.querySelector('[data-panel-fold]');
    expect(fold.getAttribute('aria-label')).toBe('Collapse the left panel');
    // Left panel, then the document info panel, then only the window buttons.
    const info = fold.nextElementSibling;
    expect(info.hasAttribute('data-info-fold')).toBe(true);
    expect(info.getAttribute('aria-label')).toBe('Expand the document info panel');
    const next = info.nextElementSibling;
    expect(next == null || next.classList.contains('titlebar-controls')).toBe(true);
    fireEvent.click(fold);
    expect(onTogglePanel).toHaveBeenCalledTimes(1);
    fireEvent.click(info);
    expect(onToggleInfo).toHaveBeenCalledTimes(1);
    rerender(<TitleBar title="book.epub" menus={menus} panelOpen={false} onTogglePanel={onTogglePanel} infoOpen onToggleInfo={onToggleInfo} />);
    expect(container.querySelector('[data-info-fold]').getAttribute('aria-label')).toBe('Collapse the document info panel');
  });

  it('keeps every title bar button out of the window drag area', async () => {
    // A button inside the drag area gets no click: the window does — a quick
    // second click maximizes it. Each group of buttons must be no-drag.
    const fs = await import('node:fs');
    const css = fs.readFileSync('src/App.css', 'utf8');
    const rule = (sel) => (css.match(new RegExp(`(^|\\n)\\${sel}\\s*\\{([^}]*)\\}`)) || [])[2] || '';
    expect(rule('.titlebar')).toMatch(/app-region:\s*drag/);
    for (const sel of ['.titlebar-actions', '.menubar', '.titlebar-folds', '.titlebar-controls']) {
      expect(rule(sel), sel).toMatch(/-webkit-app-region:\s*no-drag/);
    }
    const { container } = render(<TitleBar title="x" menus={[{ id: 'f', label: 'F', items: [] }]} left={<HomeButton onHome={noop} />} onTogglePanel={noop} onToggleInfo={noop} />);
    const groups = ['titlebar-actions', 'menubar', 'titlebar-folds', 'titlebar-controls'];
    for (const btn of container.querySelectorAll('.titlebar button')) {
      expect(groups.some((g) => btn.closest(`.${g}`)), btn.getAttribute('aria-label')).toBe(true);
    }
    expect(container.querySelector('[data-panel-fold]').getAttribute('aria-label')).toBe('Expand the left panel');
    expect(container.querySelector('[data-panel-fold]').getAttribute('aria-expanded')).toBe('false');
  });
});

describe('menus on tabs and start-screen items', () => {
  it('opens a menu for a document tab', () => {
    const onTabMenu = vi.fn();
    const tabs = [{ id: 't1', name: 'a.epub', path: 'C:/books/a.epub' }];
    const { container } = render(<TabBar tabs={tabs} activeId="t1" onSelect={() => {}} onClose={() => {}} onTabMenu={onTabMenu} />);
    fireEvent.contextMenu(container.querySelector('.doctab'));
    expect(onTabMenu).toHaveBeenCalledWith(expect.anything(), tabs[0]);
  });
});

describe('rotate buttons', () => {
  it('shows rotate right and rotate left as two buttons, not a drop-down', async () => {
    await setLanguage('en');
    const noop = () => {};
    const onRotate = vi.fn();
    const { container } = render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }} doc={{ numPages: 3 }} pageNumber={1} numPages={3} scale={1}
        hasSelection={false} dirty={false} history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text" onTool={noop} panel="none" onCopyText={noop} onSelectPage={noop} onExtractImages={noop}
        onHighlight={noop} onComment={noop} onComments={noop} onBookmarks={noop} onBookmark={noop}
        onGoToPage={noop} onZoom={noop} onZoomMode={noop} onRotate={onRotate} onLayout={noop} onSearch={noop}
        onTogglePanel={noop} onToggleInfo={noop}
      />,
    );
    const group = container.querySelector('[role=group][aria-label="Rotate"]');
    const buttons = group.querySelectorAll('button');
    expect(buttons).toHaveLength(2);
    expect(group.querySelector('.chevron')).toBe(null);
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    expect(onRotate.mock.calls).toEqual([[90], [-90]]);
  });

  it('starts with Open, Save and Print, before the selection tools', async () => {
    await setLanguage('en');
    const noop = () => {};
    const onPrint = vi.fn();
    const { container } = render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }} doc={{ numPages: 3 }} pageNumber={1} numPages={3} scale={1}
        hasSelection={false} dirty={false} history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text" onTool={noop} panel="none" onCopyText={noop} onSelectPage={noop} onExtractImages={noop}
        onHighlight={noop} onComment={noop} onComments={noop} onBookmarks={noop} onBookmark={noop}
        onGoToPage={noop} onZoom={noop} onZoomMode={noop} onRotate={noop} onLayout={noop} onSearch={noop}
        onTogglePanel={noop} onToggleInfo={noop} onPrint={onPrint} onOpen={noop} onSave={noop}
      />,
    );
    const file = container.querySelector('[data-file-group]');
    expect(container.querySelector('.toolbar-scroll').firstElementChild).toBe(file);
    const names = [...file.querySelectorAll('button[aria-label]')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Open', 'Recent', 'Save', 'Print']);
    fireEvent.click(file.querySelector('button[aria-label="Print"]'));
    expect(onPrint).toHaveBeenCalledTimes(1);
    // The four tools come after it, and work before a book is open.
    expect(file.nextElementSibling.nextElementSibling.classList.contains('tool-picker')).toBe(true);
  });

  it('lets a tool be picked before a book is open', async () => {
    await setLanguage('en');
    const noop = () => {};
    const onTool = vi.fn();
    const { container } = render(
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }} doc={null} pageNumber={1} numPages={0} scale={1}
        hasSelection={false} dirty={false} history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text" onTool={onTool} panel="none" onCopyText={noop} onSelectPage={noop} onExtractImages={noop}
        onHighlight={noop} onComment={noop} onComments={noop} onBookmarks={noop} onBookmark={noop}
        onGoToPage={noop} onZoom={noop} onZoomMode={noop} onRotate={noop} onLayout={noop} onSearch={noop}
        onTogglePanel={noop} onToggleInfo={noop}
      />,
    );
    const radios = container.querySelectorAll('[data-tool-picker] [role=radio]');
    expect(radios).toHaveLength(4);
    for (const r of radios) expect(r.disabled).toBe(false);
    expect([...radios].filter((r) => r.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    fireEvent.click(radios[2]);
    expect(onTool).toHaveBeenCalledWith('region');
  });
});
