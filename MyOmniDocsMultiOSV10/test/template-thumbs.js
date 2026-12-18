// The start page's template pictures: `cargo xtask thumbs` runs this in each language and photographs
// every template's first page, as the editor lays it out, into public/templates/<language>/<id>.png.
const app = () => globalThis.__myomnidocs;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
/** The picture's longer side (px); it is taken at twice that and halved, so the text stays sharp. */
export const LONG_SIDE = 216;

let list = [];
export const names = () => {
  list = app().state.templates ?? [];
  return list.map((tpl) => [tpl.id, tpl.name]);
};

export async function run(i) {
  const a = app();
  for (const button of document.querySelectorAll('.dialog-overlay [data-dialog-button="cancel"], .dialog-overlay [data-dialog-button="close"]')) button.click();
  a.updateSettings({ leftOpen: false, rightOpen: false, bottomOpen: false, showMarks: false, view: 'print' }, { quiet: true });
  await a.newFromTemplate(list[i].id);
  await sleep(600);
  // The zoom that makes the paper's longer side twice LONG_SIDE, from its size now.
  const v = a.view();
  const now = v.el.querySelector('.sheet').getBoundingClientRect();
  a.setZoom((a.state.settings.zoom * LONG_SIDE * 2) / Math.max(now.width, now.height));
  await sleep(400);
  getSelection().removeAllRanges();
  document.activeElement?.blur?.();
  v.el.scrollTop = 0;
  v.el.scrollLeft = 0;
  await frames();
  const sheet = v.el.querySelector('.sheet');
  const r = sheet.getBoundingClientRect();
  return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), scale: 0.5 };
}
