// Journals and snapshots in the file system browser (forensics.js): the "Journal" view (NTFS $LogFile and $UsnJrnl,
// the ext3/4 jbd2 journal with older inode versions, the HFS+ journal; FAT and exFAT have none) paged by the core
// (fsJournal: big journals come a page at a time, behind the progress popup of long calls), and the "Snapshots" view
// (NTFS volume shadow copies, fsSnapshots / fsSnapshotOpen) whose items open as a read-only browse of that copy.
// Read-only: nothing here writes to the volume.
import { icon } from '../icons.js';
import { t } from '../i18n.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const size = (n) => (n == null ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** Rows per page of the journal list (the core pages it). */
export const JOURNAL_PAGE = 12;

/** The arguments that make the core read the view the browser shows: a shadow copy or an older ext journal state. */
export const viewArgs = (g) => (g.snap != null ? { snapshot: g.snap } : g.jseq != null ? { journalSeq: g.jseq } : {});

/** Back to the files of the current volume, journal and snapshot state dropped (a new partition). */
export function resetJournal(g) {
  Object.assign(g, { view: 'files', snap: null, snapInfo: null, jseq: null, jr: null, jkind: null, jstart: 0, jfilter: '', jopen: null, snaps: null, inode: '', inodes: null });
}

const goto = (at, len) => (at == null ? '' : `<button class="icon-button" data-tw-goto="${at}" data-len="${len}" title="${esc(t('carve.goto'))}">${icon('locate')}</button>`);

/** The Files / Journal / Snapshots switch, with the read-only view the files come from. */
export function viewTabs(c, g) {
  const tab = (id, glyph, label) => `<button class="${(g.view ?? 'files') === id ? 'active' : ''}" data-fs-view="${id}" title="${esc(label)}">${icon(glyph)}<span>${esc(label)}</span></button>`;
  const badge = g.snap != null ? `<span class="chip warn" data-fsj-badge="snapshot">${icon('layers')}${esc(t('fsj.viewSnapshot', { n: g.snap + 1, date: g.snapInfo?.created ?? '' }))}</span>`
    : g.jseq != null ? `<span class="chip warn" data-fsj-badge="journal">${icon('clock')}${esc(t('fsj.viewJournal', { seq: g.jseq }))}</span>` : '';
  return `<div class="tw-line fsj-tabs"><span class="seg-toggle">${tab('files', 'folder', t('fsj.files'))}${tab('journal', 'list', t('fsj.journal'))}${tab('snapshots', 'layers', t('fsj.snapshots'))}</span>${badge}${badge ? c.btn('fsj-current', t('fsj.current'), 'undo', 'small') : ''}</div>`;
}

const what = (w) => t(`fsj.what.${w}`);
const ROW = {
  logfile: (x) => `<b>${x.lsn}</b><span class="chip">${esc(x.redo)}</span><span class="muted">${esc(x.undo)}</span><span class="tw-text">${x.record != null ? esc(t('fsj.record', { n: x.record })) : ''}${x.attr ? ` ${esc(x.attr)}` : ''}</span><span class="muted">${esc(t('fsj.txn', { n: x.txn }))}</span>${goto(x.at, x.length)}`,
  usn: (x) => `<b>${x.usn}</b><span class="tw-text">${esc(x.name)}</span><span class="chip">${esc(x.reason.join(' | '))}</span><span class="muted">${esc(x.time)}</span><code>${esc(x.file)}</code>${goto(x.at, 60)}`,
  jbd2: (x) => `<b>${x.seq}</b><span class="chip ${x.state === 'incomplete' ? 'warn' : ''}">${esc(t(`fsj.state.${x.state}`))}</span><span class="muted">${esc(x.commit)}</span><span class="tw-text">${esc(t('fsj.blocks', { n: x.blocks }))}${x.revoked ? ` · ${esc(t('fsj.revoked', { n: x.revoked }))}` : ''}${x.inodes.length ? ` · ${esc(t('fsj.inodes', { list: x.inodes.map(([a, b]) => `${a}–${b}`).join(', ') }))}` : ''}</span><button class="icon-button" data-fsj-browse="${x.seq}" title="${esc(t('fsj.browseAt'))}">${icon('eye')}</button>`,
  hfs: (x) => `<b>${x.index}</b><span class="muted">${x.seq != null ? esc(t('fsj.seq', { n: x.seq })) : ''}</span><span class="tw-text">${esc(t('fsj.blocks', { n: x.blocks }))} · ${esc(t('fsj.lists', { n: x.lists }))} · ${size(x.bytes)}</span>${goto(x.at, 16)}`,
};

/** The open row: the blocks of a transaction, or every field of a log / change record. */
function detail(c, g, r) {
  const x = g.jopen != null ? r.rows[g.jopen - r.start] : null;
  if (!x) return '';
  if (x.items) {
    const [items, nav, start] = c.pager('fsj', x.items);
    const rows = items.map((it, i) => `<div class="tw-item" data-fsj-item="${start + i}"><b>${start + i + 1}</b><code>${esc(t('fsj.block', { n: it.block }))}</code><span class="chip">${esc(what(it.what))}</span><span class="tw-text">${it.inodes ? esc(t('fsj.inodeRange', { a: it.inodes[0], b: it.inodes[1] })) : ''}${it.escaped ? ` ${esc(t('fsj.escaped'))}` : ''}</span>${it.sector != null ? `<span class="muted">${size(it.size)}</span><code title="${esc(t('fsj.target'))}">→ ${Number(it.target).toString(16).toUpperCase()}h</code>` : ''}${goto(it.at, it.size ?? 512)}</div>`).join('');
    return `<h3 class="section-title">${icon('list')}<span>${esc(t('fsj.detail', { n: x.seq ?? x.index }))}</span>${x.more ? `<span class="muted">${esc(t('fsj.more', { n: x.more }))}</span>` : ''}<span class="grow"></span>${nav}</h3><div class="tw-list">${rows}</div>`;
  }
  const fields = Object.entries(x).filter(([, v]) => v != null && v !== '' && !(Array.isArray(v) && !v.length));
  return `<div class="tw-grid cols-4 fsj-fields">${fields.map(([k, v]) => `<span class="muted">${esc(k)}</span><code>${esc(Array.isArray(v) ? JSON.stringify(v) : v)}</code>`).join('')}</div>`;
}

/** ext: an inode's versions in the journal; each older one opens or saves as a file. */
function inodeTools(c, g, r) {
  if (r.kind !== 'jbd2' || r.note) return '';
  const versions = g.inodes ? `<div class="tw-list fsj-inodes">${g.inodes.versions.map((v) => `<div class="tw-item ${v.deleted ? 'muted' : ''}"><b>${v.seq ?? esc(t('fsj.now'))}</b><span class="muted">${esc(v.commit)}</span><span class="chip">${esc(v.kind || '—')}</span><span class="tw-text">${size(v.size)} · ${esc(v.mtime)}${v.deleted ? ` (${esc(t('fs.deleted'))})` : ''}</span>${goto(v.at, 128)}${v.seq != null ? `<button class="icon-button" data-fsj-recover="${v.seq}" title="${esc(t('fsj.recover'))}">${icon('newTab')}</button><button class="icon-button" data-fsj-recover-save="${v.seq}" title="${esc(t('carve.save'))}">${icon('save')}</button>` : ''}</div>`).join('') || `<div class="muted">${esc(t('fsj.noVersions'))}</div>`}</div>` : '';
  return `<div class="tw-line">${icon('clock')}<span>${esc(t('fsj.inodeHistory'))}</span><input type="text" class="narrow" data-tw="fsj-inode" value="${esc(g.inode)}" placeholder="${esc(t('fsj.inode'))}" aria-label="${esc(t('fsj.inode'))}" spellcheck="false" />${c.btn('fsj-inode-run', t('fsj.inodeShow'), 'search', 'small')}<span class="muted">${esc(t('fsj.inodeHint'))}</span></div>${versions}`;
}

function journalPart(c, g) {
  const r = g.jr;
  if (!r) return `<div class="muted">${esc(t('props.loading'))}</div>`;
  const kinds = r.kinds.length > 1 ? c.sel('fsj-kind', r.kinds.map((k) => [k, t(`fsj.kind.${k}`)]), r.kind, t('fsj.kindLabel'), 'list') : r.kinds.length ? `<span class="chip">${esc(t(`fsj.kind.${r.kind}`))}</span>` : '';
  const pages = Math.max(1, Math.ceil(r.total / JOURNAL_PAGE));
  const page = Math.floor(r.start / JOURNAL_PAGE);
  const nav = pages > 1 ? `<span class="pager"><button class="icon-button" data-fsj-page="-1" ${page ? '' : 'disabled'} title="${esc(t('common.prevPage'))}">${icon('chevronLeft')}</button><span>${page + 1} / ${pages}</span><button class="icon-button" data-fsj-page="1" ${page < pages - 1 ? '' : 'disabled'} title="${esc(t('common.nextPage'))}">${icon('chevronRight')}</button></span>` : '';
  const head = r.kinds.length ? `<div class="tw-line">${kinds}<input type="text" data-tw="fsj-filter" value="${esc(g.jfilter)}" placeholder="${esc(t('fsj.filter'))}" aria-label="${esc(t('fsj.filter'))}" spellcheck="false" /><span class="muted" data-fsj-total="${r.total}">${esc(t('fsj.count', { n: r.total.toLocaleString() }))}</span><span class="grow"></span>${nav}</div>` : '';
  const note = r.note ? `<p class="tw-message muted fsj-note" data-fsj-note="${esc(r.note)}">${icon('info')}<span>${esc(t(`fsj.note.${r.note}`, { arg: r.noteArg }))}</span></p>` : '';
  const summary = r.summary.length ? `<details class="fsj-summary"><summary>${esc(t('fsj.summary'))}</summary><div class="tw-grid cols-2">${r.summary.map(([k, v]) => `<span class="muted">${esc(k)}</span><code>${esc(v)}</code>`).join('')}</div></details>` : '';
  const rows = r.rows.map((x, i) => `<div class="tw-item ${g.jopen === r.start + i ? 'active' : ''}" data-fsj-row="${r.start + i}">${ROW[r.kind](x)}</div>`).join('');
  const list = r.kinds.length && !r.note ? `<div class="tw-list fsj-rows">${rows || `<div class="muted">${esc(t('fs.empty'))}</div>`}</div>` : '';
  return `${head}${note}${summary}${list}${detail(c, g, r)}${inodeTools(c, g, r)}`;
}

function snapshotsPart(g) {
  const s = g.snaps;
  if (!s) return `<div class="muted">${esc(t('props.loading'))}</div>`;
  const note = s.note ? `<p class="tw-message muted fsj-note" data-fsj-note="${esc(s.note)}">${icon('info')}<span>${esc(t(`fsj.note.${s.note}`))}</span></p>` : '';
  const rows = s.snapshots.map((x) => `<button class="tw-item ${g.snap === x.index ? 'active' : ''}" data-fsj-snap="${x.index}" title="${esc(x.shadowId)}"><b>${x.index + 1}</b>${icon('layers')}<span class="muted">${esc(x.created)}</span><span class="tw-text">${esc(x.machine || x.storeId)}</span><code>${esc(x.shadowId)}</code><span class="muted">${esc(t('fsj.snapBlocks', { n: x.blocks + x.overlays + x.forwarders }))}</span>${x.freeBlocks != null ? `<span class="muted" data-fsj-free="${x.freeBlocks}">${esc(t('fsj.snapFree', { n: x.freeBlocks }))}</span>` : ''}</button>`).join('');
  return `${s.snapshots.length ? `<p class="tw-message muted">${icon('info')}<span>${esc(t('fsj.snapHint'))}</span></p>` : ''}${note}${rows ? `<div class="tw-list fsj-snaps">${rows}</div>` : ''}`;
}

/** The Journal or Snapshots part of the window. */
export function journalSection(c, g) {
  return g.view === 'snapshots' ? snapshotsPart(g) : journalPart(c, g);
}

async function loadJournal(c, g, offset) {
  const args = { id: 'active', offset, start: g.jstart ?? 0, count: JOURNAL_PAGE, filter: g.jfilter ?? '', ...(g.jkind ? { kind: g.jkind } : {}), ...(g.snap != null ? { snapshot: g.snap } : {}) };
  const r = await c.guarded(() => c.call('core', { method: 'fsJournal', args }));
  if (r) { g.jr = r; g.jkind = r.kinds.length ? r.kind : null; }
  c.redraw();
}

async function loadSnapshots(c, g, offset) {
  const r = await c.guarded(() => c.call('core', { method: 'fsSnapshots', args: { id: 'active', offset } }));
  g.snaps = r ?? { snapshots: [], note: '' };
  c.redraw();
}

/** Clicks of the journal and snapshot views; h: { offset(), open(dir) }. True when handled. */
export async function journalClick(c, g, target, h) {
  const v = target.closest('[data-fs-view]');
  if (v) {
    g.view = v.dataset.fsView;
    if (g.view === 'journal' && !g.jr) await loadJournal(c, g, h.offset());
    else if (g.view === 'snapshots' && !g.snaps) await loadSnapshots(c, g, h.offset());
    else c.redraw();
    return true;
  }
  const act = target.closest('[data-tw-act]')?.dataset.twAct;
  if (act === 'fsj-current') { Object.assign(g, { snap: null, snapInfo: null, jseq: null, view: 'files', stack: [], jr: null }); await h.open(null); return true; }
  const p = target.closest('[data-fsj-page]');
  if (p) { g.jstart = Math.max(0, (g.jr?.start ?? 0) + Number(p.dataset.fsjPage) * JOURNAL_PAGE); g.jopen = null; await loadJournal(c, g, h.offset()); return true; }
  const browse = target.closest('[data-fsj-browse]');
  if (browse) { Object.assign(g, { jseq: Number(browse.dataset.fsjBrowse), snap: null, snapInfo: null, view: 'files', stack: [] }); await h.open(null); return true; }
  const row = target.closest('[data-fsj-row]');
  if (row && !target.closest('button')) { const i = Number(row.dataset.fsjRow); g.jopen = g.jopen === i ? null : i; c.resetPage('fsj'); c.redraw(); return true; }
  const snap = target.closest('[data-fsj-snap]');
  if (snap) {
    const i = Number(snap.dataset.fsjSnap);
    const r = await c.guarded(() => c.call('core', { method: 'fsSnapshotOpen', args: { id: 'active', offset: h.offset(), snapshot: i } }));
    if (r) { Object.assign(g, { snap: i, snapInfo: r.snapshot, jseq: null, list: r.list, stack: [], view: 'files', jr: null }); c.resetPage('fs'); c.redraw(); }
    return true;
  }
  const rec = target.closest('[data-fsj-recover], [data-fsj-recover-save]');
  if (rec && g.inodes) {
    const seq = Number(rec.dataset.fsjRecover ?? rec.dataset.fsjRecoverSave);
    const args = { offset: h.offset(), id: String(g.inodes.inode), name: `inode${g.inodes.inode}-seq${seq}.bin`, view: { journalSeq: seq } };
    await c.guarded(() => c.call(rec.dataset.fsjRecover != null ? 'fsOpen' : 'fsSave', args));
    return true;
  }
  if (act === 'fsj-inode-run') {
    const n = Number(String(g.inode).trim());
    if (!Number.isInteger(n) || n < 1) { c.setError(t('fsj.inodeBad')); return true; }
    const r = await c.guarded(() => c.call('core', { method: 'fsJournalInode', args: { id: 'active', offset: h.offset(), inode: n } }));
    if (r) { g.inodes = r; c.redraw(); }
    return true;
  }
  return false;
}

/** Changes of the journal view's controls; true when handled. */
export function journalChange(c, g, el, h) {
  const key = el.dataset.tw;
  if (key === 'fsj-kind') { Object.assign(g, { jkind: el.value, jstart: 0, jopen: null }); loadJournal(c, g, h.offset()); return true; }
  if (key === 'fsj-filter') { Object.assign(g, { jfilter: el.value, jstart: 0, jopen: null }); loadJournal(c, g, h.offset()); return true; }
  if (key === 'fsj-inode') { g.inode = el.value; return true; }
  return false;
}
