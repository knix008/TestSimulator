// The user's guide pictures: `cargo xtask shots` opens the app in a headless browser, sets the
// language, then runs each scene here and photographs the window (or the part a scene returns).
// The pictures go to doc/images/<language>/<name>.png; the guide links them as images/<language>/….
// The office editors' scenes and the tutorial's step pictures are in test/guide-shots-office.js.
import { scenes as officeScenes, tutorial, tidyOffice } from './guide-shots-office.js';

const app = () => globalThis.__myomnidocs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const rectOf = (el, pad = 0) => {
  const r = el.getBoundingClientRect();
  return { x: Math.max(0, r.left - pad), y: Math.max(0, r.top - pad), width: r.width + pad * 2, height: r.height + pad * 2 };
};

/** Closes whatever a scene left open (dialogs, menus) and leaves the editor on a document. */
async function tidy() {
  await tidyOffice();
  for (const button of document.querySelectorAll('.dialog-overlay [data-dialog-button="cancel"], .dialog-overlay [data-dialog-button="close"]')) button.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await sleep(150);
}

/** A document from a template (a report: headings, a table, a list), in the editor. */
async function sampleDocument() {
  const a = app();
  const list = a.state.templates ?? [];
  const pick = list.find((tpl) => tpl.id === 'report') ?? list.find((tpl) => tpl.id !== 'blank');
  if (pick) await a.newFromTemplate(pick.id); else await a.newDocument();
  await sleep(500);
  return a.view();
}

/** Selects some words of the first long paragraph. */
function selectWords(body) {
  const p = [...body.querySelectorAll('p')].find((el) => el.textContent.trim().length > 30) ?? body.querySelector('p');
  const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const node = walker.nextNode();
  if (!node) return;
  const range = document.createRange();
  range.setStart(node, 0);
  range.setEnd(node, Math.min(node.length, 18));
  getSelection().removeAllRanges();
  getSelection().addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
}

const wordScenes = [
  ['start', 'the start page', async () => {
    const a = app();
    if (!a.state.showStart) await a.showStartPage();
    await sleep(1500);
  }],
  ['editor', 'the editor with a document', async () => {
    const a = app();
    await sampleDocument();
    a.updateSettings({ leftOpen: true, leftTab: 'outline', rightOpen: true, rightTab: 'format', bottomOpen: true, bottomTab: 'history' }, { quiet: true });
    await sleep(400);
  }],
  ['format', 'formatting selected text in the Format panel', async () => {
    const a = app();
    a.updateSettings({ rightOpen: true, rightTab: 'format' }, { quiet: true });
    selectWords(a.view().body);
    await sleep(500);
    const panel = document.querySelector('#right-panel');
    const r = panel.getBoundingClientRect();
    return { x: r.left - 520, y: 0, width: r.width + 520, height: Math.min(innerHeight, 700) };
  }],
  ['insert', 'the Insert tab of the left panel', async () => {
    const a = app();
    a.updateSettings({ leftOpen: true, leftTab: 'insert' }, { quiet: true });
    await sleep(300);
    document.querySelector('[data-insert-kind="tools"]')?.click();
    await sleep(300);
    const panel = document.querySelector('#left-panel');
    const r = panel.getBoundingClientRect();
    return { x: 0, y: r.top - 4, width: r.right + 4, height: Math.min(r.height + 4, 640) };
  }],
  ['symbols', 'symbols and emoji in the Insert tab', async () => {
    document.querySelector('[data-insert-kind="emoji"]')?.click();
    await sleep(300);
    const panel = document.querySelector('#left-panel');
    const r = panel.getBoundingClientRect();
    return { x: 0, y: r.top - 4, width: r.right + 4, height: Math.min(r.height + 4, 520) };
  }],
  ['shapes', 'shapes in the Insert tab, and a shape with its eight handles', async () => {
    const a = app();
    document.querySelector('[data-insert-kind="shapes"]')?.click();
    await sleep(300);
    const v = a.view();
    const p = [...v.body.querySelectorAll('p')].find((el) => el.textContent.trim().length > 40) ?? v.body.querySelector('p');
    p.scrollIntoView({ block: 'center' });
    const placed = [];
    for (const [kind, dx, dy] of [['cloud', 20, 0], ['rightarrow', 170, 10], ['star', 300, -6]]) {
      const range = document.createRange();
      range.setStart(p.firstChild?.nodeType === 3 ? p.firstChild : p, 0);
      range.collapse(true);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      a.api.insertShape(kind === 'rightarrow' ? 'arrow' : kind);
      await sleep(150);
      const shape = v.object;
      if (!shape) continue;
      shape.dataset.shot = '1';
      v.nudgeObject(dx, dy);
      placed.push(shape);
    }
    v.layout();
    if (placed.length) v.selectObject(placed[placed.length - 1]);
    await sleep(400);
    const panel = document.querySelector('#left-panel');
    const page = placed[0]?.getBoundingClientRect();
    const r = panel.getBoundingClientRect();
    const right = page ? Math.min(innerWidth, page.left + 560) : r.right + 600;
    return { x: 0, y: r.top - 4, width: right, height: Math.min(r.height + 4, 560) };
  }],
  ['table', 'a table and its context menu', async () => {
    app().updateSettings({ leftTab: 'outline' }, { quiet: true });
    for (const shape of app().view().body.querySelectorAll('[data-shot]')) shape.remove();
    const v = app().view();
    let table = v.body.querySelector('table');
    if (!table) {
      app().run('insertTable');
      await sleep(400);
      document.querySelector('.dialog-overlay [data-dialog-button="ok"]')?.click();
      await sleep(400);
      table = v.body.querySelector('table');
    }
    table.scrollIntoView({ block: 'center' });
    await sleep(300);
    const cell = table.rows[1]?.cells[0] ?? table.rows[0].cells[0];
    const range = document.createRange();
    range.selectNodeContents(cell);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    await sleep(200);
    const r = cell.getBoundingClientRect();
    cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 10 }));
    await sleep(400);
    const menu = document.querySelector('.menu-layer .popup-menu');
    const t = table.getBoundingClientRect();
    const left = Math.max(0, Math.min(t.left, menu ? menu.getBoundingClientRect().left : t.left) - 12);
    const right = Math.max(t.right, menu ? menu.getBoundingClientRect().right : 0) + 12;
    const top = Math.max(0, Math.min(t.top, menu ? menu.getBoundingClientRect().top : t.top) - 12);
    const bottom = Math.min(innerHeight, Math.max(t.bottom, menu ? menu.getBoundingClientRect().bottom : 0) + 12);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }],
  ['textmenu', 'the context menu of selected text: its font, size and formats, and its commands', async () => {
    const a = app();
    a.updateSettings({ bottomOpen: false }, { quiet: true });
    const v = a.view();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const p = [...v.body.querySelectorAll('p')].find((x) => x.textContent.trim().length > 12 && !x.closest('table, .toc, [contenteditable="false"]') && getComputedStyle(x).textAlign !== 'center');
    p.scrollIntoView({ block: 'start' }); await sleep(300);
    v.body.focus();
    const text = document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode();
    getSelection().setBaseAndExtent(text, 0, text, Math.min(text.length, 11)); await sleep(200);
    a.api?.rememberRange?.();
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    getSelection().anchorNode.parentElement.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.bottom - 4 }));
    await sleep(400);
    const m = document.querySelector('.menu-layer .popup-menu')?.getBoundingClientRect() ?? r;
    const top = Math.max(0, Math.min(r.top, m.top) - 24);
    return { x: r.left - 40, y: top, width: Math.max(m.right - r.left + 80, 520), height: Math.min(innerHeight, Math.max(m.bottom, r.bottom) + 16) - top };
  }],
  ['bottom', 'the bottom panel: history, comments, problems and statistics', async () => {
    app().updateSettings({ bottomOpen: true, bottomTab: 'stats', bottomHeight: 200 }, { quiet: true });
    await sleep(400);
    return rectOf(document.querySelector('#bottom-panel'), 2);
  }],
  ['find', 'find and replace in the left panel', async () => {
    const a = app();
    a.updateSettings({ leftOpen: true, leftTab: 'find' }, { quiet: true });
    await sleep(200);
    const para = [...a.view().body.querySelectorAll('p')].map((p) => p.textContent).join(' ');
    const word = (para.match(/[\p{L}]{2,}/gu) ?? ['the']).find((w) => w.length >= 2 && para.split(w).length > 2) ?? 'the';
    const box = document.querySelector('#left-panel [data-find="query"]');
    if (box) { box.value = word; box.dispatchEvent(new Event('input', { bubbles: true })); }
    await sleep(600);
    const panel = document.querySelector('#left-panel');
    const r = panel.getBoundingClientRect();
    const clip = { x: 0, y: r.top - 4, width: r.right + 520, height: Math.min(r.height + 4, 520) };
    return clip;
  }],
  ['print', 'the print window: settings and preview', async () => {
    app().updateSettings({ leftTab: 'outline' }, { quiet: true });
    app().run('print');
    for (let i = 0; i < 40 && !document.querySelector('.print-dialog .pw-sheet'); i++) await sleep(100);
    await sleep(800);
    return rectOf(document.querySelector('.print-dialog'), 1);
  }],
  ['settings', 'the settings window', async () => {
    app().run('settings');
    for (let i = 0; i < 30 && !document.querySelector('.dialog-overlay .popup'); i++) await sleep(100);
    await sleep(400);
    return rectOf(document.querySelector('.dialog-overlay .popup'), 1);
  }],
];

export const scenes = [...wordScenes, ...officeScenes, ...tutorial];

/** Runs scene `i` (after tidying up the last one): the part of the window to photograph, or null. */
export async function run(i) {
  await tidy();
  const clip = await scenes[i][2]();
  await frames();
  if (!clip) return null;
  const round = (n) => Math.max(0, Math.round(n));
  return { x: round(clip.x), y: round(clip.y), width: Math.min(round(clip.width), innerWidth - round(clip.x)), height: Math.min(round(clip.height), innerHeight - round(clip.y)) };
}

export const names = () => scenes.map(([name, what]) => [name, what]);
