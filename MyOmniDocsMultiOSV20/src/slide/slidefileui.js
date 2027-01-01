// Commands of the later file parts: 3D models (insert, views, back to the first view) and fonts kept in the file.
import { showMenu } from '../ui/menu.js';
import { fromBase64, toBase64 } from '../platform/native.js';
import { t } from '../i18n.js';
import { VIEWS, asGlb, posterOf } from './model3d.js';

const MODEL_EXT = ['glb', 'gltf', 'obj'];
const given = (arg) => (arg && typeof arg === 'object' && !(arg instanceof Element) && arg.values ? arg.values : null);
const anchorOf = (arg) => (arg instanceof Element ? arg : null);

export function fileFeaturesPart(app, { ed, has, C }) {
  const model = () => (ed()?.selected ?? []).find((x) => x.type === 'model3d');
  const hasModel = () => has() && Boolean(model());

  async function insertModel(arg) {
    const e = ed();
    const file = given(arg) ?? await app.chooseFile(MODEL_EXT);
    if (!file?.data) return null;
    let made;
    try { made = asGlb(file.name, fromBase64(file.data)); } catch (err) { app.toast?.(`${t('slide.model3d.bad')}: ${err.message}`); return null; }
    const size = made.model.max.map((v, i) => v - made.model.min[i]);
    const ratio = size[1] > 0 ? Math.min(2.5, Math.max(0.4, size[0] / size[1])) : 1;
    const h = Math.min(e.pres.height * 0.6, 300); const w = h * ratio;
    const el = { type: 'model3d', x: (e.pres.width - w) / 2, y: (e.pres.height - h) / 2, w, h, name: file.name.replace(/\.[^.]+$/, ''), src: `data:model/gltf-binary;base64,${toBase64(made.bytes)}`, model3d: { format: 'glb', rx: 0, ry: 0, rz: 0, zoom: 1, view: 'front' } };
    el.model3d.poster = posterOf(el);
    return e.insert(el, { label: 'model3d' });
  }

  function turnTo(rx, ry, view, label) {
    ed().updateSelected(label, (el) => {
      if (el.type !== 'model3d') return;
      el.model3d = { ...(el.model3d ?? {}), rx, ry, rz: 0, view };
      el.model3d.poster = posterOf(el) ?? el.model3d.poster;
    });
  }

  function viewMenu(arg) {
    const v = given(arg);
    if (v?.view) { const found = VIEWS.find((x) => x[0] === v.view); if (found) turnTo(found[1], found[2], found[0], 'model3dView'); return; }
    const now = model()?.model3d?.view;
    showMenu(VIEWS.map(([id, rx, ry]) => ({ label: t(`slide.model3d.view.${id}`), icon: 'sl3dView', checked: now === id ? true : undefined, run: () => turnTo(rx, ry, id, 'model3dView') })), anchorOf(arg));
  }

  function reset() {
    ed().updateSelected('model3dReset', (el) => {
      if (el.type !== 'model3d') return;
      el.model3d = { ...(el.model3d ?? {}), rx: 0, ry: 0, rz: 0, zoom: 1, view: 'front' };
      el.model3d.poster = posterOf(el) ?? el.model3d.poster;
    });
  }

  const EMBED = [['', 'slide.embedFonts.off'], ['used', 'slide.embedFonts.used'], ['all', 'slide.embedFonts.all']];
  function setEmbed(value) {
    const e = ed();
    e.change('embedFonts', () => { e.pres.embedFonts = value; }, { render: false });
    app.refreshUi?.();
  }
  function embedMenu(arg) {
    const v = given(arg);
    if (v && 'embed' in v) { setEmbed(v.embed); return; }
    const now = ed().pres.embedFonts ?? '';
    showMenu(EMBED.map(([value, key]) => ({ label: t(key), icon: 'slEmbedFonts', checked: now === value ? true : undefined, run: () => setEmbed(value) })), anchorOf(arg));
  }

  const commands = {
    'sl.model3d': C('slide.model3d', 'sl3dModel', insertModel),
    'sl.model3dView': C('slide.model3d.views', 'sl3dView', viewMenu, { enabled: hasModel }),
    'sl.model3dReset': C('slide.model3d.reset', 'sl3dReset', reset, { enabled: hasModel }),
    'sl.embedFonts': C('slide.embedFonts', 'slEmbedFonts', embedMenu, { checked: () => has() && Boolean(ed().pres.embedFonts) }),
  };
  return { commands, menuIds: ['sl.model3dView', 'sl.model3dReset'] };
}
