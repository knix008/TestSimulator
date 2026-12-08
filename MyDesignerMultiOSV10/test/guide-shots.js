// The user's guide pictures: `cargo xtask shots` opens the app in a headless browser, sets the
// language, then runs each scene here and photographs the window (or the part a scene returns).
// The pictures go to doc/images/<language>/<name>.png; the guide links them as images/<language>/….
const app = () => globalThis.__mydesigner;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const rectOf = (el, pad = 0) => {
  const r = el.getBoundingClientRect();
  return { x: Math.max(0, r.left - pad), y: Math.max(0, r.top - pad), width: r.width + pad * 2, height: r.height + pad * 2 };
};
const until = async (fn, ms = 4000) => { const end = performance.now() + ms; while (performance.now() < end) { const v = fn(); if (v) return v; await sleep(50); } return null; };

/** Closes whatever a scene left open (dialogs, menus, the tutorial, the presenter). */
async function tidy() {
  for (const button of document.querySelectorAll('.dialog-overlay [data-dialog-button="cancel"], .dialog-overlay [data-dialog-button="close"]')) button.click();
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  app().stopTutorial?.();
  await sleep(150);
}

/** A design from a template, in the editor, with nothing selected. */
async function sample(id = 'sale') {
  const a = app();
  for (const doc of a.state.docs) doc.savedSerial = doc.history.at;
  await a.newFromTemplate(id);
  await until(() => !a.transitionRunning() && a.view());
  await sleep(500);
  a.view().select([]);
  return a.view();
}
const left = async (tab) => { app().updateSettings({ leftOpen: true, leftTab: tab }, { quiet: true }); await sleep(350); };
const right = async (tab) => { app().updateSettings({ rightOpen: true, rightTab: tab }, { quiet: true }); await sleep(350); };
const firstOf = (type) => app().view().page.elements.find((el) => el.type === type);

export const scenes = [
  ['start', 'the start page', async () => {
    const a = app();
    await a.showStartPage();
    await until(() => !a.transitionRunning() && document.querySelector('#start-page [data-start="template"]'), 8000);
    await sleep(800);
    return null;
  }],
  ['editor', 'the editor with a design', async () => {
    await sample('sale');
    await left('elements');
    await right('page');
    return null;
  }],
  ['text', 'a selected text with the context bar and the properties', async () => {
    await sample('quote');
    const text = firstOf('text');
    app().view().select([text.id]);
    await right('props');
    return null;
  }],
  ['effects', 'text effects in the properties panel', async () => {
    await sample('announcement');
    const text = firstOf('text');
    app().view().select([text.id]);
    app().setProp('effect', { kind: 'neon', color: '#ec4899' });
    await right('props');
    const group = [...document.querySelectorAll('#right-panel .prop-group')].find((g) => g.querySelector('[data-effect]')) ?? document.querySelector('#right-panel');
    group.scrollIntoView({ block: 'start' });
    await sleep(200);
    return rectOf(document.querySelector('#right-panel'));
  }],
  ['elements', 'the Elements tab of the library', async () => {
    await sample('sale');
    await left('elements');
    return rectOf(document.querySelector('#left-panel'));
  }],
  ['pictures', 'a picture with its filters', async () => {
    await sample('product');
    const pic = firstOf('image') ?? firstOf('frame');
    if (pic) app().view().select([pic.id]);
    await right('props');
    return null;
  }],
  ['colour', 'the colour chooser', async () => {
    await sample('sale');
    const shape = firstOf('shape') ?? firstOf('text');
    app().view().select([shape.id]);
    await right('props');
    document.querySelector('#right-panel [data-color-prop]')?.click();
    const pop = await until(() => document.querySelector('.color-pop'));
    await sleep(300);
    return pop ? rectOf(pop, 8) : null;
  }],
  ['background', 'page backgrounds', async () => {
    await sample('quote');
    await left('background');
    return rectOf(document.querySelector('#left-panel'));
  }],
  ['pages', 'several pages, the page strip and the Animate tab', async () => {
    const v = await sample('pitchDeck');
    const text = v.page.elements.find((el) => el.type === 'text');
    if (text) v.select([text.id]);
    app().updateSettings({ bottomOpen: true }, { quiet: true });
    await right('animate');
    return null;
  }],
  ['present', 'presenting', async () => {
    await sample('pitchDeck');
    app().run('present');
    await until(() => document.querySelector('.presenter'));
    await sleep(1600);
    return null;
  }],
  ['export', 'the export dialog', async () => {
    await sample('sale');
    app().run('export');
    const box = await until(() => document.querySelector('.dialog-overlay .popup'));
    await sleep(400);
    return box ? rectOf(box, 1) : null;
  }],
  ['print', 'the print window', async () => {
    await sample('sale');
    app().run('print');
    await until(() => document.querySelector('.print-dialog .pw-sheet.current svg'));
    await sleep(500);
    const box = document.querySelector('.print-dialog')?.closest('.popup');
    return box ? rectOf(box, 1) : null;
  }],
  ['tutorial', 'a lesson of the tutorial', async () => {
    const a = app();
    for (const doc of a.state.docs) doc.savedSerial = doc.history.at;
    await a.newDesign({ preset: 'instagramPost' });
    await until(() => !a.transitionRunning());
    await a.beginLesson('basics');
    await sleep(700);
    return null;
  }],
  ['settings', 'the settings window', async () => {
    app().run('settings');
    const box = await until(() => document.querySelector('.dialog-overlay .popup'));
    await sleep(400);
    return box ? rectOf(box, 1) : null;
  }],
];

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
