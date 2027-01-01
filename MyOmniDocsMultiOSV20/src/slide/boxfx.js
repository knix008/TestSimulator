// The effects of a shape or picture as the page draws them: shadow, glow, soft edges, reflection, a raised
// edge, an inner shadow, and the turn in space. Distances are points; `scale` is px a point.
const alphaOf = (hex, alpha = 1) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  const n = m ? parseInt(m[1], 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};
const key = (text) => { let h = 5381; for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; return h.toString(36); };
const r2 = (v) => Math.round(v * 100) / 100;

/** The kinds of raised edge: how soft it is (0: an angle) and whether it goes in. */
const BEVELS = { circle: [1, 1], relaxedInset: [0.8, -1], cross: [0.35, 1], coolSlant: [0.6, 1], angle: [0.12, 1], softRound: [1.5, 1], convex: [1.2, 1], slope: [0.25, 1], divot: [0.5, -1], riblet: [0.2, -1], hardEdge: [0.05, 1], artDeco: [0.4, 1] };
export const BEVEL_KINDS = Object.keys(BEVELS);

/** What draws on the surface (the outline and fill, not the text): { def, css }. */
function surface(fx, scale) {
  const steps = [];
  let last = 'SourceGraphic';
  const next = (name, xml) => { steps.push(xml.replace(/IN/g, last)); last = name; };
  const b = fx.bevel;
  if (b && (b.w > 0 || b.h > 0)) {
    const [soft, way] = BEVELS[b.kind] ?? BEVELS.circle;
    const w = Math.max(0.5, (b.w || 6) * scale); const h = way * Math.max(0.5, (b.h || 6) * scale);
    // Lit from the upper left: the far edges darken (a multiply), the near ones shine (a highlight on top).
    next('bevel', `<feGaussianBlur in="SourceAlpha" stdDeviation="${r2(Math.max(0.4, (w * soft) / 2.2))}" result="bump"/><feDiffuseLighting in="bump" surfaceScale="${r2(h)}" diffuseConstant="1.22" lighting-color="#fff" result="lit"><feDistantLight azimuth="225" elevation="55"/></feDiffuseLighting><feComponentTransfer in="lit" result="dark"><feFuncR type="linear" slope=".6" intercept=".4"/><feFuncG type="linear" slope=".6" intercept=".4"/><feFuncB type="linear" slope=".6" intercept=".4"/></feComponentTransfer><feSpecularLighting in="bump" surfaceScale="${r2(h)}" specularConstant="0.55" specularExponent="40" lighting-color="#fff" result="shine"><feDistantLight azimuth="225" elevation="50"/></feSpecularLighting><feBlend in="IN" in2="dark" mode="multiply" result="b1"/><feComposite in="shine" in2="b1" operator="arithmetic" k2="0.6" k3="1" result="b2"/><feComposite in="b2" in2="SourceAlpha" operator="in" result="bevel"/>`);
  }
  const s = fx.inner;
  if (s) next('inner', `<feComponentTransfer in="SourceAlpha"><feFuncA type="table" tableValues="1 0"/></feComponentTransfer><feGaussianBlur stdDeviation="${r2(((s.blur ?? 5) * scale) / 2)}"/><feOffset dx="${r2((s.dx ?? 2) * scale)}" dy="${r2((s.dy ?? 2) * scale)}" result="hole"/><feFlood flood-color="${/^#[0-9a-f]{6}$/i.test(s.color ?? '') ? s.color : '#000000'}" flood-opacity="${s.alpha ?? 0.5}"/><feComposite in2="hole" operator="in"/><feComposite in2="SourceAlpha" operator="in" result="shade"/><feMerge result="inner"><feMergeNode in="IN"/><feMergeNode in="shade"/></feMerge>`);
  if (fx.soft > 0) {
    const r = fx.soft * scale;
    next('soft', `<feMorphology in="SourceAlpha" operator="erode" radius="${r2(r / 2)}"/><feGaussianBlur stdDeviation="${r2(r / 2.4)}" result="edge"/><feComposite in="IN" in2="edge" operator="in" result="soft"/>`);
  }
  if (!steps.length) return { def: '', css: '' };
  const body = steps.join('');
  const id = `fx${key(body)}`;
  return { def: `<svg width="0" height="0" style="position:absolute"><filter id="${id}" x="-5%" y="-5%" width="110%" height="110%" color-interpolation-filters="sRGB">${body}</filter></svg>`, css: `url(#${id})` };
}

/** How far (px) the reflection is blurred; 0 when it is none or too little to see (the page's own mirror does then). */
export function mirrorBlur(el, scale) { const px = (el.effects?.reflection?.blur ?? 0) * scale; return px >= 1 ? px : 0; }

const mirrors = new Map();
/** The element's HTML with a blurred mirror under it: the same drawing once more as a picture (`css`: what drawn slides need). */
export function withMirror(html, el, scale, css) {
  const blur = mirrorBlur(el, scale);
  if (!blur || !html) return html;
  const key = `${JSON.stringify(el.effects.reflection)}${scale}${html}`;
  const known = mirrors.get(key);
  if (known) return known;
  const m = el.effects.reflection; const size = Math.max(0.02, Math.min(1, m.size ?? 0.35));
  const w = Math.max(1, el.w * scale); const h = Math.max(1, el.h * scale); const pad = Math.ceil(blur * 2 + (el.line?.width ?? 0) * scale);
  const node = new DOMParser().parseFromString(html, 'text/html').body.firstElementChild;
  node.style.cssText += `;left:${pad}px;top:${pad}px;transform:none`;
  for (const n of [node, ...node.querySelectorAll('[data-id]')]) n.removeAttribute('data-id');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${r2(w + pad * 2)}" height="${r2(h + pad * 2)}"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" class="sp-slide" style="width:100%;height:100%"><style>${css.replace(/</g, '&lt;')}</style>${new XMLSerializer().serializeToString(node)}</div></foreignObject></svg>`;
  // Upside down: the fade is written as it falls on the drawing the right way up.
  const fade = `linear-gradient(transparent ${r2(((pad + h * (1 - size)) / (h + pad * 2)) * 100)}%,rgba(0,0,0,${m.alpha ?? 0.5}) ${r2(((pad + h) / (h + pad * 2)) * 100)}%)`;
  const look = `position:absolute;left:${-pad}px;top:${r2(h - pad + (m.gap ?? 0) * scale)}px;width:${r2(w + pad * 2)}px;height:${r2(h + pad * 2)}px;max-width:none;object-fit:fill;transform:scaleY(-1);filter:blur(${r2(blur / 2)}px);-webkit-mask-image:${fade};mask-image:${fade};pointer-events:none`;
  const at = html.lastIndexOf('</div>');
  const out = `${html.slice(0, at).replace(/style="/, 'style="overflow:visible;')}<img class="sp-mirror" alt="" aria-hidden="true" draggable="false" src="data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}" style="${look}">${html.slice(at)}`;
  if (mirrors.size > 60) mirrors.clear();
  mirrors.set(key, out);
  return out;
}

/**
 * { def, surface, box, turn }: `def` goes into the element, `surface` is a filter for its outline or picture,
 * `box` CSS for the whole element, `turn` what its transform begins with. `whole`: no text, all on the box.
 */
export function boxEffects(el, scale, whole = false) {
  const fx = el.effects ?? {};
  const s = el.shadow;
  const inside = el.effects ? surface(fx, scale) : { def: '', css: '' };
  const filters = whole && inside.css ? [inside.css] : [];
  if (fx.glow) { const r = (fx.glow.radius ?? 8) * scale; const c = alphaOf(fx.glow.color, fx.glow.alpha ?? 0.6); filters.push(`drop-shadow(0 0 ${r2(r / 3)}px ${c})`, `drop-shadow(0 0 ${r2(r / 1.6)}px ${c})`); }
  if (s) filters.push(`drop-shadow(${(s.dx ?? 3) * scale}px ${(s.dy ?? 3) * scale}px ${(s.blur ?? 4) * scale}px ${alphaOf(s.color ?? '#000000', s.alpha ?? 0.35)})`);
  let box = filters.length ? `filter:${filters.join(' ')};` : '';
  const m = fx.reflection;
  if (m && !mirrorBlur(el, scale)) {
    const size = Math.max(0.02, Math.min(1, m.size ?? 0.35));
    box += `-webkit-box-reflect:below ${r2((m.gap ?? 0) * scale)}px linear-gradient(transparent ${Math.round((1 - size) * 100)}%,rgba(0,0,0,${m.alpha ?? 0.5}));`;
  }
  const turn = fx.turn && (fx.turn.x || fx.turn.y || fx.turn.z)
    ? `${fx.turn.perspective > 0 ? `perspective(${r2((Math.max(el.w, el.h) * scale) / 2 / Math.tan((Math.min(120, fx.turn.perspective) * Math.PI) / 360))}px) ` : ''}rotateX(${-(fx.turn.x || 0)}deg) rotateY(${-(fx.turn.y || 0)}deg) rotateZ(${-(fx.turn.z || 0)}deg)` : '';
  return { def: inside.def, surface: whole ? '' : inside.css, box, turn };
}

/** Brightness and contrast (-1 to 1) and the colours of a picture as an SVG filter: { def, use }; null for none. */
export function lightFilter(el) {
  const b = el.bright ?? 0; const c = el.contrast ?? 0; const re = el.effects?.recolor ?? '';
  if (!b && !c && !re) return null;
  let body = '';
  const each = (fn) => `<feComponentTransfer>${['R', 'G', 'B'].map((x, i) => `<feFunc${x} ${fn(i)}/>`).join('')}</feComponentTransfer>`;
  const gray = '<feColorMatrix type="matrix" values="0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0.299 0.587 0.114 0 0 0 0 0 1 0"/>';
  if (re === 'gray') body += gray;
  else if (re.startsWith('bw')) { const at = Number(re.split(':')[1]) || 0.5; body += gray + each(() => `type="linear" slope="255" intercept="${r2(0.5 - 255 * at)}"`); } else if (re.startsWith('duo:')) {
    const [, p, q] = re.split(':');
    const ch = (hex, i) => (parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255 || 0).toFixed(3);
    body += gray + each((i) => `type="table" tableValues="${ch(p, i)} ${ch(q ?? '#ffffff', i)}"`);
  }
  if (b || c) {
    const slope = c < 0 ? 1 + c : 1 / Math.max(0.02, 1 - c);
    body += each(() => `type="linear" slope="${slope.toFixed(4)}" intercept="${(0.5 - 0.5 * slope + b).toFixed(4)}"`);
  }
  const id = `lum${key(body)}`;
  return { def: `<svg width="0" height="0" style="position:absolute"><filter id="${id}" color-interpolation-filters="sRGB">${body}</filter></svg>`, use: `filter:url(#${id});` };
}

/** The lines across a table cell as a CSS background layer ('' for none). */
export function diagonalCss(borders, scale) {
  const lines = [['down', '0%', '0%', '100%', '100%'], ['up', '0%', '100%', '100%', '0%']].filter(([k]) => borders?.[k] && borders[k].width !== 0).map(([k, x1, y1, x2, y2]) => {
    const l = borders[k]; const w = Math.max(0.5, (l.width ?? 1) * scale);
    const dash = { dash: '4 3', longDash: '8 3', dot: '1 2', dashDot: '4 3 1 3' }[l.dash];
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${/^#[0-9a-f]{6}$/i.test(l.color ?? '') ? l.color : '#000000'}" stroke-width="${r2(w)}"${dash ? ` stroke-dasharray="${dash.split(' ').map((n) => r2(n * w)).join(' ')}"` : ''}/>`;
  });
  return lines.length ? `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">${lines.join('')}</svg>`)}") 0 0 / 100% 100% no-repeat` : '';
}
