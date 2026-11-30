// Example drawings on the start page (and in samples/, written by scripts/make-samples.mjs).
// Each is made here as SVG text, in layers, using what the editor offers: gradients, patterns,
// filters, markers, text on a path, clipping, symbols and clones. Pure — no DOM.

const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd"';
const r = (v) => Math.round(v * 100) / 100;
const layer = (id, label, body) => `  <g inkscape:groupmode="layer" inkscape:label="${label}" id="${id}">\n${body}\n  </g>`;
const doc = (w, h, defs, layers, bg = '#ffffff') => `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg ${NS} width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" version="1.1">
  <sodipodi:namedview id="namedview1" pagecolor="${bg}" inkscape:pageopacity="1" inkscape:document-units="px"/>
  <defs id="defs1">${defs}</defs>
${layers.join('\n')}
</svg>
`;

const star = (cx, cy, n, r1, r2, rot = -90) => {
  const pts = [];
  for (let i = 0; i < n * 2; i += 1) {
    const a = ((rot + (i * 180) / n) * Math.PI) / 180;
    const rr = i % 2 ? r2 : r1;
    pts.push(`${r(cx + rr * Math.cos(a))},${r(cy + rr * Math.sin(a))}`);
  }
  return pts.join(' ');
};

const polar = (cx, cy, radius, deg) => ({ x: cx + radius * Math.cos((deg * Math.PI) / 180), y: cy + radius * Math.sin((deg * Math.PI) / 180) });
const arc = (cx, cy, radius, a0, a1) => {
  const p = polar(cx, cy, radius, a0);
  const q = polar(cx, cy, radius, a1);
  return `M${r(cx)} ${r(cy)}L${r(p.x)} ${r(p.y)}A${radius} ${radius} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${r(q.x)} ${r(q.y)}Z`;
};

// ───────────────────────── the drawings

function landscape() {
  const defs = `
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e3c72"/><stop offset="0.55" stop-color="#f6a14b"/><stop offset="1" stop-color="#ffd59e"/></linearGradient>
    <radialGradient id="sunGlow"><stop offset="0" stop-color="#fff7c2"/><stop offset="0.5" stop-color="#ffd36b"/><stop offset="1" stop-color="#ff9f43" stop-opacity="0"/></radialGradient>
    <linearGradient id="lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6b26b"/><stop offset="1" stop-color="#274b7a"/></linearGradient>`;
  const hills = [
    ['#5b3a6b', 'M0 380C120 300 220 330 320 290C420 250 520 320 640 280C720 255 780 270 800 260V600H0Z'],
    ['#3d2a5a', 'M0 430C100 380 200 410 300 370C400 330 500 400 600 360C700 330 760 360 800 350V600H0Z'],
  ].map(([c, d], i) => `    <path id="hill${i + 1}" d="${d}" fill="${c}"/>`).join('\n');
  const trees = Array.from({ length: 14 }, (_, i) => {
    const x = 20 + i * 57;
    const h = 40 + ((i * 37) % 30);
    return `    <path d="M${x} 470L${x + 14} ${470 - h}L${x + 28} 470Z" fill="#1d1630"/>`;
  }).join('\n');
  return doc(800, 600, defs, [
    layer('layer1', 'Sky', `    <rect width="800" height="600" fill="url(#sky)"/>\n    <circle cx="400" cy="330" r="150" fill="url(#sunGlow)"/>\n    <circle cx="400" cy="330" r="56" fill="#fff1b8"/>`),
    layer('layer2', 'Hills', `${hills}\n${trees}`),
    layer('layer3', 'Lake', `    <rect y="470" width="800" height="130" fill="url(#lake)" opacity="0.92"/>\n    <path d="M300 500H500M330 520H470M360 540H440" stroke="#fff4cf" stroke-width="4" stroke-linecap="round" opacity="0.7"/>`),
  ]);
}

function nightCity() {
  const defs = `
    <linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1026"/><stop offset="1" stop-color="#2b2f77"/></linearGradient>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>`;
  let stars = '';
  for (let i = 0; i < 60; i += 1) stars += `<circle cx="${(i * 137) % 800}" cy="${(i * 71) % 300}" r="${(i % 3) * 0.6 + 0.6}" fill="#fff" opacity="${0.4 + (i % 5) / 8}"/>`;
  let towers = '';
  let windows = '';
  for (let i = 0; i < 12; i += 1) {
    const x = i * 68;
    const h = 140 + ((i * 53) % 180);
    towers += `<rect x="${x}" y="${600 - h}" width="60" height="${h}" fill="${i % 2 ? '#141a3b' : '#1b2350'}"/>`;
    for (let wy = 600 - h + 14; wy < 580; wy += 22) for (let wx = x + 8; wx < x + 54; wx += 14) if ((wx * 7 + wy * 3) % 5 < 2) windows += `<rect x="${wx}" y="${wy}" width="7" height="10" fill="#ffd66b"/>`;
  }
  return doc(800, 600, defs, [
    layer('layer1', 'Sky', `    <rect width="800" height="600" fill="url(#night)"/>\n    <g id="stars">${stars}</g>\n    <circle cx="640" cy="110" r="60" fill="#fdf3c4" filter="url(#glow)" opacity="0.6"/>\n    <circle cx="640" cy="110" r="42" fill="#fdf3c4"/>\n    <circle cx="658" cy="98" r="40" fill="#151c45"/>`),
    layer('layer2', 'Buildings', `    <g id="towers">${towers}</g>\n    <g id="windows">${windows}</g>`),
  ], '#0b1026');
}

function logoBadge() {
  const defs = `
    <linearGradient id="badgeFill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#c2185b"/></linearGradient>
    <path id="ringPath" d="M100 300A200 200 0 1 1 500 300A200 200 0 1 1 100 300"/>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.3"/></filter>`;
  return doc(600, 600, defs, [
    layer('layer1', 'Badge', `    <circle cx="300" cy="300" r="250" fill="url(#badgeFill)" filter="url(#shadow)"/>\n    <circle cx="300" cy="300" r="230" fill="none" stroke="#fff" stroke-width="4" stroke-dasharray="2 8" stroke-linecap="round"/>\n    <polygon points="${star(300, 280, 5, 110, 46)}" fill="#fff6d5"/>`),
    layer('layer2', 'Text', `    <text font-family="Georgia, serif" font-size="34" font-weight="bold" fill="#fff" letter-spacing="6"><textPath href="#ringPath" startOffset="25%" text-anchor="middle">HANDMADE • SINCE 2026 •</textPath></text>\n    <text x="300" y="440" font-family="Arial, sans-serif" font-size="40" font-weight="bold" fill="#fff" text-anchor="middle">STAR STUDIO</text>`),
  ]);
}

function iconSet() {
  const icons = [
    '<path d="M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z"/>',
    '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7z"/>',
    '<path d="M4 6h16v12H4z"/><path d="M4 6l8 7 8-7" fill="none" stroke="#fff" stroke-width="1.6"/>',
    '<circle cx="10" cy="10" r="6" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M14.5 14.5L20 20" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
    '<path d="M12 21s-8-6-8-12a4.5 4.5 0 0 1 8-2.5A4.5 4.5 0 0 1 20 9c0 6-8 12-8 12z"/>',
    '<path d="M12 2l3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6 5.8 21l1.4-7L2 9.3l7-.8z"/>',
    '<path d="M13 2L4 14h6l-1 8 9-12h-6z"/>',
    '<path d="M6 10V8a6 6 0 0 1 12 0v2"  fill="none" stroke="currentColor" stroke-width="2.2"/><rect x="4" y="10" width="16" height="11" rx="2"/>',
  ];
  const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899', '#14b8a6', '#64748b'];
  const symbols = icons.map((body, i) => `<symbol id="icon${i + 1}" viewBox="0 0 24 24">${body}</symbol>`).join('');
  const uses = icons.map((_, i) => {
    const x = 40 + (i % 4) * 140;
    const y = 50 + Math.floor(i / 4) * 150;
    return `    <rect x="${x}" y="${y}" width="110" height="110" rx="26" fill="${colors[i]}"/>\n    <use href="#icon${i + 1}" x="${x + 25}" y="${y + 25}" width="60" height="60" fill="#fff" color="#fff"/>`;
  }).join('\n');
  return doc(600, 360, symbols, [layer('layer1', 'Icons', uses)], '#f8fafc');
}

function barChart() {
  const data = [['Jan', 42], ['Feb', 58], ['Mar', 51], ['Apr', 73], ['May', 66], ['Jun', 88], ['Jul', 95], ['Aug', 81]];
  const defs = `<linearGradient id="bar" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#60a5fa"/><stop offset="1" stop-color="#1d4ed8"/></linearGradient>
    <marker id="arrowEnd" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#334155"/></marker>`;
  let grid = '';
  for (let v = 0; v <= 100; v += 20) { const y = 420 - v * 3.2; grid += `<line x1="80" y1="${y}" x2="760" y2="${y}" stroke="#e2e8f0"/><text x="70" y="${y + 4}" font-size="12" text-anchor="end" fill="#64748b">${v}</text>`; }
  const bars = data.map(([m, v], i) => { const x = 110 + i * 82; const h = v * 3.2; return `<rect x="${x}" y="${420 - h}" width="48" height="${h}" rx="6" fill="url(#bar)"/><text x="${x + 24}" y="${410 - h}" font-size="13" font-weight="bold" text-anchor="middle" fill="#1e293b">${v}</text><text x="${x + 24}" y="442" font-size="13" text-anchor="middle" fill="#475569">${m}</text>`; }).join('');
  const line = data.map(([, v], i) => `${i ? 'L' : 'M'}${134 + i * 82} ${r(420 - v * 3.2 - 12)}`).join(' ');
  return doc(800, 500, defs, [
    layer('layer1', 'Axes', `    <g font-family="Arial, sans-serif">${grid}</g>\n    <path d="M80 430V60M70 420H770" stroke="#334155" stroke-width="2" fill="none" marker-end="url(#arrowEnd)"/>`),
    layer('layer2', 'Bars', `    <g font-family="Arial, sans-serif">${bars}</g>\n    <path d="${line}" fill="none" stroke="#f97316" stroke-width="3" stroke-dasharray="6 4"/>`),
    layer('layer3', 'Title', `    <text x="400" y="40" font-family="Arial, sans-serif" font-size="24" font-weight="bold" text-anchor="middle" fill="#0f172a">Monthly visitors (thousands)</text>`),
  ]);
}

function pieChart() {
  const data = [['Design', 32, '#6366f1'], ['Code', 27, '#22c55e'], ['Tests', 16, '#f59e0b'], ['Docs', 11, '#ef4444'], ['Other', 14, '#06b6d4']];
  let a = -90;
  const slices = data.map(([name, v, c]) => {
    const a1 = a + (v / 100) * 360;
    const mid = polar(300, 260, 130, (a + a1) / 2);
    const s = `<path d="${arc(300, 260, 180, a, a1)}" fill="${c}" stroke="#fff" stroke-width="3"/><text x="${r(mid.x)}" y="${r(mid.y)}" font-size="16" font-weight="bold" fill="#fff" text-anchor="middle">${v}%</text>`;
    a = a1;
    return s;
  }).join('');
  const legend = data.map(([name, , c], i) => `<rect x="540" y="${150 + i * 34}" width="20" height="20" rx="4" fill="${c}"/><text x="570" y="${165 + i * 34}" font-size="16" fill="#1f2937">${name}</text>`).join('');
  return doc(720, 520, '<filter id="soft"><feDropShadow dx="0" dy="6" stdDeviation="8" flood-opacity="0.25"/></filter>', [
    layer('layer1', 'Pie', `    <g font-family="Arial, sans-serif" filter="url(#soft)">${slices}</g>\n    <circle cx="300" cy="260" r="70" fill="#fff"/>\n    <text x="300" y="268" font-family="Arial, sans-serif" font-size="22" font-weight="bold" text-anchor="middle" fill="#111827">Time</text>`),
    layer('layer2', 'Legend', `    <g font-family="Arial, sans-serif">${legend}</g>`),
  ]);
}

function infographic() {
  const steps = [['Plan', '#0ea5e9'], ['Draw', '#8b5cf6'], ['Review', '#f43f5e'], ['Ship', '#10b981']];
  const body = steps.map(([name, c], i) => {
    const x = 70 + i * 180;
    return `<path d="M${x} 150H${x + 140}L${x + 170} 200L${x + 140} 250H${x}L${x + 30} 200Z" fill="${c}"/><text x="${x + 85}" y="207" font-size="22" font-weight="bold" fill="#fff" text-anchor="middle">${name}</text><circle cx="${x + 85}" cy="320" r="34" fill="none" stroke="${c}" stroke-width="6"/><text x="${x + 85}" y="330" font-size="26" font-weight="bold" fill="${c}" text-anchor="middle">${i + 1}</text>`;
  }).join('');
  return doc(800, 420, '', [layer('layer1', 'Steps', `    <text x="400" y="80" font-family="Arial, sans-serif" font-size="30" font-weight="bold" text-anchor="middle" fill="#1e293b">Four steps to a drawing</text>\n    <g font-family="Arial, sans-serif">${body}</g>`)], '#f1f5f9');
}

function flowchart() {
  const defs = '<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#475569"/></marker>';
  const box = (x, y, w, h, text, fill, shape = 'rect') => (shape === 'rect'
    ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${fill}" stroke="#334155" stroke-width="2"/>`
    : shape === 'pill' ? `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${fill}" stroke="#334155" stroke-width="2"/>`
      : `<path d="M${x + w / 2} ${y}L${x + w} ${y + h / 2}L${x + w / 2} ${y + h}L${x} ${y + h / 2}Z" fill="${fill}" stroke="#334155" stroke-width="2"/>`) + `<text x="${x + w / 2}" y="${y + h / 2 + 6}" font-size="16" text-anchor="middle" fill="#0f172a">${text}</text>`;
  const shapes = [box(300, 30, 200, 56, 'Start', '#bbf7d0', 'pill'), box(300, 130, 200, 60, 'Open a file', '#dbeafe'), box(290, 230, 220, 110, 'Is it SVG?', '#fef3c7', 'diamond'), box(80, 400, 200, 60, 'Place the picture', '#dbeafe'), box(520, 400, 200, 60, 'Edit the drawing', '#dbeafe'), box(300, 520, 200, 56, 'Save', '#fecaca', 'pill')].join('');
  const lines = ['M400 86V130', 'M400 190V230', 'M290 285H180V400', 'M510 285H620V400', 'M180 460V548H300', 'M620 460V548H500'].map((d) => `<path d="${d}" fill="none" stroke="#475569" stroke-width="2" marker-end="url(#arr)"/>`).join('');
  return doc(800, 610, defs, [layer('layer1', 'Connectors', `    ${lines}`), layer('layer2', 'Shapes', `    <g font-family="Arial, sans-serif">${shapes}</g>\n    <text x="230" y="275" font-family="Arial, sans-serif" font-size="14" fill="#475569">no</text>\n    <text x="540" y="275" font-family="Arial, sans-serif" font-size="14" fill="#475569">yes</text>`)], '#ffffff');
}

function mandala() {
  let petals = '';
  for (let ring = 0; ring < 4; ring += 1) {
    const n = 8 + ring * 4;
    const rad = 60 + ring * 55;
    const colors = ['#f43f5e', '#f97316', '#eab308', '#14b8a6'];
    for (let i = 0; i < n; i += 1) petals += `<ellipse cx="300" cy="${300 - rad}" rx="${14 + ring * 4}" ry="${30 + ring * 6}" fill="${colors[ring]}" opacity="0.85" transform="rotate(${r((360 / n) * i)} 300 300)"/>`;
  }
  return doc(600, 600, '<radialGradient id="core"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#7c3aed"/></radialGradient>', [
    layer('layer1', 'Petals', `    <g id="petals">${petals}</g>`),
    layer('layer2', 'Core', `    <circle cx="300" cy="300" r="48" fill="url(#core)"/>\n    <polygon points="${star(300, 300, 8, 40, 18)}" fill="#fff" opacity="0.8"/>`),
  ], '#1e1b4b');
}

function patternTiles() {
  const defs = `
    <pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="4" fill="#f472b6"/></pattern>
    <pattern id="stripes" width="16" height="16" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="16" fill="#38bdf8"/></pattern>
    <pattern id="checks" width="24" height="24" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#a3e635"/><rect x="12" y="12" width="12" height="12" fill="#a3e635"/></pattern>
    <pattern id="waves" width="40" height="20" patternUnits="userSpaceOnUse"><path d="M0 10Q10 0 20 10T40 10" fill="none" stroke="#fb923c" stroke-width="3"/></pattern>`;
  const tiles = ['dots', 'stripes', 'checks', 'waves'].map((p, i) => `<rect x="${40 + (i % 2) * 290}" y="${40 + Math.floor(i / 2) * 210}" width="260" height="180" rx="20" fill="url(#${p})" stroke="#334155" stroke-width="3"/><text x="${170 + (i % 2) * 290}" y="${140 + Math.floor(i / 2) * 210}" font-family="Arial, sans-serif" font-size="28" font-weight="bold" text-anchor="middle" fill="#0f172a" paint-order="stroke" stroke="#fff" stroke-width="6">${p}</text>`).join('\n    ');
  return doc(620, 470, defs, [layer('layer1', 'Tiles', `    ${tiles}`)]);
}

function typography() {
  const defs = `<linearGradient id="title" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ec4899"/><stop offset="0.5" stop-color="#8b5cf6"/><stop offset="1" stop-color="#06b6d4"/></linearGradient>
    <path id="wavePath" d="M60 330C200 250 300 410 440 330S680 250 740 330"/>
    <filter id="drop"><feDropShadow dx="3" dy="5" stdDeviation="3" flood-opacity="0.35"/></filter>`;
  return doc(800, 460, defs, [layer('layer1', 'Lettering', `    <text x="400" y="150" font-family="Impact, Arial Black, sans-serif" font-size="110" fill="url(#title)" text-anchor="middle" filter="url(#drop)">VECTOR</text>
    <text x="400" y="215" font-family="Georgia, serif" font-size="34" font-style="italic" fill="#334155" text-anchor="middle" letter-spacing="4">type that scales forever</text>
    <use href="#wavePath" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="4 6"/>
    <text font-family="Arial, sans-serif" font-size="30" font-weight="bold" fill="#0f766e"><textPath href="#wavePath" startOffset="50%" text-anchor="middle">Text can follow any path ~ 글자가 길을 따라 갑니다</textPath></text>`)]);
}

function technical() {
  const defs = `<marker id="dim" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="#0f172a"/></marker>
    <pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" stroke="#64748b" stroke-width="1.5"/></pattern>`;
  return doc(800, 520, defs, [
    layer('layer1', 'Part', `    <path d="M150 140H560L650 230V390H150Z" fill="url(#hatch)" stroke="#0f172a" stroke-width="3"/>\n    <circle cx="300" cy="265" r="55" fill="#fff" stroke="#0f172a" stroke-width="3"/>\n    <circle cx="480" cy="300" r="34" fill="#fff" stroke="#0f172a" stroke-width="3"/>\n    <path d="M230 265H370M300 195V335M440 300H520M480 260V340" stroke="#ef4444" stroke-dasharray="12 4 2 4" stroke-width="1.5"/>`),
    layer('layer2', 'Dimensions', `    <path d="M150 440H650" stroke="#0f172a" stroke-width="1.5" marker-start="url(#dim)" marker-end="url(#dim)"/>\n    <text x="400" y="432" font-family="Consolas, monospace" font-size="16" text-anchor="middle">500</text>\n    <path d="M100 140V390" stroke="#0f172a" stroke-width="1.5" marker-start="url(#dim)" marker-end="url(#dim)"/>\n    <text x="90" y="270" font-family="Consolas, monospace" font-size="16" text-anchor="middle" transform="rotate(-90 90 270)">250</text>\n    <text x="300" y="185" font-family="Consolas, monospace" font-size="14" text-anchor="middle">⌀110</text>`),
    layer('layer3', 'Title block', `    <rect x="560" y="455" width="230" height="56" fill="#fff" stroke="#0f172a" stroke-width="2"/>\n    <text x="572" y="478" font-family="Arial, sans-serif" font-size="14" font-weight="bold">BRACKET  A-102</text>\n    <text x="572" y="500" font-family="Arial, sans-serif" font-size="12" fill="#475569">Scale 1:2 · Steel · MySVGEditor</text>`),
  ]);
}

function floorPlan() {
  return doc(800, 560, '<pattern id="tiles" width="30" height="30" patternUnits="userSpaceOnUse"><rect width="30" height="30" fill="#f8fafc" stroke="#e2e8f0"/></pattern>', [
    layer('layer1', 'Floors', '    <rect x="60" y="60" width="680" height="440" fill="#fefce8"/>\n    <rect x="460" y="60" width="280" height="200" fill="url(#tiles)"/>'),
    layer('layer2', 'Walls', '    <path d="M60 60H740V500H60Z M460 60V260H740 M60 300H330M400 300H460V500 M330 300V500" fill="none" stroke="#1f2937" stroke-width="10" stroke-linejoin="square"/>\n    <path d="M460 170A60 60 0 0 1 400 230" fill="none" stroke="#94a3b8" stroke-width="2"/>'),
    layer('layer3', 'Labels', '    <g font-family="Arial, sans-serif" font-size="20" fill="#334155" text-anchor="middle"><text x="260" y="190">Living room</text><text x="600" y="170">Kitchen</text><text x="195" y="410">Bedroom</text><text x="395" y="410">Bath</text><text x="600" y="390">Study</text></g>'),
  ]);
}

function map() {
  return doc(800, 560, '<filter id="pinShadow"><feDropShadow dx="0" dy="3" stdDeviation="2" flood-opacity="0.4"/></filter>', [
    layer('layer1', 'Land', '    <rect width="800" height="560" fill="#bfdbfe"/>\n    <path d="M60 80C180 40 320 90 420 60C540 30 700 70 750 140C790 220 720 300 740 380C760 460 660 520 540 500C420 480 340 530 220 500C110 470 40 400 60 300C75 220 20 140 60 80Z" fill="#dcfce7" stroke="#86efac" stroke-width="3"/>\n    <path d="M380 70C360 160 420 240 380 330C350 400 400 460 390 505" fill="none" stroke="#60a5fa" stroke-width="10" stroke-linecap="round"/>'),
    layer('layer2', 'Roads', '    <path d="M100 300C220 260 300 320 420 280S640 240 720 300" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round"/>\n    <path d="M100 300C220 260 300 320 420 280S640 240 720 300" fill="none" stroke="#f59e0b" stroke-width="3" stroke-dasharray="14 10"/>'),
    layer('layer3', 'Pins', ['#ef4444', '#8b5cf6', '#0ea5e9'].map((c, i) => { const x = [180, 470, 640][i]; const y = [270, 270, 290][i]; return `    <path d="M${x} ${y}c-14 -20 -22 -30 -22 -42a22 22 0 0 1 44 0c0 12 -8 22 -22 42z" fill="${c}" filter="url(#pinShadow)"/><circle cx="${x}" cy="${y - 42}" r="8" fill="#fff"/>`; }).join('\n')),
  ]);
}

function geometricPoster() {
  let shapes = '';
  const colors = ['#ef4444', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
  for (let i = 0; i < 6; i += 1) for (let j = 0; j < 9; j += 1) {
    const x = 40 + i * 90; const y = 40 + j * 90; const c = colors[(i + j) % 6];
    const k = (i * 3 + j * 5) % 4;
    shapes += k === 0 ? `<circle cx="${x + 40}" cy="${y + 40}" r="36" fill="${c}"/>` : k === 1 ? `<rect x="${x + 6}" y="${y + 6}" width="68" height="68" fill="${c}"/>` : k === 2 ? `<path d="M${x + 4} ${y + 76}L${x + 40} ${y + 4}L${x + 76} ${y + 76}Z" fill="${c}"/>` : `<path d="M${x + 4} ${y + 4}H${x + 76}A72 72 0 0 1 ${x + 4} ${y + 76}Z" fill="${c}"/>`;
  }
  return doc(620, 900, '', [layer('layer1', 'Shapes', `    <g id="grid" opacity="0.92">${shapes}</g>`)], '#111827');
}

function greetingCard() {
  const defs = `<radialGradient id="bgCard" cx="0.5" cy="0.35" r="0.8"><stop offset="0" stop-color="#fff1f2"/><stop offset="1" stop-color="#fecdd3"/></radialGradient>
    <linearGradient id="heart" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fb7185"/><stop offset="1" stop-color="#be123c"/></linearGradient>`;
  let confetti = '';
  for (let i = 0; i < 40; i += 1) confetti += `<rect x="${(i * 97) % 600}" y="${(i * 53) % 400}" width="8" height="14" rx="2" fill="${['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'][i % 5]}" transform="rotate(${(i * 37) % 180} ${(i * 97) % 600 + 4} ${(i * 53) % 400 + 7})" opacity="0.7"/>`;
  return doc(600, 400, defs, [
    layer('layer1', 'Background', `    <rect width="600" height="400" rx="24" fill="url(#bgCard)"/>\n    <g id="confetti">${confetti}</g>`),
    layer('layer2', 'Heart', '    <path d="M300 330C220 270 160 220 160 160C160 115 195 90 230 90C258 90 285 108 300 135C315 108 342 90 370 90C405 90 440 115 440 160C440 220 380 270 300 330Z" fill="url(#heart)"/>'),
    layer('layer3', 'Message', '    <text x="300" y="215" font-family="Georgia, serif" font-size="34" font-style="italic" fill="#fff" text-anchor="middle">Thank you!</text>\n    <text x="300" y="375" font-family="Arial, sans-serif" font-size="18" fill="#9f1239" text-anchor="middle">고맙습니다</text>'),
  ]);
}

function clipMask() {
  const defs = `<clipPath id="clipCircle" clipPathUnits="userSpaceOnUse"><circle cx="200" cy="200" r="150"/></clipPath>
    <linearGradient id="fadeG" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
    <mask id="fadeMask" maskUnits="userSpaceOnUse" x="400" y="50" width="300" height="300"><rect x="400" y="50" width="300" height="300" fill="url(#fadeG)"/></mask>`;
  let stripes = '';
  for (let i = 0; i < 12; i += 1) stripes += `<rect x="${50 + i * 25}" y="50" width="25" height="300" fill="${i % 2 ? '#0ea5e9' : '#f97316'}"/>`;
  let stripes2 = '';
  for (let i = 0; i < 12; i += 1) stripes2 += `<rect x="${400 + i * 25}" y="50" width="25" height="300" fill="${i % 2 ? '#22c55e' : '#a855f7'}"/>`;
  return doc(750, 420, defs, [
    layer('layer1', 'Clipped', `    <g clip-path="url(#clipCircle)">${stripes}</g>\n    <text x="200" y="395" font-family="Arial, sans-serif" font-size="18" text-anchor="middle">clip-path</text>`),
    layer('layer2', 'Masked', `    <g mask="url(#fadeMask)">${stripes2}</g>\n    <text x="550" y="395" font-family="Arial, sans-serif" font-size="18" text-anchor="middle">mask</text>`),
  ]);
}

function filters() {
  const defs = `<filter id="f-blur"><feGaussianBlur stdDeviation="5"/></filter>
    <filter id="f-shadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="6" dy="6" stdDeviation="4" flood-opacity="0.45"/></filter>
    <filter id="f-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="8" result="b"/><feFlood flood-color="#facc15"/><feComposite in2="b" operator="in" result="g"/><feMerge><feMergeNode in="g"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="f-rough"><feTurbulence type="turbulence" baseFrequency="0.05" numOctaves="2" result="t"/><feDisplacementMap in="SourceGraphic" in2="t" scale="10"/></filter>
    <filter id="f-gray"><feColorMatrix type="saturate" values="0"/></filter>
    <filter id="f-hue"><feColorMatrix type="hueRotate" values="140"/></filter>`;
  const names = ['blur', 'shadow', 'glow', 'rough', 'gray', 'hue'];
  const body = names.map((n, i) => { const x = 70 + (i % 3) * 220; const y = 60 + Math.floor(i / 3) * 210; return `<rect x="${x}" y="${y}" width="140" height="120" rx="20" fill="#3b82f6" filter="url(#f-${n})"/><circle cx="${x + 105}" cy="${y + 30}" r="22" fill="#f43f5e" filter="url(#f-${n})"/><text x="${x + 70}" y="${y + 160}" font-size="18" text-anchor="middle" fill="#0f172a">${n}</text>`; }).join('');
  return doc(720, 470, defs, [layer('layer1', 'Effects', `    <g font-family="Arial, sans-serif">${body}</g>`)]);
}

function robot() {
  return doc(500, 600, '<linearGradient id="metal" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#94a3b8"/><stop offset="0.5" stop-color="#e2e8f0"/><stop offset="1" stop-color="#64748b"/></linearGradient>', [
    layer('layer1', 'Body', '    <rect x="140" y="250" width="220" height="210" rx="30" fill="url(#metal)" stroke="#334155" stroke-width="4"/>\n    <rect x="90" y="270" width="40" height="150" rx="20" fill="#64748b"/><rect x="370" y="270" width="40" height="150" rx="20" fill="#64748b"/>\n    <rect x="170" y="460" width="50" height="100" rx="16" fill="#475569"/><rect x="280" y="460" width="50" height="100" rx="16" fill="#475569"/>\n    <circle cx="250" cy="340" r="36" fill="#0ea5e9" stroke="#fff" stroke-width="6"/>'),
    layer('layer2', 'Head', '    <line x1="250" y1="60" x2="250" y2="110" stroke="#334155" stroke-width="6"/><circle cx="250" cy="55" r="14" fill="#ef4444"/>\n    <rect x="150" y="105" width="200" height="140" rx="40" fill="url(#metal)" stroke="#334155" stroke-width="4"/>\n    <circle cx="205" cy="170" r="22" fill="#111827"/><circle cx="295" cy="170" r="22" fill="#111827"/><circle cx="212" cy="163" r="7" fill="#fff"/><circle cx="302" cy="163" r="7" fill="#fff"/>\n    <path d="M210 215Q250 240 290 215" fill="none" stroke="#111827" stroke-width="6" stroke-linecap="round"/>'),
  ], '#e0f2fe');
}

function cat() {
  return doc(500, 500, '', [layer('layer1', 'Cat', `    <circle cx="250" cy="270" r="160" fill="#fdba74"/>
    <path d="M115 180L110 40L210 125Z M385 180L390 40L290 125Z" fill="#fdba74"/>
    <path d="M128 160L130 75L190 128Z M372 160L370 75L310 128Z" fill="#fda4af"/>
    <ellipse cx="190" cy="250" rx="26" ry="34" fill="#1f2937"/><ellipse cx="310" cy="250" rx="26" ry="34" fill="#1f2937"/>
    <circle cx="198" cy="238" r="9" fill="#fff"/><circle cx="318" cy="238" r="9" fill="#fff"/>
    <path d="M235 305H265L250 322Z" fill="#f43f5e"/>
    <path d="M250 322Q232 352 205 340M250 322Q268 352 295 340" fill="none" stroke="#1f2937" stroke-width="5" stroke-linecap="round"/>
    <path d="M90 300H175M95 330L175 318M410 300H325M405 330L325 318" stroke="#7c2d12" stroke-width="4" stroke-linecap="round"/>`)], '#fef9c3');
}

function calendar() {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let cells = '';
  for (let i = 0; i < 35; i += 1) {
    const d = i - 2;
    const x = 40 + (i % 7) * 100; const y = 170 + Math.floor(i / 7) * 80;
    cells += `<rect x="${x}" y="${y}" width="92" height="72" rx="10" fill="${d === 14 ? '#6366f1' : '#fff'}" stroke="#e2e8f0"/>${d > 0 && d <= 30 ? `<text x="${x + 10}" y="${y + 26}" font-size="18" font-weight="bold" fill="${d === 14 ? '#fff' : (i % 7) > 4 ? '#ef4444' : '#1e293b'}">${d}</text>` : ''}`;
  }
  return doc(780, 600, '', [layer('layer1', 'Calendar', `    <rect width="780" height="600" fill="#f1f5f9"/>\n    <text x="40" y="80" font-family="Arial, sans-serif" font-size="40" font-weight="bold" fill="#1e293b">November 2026</text>\n    <g font-family="Arial, sans-serif">${days.map((d, i) => `<text x="${86 + i * 100}" y="150" font-size="16" text-anchor="middle" fill="#64748b">${d}</text>`).join('')}${cells}</g>`)]);
}

function businessCard() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg ${NS} width="90mm" height="50mm" viewBox="0 0 90 50" version="1.1">
  <sodipodi:namedview id="namedview1" pagecolor="#ffffff" inkscape:pageopacity="1" inkscape:document-units="mm"/>
  <defs id="defs1"><linearGradient id="band" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0f766e"/><stop offset="1" stop-color="#14b8a6"/></linearGradient></defs>
  <g inkscape:groupmode="layer" inkscape:label="Card" id="layer1">
    <rect width="90" height="50" fill="#ffffff"/>
    <path d="M0 0H34L22 50H0Z" fill="url(#band)"/>
    <circle cx="14" cy="17" r="7" fill="none" stroke="#fff" stroke-width="1.2"/><path d="M10 17L13 20L18 14" fill="none" stroke="#fff" stroke-width="1.2"/>
    <text x="40" y="20" font-family="Arial, sans-serif" font-size="6" font-weight="bold" fill="#0f172a">Hong Gildong</text>
    <text x="40" y="26" font-family="Arial, sans-serif" font-size="3.2" fill="#0f766e">Vector Designer</text>
    <text x="40" y="36" font-family="Arial, sans-serif" font-size="2.8" fill="#475569">hello@example.com</text>
    <text x="40" y="40" font-family="Arial, sans-serif" font-size="2.8" fill="#475569">+82 10-0000-0000</text>
  </g>
</svg>
`;
}

function appIcon() {
  return doc(512, 512, `<linearGradient id="iconBg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#818cf8"/><stop offset="1" stop-color="#4338ca"/></linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <filter id="iconShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="10" stdDeviation="12" flood-opacity="0.35"/></filter>`, [
    layer('layer1', 'Icon', '    <rect x="32" y="32" width="448" height="448" rx="100" fill="url(#iconBg)" filter="url(#iconShadow)"/>\n    <path d="M70 110C70 80 90 60 130 60H382C422 60 442 80 442 110V200C340 250 170 250 70 200Z" fill="url(#gloss)"/>\n    <path d="M150 360C190 220 260 150 360 150" fill="none" stroke="#fff" stroke-width="22" stroke-linecap="round"/>\n    <circle cx="150" cy="360" r="30" fill="#fff"/><circle cx="360" cy="150" r="30" fill="#fff"/><rect x="230" y="230" width="52" height="52" rx="8" fill="#fde047" transform="rotate(45 256 256)"/>'),
  ], '#ffffff');
}

function weatherWidget() {
  return doc(640, 300, `<linearGradient id="wbg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient>`, [
    layer('layer1', 'Card', '    <rect x="20" y="20" width="600" height="260" rx="32" fill="url(#wbg)"/>\n    <circle cx="150" cy="130" r="50" fill="#fde047"/>\n    <path d="M120 190C100 190 90 176 90 162C90 146 104 136 118 138C122 118 138 106 158 106C180 106 196 122 197 142C211 143 218 154 218 165C218 179 207 190 192 190Z" fill="#fff"/>'),
    layer('layer2', 'Text', '    <text x="300" y="130" font-family="Arial, sans-serif" font-size="72" font-weight="bold" fill="#fff">23°</text>\n    <text x="300" y="175" font-family="Arial, sans-serif" font-size="24" fill="#e0f2fe">Seoul · Partly cloudy</text>\n    <text x="300" y="220" font-family="Arial, sans-serif" font-size="18" fill="#e0f2fe">H 26°  L 17°  ·  Rain 10%</text>'),
  ], '#ffffff');
}

function underwater() {
  const defs = `
    <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="0.45" stop-color="#0369a1"/><stop offset="1" stop-color="#082f49"/></linearGradient>
    <linearGradient id="ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="fishA" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fb923c"/><stop offset="1" stop-color="#facc15"/></linearGradient>`;
  const rays = [120, 300, 470, 640].map((x, i) => `<path d="M${x} 0H${x + 50}L${x + 140 - i * 20} 600H${x + 30 - i * 20}Z" fill="url(#ray)"/>`).join('');
  const fish = (x, y, s, flip, fill) => `<g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})"><path d="M-40 0C-20 -26 20 -26 36 0C20 26 -20 26 -40 0Z" fill="${fill}"/><path d="M34 0L62 -20V20Z" fill="${fill}"/><circle cx="-22" cy="-5" r="5" fill="#0f172a"/><path d="M-4 -18Q4 0 -4 18" fill="none" stroke="#fff" stroke-width="3" opacity="0.6"/></g>`;
  let bubbles = '';
  for (let i = 0; i < 18; i += 1) bubbles += `<circle cx="${560 + ((i * 37) % 90)}" cy="${520 - i * 28}" r="${3 + (i % 4) * 2}" fill="none" stroke="#e0f2fe" stroke-width="2" opacity="0.7"/>`;
  const weeds = [60, 110, 690, 740].map((x, i) => `<path d="M${x} 600C${x - 30} 520 ${x + 30} 470 ${x} ${380 + i * 15}" fill="none" stroke="${i % 2 ? '#15803d' : '#22c55e'}" stroke-width="12" stroke-linecap="round"/>`).join('');
  return doc(800, 600, defs, [
    layer('layer1', 'Water', `    <rect width="800" height="600" fill="url(#sea)"/>\n    <g id="rays">${rays}</g>`),
    layer('layer2', 'Sea bed', `    <path d="M0 540C150 500 300 560 450 530C600 500 700 550 800 520V600H0Z" fill="#fcd34d"/>\n    ${weeds}\n    <path d="M300 560C300 520 340 500 370 520C390 490 440 500 440 540Z" fill="#f472b6"/>`),
    layer('layer3', 'Fish', `    ${fish(260, 220, 1.4, false, 'url(#fishA)')}\n    ${fish(520, 330, 1, true, '#38bdf8')}\n    ${fish(380, 430, 0.8, false, '#a78bfa')}\n    <g id="bubbles">${bubbles}</g>`),
  ], '#082f49');
}

function flowerGarden() {
  const flower = (x, y, n, rad, petal, core) => {
    let petals = '';
    for (let i = 0; i < n; i += 1) petals += `<ellipse cx="0" cy="${-rad}" rx="${rad * 0.45}" ry="${rad * 0.8}" fill="${petal}" transform="rotate(${(360 / n) * i})"/>`;
    return `<g transform="translate(${x} ${y})"><path d="M0 0C-10 80 10 160 0 ${600 - y}" fill="none" stroke="#15803d" stroke-width="6"/><path d="M0 ${120}C30 90 60 100 70 110C50 130 20 130 0 120Z" fill="#22c55e"/>${petals}<circle r="${rad * 0.55}" fill="${core}"/></g>`;
  };
  const butterfly = `<g transform="translate(560 150) rotate(-15)"><path d="M0 0C-50 -70 -110 -30 -80 10C-110 40 -60 80 0 10Z" fill="#a855f7"/><path d="M0 0C50 -70 110 -30 80 10C110 40 60 80 0 10Z" fill="#c084fc"/><ellipse rx="6" ry="30" cy="5" fill="#3b0764"/><path d="M-3 -24Q-16 -50 -24 -52M3 -24Q16 -50 24 -52" fill="none" stroke="#3b0764" stroke-width="3"/></g>`;
  return doc(800, 600, '<linearGradient id="gsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#bae6fd"/><stop offset="1" stop-color="#f0fdf4"/></linearGradient>', [
    layer('layer1', 'Sky', '    <rect width="800" height="600" fill="url(#gsky)"/>\n    <circle cx="110" cy="100" r="50" fill="#fde047"/>\n    <path d="M0 470C200 430 500 500 800 450V600H0Z" fill="#86efac"/>'),
    layer('layer2', 'Flowers', `    ${flower(170, 330, 8, 40, '#f472b6', '#fde047')}\n    ${flower(330, 260, 12, 46, '#fb923c', '#7c2d12')}\n    ${flower(500, 350, 6, 38, '#60a5fa', '#fef9c3')}\n    ${flower(660, 300, 10, 42, '#f87171', '#facc15')}`),
    layer('layer3', 'Butterfly', `    ${butterfly}`),
  ], '#f0fdf4');
}

function webBanner() {
  const defs = `<linearGradient id="bannerBg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#db2777"/></linearGradient>
    <filter id="btnShadow" x="-20%" y="-40%" width="140%" height="200%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-opacity="0.3"/></filter>`;
  let dots = '';
  for (let i = 0; i < 40; i += 1) dots += `<circle cx="${900 + (i % 8) * 28}" cy="${40 + Math.floor(i / 8) * 28}" r="4" fill="#fff" opacity="0.25"/>`;
  return doc(1200, 400, defs, [
    layer('layer1', 'Background', `    <rect width="1200" height="400" fill="url(#bannerBg)"/>\n    <circle cx="1080" cy="380" r="220" fill="#fff" opacity="0.08"/>\n    <circle cx="960" cy="300" r="120" fill="#fff" opacity="0.08"/>\n    <g id="dots">${dots}</g>`),
    layer('layer2', 'Copy', '    <text x="80" y="150" font-family="Arial, sans-serif" font-size="64" font-weight="bold" fill="#fff">Design in vectors</text>\n    <text x="80" y="205" font-family="Arial, sans-serif" font-size="26" fill="#e0e7ff">Sharp at every size — logos, icons and illustrations</text>\n    <g filter="url(#btnShadow)"><rect x="80" y="250" width="220" height="60" rx="30" fill="#fff"/><text x="190" y="289" font-family="Arial, sans-serif" font-size="22" font-weight="bold" fill="#4f46e5" text-anchor="middle">Get started</text></g>\n    <rect x="320" y="250" width="200" height="60" rx="30" fill="none" stroke="#fff" stroke-width="2"/><text x="420" y="289" font-family="Arial, sans-serif" font-size="22" fill="#fff" text-anchor="middle">Learn more</text>'),
  ], '#4f46e5');
}

function eventTicket() {
  let holes = '';
  for (let y = 40; y <= 260; y += 20) holes += `<circle cx="560" cy="${y}" r="4" fill="#f1f5f9"/>`;
  return doc(800, 300, `<linearGradient id="ticketBg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0f172a"/><stop offset="1" stop-color="#312e81"/></linearGradient>
    <clipPath id="ticketShape"><path d="M20 20H780V130A20 20 0 0 0 780 170V280H20V170A20 20 0 0 0 20 130Z"/></clipPath>`, [
    layer('layer1', 'Ticket', `    <g clip-path="url(#ticketShape)"><rect x="20" y="20" width="760" height="260" fill="url(#ticketBg)"/><rect x="560" y="20" width="220" height="260" fill="#facc15"/><path d="M60 280L260 20H330L130 280Z" fill="#fff" opacity="0.05"/></g>\n    <g id="perforation">${holes}</g>`),
    layer('layer2', 'Text', '    <text x="60" y="80" font-family="Arial, sans-serif" font-size="18" letter-spacing="4" fill="#a5b4fc">LIVE IN CONCERT</text>\n    <text x="60" y="150" font-family="Arial, sans-serif" font-size="56" font-weight="bold" fill="#fff">Night Waves</text>\n    <text x="60" y="200" font-family="Arial, sans-serif" font-size="20" fill="#e2e8f0">Sat 12 Dec 2026 · 19:30 · Hall A</text>\n    <text x="60" y="245" font-family="Arial, sans-serif" font-size="16" fill="#94a3b8">Row F · Seat 21</text>\n    <text x="670" y="110" font-family="Arial, sans-serif" font-size="18" font-weight="bold" fill="#0f172a" text-anchor="middle">ADMIT ONE</text>\n    <text x="670" y="175" font-family="Arial, sans-serif" font-size="48" font-weight="bold" fill="#0f172a" text-anchor="middle">F21</text>\n    <text x="670" y="230" font-family="monospace" font-size="16" fill="#0f172a" text-anchor="middle">No. 004217</text>'),
  ], '#f1f5f9');
}

function lineChart() {
  const values = [32, 45, 41, 58, 64, 60, 78, 85, 80, 96, 104, 118];
  const months = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
  const x = (i) => 90 + i * 56;
  const y = (v) => 420 - v * 2.8;
  const line = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${r(y(v))}`).join('');
  let grid = '';
  for (let v = 0; v <= 120; v += 30) grid += `<line x1="80" y1="${r(y(v))}" x2="720" y2="${r(y(v))}" stroke="#e2e8f0"/><text x="70" y="${r(y(v)) + 5}" font-size="13" text-anchor="end" fill="#64748b">${v}</text>`;
  const points = values.map((v, i) => `<circle cx="${x(i)}" cy="${r(y(v))}" r="5" fill="#fff" stroke="#0ea5e9" stroke-width="3"/>`).join('');
  const labels = months.map((m, i) => `<text x="${x(i)}" y="445" font-size="13" text-anchor="middle" fill="#64748b">${m}</text>`).join('');
  return doc(760, 480, '<linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0ea5e9" stop-opacity="0.35"/><stop offset="1" stop-color="#0ea5e9" stop-opacity="0"/></linearGradient>', [
    layer('layer1', 'Axes', `    <g font-family="Arial, sans-serif">${grid}${labels}<text x="80" y="50" font-size="24" font-weight="bold" fill="#0f172a">Monthly visitors (thousands)</text></g>`),
    layer('layer2', 'Data', `    <path d="${line}L${x(11)} 420L${x(0)} 420Z" fill="url(#area)"/>\n    <path d="${line}" fill="none" stroke="#0ea5e9" stroke-width="4" stroke-linejoin="round" stroke-linecap="round"/>\n    <g id="points">${points}</g>`),
  ]);
}

function timeline() {
  const events = [['2019', 'Idea', '#f43f5e'], ['2020', 'First sketch', '#f97316'], ['2022', 'Prototype', '#eab308'], ['2024', 'Launch', '#22c55e'], ['2025', '1 million users', '#0ea5e9'], ['2026', 'Version 2', '#8b5cf6']];
  const body = events.map(([year, text, color], i) => {
    const cx = 90 + i * 124;
    const up = i % 2 === 0;
    const ty = up ? 130 : 290;
    return `<line x1="${cx}" y1="210" x2="${cx}" y2="${up ? 160 : 260}" stroke="${color}" stroke-width="3"/><circle cx="${cx}" cy="210" r="14" fill="#fff" stroke="${color}" stroke-width="5"/><rect x="${cx - 56}" y="${ty - 30}" width="112" height="${up ? 34 : 34}" rx="17" fill="${color}"/><text x="${cx}" y="${ty - 7}" font-size="18" font-weight="bold" text-anchor="middle" fill="#fff">${year}</text><text x="${cx}" y="${up ? ty - 42 : ty + 26}" font-size="15" text-anchor="middle" fill="#334155">${text}</text>`;
  }).join('');
  return doc(780, 380, '', [
    layer('layer1', 'Line', '    <rect width="780" height="380" fill="#f8fafc"/>\n    <line x1="40" y1="210" x2="740" y2="210" stroke="#cbd5e1" stroke-width="6" stroke-linecap="round"/>\n    <text x="40" y="50" font-family="Arial, sans-serif" font-size="26" font-weight="bold" fill="#0f172a">Our story</text>'),
    layer('layer2', 'Events', `    <g font-family="Arial, sans-serif">${body}</g>`),
  ]);
}

function circuit() {
  const resistor = (x, y) => `<path d="M${x} ${y}h20l6 -12l12 24l12 -24l12 24l12 -24l12 24l6 -12h20" fill="none" stroke="#0f172a" stroke-width="3" stroke-linejoin="round"/>`;
  const defs = '<pattern id="board" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="#dbeafe" stroke-width="1"/></pattern>';
  return doc(720, 440, defs, [
    layer('layer1', 'Paper', '    <rect width="720" height="440" fill="url(#board)"/>'),
    layer('layer2', 'Wires', '    <path d="M120 120H260M372 120H480V180M480 260V320H120V250M120 190V120" fill="none" stroke="#0f172a" stroke-width="3"/>\n    <path d="M480 120H600V180M600 260V320H480" fill="none" stroke="#0f172a" stroke-width="3"/>\n    <circle cx="480" cy="120" r="5" fill="#0f172a"/><circle cx="480" cy="320" r="5" fill="#0f172a"/>'),
    layer('layer3', 'Parts', `    ${resistor(256, 120)}\n    <path d="M100 190H140M108 202H132M100 214H140M108 226H132M100 238H140M108 250H132" stroke="#0f172a" stroke-width="3"/>\n    <path d="M460 180H500M460 196H500" stroke="#0f172a" stroke-width="4"/><path d="M480 196V260" stroke="#0f172a" stroke-width="3"/>\n    <path d="M584 180L616 180L600 212Z M584 212H616" fill="#f43f5e" stroke="#0f172a" stroke-width="3" stroke-linejoin="round"/><path d="M600 212V260" stroke="#0f172a" stroke-width="3"/><path d="M624 186L644 170M630 198L650 182" stroke="#f43f5e" stroke-width="2.5" stroke-linecap="round"/>`),
    layer('layer4', 'Labels', '    <g font-family="Arial, sans-serif" font-size="16" fill="#1d4ed8"><text x="296" y="100">R1 220 Ω</text><text x="40" y="226">9 V</text><text x="390" y="196">C1 10 µF</text><text x="630" y="230">D1 LED</text><text x="40" y="60" font-size="22" font-weight="bold" fill="#0f172a">LED circuit</text></g>'),
  ], '#eff6ff');
}

function gears() {
  const gear = (cx, cy, teeth, outer, inner, hole, fill, rot = 0) => {
    const pts = [];
    const step = 360 / teeth;
    for (let i = 0; i < teeth; i += 1) {
      const a = rot + i * step;
      for (const [da, rr] of [[-step * 0.32, inner], [-step * 0.18, outer], [step * 0.18, outer], [step * 0.32, inner]]) {
        const p = polar(cx, cy, rr, a + da);
        pts.push(`${r(p.x)},${r(p.y)}`);
      }
    }
    return `<g><polygon points="${pts.join(' ')}" fill="${fill}" stroke="#1e293b" stroke-width="3" stroke-linejoin="round"/><circle cx="${cx}" cy="${cy}" r="${hole}" fill="#f8fafc" stroke="#1e293b" stroke-width="3"/><path d="M${cx - hole * 0.25} ${cy - hole}h${hole * 0.5}v${hole * 0.3}h-${hole * 0.5}Z" fill="#1e293b"/></g>`;
  };
  return doc(720, 480, '<filter id="gearShadow" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="4" dy="6" stdDeviation="4" flood-opacity="0.25"/></filter>', [
    layer('layer1', 'Back', '    <rect width="720" height="480" fill="#f8fafc"/>\n    <text x="40" y="56" font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#0f172a">Gear train  2 : 1</text>'),
    layer('layer2', 'Gears', `    <g filter="url(#gearShadow)">${gear(250, 270, 20, 150, 128, 30, '#f59e0b')}${gear(476, 196, 10, 80, 58, 20, '#38bdf8', 18)}${gear(560, 370, 8, 66, 46, 16, '#a3e635', 4)}</g>`),
  ]);
}

export const SAMPLE_GROUPS = [
  { id: 'art', icon: 'brush', ko: '그림', en: 'Illustrations' },
  { id: 'design', icon: 'logoBadge', ko: '디자인', en: 'Design' },
  { id: 'data', icon: 'chartBar', ko: '도표·정보', en: 'Charts & information' },
  { id: 'tech', icon: 'ruler', ko: '기술·효과', en: 'Technical & effects' },
];

export const SAMPLES = [
  ['landscape', 'art', 'landscape.svg', landscape, '노을 풍경', 'Sunset landscape', '그라데이션 하늘, 언덕, 호수', 'Gradient sky, hills and a lake'],
  ['nightCity', 'art', 'night-city.svg', nightCity, '밤의 도시', 'Night city', '별, 달, 불 켜진 창문', 'Stars, the moon and lit windows'],
  ['mandala', 'art', 'mandala.svg', mandala, '만다라', 'Mandala', '회전 변환으로 만든 꽃잎', 'Petals made by rotation'],
  ['robot', 'art', 'robot.svg', robot, '로봇', 'Robot', '기본 도형과 금속 그라데이션', 'Basic shapes and a metal gradient'],
  ['cat', 'art', 'cat.svg', cat, '고양이', 'Cat', '경로와 타원으로 그린 얼굴', 'A face of paths and ellipses'],
  ['poster', 'art', 'geometric-poster.svg', geometricPoster, '기하 포스터', 'Geometric poster', '원·사각형·삼각형 격자', 'A grid of circles, squares and triangles'],
  ['underwater', 'art', 'underwater.svg', underwater, '바닷속', 'Under the sea', '빛줄기, 물고기, 물방울', 'Light rays, fish and bubbles'],
  ['garden', 'art', 'flower-garden.svg', flowerGarden, '꽃밭과 나비', 'Flower garden', '회전 복사한 꽃잎과 나비', 'Rotated petals and a butterfly'],
  ['logo', 'design', 'logo-badge.svg', logoBadge, '로고 배지', 'Logo badge', '경로 위의 글자와 그림자', 'Text on a path and a shadow'],
  ['icons', 'design', 'icon-set.svg', iconSet, '아이콘 모음', 'Icon set', '심볼과 복제(use)', 'Symbols and clones (use)'],
  ['appIcon', 'design', 'app-icon.svg', appIcon, '앱 아이콘', 'App icon', '광택과 그림자가 있는 512 px 아이콘', 'A 512 px icon with gloss and shadow'],
  ['card', 'design', 'business-card.svg', businessCard, '명함', 'Business card', '90 × 50 mm 인쇄용', '90 × 50 mm for print'],
  ['greeting', 'design', 'greeting-card.svg', greetingCard, '감사 카드', 'Greeting card', '하트와 색종이', 'A heart and confetti'],
  ['weather', 'design', 'weather-widget.svg', weatherWidget, '날씨 위젯', 'Weather widget', '둥근 카드 UI', 'A rounded card UI'],
  ['banner', 'design', 'web-banner.svg', webBanner, '웹 배너', 'Web banner', '1200 × 400 머리 그림과 버튼', 'A 1200 × 400 hero with buttons'],
  ['ticket', 'design', 'event-ticket.svg', eventTicket, '공연 티켓', 'Event ticket', '클립 모양과 절취선', 'A clipped shape and a perforation'],
  ['bars', 'data', 'bar-chart.svg', barChart, '막대 그래프', 'Bar chart', '축·격자·화살표 마커', 'Axes, grid and arrow markers'],
  ['pie', 'data', 'pie-chart.svg', pieChart, '원 그래프', 'Pie chart', '호(arc)로 만든 조각과 범례', 'Arc slices and a legend'],
  ['steps', 'data', 'infographic.svg', infographic, '단계 인포그래픽', 'Step infographic', '화살표 띠와 번호', 'Chevrons and numbers'],
  ['flow', 'data', 'flowchart.svg', flowchart, '순서도', 'Flowchart', '판단·처리 도형과 연결선', 'Decision and process shapes with connectors'],
  ['calendar', 'data', 'calendar.svg', calendar, '달력', 'Calendar', '격자 배치와 강조', 'A grid layout and a highlight'],
  ['map', 'data', 'map.svg', map, '지도', 'Map', '강, 길, 위치 표시', 'A river, a road and pins'],
  ['line', 'data', 'line-chart.svg', lineChart, '꺾은선 그래프', 'Line chart', '선, 점, 그라데이션 영역', 'A line, points and a gradient area'],
  ['timeline', 'data', 'timeline.svg', timeline, '연표', 'Timeline', '위아래로 번갈아 놓은 사건', 'Events placed above and below'],
  ['technical', 'tech', 'technical-drawing.svg', technical, '기계 도면', 'Technical drawing', '해칭 패턴과 치수선', 'A hatch pattern and dimension lines'],
  ['floorplan', 'tech', 'floor-plan.svg', floorPlan, '평면도', 'Floor plan', '벽, 문, 방 이름', 'Walls, a door and room names'],
  ['typography', 'tech', 'typography.svg', typography, '글자 디자인', 'Typography', '그라데이션 글자와 경로 위 글자', 'Gradient lettering and text on a path'],
  ['patterns', 'tech', 'patterns.svg', patternTiles, '패턴 채우기', 'Pattern fills', '점·줄무늬·체크·물결', 'Dots, stripes, checks and waves'],
  ['clipmask', 'tech', 'clip-and-mask.svg', clipMask, '클립과 마스크', 'Clip and mask', '원으로 자르기, 그라데이션으로 가리기', 'Clipped by a circle, faded by a gradient'],
  ['filters', 'tech', 'filters.svg', filters, '필터 효과', 'Filter effects', '흐림·그림자·빛·거칠게·흑백·색조', 'Blur, shadow, glow, rough, grey and hue'],
  ['circuit', 'tech', 'circuit.svg', circuit, '회로도', 'Circuit diagram', '저항·전지·축전기·LED 기호', 'Resistor, battery, capacitor and LED symbols'],
  ['gears', 'tech', 'gears.svg', gears, '톱니바퀴', 'Gears', '계산으로 만든 톱니와 그림자', 'Computed teeth and a shadow'],
].map(([id, group, file, make, ko, en, koTip, enTip]) => ({ id, group, file, make, ko: [ko, koTip], en: [en, enTip], icon: { art: 'brush', design: 'logoBadge', data: 'chartBar', tech: 'ruler' }[group] }));

export const sampleById = (id) => SAMPLES.find((s) => s.id === id) ?? null;
export const sampleText = (id) => sampleById(id)?.make() ?? '';
