// The "Asset packs" rail of the library: every month's new packs, all themes, the hearts and the user's
// own (made from a theme and colours, by the connected AI, collected from the user's own material, or
// opened from a file or an address). A pack opens as a page of its items: add, drag, listen. What a
// pack holds is written by domain/packs.js; pack files are read and written by domain/pack-file.js.
//
// `app`: the app's API. `extra`: { importBlob(blob, name, options), saveBytes(bytes, name, ext, mime),
// addBlock(block, at), render() }.
import { everydayPacks, ideaToMade, ITEM_KINDS, makePack, monthsUntil, newPackId, normalizeMade, PACK_FONTS, packBlock, packById, packOfMade, packsOfMonth, readIdea } from '../domain/packs.js';
import { PACK_THEMES } from '../domain/pack-themes.js';
import { normalizeItem, PACK_EXT, readPackFile, readPackList, writePackFile } from '../domain/pack-file.js';
import { backgroundById, nameOf } from '../domain/presets.js';
import { clipEnd, createProject, isVisual, makeClip, newId } from '../domain/project.js';
import { pasteClips } from '../domain/timeline.js';
import { clipBox, Compositor } from '../render/compositor.js';
import { cssFilterOf } from '../render/effects-gl.js';
import { drawGenerator } from '../render/graphics.js';
import * as native from '../platform/native.js';
import { idbDelete, idbGet, idbSet } from '../platform/idb.js';
import { directAddress, request } from '../platform/net.js';
import { pickSources } from '../tools/kit.js';
import { icon } from '../icons.js';
import { escapeHtml } from './dom.js';
import { PAINTERS } from './library.js';
import { timecode } from './timeline.js';

const SHELVES = [['month', 'calendar'], ['all', 'packBox'], ['liked', 'heart'], ['mine', 'user']];
const INDEX = 'packs:index';
const filesKey = (id) => `packs:files:${id}`;
const json = (value) => escapeHtml(JSON.stringify(value));
/** Items that are drawn blocks (the rest are single things: a background, a sound, a look …). */
const DRAWN = new Set(['title', 'intro', 'lower', 'card', 'outro', 'badge']);
const fileSafe = (name) => String(name).replace(/[\\/:*?"<>|]/g, '_').trim() || 'pack';
const isAbort = (error) => error?.name === 'AbortError';

export function createPacks(app, extra) {
  const { t } = app;
  const L = () => app.language();
  const kept = () => app.settings().packs;
  const keep = (fields) => app.updateSettings({ packs: { ...kept(), ...fields } }, { quiet: true });
  const form = (params) => app.popups.open('form', params);
  const state = { shelf: 'month', month: 0, query: '', open: null, scroll: 0 };
  const months = monthsUntil(new Date());
  /** Packs from files: { id, name, author, license, about, recipe, items }; null until they were read. */
  let files = null;
  let loading = null;
  /** Media already brought into a project from a pack: "pack/file" → media id. */
  const brought = new Map();

  // ───────────────────────── the packs there are

  const ofFile = (record) => ({ ...(record.recipe ? packOfMade(record.recipe) : { items: record.items, colours: null, theme: null }), id: record.id, ko: record.name, en: record.name, pko: record.author, pen: record.author, record });
  const known = new Map();
  const remember = (list) => { for (const p of list) known.set(p.id, p); return list; };
  function find(id) {
    if (id.startsWith('my-')) { const made = kept().made.find((m) => m.id === id); return made ? packOfMade(made) : null; }
    if (id.startsWith('file-')) { const record = files?.find((f) => f.id === id); return record ? ofFile(record) : null; }
    if (!known.has(id)) known.set(id, packById(id));
    return known.get(id);
  }
  const monthly = new Map();
  const ofMonth = (i) => { if (!monthly.has(i)) monthly.set(i, remember(packsOfMonth(...months[i]))); return monthly.get(i); };
  let always = null;
  const everyday = () => { always ??= remember(everydayPacks()); return always; };
  const mine = () => [...kept().made.map((m) => packOfMade(m)), ...(files ?? []).map(ofFile)].filter(Boolean);

  /** The packs from files are in the browser's storage: they arrive a moment after the first look. */
  function load() {
    loading ??= idbGet(INDEX).catch(() => null).then((list) => { files = Array.isArray(list) ? list : []; if (files.length) extra.render(); });
    return loading;
  }

  function shelf() {
    const query = state.query.trim().toLowerCase();
    if (query) {
      const hit = (p) => [p.ko, p.en, p.pko, p.pen, ...(p.theme?.words ?? []).flat()].some((x) => String(x ?? '').toLowerCase().includes(query));
      const seen = new Set();
      return [...mine(), ...months.slice(0, 12).flatMap((_, i) => ofMonth(i)), ...everyday()].filter((p) => !seen.has(p.id) && seen.add(p.id) && hit(p)).slice(0, 60);
    }
    if (state.shelf === 'month') return ofMonth(state.month);
    if (state.shelf === 'all') return everyday();
    if (state.shelf === 'liked') return kept().favourites.map(find).filter(Boolean);
    return mine();
  }

  // ───────────────────────── the rail's content

  const liked = (id) => kept().favourites.includes(id);
  const heart = (pack) => {
    const on = liked(pack.id);
    const tip = escapeHtml(t(on ? 'pack.unlike' : 'pack.like'));
    return `<button class="pack-heart ${on ? 'on' : ''}" data-pack="like" data-id="${pack.id}" aria-pressed="${on}" title="${tip}" aria-label="${tip}">${icon(on ? 'heartOn' : 'heart')}</button>`;
  };
  const button = (act, glyph, label, tip = label, attrs = '') => `<button class="button lib-action" data-pack="${act}" title="${escapeHtml(tip)}" ${attrs}>${icon(glyph)}<span>${escapeHtml(label)}</span></button>`;

  function cover(pack) {
    const name = nameOf(pack, L());
    const sub = [L() === 'en' ? pack.pen : pack.pko, t('pack.count', { count: pack.items.length })].filter(Boolean).join(' · ');
    return `<div class="lib-tile pack-tile" title="${escapeHtml(`${name}\n${sub}`)}">
      <button class="lib-pic" data-pack="open" data-id="${pack.id}" aria-label="${escapeHtml(name)}"><canvas class="lib-canvas" width="224" height="126" data-preview="packcover:${pack.id}" data-lazy></canvas></button>
      <span class="lib-name">${escapeHtml(name)}</span><small class="lib-sub">${escapeHtml(sub)}</small>${heart(pack)}</div>`;
  }
  const empty = (glyph, text) => `<div class="lib-empty">${icon(glyph)}<span>${escapeHtml(text)}</span></div>`;

  function homeHtml() {
    const searching = state.query.trim() !== '';
    const search = `<div class="stock-search"><input type="search" data-pack-query value="${escapeHtml(state.query)}" placeholder="${escapeHtml(t('pack.search'))}" aria-label="${escapeHtml(t('pack.search'))}" /></div>`;
    const shelves = `<div class="lib-filter"><span class="segmented small" role="radiogroup">${SHELVES.map(([id, glyph]) => `<button class="segment ${state.shelf === id ? 'active' : ''}" role="radio" aria-checked="${state.shelf === id}" data-pack="shelf" data-value="${id}" title="${escapeHtml(t(`pack.shelf.${id}Tip`))}">${icon(glyph)}<span>${escapeHtml(t(`pack.shelf.${id}`))}</span></button>`).join('')}</span></div>`;
    const list = shelf();
    const grid = list.length ? `<div class="lib-grid pack-grid">${list.map(cover).join('')}</div>` : '';
    if (searching) return search + (grid || empty('search', t('pack.noMatch', { query: state.query.trim() })));
    return search + shelves + { month: monthHtml, all: allHtml, liked: (g) => g || empty('heart', t('pack.noLiked')), mine: mineHtml }[state.shelf](grid);
  }

  function monthHtml(grid) {
    const name = ([year, month]) => t('pack.monthName', { year, month, name: new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(year, month - 1, 1)) });
    const options = months.map((m, i) => `<option value="${i}" ${i === state.month ? 'selected' : ''}>${escapeHtml(`${name(m)}${i ? '' : ` — ${t('pack.new')}`}`)}</option>`).join('');
    return `<p class="muted small">${escapeHtml(t('pack.monthBlurb'))}</p><div class="lib-filter text-filter"><select data-pack-month data-icon="calendar" aria-label="${escapeHtml(t('pack.month'))}">${options}</select></div>${grid}`;
  }
  const allHtml = (grid) => `<p class="muted small">${escapeHtml(t('pack.allBlurb', { count: PACK_THEMES.length }))}</p>${grid}`;

  function mineHtml(grid) {
    const { sources } = kept();
    const row = (s, i) => `<div class="block-row"><button class="block-add" data-pack="source" data-value="${i}" title="${escapeHtml(`${t('pack.sourceLook')}\n${s.url}`)}">${icon('globe')}<span>${escapeHtml(s.name)}</span></button><button class="icon-button" data-pack="source-remove" data-value="${i}" title="${escapeHtml(t('pack.sourceRemove'))}" aria-label="${escapeHtml(t('pack.sourceRemove'))}">${icon('trash')}</button></div>`;
    return `<div class="lib-actions">${button('make', 'packMake', t('pack.make'), t('pack.makeTip'), 'data-primary')}${button('ai', 'sparkles', t('pack.ai'), t('pack.aiTip'))}${button('collect', 'saveBlock', t('pack.collect'), t('pack.collectTip'))}${button('file', 'folderOpen', t('pack.file'), t('pack.fileTip'))}${button('address', 'fromLink', t('pack.address'), t('pack.addressTip'))}</div>
      ${sources.length ? `<div class="block-list">${sources.map(row).join('')}</div>` : ''}${grid || empty('packBox', t('pack.noMine'))}`;
  }

  function itemHtml(pack, item) {
    const payload = json({ kind: 'pack', pack: pack.id, item: item.id });
    const label = nameOf(item, L());
    if (item.kind === 'music' || item.kind === 'sound') {
      const key = `${item.kind}:${item.music ?? item.sound}`;
      const on = app.state.listening === key;
      const sub = item.kind === 'music' ? `${item.bpm} BPM · ${timecode(item.seconds, { short: true })}` : `${item.seconds.toFixed(1)} s`;
      return `<div class="lib-row audio-row" draggable="true" data-drag="${payload}" title="${escapeHtml(label)}">
        <button class="icon-button" data-lib-listen="${escapeHtml(key)}" title="${escapeHtml(t(on ? 'library.stopListen' : 'library.listen'))}" aria-label="${escapeHtml(t('library.listen'))}">${icon(on ? 'stop' : 'play')}</button>
        <span><b>${escapeHtml(label)}</b><small>${escapeHtml(sub)}</small></span>
        <button class="icon-button" data-lib-add="${payload}" title="${escapeHtml(t('library.addAudio'))}" aria-label="${escapeHtml(t('library.addAudio'))}">${icon('plus')}</button></div>`;
    }
    const glyph = { transition: item.icon, lut: 'lutFile', media: { video: 'exportVideo', audio: 'music', image: 'exportFrame' }[item.mediaKind] }[item.kind];
    const pic = glyph ? icon(glyph) : `<canvas class="lib-canvas" width="192" height="108" data-preview="pack:${pack.id}/${item.id}" data-lazy></canvas>`;
    const more = { look: 'pack.lookTip', lut: 'pack.lookTip', transition: 'library.transitionTip' }[item.kind];
    const tip = escapeHtml(more ? `${label} — ${t(more)}` : label);
    return `<div class="lib-tile" draggable="true" data-drag="${payload}" title="${tip}"><button class="lib-pic" data-lib-add="${payload}" aria-label="${escapeHtml(label)}">${pic}</button><span class="lib-name">${escapeHtml(label)}</span><button class="lib-plus" data-lib-add="${payload}" title="${tip}" aria-label="${escapeHtml(label)}">${icon('plus')}</button></div>`;
  }

  function packHtml(pack) {
    const { record } = pack;
    const editable = pack.made && !record;
    const sections = ITEM_KINDS.map(([kind, glyph]) => {
      const items = pack.items.filter((i) => i.kind === kind);
      if (!items.length) return '';
      const rows = kind === 'music' || kind === 'sound';
      return `<section class="lib-section"><h3>${icon(glyph)}<span>${escapeHtml(t(`pack.kind.${kind}`))}</span><span class="grow"></span><span class="lib-count">${items.length}</span></h3><div class="${rows ? 'lib-list' : 'lib-grid'}">${items.map((i) => itemHtml(pack, i)).join('')}</div></section>`;
    }).join('');
    const facts = [record?.author && `${t('pack.by')}: ${record.author}`, record?.license && `${t('stock.license')}: ${record.license}`, record?.about].filter(Boolean);
    const swatches = pack.colours ? `<div class="pack-colours">${Object.values(pack.colours).map((c) => `<span style="background:${c}" title="${c}"></span>`).join('')}</div>` : '';
    const actions = [
      pack.colours && button('restyle', 'palette', t(editable ? 'pack.edit' : 'pack.restyle'), t(editable ? 'pack.editTip' : 'pack.restyleTip')),
      editable && button('again', 'dice', t('pack.again'), t('pack.againTip')),
      pack.colours && button('brand', 'brandColors', t('pack.brand'), t('pack.brandTip')),
      button('export', 'share', t('pack.export'), t('pack.exportTip')),
      (pack.made || record) && button('remove', 'trash', t('pack.remove')),
    ].filter(Boolean).join('');
    return `<div class="pack-head"><button class="icon-button" data-pack="back" title="${escapeHtml(t('pack.back'))}" aria-label="${escapeHtml(t('pack.back'))}">${icon('chevronLeft')}</button><b>${escapeHtml(nameOf(pack, L()))}</b>${heart(pack)}</div>
      <div class="lib-pic pack-cover"><canvas class="lib-canvas" width="480" height="270" data-preview="packcover:${pack.id}"></canvas></div>${swatches}
      ${facts.length ? `<p class="muted small">${facts.map(escapeHtml).join('<br>')}</p>` : ''}
      <div class="lib-actions">${actions}</div>${sections}`;
  }

  function html() {
    load();
    const pack = state.open && find(state.open);
    return pack ? packHtml(pack) : homeHtml();
  }

  // ───────────────────────── pictures

  const compositor = new Compositor();
  const sheet = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

  /** A block on a canvas, at a moment when its entrances are over. */
  function paintBlock(ctx, w, h, block, backdrop = null) {
    const project = { ...createProject({ aspect: '16:9' }), background: '#20242c', tracks: [], clips: [], media: [] };
    const layers = block.clips.map((clip, i) => ({ clip, i })).sort((a, b) => (b.clip.layer ?? 0) - (a.clip.layer ?? 0) || b.i - a.i).map(({ clip }) => clip);
    if (backdrop) layers.push(makeClip('background', { start: 0, duration: 60, generator: backdrop }));
    layers.forEach((clip, i) => {
      project.tracks.push({ id: `t${i}`, kind: 'visual', name: '', muted: false, hidden: false, locked: false, volume: 1 });
      project.clips.push({ ...clip, id: `c${i}`, trackId: `t${i}` });
    });
    const at = Math.min(block.duration * 0.6, 3);
    // Small things (a badge, a name bar) are looked at closely: the picture shows the part they are in.
    let part = { x: 0, y: 0, k: 1 };
    if (!layers.some((c) => c.type === 'background')) {
      const boxes = project.clips.filter((c) => c.start <= at && clipEnd(c) > at).map((c) => clipBox(ctx, project, c, at));
      const edge = (f, side) => f(...boxes.map(side));
      const [l, r] = [edge(Math.min, (b) => b.cx - b.w / 2) / 1920, edge(Math.max, (b) => b.cx + b.w / 2) / 1920];
      const [top, bottom] = [edge(Math.min, (b) => b.cy - b.h / 2) / 1080, edge(Math.max, (b) => b.cy + b.h / 2) / 1080];
      const k = Math.min(1, Math.max(0.2, r - l, bottom - top) * 1.15);
      const from = (a, b) => Math.min(1 - k, Math.max(0, (a + b) / 2 - k / 2));
      if (Number.isFinite(k)) part = { x: from(l, r), y: from(top, bottom), k };
    }
    const W = Math.min(1920, Math.round(w / part.k));
    const frame = sheet(W, Math.round((W * 9) / 16));
    compositor.draw(frame.getContext('2d'), project, at, { sources: new Map(), scale: W / project.width });
    const high = Math.round((w * 9) / 16);
    ctx.drawImage(frame, part.x * W, part.y * frame.height, part.k * W, part.k * frame.height, 0, Math.round((h - high) / 2), w, high);
  }

  PAINTERS.set('packcover', (ctx, w, h, id, language) => {
    const pack = find(id);
    if (!pack) return;
    const first = (...kinds) => pack.items.find((i) => kinds.includes(i.kind));
    const item = first('intro') ?? first('title', 'block', 'background');
    if (item?.kind === 'block') paintBlock(ctx, w, h, item.block);
    else if (item?.kind === 'background') drawGenerator(ctx, item.generator, w, h, 1.2);
    else if (item) paintBlock(ctx, w, h, packBlock(pack, item, { language }), first('background')?.generator);
    else {
      ctx.fillStyle = '#334155';
      ctx.fillRect(0, 0, w, h);
      Object.assign(ctx, { fillStyle: '#ffffff', textAlign: 'center', textBaseline: 'middle', font: `700 ${Math.round(h / 6)}px sans-serif` });
      ctx.fillText(nameOf(pack, language), w / 2, h / 2, w * 0.9);
    }
  });
  PAINTERS.set('pack', (ctx, w, h, id, language) => {
    const [packId, itemId] = id.split('/');
    const pack = find(packId);
    const item = pack?.items.find((i) => i.id === itemId);
    if (!item) return;
    if (DRAWN.has(item.kind)) paintBlock(ctx, w, h, packBlock(pack, item, { language }));
    else if (item.kind === 'block') paintBlock(ctx, w, h, item.block);
    else if (item.kind === 'look') {
      const scene = sheet(w, h);
      drawGenerator(scene.getContext('2d'), backgroundById('nature-mountains-morning')?.generator ?? backgroundById('gradient0').generator, w, h, 1);
      ctx.filter = cssFilterOf(makeClip('background', { filter: item.filter, filterAmount: item.amount }));
      ctx.drawImage(scene, 0, 0);
      ctx.filter = 'none';
    } else {
      if (item.kind === 'overlay') { ctx.fillStyle = '#3b4252'; ctx.fillRect(0, 0, w, h); }
      drawGenerator(ctx, item.generator, w, h, 1.2);
    }
  });

  // ───────────────────────── using an item

  /** The clips a look goes on: the one under the pointer, the selected ones, or what lies under the playhead. */
  function targets({ at, trackId }) {
    const p = app.project();
    const hit = at != null && trackId ? p.clips.find((c) => c.trackId === trackId && at >= c.start && at < clipEnd(c)) : null;
    if (hit) return isVisual(hit) ? [hit.id] : [];
    const chosen = p.clips.filter((c) => app.selection.has(c.id) && isVisual(c));
    const under = p.clips.filter((c) => ['video', 'image', 'background'].includes(c.type) && c.start <= app.time() && clipEnd(c) > app.time());
    return (chosen.length ? chosen : under).map((c) => c.id);
  }

  /** Brings a file of a pack into the open project (once): its media id. */
  async function bring(pack, file, name) {
    const key = `${pack.id}/${file}`;
    if (app.project().media.some((m) => m.id === brought.get(key))) return brought.get(key);
    const bytes = (await idbGet(filesKey(pack.id)))?.get(file);
    if (!bytes) throw new Error(t('pack.fileGone', { name }));
    const { author, license, name: source } = pack.record;
    const [media] = await extra.importBlob(new Blob([bytes]), name, { recorded: false, credit: author || license ? { title: name, creator: author, license, source } : null });
    brought.set(key, media.id);
    return media.id;
  }

  function putLook(item, ids) {
    app.apply('op.style', (p) => {
      let lut = null;
      if (item.lut) {
        lut = p.luts.find((l) => l.data === item.lut.data);
        if (!lut) { lut = { ...item.lut, id: newId('l') }; p.luts.push(lut); }
      }
      for (const c of p.clips.filter((x) => ids.includes(x.id))) if (lut) c.lut = lut.id; else Object.assign(c, { filter: item.filter, filterAmount: item.amount });
    });
    app.notify('success', t('pack.lookDone', { name: nameOf(item, L()), count: ids.length }));
  }

  async function putSaved(pack, item, at) {
    const ids = new Map();
    for (const m of item.block.media) if (!m.generated) ids.set(m.id, await bring(pack, m.file, m.name));
    app.apply('op.paste', (p) => {
      for (const { file, ...m } of item.block.media) {
        if (!m.generated) continue;
        let media = p.media.find((x) => x.generated === m.generated);
        if (!media) { media = { ...m, id: newId('m') }; p.media.push(media); }
        ids.set(m.id, media.id);
      }
      const made = pasteClips(p, item.block.clips.map((c) => ({ ...c, mediaId: c.mediaId ? ids.get(c.mediaId) : null })), at ?? app.time());
      app.selection.clear();
      for (const c of made) app.selection.add(c.id);
    });
  }

  /** An item added (dropPayload's 'pack' kind). */
  async function use(packId, itemId, place = {}) {
    if (packId.startsWith('file-')) await load();
    const pack = find(packId);
    const item = pack?.items.find((i) => i.id === itemId);
    if (!item) return undefined;
    if (!app.project()) app.newProject({ silent: true });
    const { at = null, trackId = null } = place;
    const { width, height } = app.project();
    if (DRAWN.has(item.kind)) return extra.addBlock(packBlock(pack, item, { language: L(), width, height }), at);
    switch (item.kind) {
      case 'background': case 'overlay': return app.dropPayload({ kind: item.kind, generator: item.generator, ko: item.ko, en: item.en }, place);
      case 'music': case 'sound': return app.dropPayload({ kind: item.kind, id: item.music ?? item.sound }, place);
      case 'transition': return app.dropPayload({ kind: 'transition', id: item.transition }, place);
      case 'look': case 'lut': {
        const ids = targets({ at, trackId });
        return ids.length ? putLook(item, ids) : app.notify('info', t('pack.selectForLook'));
      }
      case 'block': return putSaved(pack, item, at);
      default: return app.dropPayload({ kind: 'media', id: await bring(pack, item.file, item.ko) }, place);
    }
  }

  // ───────────────────────── packs of the user's own

  function opened(id) {
    Object.assign(state, { open: id, query: '', shelf: 'mine', scroll: 0 });
    app.railOpen('packs');
    const scroll = document.querySelector('#left-panel .lib-scroll');
    if (scroll) scroll.scrollTop = 0;
  }

  function saveMade(raw) {
    const made = normalizeMade(raw);
    if (!made) { app.notify('error', t('pack.badRecipe')); return null; }
    const list = kept().made;
    keep({ made: list.some((m) => m.id === made.id) ? list.map((m) => (m.id === made.id ? made : m)) : [made, ...list].slice(0, 200) });
    opened(made.id);
    app.notify('success', t('pack.made', { name: made.name }));
    return made;
  }

  /** What another pack is made from: its theme, colours and words as a recipe without a name of its own. */
  const recipeOf = (pack) => pack.made ?? { name: nameOf(pack, L()), base: pack.theme.id, colors: Object.values(pack.colours), font: pack.theme.font, words: pack.theme.words.map((w) => (L() === 'en' ? w[1] : w[0])), seed: Number(pack.seed) || 1, emoji: pack.theme.emoji };

  /** The form of a made pack; `from`: the pack it starts from. */
  async function make(from = null) {
    const base = recipeOf(from ?? makePack(PACK_THEMES[0], 1));
    const editing = Boolean(from?.made && !from.record);
    const answer = await form({
      title: t(editing ? 'pack.edit' : 'pack.make'), icon: 'packMake', ok: t(editing ? 'pack.save' : 'pack.makeGo'), okIcon: 'check', note: t('pack.makeNote'),
      fields: [
        { key: 'name', type: 'text', label: t('pack.name'), icon: 'edit', value: editing ? base.name : from ? t('pack.copyOf', { name: base.name }) : '', placeholder: t('pack.namePlaceholder'), required: true },
        { key: 'base', type: 'select', label: t('pack.theme'), icon: 'packBox', value: base.base, options: PACK_THEMES.map((x) => [x.id, nameOf(x, L()), x.icon]) },
        ...['dark', 'a', 'b', 'light'].map((k, i) => ({ key: `c${i}`, type: 'color', label: t(`pack.colour.${k}`), icon: 'palette', value: base.colors[i] })),
        { key: 'font', type: 'select', label: t('pack.font'), icon: 'font', value: base.font, options: PACK_FONTS.map((f) => [f, t(`pack.font.${f}`)]) },
        ...[0, 1, 2].map((i) => ({ key: `w${i}`, type: 'text', label: t(`pack.words${i}`), icon: 'textTitle', value: from ? base.words[i] : '', placeholder: t('pack.wordsPlaceholder') })),
      ],
    });
    if (!answer) return;
    saveMade({
      id: editing ? base.id : newPackId('my'), name: answer.name, base: answer.base, colors: [0, 1, 2, 3].map((i) => answer[`c${i}`]), font: answer.font, words: [0, 1, 2].map((i) => answer[`w${i}`]),
      seed: base.seed, emoji: from && answer.base === base.base ? base.emoji : [],
    });
  }

  /** A pack the connected AI thinks up for a topic: its theme, colours, words and pictures, checked here. */
  async function byAi() {
    const asked = await form({ title: t('pack.ai'), icon: 'sparkles', ok: t('pack.aiGo'), okIcon: 'sparkles', note: t('pack.aiNote'), fields: [{ key: 'topic', type: 'area', rows: 3, label: t('pack.aiTopic'), placeholder: t('pack.aiPlaceholder'), required: true }] });
    if (!asked) return;
    const language = L() === 'en' ? 'English' : 'Korean';
    const any = (list) => list.map((x) => `"${x}"`).join(', ');
    const idea = await app.ai.answer({
      system: 'You design small packs of video graphics (titles, backgrounds, stickers). Answer with one JSON object only.',
      prompt: `Topic: ${asked.topic.slice(0, 500)}\n\nAnswer with this JSON object:\n{"name": "a pack name in ${language}, at most 5 words", "base": "the closest of these themes: ${any(PACK_THEMES.map((x) => x.id)).replaceAll('"', '')}", "colors": ["#rrggbb dark ground", "#rrggbb main colour", "#rrggbb second colour", "#rrggbb very light colour"], "font": "one of ${PACK_FONTS.join(', ')}", "words": ["a title", "a short second line", "a goodbye"], "emoji": ["6 to 8 single emoji"]}\nWrite the words in ${language}.`,
      maxTokens: 700,
    }, { title: t('pack.ai'), icon: 'sparkles', read: readIdea });
    if (idea === null) return;
    const made = ideaToMade(idea, asked.topic);
    if (made) saveMade(made); else app.notify('error', t('ai.emptyAnswer'));
  }

  /** Saved blocks, own backgrounds, the open project's media and colour tables become one pack. */
  async function collect() {
    const { blocks, customBackgrounds } = app.settings();
    const p = app.project();
    const parts = [['blocks', blocks, 'saveBlock'], ['backgrounds', customBackgrounds, 'bgCustom'], ['media', (p?.media ?? []).filter((m) => !m.generated), 'railMedia'], ['luts', p?.luts ?? [], 'lutFile']].filter(([, list]) => list.length);
    if (!parts.length) { app.notify('info', t('pack.collectNone')); return; }
    const answer = await form({
      title: t('pack.collect'), icon: 'saveBlock', ok: t('pack.makeGo'), okIcon: 'packMake', note: t('pack.collectNote'),
      fields: [
        { key: 'name', type: 'text', label: t('pack.name'), icon: 'edit', value: '', placeholder: t('pack.namePlaceholder'), required: true },
        { key: 'author', type: 'text', label: t('pack.by'), icon: 'user', value: '' },
        { key: 'license', type: 'text', label: t('stock.license'), icon: 'info', value: '', placeholder: 'CC BY 4.0' },
        ...parts.map(([key, list, glyph]) => ({ key, type: 'toggle', label: t(`pack.part.${key}`, { count: list.length }), icon: glyph, value: true })),
      ],
    });
    if (!answer) return;
    const chosen = parts.filter(([key]) => answer[key]);
    if (!chosen.length) { app.notify('info', t('pack.collectNone')); return; }
    const made = await app.ai.withProgress({ title: t('pack.collect'), icon: 'packMake' }, ({ signal, post }) => gather(chosen, { signal, post }))
      .catch((error) => { if (isAbort(error)) app.notify('info', t('engine.stopped')); else app.showError('pack.failed', error); return null; });
    if (!made) return;
    if (!made.items.length) { app.notify('info', t('pack.collectNone')); return; }
    await install({ pack: { id: newPackId('file'), name: answer.name.trim(), author: answer.author.trim(), license: answer.license.trim(), about: '', recipe: null, items: made.items }, files: made.files });
  }

  /** The items of a collected pack and the bytes of their files. */
  async function gather(parts, { signal, post }) {
    const saved = new Map();
    /** Keeps a media item's bytes under its name in the pack; '' when the file is gone. */
    const fileOf = async (m) => {
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      const name = `files/${m.id}-${fileSafe(m.name)}`;
      if (saved.has(name)) return name;
      post({ text: m.name, done: 0, total: 0 });
      const url = await app.library.url(m).catch(() => null);
      if (!url) return '';
      saved.set(name, new Uint8Array(await (await fetch(url)).arrayBuffer()));
      return name;
    };
    const raw = [];
    for (const [key, list] of parts) {
      for (const x of list) {
        if (key === 'blocks') {
          const media = [];
          for (const m of x.media) media.push({ ...m, file: m.generated ? '' : await fileOf(m) });
          raw.push({ kind: 'block', name: x.name, block: { aspect: x.aspect, clips: x.clips, media } });
        } else if (key === 'backgrounds') {
          const { name, type, colors, angle, scale, speed, pattern, motion } = x;
          raw.push({ kind: 'background', name: name || t('bgCustom.untitled'), background: { type, colors, angle, scale, speed, pattern, motion } });
        } else if (key === 'media') raw.push({ kind: 'media', name: x.name, mediaKind: x.kind, file: await fileOf(x), seconds: x.duration });
        else raw.push({ kind: 'lut', name: x.name, lut: x });
      }
    }
    return { items: raw.map((i) => normalizeItem(i, (n) => saved.has(n))).filter(Boolean), files: saved };
  }

  /** Keeps a pack that was read or collected, and opens it. */
  async function install({ pack, files: data }) {
    await load();
    if (data.size) await idbSet(filesKey(pack.id), data);
    files = [pack, ...files];
    await idbSet(INDEX, files);
    opened(pack.id);
    app.notify('success', t('pack.added', { name: pack.name }));
  }

  async function openBytes(bytes, name) {
    try { await install(await readPackFile(bytes)); } catch (error) { app.showError('pack.failed', error?.code?.startsWith('pack.') ? new Error(t(error.code)) : error, name); }
  }
  /** Pack files given by name or path (a dialog, or dropped on the window). */
  async function openSources(sources) {
    for (const s of sources) {
      if (s.path) await native.allowMedia([s.path]);
      await openBytes(s.file ? await s.file.arrayBuffer() : await (await fetch(native.mediaUrl(s.path))).arrayBuffer(), s.name);
    }
  }

  /** A pack file, or a list of packs (which is remembered), at a web address. */
  async function fromAddress(given = '') {
    const answer = given ? { url: given } : await form({ title: t('pack.address'), icon: 'fromLink', ok: t('net.get'), okIcon: 'download', note: t('pack.addressNote'), fields: [{ key: 'url', type: 'text', label: t('net.address'), icon: 'link', placeholder: 'https://', required: true }] });
    if (!answer) return;
    const url = directAddress(answer.url);
    if (!url) { app.notify('error', t('net.notAddress')); return; }
    const get = (address) => app.ai.withProgress({ title: t('net.fetching'), icon: 'fromLink', text: new URL(address).host }, async ({ signal }) => {
      const r = await request({ url: address }, { signal, timeout: 300 });
      if (!r.ok) throw new Error(t('net.status', { status: r.status }));
      return r;
    });
    try {
      const got = await get(url);
      const list = readPackList(got.json(), url);
      if (!list) { await openBytes(got.bytes, url); return; }
      if (!kept().sources.some((s) => s.url === url)) keep({ sources: [{ url, name: list.name }, ...kept().sources] });
      Object.assign(state, { shelf: 'mine', open: null });
      extra.render();
      if (!list.packs.length) { app.notify('info', t('pack.empty')); return; }
      const choice = await form({ title: list.name, icon: 'globe', ok: t('net.get'), okIcon: 'download', fields: [{ key: 'url', type: 'list', label: list.name, value: list.packs[0].url, options: list.packs.map((p) => [p.url, p.name, [p.author, p.about].filter(Boolean).join(' · ')]) }] });
      if (choice) await openBytes((await get(choice.url)).bytes, choice.url);
    } catch (error) { if (isAbort(error)) app.notify('info', t('engine.stopped')); else app.showError('pack.failed', error, url); }
  }

  async function exportPack(pack) {
    const { record } = pack;
    const name = nameOf(pack, L());
    const recipe = record ? record.recipe : { ...recipeOf(pack), id: 'my-shared' };
    const data = record && !recipe ? await idbGet(filesKey(record.id)) : null;
    const bytes = writePackFile({ name, author: record?.author, license: record?.license, about: record?.about, recipe, items: pack.items }, data ?? new Map());
    const where = await extra.saveBytes(bytes, `${fileSafe(name)}.${PACK_EXT}`, PACK_EXT, 'application/zip');
    if (where) app.notify('success', t('notice.saved', { name: where.replace(/^.*[\\/]/, '') }));
  }

  async function remove(pack) {
    const answer = await app.ask({ icon: 'trash', title: t('pack.remove'), message: t('pack.removeAsk', { name: nameOf(pack, L()) }), buttons: [{ id: 'cancel', label: t('confirm.cancel') }, { id: 'go', label: t('pack.removeGo'), icon: 'trash', danger: true, primary: true }] });
    if (answer !== 'go') return;
    if (pack.record) {
      files = files.filter((f) => f.id !== pack.id);
      await idbSet(INDEX, files);
      await idbDelete(filesKey(pack.id));
    }
    keep({ made: kept().made.filter((m) => m.id !== pack.id), favourites: kept().favourites.filter((id) => id !== pack.id) });
    state.open = null;
    extra.render();
  }

  // ───────────────────────── clicks

  function bind(root) {
    const scroller = () => root.querySelector('.lib-scroll');
    const go = (fields, top = 0) => { Object.assign(state, fields); app.railOpen('packs'); const s = scroller(); if (s) s.scrollTop = top; };
    const acts = {
      shelf: (el) => go({ shelf: el.dataset.value }),
      open: (el) => go({ scroll: scroller()?.scrollTop ?? 0, open: el.dataset.id }),
      back: () => go({ open: null }, state.scroll),
      like: ({ dataset: { id } }) => { keep({ favourites: liked(id) ? kept().favourites.filter((x) => x !== id) : [id, ...kept().favourites] }); extra.render(); },
      make: () => make(),
      ai: byAi,
      collect,
      file: async () => openSources(await pickSources(app, [], { extensions: [PACK_EXT] }) ?? []),
      address: () => fromAddress(),
      source: (el) => fromAddress(kept().sources[Number(el.dataset.value)]?.url),
      'source-remove': (el) => { keep({ sources: kept().sources.filter((_, i) => i !== Number(el.dataset.value)) }); extra.render(); },
      restyle: () => make(find(state.open)),
      again: () => { const { made } = find(state.open); saveMade({ ...made, seed: (made.seed + 1 + Math.floor(Math.random() * 99990)) % 1000000 }); },
      brand: () => { app.updateSettings({ brand: { ...app.settings().brand, colors: [...new Set(Object.values(find(state.open).colours))] } }, { quiet: true }); app.notify('success', t('pack.brandDone')); },
      export: () => exportPack(find(state.open)),
      remove: () => remove(find(state.open)),
    };
    root.addEventListener('click', (event) => {
      const el = event.target.closest?.('[data-pack]');
      if (!el || el.disabled) return;
      event.preventDefault();
      event.stopPropagation();
      Promise.resolve().then(() => acts[el.dataset.pack]?.(el)).catch((error) => app.showError('pack.failed', error));
    }, true);
    root.addEventListener('input', (event) => { if (event.target.matches?.('[data-pack-query]')) { state.query = event.target.value; extra.render(); } });
    root.addEventListener('change', (event) => { if (event.target.matches?.('[data-pack-month]')) go({ month: Number(event.target.value) || 0 }); });
  }

  return { html, bind, use, find, shelf, state, saveMade, exportPack, openSources, load };
}
