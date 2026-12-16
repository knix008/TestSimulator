// Export: what a book can be exported to, every writer read back by this
// reader's own parsers, and the ways in — the toolbar button, the File menu
// item and the window. Pages are drawn by a real browser only, so the formats
// that need drawn pages are checked here with a comic, whose pages are pictures.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PDFDocument } from 'pdf-lib';
import { setLanguage } from '../src/i18n.js';
import { openEbookDocument } from '../src/lib/ebook/document.js';
import { openBook } from '../src/lib/ebook/book.js';
import { palmDocDecompress } from '../src/lib/ebook/mobi.js';
import { exportDocument } from '../src/lib/export/index.js';
import {
  EXPORT_TARGETS, exportTargetsFor, contentChoices, drawsPages, exportFileName,
} from '../src/lib/export/targets.js';
import { palmDocCompress } from '../src/lib/export/mobi.js';
import { pageParagraphs } from '../src/lib/export/page-text.js';
import { writeMarkup } from '../src/lib/export/markup.js';
import ExportDialog from '../src/components/ExportDialog.jsx';
import Toolbar from '../src/components/Toolbar.jsx';
import { appMenus } from '../src/lib/app-menus.js';
import { DEFAULT_SETTINGS } from '../src/lib/settings.js';
import { menuCtx } from './menu-ctx.js';
import { sampleBytes } from './helpers/samples.mjs';

const flow = (format, more = {}) => ({ isEbook: true, reflowable: true, format, ...more });
const ids = (doc) => exportTargetsFor(doc).map((t) => t.id);

describe('export targets', () => {
  it('offers a text book every format but its own', () => {
    expect(ids(flow('epub'))).toEqual(['pdf', 'mobi', 'fb2', 'cbz', 'html', 'md', 'txt']);
    expect(ids({ numPages: 3 })).toEqual(['epub', 'mobi', 'fb2', 'cbz', 'html', 'md', 'txt']);
    expect(ids(null)).toEqual([]);
  });

  it('offers a comic no text formats', () => {
    expect(ids({ isEbook: true, format: 'cbz' })).toEqual(['epub', 'pdf', 'mobi', 'fb2', 'html']);
  });

  it('lets a KF8 book become a MOBI one, but not a MOBI book again', () => {
    expect(ids(flow('mobi', { formatLabel: 'AZW3 (KF8)' }))).toContain('mobi');
    expect(ids(flow('mobi', { formatLabel: 'MOBI' }))).not.toContain('mobi');
  });

  it('asks for text or pictures only where both are possible', () => {
    expect(contentChoices({ numPages: 3 }, 'epub')).toEqual(['text', 'pictures']);
    expect(contentChoices({ numPages: 3 }, 'txt')).toEqual(['text']);
    expect(contentChoices(flow('epub'), 'mobi')).toEqual(['text']);
    expect(contentChoices(flow('epub'), 'pdf')).toEqual(['pictures']);
    expect(drawsPages(flow('epub'), 'pdf', 'pictures')).toBe(true);
    expect(drawsPages({ isEbook: true, format: 'cbz' }, 'pdf', 'pictures')).toBe(false);
  });

  it('names the file after the book and never after the open file itself', () => {
    expect(exportFileName('C:\\books\\My Book.epub', 'pdf')).toBe('My Book.pdf');
    expect(exportFileName('책.fb2.zip', 'epub')).toBe('책.epub');
    expect(exportFileName('a.MOBI', 'mobi')).toBe('a-export.mobi');
    expect(exportFileName('', 'txt')).toBe('book.txt');
  });
});

// A book as the app holds it. Laying it out needs a browser; a text export
// reads only its source.
const flowDoc = async (name, data = sampleBytes(name)) => {
  const source = await openBook({ data, name });
  return {
    isEbook: true, reflowable: true, format: source.format, formatLabel: source.formatLabel, numPages: 1, book: source,
    getMetadata: async () => ({ info: {} }),
  };
};
const reopen = async (bytes, name) => {
  const book = await openBook({ data: bytes, name });
  const html = Array.from({ length: book.sectionCount }, (_, i) => book.source.loadSection(i, { resolveSrc: (p) => p }).html).join('\n');
  return { book, html, text: new DOMParser().parseFromString(html, 'text/html').body.textContent.replace(/\s+/g, ' ') };
};

describe('export writers', () => {
  // jsdom decodes no pictures: one that has to be re-encoded becomes a stub.
  beforeEach(() => {
    vi.stubGlobal('Image', class { set src(_) { setTimeout(() => this.onload(), 0); } });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect() {}, drawImage() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done({
      type, arrayBuffer: async () => Uint8Array.of(0xff, 0xd8, 0xff, 0xd9).buffer,
    }));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it.each(['epub', 'mobi', 'fb2', 'html', 'md', 'txt'])('writes an AZW3 book as %s that this reader opens, text intact', async (format) => {
    const doc = await flowDoc('sample.azw3');
    const bytes = await exportDocument(doc, { format, name: 'sample.azw3', labels: { contents: 'Contents' } });
    expect(bytes.constructor.name).toBe('Uint8Array');
    const { text } = await reopen(bytes, `sample.${format}`);
    for (const words of ['첫 장', '둘째 장', 'Bookmarks, highlights and notes are kept in a reading']) expect(text).toContain(words);
  });

  it('keeps the title, the contents and the pictures in EPUB and MOBI', async () => {
    for (const format of ['epub', 'mobi']) {
      const doc = await flowDoc('sample.azw3');
      const { book, html } = await reopen(await exportDocument(doc, { format, name: 'sample.azw3' }), `a.${format}`);
      expect(book.meta.title, format).toBe(doc.book.meta.title);
      expect(JSON.stringify(book.toc), format).toContain('둘째 장');
      expect(html, format).toMatch(/<img/);
    }
  });

  it('does not print the <title> of an AZW3 chapter as text', async () => {
    const doc = await flowDoc('sample.azw3');
    const text = new TextDecoder().decode(await exportDocument(doc, { format: 'md', name: 'sample.azw3' }));
    expect(text.split('MyEBookReader 는')[0].split('첫 장 — 열기').length - 1).toBe(1);
  });

  it('points MOBI links before a heading, not inside it', () => {
    const root = document.createElement('div');
    root.innerHTML = '<p>a</p><h1><a id="one"></a>One</h1><p>b <b id="two">c</b></p>';
    const out = writeMarkup(root, { id: (x) => x, href: () => '', src: () => '', mobi: true });
    expect(out.map((x) => (typeof x === 'string' ? x : `[${x.anchor}]`)).join('')).toBe('<p>a</p>[one]<h1>One</h1><p>b [two]<b>c</b></p>');
  });

  it('writes Markdown whose punctuation reads back as the same text', async () => {
    const line = '1. *not* a _list_ [x] `y` # z | \\ <b>';
    const doc = await flowDoc('a.html', new TextEncoder().encode(`<h1>T</h1><p>${line.replace('<', '&lt;')}</p>`));
    const { text } = await reopen(await exportDocument(doc, { format: 'md', name: 'a.html' }), 'a.md');
    expect(text).toContain(line);
  });

  it('puts a comic into PDF and EPUB with a page per picture', async () => {
    const doc = await openEbookDocument({ data: sampleBytes('sample.cbz'), name: 'sample.cbz' });
    const pdf = await PDFDocument.load(await exportDocument(doc, { format: 'pdf', name: 'sample.cbz' }));
    expect(pdf.getPageCount()).toBe(doc.numPages);
    const { html } = await reopen(await exportDocument(doc, { format: 'epub', name: 'sample.cbz' }), 'a.epub');
    expect((html.match(/<(img|image)\b/g) || []).length).toBeGreaterThanOrEqual(doc.numPages);
    await doc.destroy();
  });

  it('puts highlights of the reading into the PDF', async () => {
    const doc = await openEbookDocument({ data: sampleBytes('sample.cbz'), name: 'sample.cbz' });
    const workspace = {
      annotations: [{ id: 'h', kind: 'highlight', page: 1, color: '#ffe066', rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.05 }], text: 'x' }], bookmarks: [],
    };
    const pdf = await PDFDocument.load(await exportDocument(doc, { format: 'pdf', name: 'a.cbz', workspace }));
    expect(pdf.getPage(0).node.Annots()?.size()).toBe(1);
    await doc.destroy();
  });

  it('refuses a text export of a book that is pictures only, and a format that is not offered', async () => {
    const page = {
      getViewport: () => ({ width: 100, height: 100, transform: [1, 0, 0, -1, 0, 100] }), getTextContent: async () => ({ items: [] }), rotate: 0,
    };
    const scan = { numPages: 1, getPage: async () => page, getOutline: async () => null, getMetadata: async () => ({ info: {} }) };
    await expect(exportDocument(scan, { format: 'txt' })).rejects.toMatchObject({ code: 'NO_TEXT' });
    await expect(exportDocument(scan, { format: 'docx' })).rejects.toThrow('cannot be exported');
  });

  it('stops when the reader cancels', async () => {
    const stop = new AbortController();
    stop.abort();
    const doc = await flowDoc('sample.azw3');
    await expect(exportDocument(doc, { format: 'epub', signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('compresses MOBI text so that the reader unpacks the same bytes', () => {
    const text = new TextEncoder().encode('가나다 abc abc abc  the the the\u0001\u0002 '.repeat(90)).slice(0, 4096);
    const packed = palmDocCompress(text);
    expect(packed.length).toBeLessThan(text.length / 2);
    expect([...palmDocDecompress(packed)]).toEqual([...text]);
  });
});

describe('paragraphs from a fixed page', () => {
  const viewport = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const page = (...lines) => ({
    items: lines.map(([str, y, size = 10, width = 500]) => ({ str, width, height: size, transform: [size, 0, 0, size, 50, y], hasEOL: true })),
  });

  it('joins the lines of a paragraph and keeps a heading apart', () => {
    const out = pageParagraphs(page(['Chapter One', 740, 20, 150], ['The quick brown', 700], ['fox jumps com-', 686], ['pletely over.', 672, 10, 200]), viewport);
    expect(out.map((p) => [p.heading, p.text])).toEqual([[true, 'Chapter One'], [false, 'The quick brown fox jumps completely over.']]);
  });

  it('mends a Korean word broken between lines when the page has it whole', () => {
    const out = pageParagraphs(page(['글이 다시 묶여야 하며 또 묶여', 700], ['야 합니다 그리고 다음', 686], ['줄도 있습니다', 672]), viewport);
    expect(out[0].text).toBe('글이 다시 묶여야 하며 또 묶여야 합니다 그리고 다음 줄도 있습니다');
  });

  it('drops the page number at the edge of a page', () => {
    expect(pageParagraphs(page(['Body text.', 400], ['- 12 -', 20, 10, 30]), viewport).map((p) => p.text)).toEqual(['Body text.']);
  });
});

describe('export window', () => {
  beforeEach(() => setLanguage('en'));
  const show = (doc, more = {}) => {
    const onExport = vi.fn();
    render(<ExportDialog open doc={doc} fileName="Book.epub" onExport={onExport} onClose={() => {}} {...more} />);
    return onExport;
  };
  const pick = (id) => fireEvent.click(document.querySelector(`[data-export-format="${id}"]`));
  const go = () => fireEvent.click(document.querySelector('.export-modal .btn.primary'));

  it('exports to the chosen format', () => {
    const onExport = show(flow('epub'));
    pick('pdf');
    expect(screen.getByText(/Book\.pdf/)).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'High' }));
    go();
    expect(onExport).toHaveBeenCalledWith({ format: 'pdf', content: 'pictures', quality: 'high' });
  });

  it('asks about text or pictures for a PDF, and about quality only for pictures', () => {
    const onExport = show({ numPages: 2 });
    expect(document.querySelector('[data-export-field="quality"]')).toBe(null);
    fireEvent.click(screen.getByRole('radio', { name: /Page pictures/ }));
    expect(document.querySelector('[data-export-field="quality"]')).toBeTruthy();
    pick('txt');
    expect(document.querySelector('[data-export-field]')).toBe(null);
    go();
    expect(onExport).toHaveBeenCalledWith({ format: 'txt', content: 'text', quality: 'standard' });
  });

  it('has an icon on every button and no raw keys, in both languages', async () => {
    for (const lng of ['ko', 'en']) {
      await setLanguage(lng);
      const { unmount } = render(<ExportDialog open doc={{ numPages: 2 }} fileName="a.pdf" onExport={() => {}} onClose={() => {}} />);
      const modal = document.querySelector('.export-modal');
      for (const b of modal.querySelectorAll('button')) expect(b.querySelector('svg'), b.textContent).toBeTruthy();
      expect(modal.textContent).not.toMatch(/export\.\w/);
      expect(document.querySelectorAll('[data-export-format]')).toHaveLength(EXPORT_TARGETS.length - 1);
      unmount();
    }
  });
});

describe('ways to the export window', () => {
  beforeEach(() => setLanguage('en'));

  it('has an Export button after Print in the toolbar, off without a book', () => {
    const noop = () => {};
    const onExport = vi.fn();
    const bar = (doc) => (
      <Toolbar
        settings={{ ...DEFAULT_SETTINGS, theme: 'dark' }} doc={doc} pageNumber={1} numPages={3} scale={1}
        hasSelection={false} dirty={false} history={{ canUndo: false, canRedo: false, undo: noop, redo: noop }}
        tool="text" onTool={noop} panel="none" onCopyText={noop} onSelectPage={noop} onExtractImages={noop}
        onHighlight={noop} onComment={noop} onComments={noop} onBookmarks={noop} onBookmark={noop}
        onGoToPage={noop} onZoom={noop} onZoomMode={noop} onRotate={noop} onLayout={noop} onSearch={noop}
        onTogglePanel={noop} onToggleInfo={noop} onPrint={noop} onOpen={noop} onSave={noop} onExport={onExport}
      />
    );
    const { container, rerender } = render(bar({ numPages: 3 }));
    const names = [...container.querySelectorAll('[data-file-group] button[aria-label]')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Open', 'Recent', 'Save', 'Print', 'Export']);
    const button = container.querySelector('[data-file-group] button[aria-label="Export"]');
    expect(button.querySelector('svg')).toBeTruthy();
    fireEvent.click(button);
    expect(onExport).toHaveBeenCalledTimes(1);
    rerender(bar(null));
    expect(container.querySelector('[data-file-group] button[aria-label="Export"]').disabled).toBe(true);
  });

  it('has an Export item in the File menu with its shortcut, off without a book', () => {
    const openExport = vi.fn();
    const item = (more) => appMenus(menuCtx({ openExport, ...more })).find((m) => m.id === 'file').items
      .find((x) => /^Export to Another Format/.test(x?.label || ''));
    const on = item({ doc: { numPages: 3 } });
    expect(on.keys).toBe('Ctrl+E');
    expect(on.disabled).toBe(false);
    on.onClick();
    expect(openExport).toHaveBeenCalledTimes(1);
    expect(item({ doc: null }).disabled).toBe(true);
  });
});
