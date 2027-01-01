// Checks for commands added to close the remaining feature gaps (slidefile): 3-D models and fonts kept
// in the file. Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
import { kit } from './checks-slide-plus.js';

/** A small OBJ model: a lopsided wedge (long along x, thin along z), so each view looks different. */
const OBJ = 'v 0 0 0\nv 4 0 0\nv 0 0 0.5\nv 0 2 0\nf 1 2 4\nf 1 3 4\nf 2 3 4\nf 1 2 3\n';

export default function checks(h) {
  const { expect } = h;
  const { app, deck, run, reopen, settle } = kit(h);
  const ed = () => app().activeEditor('slide');
  const model = () => ed().pres.slides[0].elements.find((x) => x.type === 'model3d');
  const G = 'slide file';
  async function withModel() {
    const e = await deck();
    await run('sl.model3d', { values: { name: 'pyramid.obj', data: btoa(OBJ) } });
    const m = model();
    expect(m && m.src.startsWith('data:model/gltf-binary;base64,') && m.model3d?.poster, () => `no model: ${JSON.stringify(m)?.slice(0, 200)}`);
    e.select([m.id]);
    await settle();
    return m;
  }
  return [
    [G, 'sl.model3d', 'an OBJ file goes in as a 3-D model (made a GLB) with a picture of it; .pptx and .odp keep it', async () => {
      const m = await withModel();
      expect(m.w > 0 && m.h > 0 && m.name === 'pyramid', () => JSON.stringify({ ...m, src: '', model3d: { ...m.model3d, poster: '' } }));
      for (const f of ['pptx', 'odp']) {
        const back = (await reopen(f)).slides[0].elements.find((x) => x.type === 'model3d');
        expect(back?.src?.includes('base64,'), () => `.${f} lost the model: ${JSON.stringify(back)?.slice(0, 200)}`);
      }
    }],
    [G, 'sl.model3dView', 'a view from the menu turns the model; the picture is drawn again', async () => {
      const m = await withModel();
      const poster = m.model3d.poster;
      await run('sl.model3dView', { values: { view: 'left' } });
      const now = model();
      expect(now.model3d.view === 'left' && (now.model3d.rx || now.model3d.ry), () => JSON.stringify({ ...now.model3d, poster: '' }));
      expect(now.model3d.poster && now.model3d.poster !== poster, 'the picture stays the same');
    }],
    [G, 'sl.model3dReset', 'back to the model\'s first view: no turn, no zoom', async () => {
      await withModel();
      await run('sl.model3dView', { values: { view: 'top' } });
      ed().select([model().id]);
      await run('sl.model3dReset');
      const v = model().model3d;
      expect(v.rx === 0 && v.ry === 0 && v.rz === 0 && v.zoom === 1 && v.view === 'front', () => JSON.stringify({ ...v, poster: '' }));
    }],
    [G, 'sl.embedFonts', 'the fonts used are kept in the file: the setting is on, .pptx keeps it, off again', async () => {
      await deck();
      await run('sl.embedFonts', { values: { embed: 'used' } });
      expect(ed().pres.embedFonts === 'used' && app().commands['sl.embedFonts'].checked(), 'not on');
      const back = await reopen('pptx');
      expect(back.embedFonts === 'used' || back.embedFonts === 'all' || back.embedFonts === true, () => `.pptx: ${back.embedFonts}`);
      await run('sl.embedFonts', { values: { embed: '' } });
      expect(!ed().pres.embedFonts && !app().commands['sl.embedFonts'].checked(), 'still on');
    }],
  ];
}
