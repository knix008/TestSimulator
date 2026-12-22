// Checks for the diagram catalogue and the diagram conversions (text to a diagram, pictures to a picture
// diagram, a diagram to shapes or text, an item's picture, ungrouping a diagram). Loaded by test/checks.js;
// each check: [group, command id, what it shows, async fn, opts?].
import { kit } from './checks-slide-plus.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==';

export default function checks(h) {
  const { expect, until, mod } = h;
  const { app, settle, textOf, deck, run, reopen } = kit(h);
  const tr = async (key) => (await import(new URL('./i18n.js', document.querySelector('script[type="module"]').src).href)).t(key);
  const item = (label) => [...document.querySelectorAll('.popup-menu .menu-item')].find((b) => b.querySelector('.menu-label')?.textContent.trim() === label);
  const G = 'slide diagrams';
  const sel = () => app().activeEditor('slide').selected[0];
  const textBox = (e) => e.insert({ type: 'text', x: 80, y: 80, w: 400, h: 200, text: { paragraphs: [{ runs: [{ text: 'Plan', size: 18 }] }, { level: 1, runs: [{ text: 'Goals', size: 16 }] }, { level: 1, runs: [{ text: 'Budget', size: 16 }] }, { runs: [{ text: 'Build', size: 18 }] }, { runs: [{ text: 'Ship', size: 18 }] }], vAlign: 'top', wrap: true } });
  const diagram = async (layout = 'basicProcess') => { const e = await deck(); await run('sl.diagram', { values: { layout } }); await settle(); return e; };
  const picture = (e, x, alt) => e.insert({ type: 'image', x, y: 120, w: 160, h: 120, src: PNG, alt });

  return [
    [G, 'sl.diagram', 'the core has over a hundred layouts in eight groups, pictures among them; every one lays out', async () => {
      const info = await (await mod('/src/platform/native.js')).core('slide.diagramLayouts', {});
      const cats = new Set(info.layouts.map((l) => l.category));
      expect(info.layouts.length >= 100 && cats.size === 8 && cats.has('picture'), () => `${info.layouts.length} in ${[...cats]}`);
      const e = await deck();
      for (const l of info.layouts) {
        const sample = await (await mod('/src/platform/native.js')).core('slide.diagramSample', { layout: l.id });
        const els = await (await mod('/src/platform/native.js')).core('slide.layoutDiagram', { diagram: sample, x: 0, y: 0, w: 480, h: 300, theme: e.pres.theme });
        expect(els.length && els.every((x) => Number.isFinite(x.x + x.y + x.w + x.h)), `${l.id} lays out nothing`);
        const name = await tr(`slide.dg.${l.id}`);
        expect(name && name !== `slide.dg.${l.id}` && name !== l.id, `${l.id} has no name`);
      }
    }],
    [G, 'sl.textToDiagram', 'a text box’s paragraphs and their levels become a diagram in its place; undo brings the text back', async () => {
      const e = await deck();
      const box = textBox(e); e.select(box.id); await settle();
      const at = e.slide.elements.findIndex((x) => x.id === box.id);
      await run('sl.textToDiagram', { values: { layout: 'verticalBulletList' } });
      const d = sel();
      expect(d?.type === 'diagram' && d.diagram.layout === 'verticalBulletList', () => JSON.stringify(d?.diagram));
      expect(d.diagram.nodes.map((n) => `${n.level}${n.text}`).join(' ') === '0Plan 1Goals 1Budget 0Build 0Ship', () => JSON.stringify(d.diagram.nodes));
      expect(e.slide.elements.findIndex((x) => x.id === d.id) === at && !e.find(box.id), 'not in the text box’s place');
      expect(d.children.length >= 3 && Math.abs(d.x - 80) < 1, () => JSON.stringify([d.x, d.children.length]));
      e.undo(); await settle();
      expect(e.find(box.id) && !e.slide.elements.some((x) => x.type === 'diagram'), 'undo did not bring the text back');
    }],
    [G, 'sl.textToDiagram', 'without values it offers the layouts in a menu; a picked one is used', async () => {
      const e = await deck();
      const box = textBox(e); e.select(box.id); await settle();
      await run('sl.textToDiagram');
      const group = await tr('slide.dgCat.process'); const name = await tr('slide.dg.bendingProcess');
      (await until(() => item(group), 3000, 'the layout menu')).click(); await settle();
      // (A long group comes in parts, "first – last": the part with the layout is opened.)
      const part = await until(() => [...document.querySelectorAll('.popup-menu')].at(-1).items.find((x) => x.label === name || x.items?.some((y) => y.label === name)), 3000, 'the process layouts');
      if (part.items) { item(part.label).click(); await settle(); }
      (await until(() => item(name), 3000, 'the layout')).click();
      await until(() => sel()?.type === 'diagram', 4000, 'the diagram');
      expect(sel().diagram.layout === 'bendingProcess', () => sel().diagram.layout);
    }, { web: true }],
    [G, 'sl.diagramToShapes', 'turns the diagram into an ordinary group of the same shapes', async () => {
      const e = await diagram('chevronProcess');
      const d = sel(); const n = d.children.length;
      await run('sl.diagramToShapes');
      const g = sel();
      expect(g.type === 'group' && !g.diagram && g.children.length === n && !e.slide.elements.some((x) => x.type === 'diagram'), () => JSON.stringify([g.type, g.children?.length, n]));
      await run('sl.ungroup');
      expect(e.slide.elements.length === n, () => `${e.slide.elements.length} elements`);
    }],
    [G, 'sl.diagramToText', 'turns the diagram into a bulleted text box with the items and levels', async () => {
      const e = await diagram('orgChart');
      const nodes = sel().diagram.nodes;
      await run('sl.diagramToText');
      const tb = sel();
      expect(tb.type === 'text' && textOf(tb.text) === nodes.map((n) => n.text).join('\n'), () => textOf(tb.text));
      expect(tb.text.paragraphs.every((p, i) => (p.level ?? 0) === nodes[i].level && p.bullet?.type === 'char'), () => JSON.stringify(tb.text.paragraphs.map((p) => p.level)));
      expect(!e.slide.elements.some((x) => x.type === 'diagram'), 'the diagram is still there');
    }],
    [G, 'sl.pictureLayout', 'the pictures picked become a picture diagram; their alt texts are the captions; saved in .pptx', async () => {
      const e = await deck();
      const a = picture(e, 60, 'Sea'); const b = picture(e, 260, 'Hill'); const c = picture(e, 460, 'Town');
      e.select([a.id, b.id, c.id]); await settle();
      await run('sl.pictureLayout', { values: { layout: 'framedPictures' } });
      const d = sel();
      expect(d.type === 'diagram' && d.diagram.layout === 'framedPictures' && d.diagram.nodes.map((n) => n.text).join() === 'Sea,Hill,Town', () => JSON.stringify(d.diagram?.nodes?.map((n) => n.text)));
      expect(d.diagram.nodes.every((n) => n.pic === PNG) && d.children.filter((x) => x.type === 'image').length === 3, 'the pictures are not in it');
      expect(!e.slide.elements.some((x) => x.type === 'image'), 'the loose pictures stayed');
      await until(() => e.canvas.querySelectorAll('.sp-diagram .sp-image').length === 3, 3000, 'the pictures drawn');
      const back = await reopen('pptx');
      const x = back.slides[0].elements.find((k) => k.type === 'diagram');
      expect(x?.diagram.layout === 'framedPictures' && x.diagram.nodes.filter((n) => n.pic).length === 3 && x.children.filter((k) => k.type === 'image').length === 3, () => JSON.stringify(x?.diagram?.nodes?.map((n) => Boolean(n.pic))));
    }],
    [G, 'sl.diagramPicture', 'gives the item clicked a picture; a diagram without pictures takes a picture layout', async () => {
      const e = await diagram('captionedPictures');
      const d = sel();
      const frame = d.children.find((x) => x.name === 'node:1');
      expect(frame, 'no frame for the second picture');
      e.diagramNode = e.nodeAt(d, { target: e.canvas.querySelector(`.sp-el[data-id="${CSS.escape(frame.id)}"]`) });
      expect(e.diagramNode === 1, () => `item ${e.diagramNode}`);
      await run('sl.diagramPicture', { values: { src: PNG } });
      expect(sel().diagram.nodes[1].pic === PNG && sel().children.some((x) => x.type === 'image' && x.name === 'node:1'), 'no picture');
      const other = await diagram('basicCycle');
      other.diagramNode = 0;
      await run('sl.diagramPicture', { values: { src: PNG } });
      expect(sel().diagram.layout === 'captionedPictures' && sel().diagram.nodes[0].pic === PNG, () => sel().diagram.layout);
    }],
    [G, 'sl.ungroup', 'takes a diagram apart into its shapes', async () => {
      const e = await diagram('basicCycle');
      const n = sel().children.length;
      await run('sl.ungroup');
      expect(e.slide.elements.length === n && !e.slide.elements.some((x) => x.type === 'diagram') && e.selected.length === n, () => `${e.slide.elements.length} of ${n}`);
    }],
    [G, 'sl.diagramLayout', 'a turned and a mirrored variant draw their shapes turned and mirrored', async () => {
      await diagram('basicProcess');
      const first = () => sel().children.find((c) => textOf(c.text).startsWith('First') || textOf(c.text).startsWith('첫째'));
      const x0 = first().x;
      await run('sl.diagramLayout', { values: { layout: 'reverseProcess' } });
      expect(first().x > x0 + 100, () => `${first().x} vs ${x0}`);
      await run('sl.diagramLayout', { values: { layout: 'verticalChevronProcess' } });
      expect(sel().children.some((c) => c.shape === 'chevron' && c.rot === 90), 'no turned chevrons');
    }],
    [G, 'sl.diagram', 'the gallery has a picture group and draws a small picture of each layout', async () => {
      await deck();
      const done = run('sl.diagram');
      const box = await h.dialogBox('office');
      expect(box.querySelectorAll('.dg-cat').length === 8 && box.querySelector('[data-layout="hexagonPictures"]'), 'no picture group');
      await until(() => box.querySelector('[data-thumb="basicBlockList"] .sp-slide'), 5000, 'the small pictures');
      box.querySelector('[data-layout="hexagonCluster"]').click();
      h.press(box, 'ok');
      await done; await settle();
      expect(sel()?.diagram?.layout === 'hexagonCluster', () => sel()?.diagram?.layout);
    }, { web: true }],
  ];
}
