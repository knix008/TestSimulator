// The icons are MyEBookReader's own (an open book on a lit 3D block, and a
// sheet with that tile as its emblem for the .ebkvw workspace) — not the PDF
// sheet this app started from.
import { describe, it, expect } from 'vitest';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSvg = fs.readFileSync(path.join(root, 'assets', 'icon.svg'), 'utf-8');
const fileSvg = fs.readFileSync(path.join(root, 'assets', 'file-icon.svg'), 'utf-8');

function describeIcon(name, svg) {
  describe(`${name} icon`, () => {
    it('is a square SVG drawn at icon resolution', () => {
      expect(svg).toContain('viewBox="0 0 1024 1024"');
      expect(svg).toContain('width="1024"');
    });

    it('looks three-dimensional: gradients for its faces', () => {
      expect((svg.match(/<linearGradient/g) || []).length).toBeGreaterThanOrEqual(4);
      expect(svg).toMatch(/<radialGradient/);
    });

    it('is lit from the top left', () => {
      // The specular highlight is a radial gradient centred in the upper-left
      // quadrant — cx and cy below the middle of the icon.
      const speculars = [...svg.matchAll(/<radialGradient[^>]*cx="([\d.]+)"[^>]*cy="([\d.]+)"/g)];
      expect(speculars.length).toBeGreaterThan(0);
      const topLeft = speculars.filter(([, cx, cy]) => Number(cx) < 0.5 && Number(cy) < 0.5);
      expect(topLeft.length).toBeGreaterThan(0);
    });

    it('leaves the canvas around it transparent — nothing is full-bleed', () => {
      const fullBleed = /<rect[^>]*\bx="0"[^>]*\by="0"[^>]*width="1024"[^>]*height="1024"/.test(svg);
      expect(fullBleed).toBe(false);
      expect(svg).not.toContain('<rect width="1024" height="1024"');
    });

    it('casts a shadow, so it reads as a solid object', () => {
      expect(svg).toMatch(/[Ss]hadow|feGaussianBlur|[Gg]round/);
    });

    it('sits on a glossy, raised surface (sheen and a side under the face)', () => {
      expect(svg).toMatch(/id="(sheen|sheet)"/);
      expect(svg).toMatch(/id="(side|sheetSide)"/);
    });
  });
}

describe('what the icons show', () => {
  it('the application: an open book standing off the block, with a bookmark', () => {
    // Two pages, the cover board under them and the thickness of the stack.
    expect(appSvg).toContain('id="pageL"');
    expect(appSvg).toContain('id="pageR"');
    expect(appSvg).toContain('id="cover"');
    expect(appSvg).toContain('id="stack"');
    expect(appSvg).toContain('ribbon');
    // No lettering: the current style reads by its picture alone.
    expect(appSvg).not.toMatch(/<text/);
  });

  it('the document: a sheet carrying the application tile as its emblem', () => {
    expect(fileSvg).toContain('id="emblem"');
    expect(fileSvg).toContain('id="face"');
  });
});

describeIcon('application', appSvg);
describeIcon('document', fileSvg);

// The other types the installer registers: the same sheet and emblem, each
// with its own mark, so a Markdown file, a text file and a ZIP of pictures
// are told apart from each other and from the workspace.
const docSvgs = {
  markdown: fs.readFileSync(path.join(root, 'assets', 'markdown-icon.svg'), 'utf-8'),
  text: fs.readFileSync(path.join(root, 'assets', 'text-icon.svg'), 'utf-8'),
  zip: fs.readFileSync(path.join(root, 'assets', 'zip-icon.svg'), 'utf-8'),
};
for (const [name, svg] of Object.entries(docSvgs)) {
  describeIcon(name, svg);
  it(`the ${name} icon carries the application emblem and is its own drawing`, () => {
    expect(svg).toContain('id="emblem"');
    expect(svg).not.toBe(fileSvg);
  });
}
it('the document icons are all different', () => {
  expect(new Set([fileSvg, ...Object.values(docSvgs)]).size).toBe(4);
  expect(docSvgs.markdown).toContain('Markdown mark');
  expect(docSvgs.zip).toContain('zipper');
});

describe('the two icons are different', () => {
  it('are not the same drawing', () => {
    expect(appSvg).not.toBe(fileSvg);
  });

  it('give the document type its own look', () => {
    // The app icon is a page on a tile; the document icon is a sheet.
    expect(appSvg).toContain('ribbon');
    expect(fileSvg).toContain('fold');
  });
});

describe('no PDF left on the icons', () => {
  it('does not say PDF on either icon', () => {
    expect(appSvg).not.toMatch(/>\s*PDF\s*</);
    expect(fileSvg).not.toMatch(/>\s*PDF\s*</);
  });
});
