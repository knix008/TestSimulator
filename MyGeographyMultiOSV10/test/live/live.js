// The real map services, one tile each: cargo xtask test --only live. Nothing else of the tests needs the network.
const { ask } = await import('/src/engine.js');
const net = await import('/src/net.js');
const must = (ok, text) => { if (!ok) throw new Error(text); };
const checks = {};
const at = (s) => { const a = s.area; return a ? (s.id.startsWith('gsi') ? [138.73, 35.4] : [(a[0] + a[2]) / 2, (a[1] + a[3]) / 2]) : [127.0, 37.55]; };
const spot = ([lon, lat], z) => { const n = 2 ** z, r = lat * Math.PI / 180; return [Math.floor((lon + 180) / 360 * n), Math.floor((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2 * n)]; };
for (const s of ask('catalog')) {
  if (s.key) continue;
  checks[`${s.kind} ${s.id}`] = async () => {
    if (s.kind === 'things') return must((await net.piece(s, 13, ...spot([129.128, 35.147], 13))).length > 50000, 'an empty tile');
    if (s.kind === 'buildings') return must((await net.piece(s, 14, ...spot([127.035, 37.502], 14))).length > 50000, 'an empty tile');
    const source = s.kind === 'vector' ? await net.vectorSource(s) : s, z = Math.min(12, source.max);
    const tile = [z, ...spot(at(s), z)];
    if (s.kind === 'vector') return must((await net.tile(source, ...tile)).length > 200, 'an empty tile');
    const p = await net.picture(source, ...tile);
    must(p.width >= 256 && p.width === p.height, `${p.width}×${p.height}`);
  };
}
checks['search finds a city'] = async () => { const r = await net.find('Busan', 'en'); must(r.some((x) => Math.abs(x.lat - 35.18) < 0.3 && Math.abs(x.lon - 129.07) < 0.3), JSON.stringify(r.slice(0, 2))); };
