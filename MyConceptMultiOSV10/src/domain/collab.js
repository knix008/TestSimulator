// Working together inside one workspace: teamspaces, workspace roles, page sharing and the
// permissions they give, notifications (inbox), reminders, page following, verified pages,
// page analytics and suggested edits. Pure functions over a Workspace (src/domain/workspace.js).
//
//   members[i].role         'owner' | 'member' | 'guest'
//   teamspaces[i]           { id, name, icon, description, members: [{ id, role: 'owner'|'member' }], archived }
//   page.share              { [memberId]: 'full' | 'edit' | 'comment' | 'view' | 'none' }   (inherited by sub-pages)
//   page.followers          [memberId]
//   page.verified           { by, at, until }       (until: ms or null = no expiry)
//   page.suggestions        [{ id, blockId, kind: 'edit'|'add'|'delete', before, author, at }]
//   page.publish            { on, slug, title, robots, favicon, at }
//   data.notifications      [{ id, to, at, kind, pageId, blockId, actor, text, read, archived }]
//   data.reminders          { [key]: firedAt }      (reminders already fired)
//   data.analytics          { [pageId]: { views: { [day]: n }, edits: { [day]: n }, viewers: { [memberId]: lastAt } } }
import { newId } from './ids.js';
import { isoDate, parseDate } from './dates.js';
import { escapeHtml, plainText } from './richtext.js';
import { walk } from './blocks.js';

export const ACCESS_LEVELS = ['full', 'edit', 'comment', 'view', 'none'];
export const ROLES = ['owner', 'member', 'guest'];
const RANK = { none: 0, view: 1, comment: 2, edit: 3, full: 4 };
export const atLeast = (level, wanted) => (RANK[level] ?? 0) >= (RANK[wanted] ?? 0);

// ───────────────────────── roles and teamspaces

export const memberRole = (ws, id) => ws.member(id)?.role ?? 'guest';

export function teamspaceOf(ws, pageId) {
  const root = ws.path(pageId)[0];
  if (!root || root.parent?.type !== 'workspace') return null;
  return ws.data.teamspaces.find((t) => t.id === root.parent.section) ?? null;
}

export const teamspaceRole = (ts, memberId) => ts?.members?.find((m) => m.id === memberId)?.role ?? null;

/** Teamspaces a member sees in the sidebar (members of it; workspace owners see every one). */
export function visibleTeamspaces(ws, memberId = ws.me, { archived = false } = {}) {
  const owner = memberRole(ws, memberId) === 'owner';
  return ws.data.teamspaces.filter((ts) => Boolean(ts.archived) === archived && (owner || teamspaceRole(ts, memberId)));
}

export function createTeamspace(ws, { name, icon = null, description = '' }) {
  return ws.change('op.teamspace', () => {
    ws.touchMeta();
    const ts = { id: newId(), name: String(name ?? '').trim() || '?', icon, description, members: [{ id: ws.me, role: 'owner' }], archived: false, createdAt: Date.now() };
    ws.data.teamspaces = [...ws.data.teamspaces, ts];
    ws.data.sections = { ...ws.data.sections, [ts.id]: [] };
    return ts;
  });
}

export function updateTeamspace(ws, id, patch) {
  return ws.change('op.teamspace', () => {
    ws.touchMeta();
    ws.data.teamspaces = ws.data.teamspaces.map((ts) => (ts.id === id ? { ...ts, ...patch, id: ts.id } : ts));
  });
}

export function setTeamspaceMember(ws, id, memberId, role) {
  return ws.change('op.teamspace', () => {
    ws.touchMeta();
    ws.data.teamspaces = ws.data.teamspaces.map((ts) => {
      if (ts.id !== id) return ts;
      const members = ts.members.filter((m) => m.id !== memberId);
      if (role) members.push({ id: memberId, role });
      // A teamspace always keeps an owner.
      if (!members.some((m) => m.role === 'owner') && members.length) members[0] = { ...members[0], role: 'owner' };
      return { ...ts, members };
    });
  });
}

export const leaveTeamspace = (ws, id, memberId = ws.me) => setTeamspaceMember(ws, id, memberId, null);
export const archiveTeamspace = (ws, id, archived = true) => updateTeamspace(ws, id, { archived });

/** Deletes an (empty or archived) teamspace: its pages move to Private. */
export function deleteTeamspace(ws, id) {
  if (id === 'teamspace' && ws.data.teamspaces.length === 1) return false;
  ws.change('op.teamspace', () => {
    ws.touchMeta();
    const pages = ws.data.sections[id] ?? [];
    for (const pid of pages) { const p = ws.touch(pid); if (p) p.parent = { type: 'workspace', section: 'private' }; }
    ws.data.sections = { ...ws.data.sections, private: [...ws.data.sections.private, ...pages] };
    delete ws.data.sections[id];
    ws.data.teamspaces = ws.data.teamspaces.filter((ts) => ts.id !== id);
  });
  return true;
}

export function setMemberRole(ws, memberId, role) {
  if (!ROLES.includes(role)) return false;
  // The last owner stays an owner.
  if (role !== 'owner' && memberRole(ws, memberId) === 'owner' && ws.data.members.filter((m) => m.role === 'owner').length <= 1) return false;
  ws.updateMember(memberId, { role });
  return true;
}

export function inviteGuest(ws, name) {
  const member = ws.addMember(name);
  if (member) ws.updateMember(member.id, { role: 'guest' });
  return member;
}

// ───────────────────────── sharing and permissions

/**
 * What a member may do with a page:
 *   explicit sharing on the page or the nearest ancestor that has an entry for them, else
 *   workspace owner → full; Private pages → full for their creator only; teamspace pages → the
 *   teamspace's owners full, its members edit, workspace members outside it view, guests none.
 */
export function accessOf(ws, pageId, memberId = ws.me) {
  const path = ws.path(pageId);
  if (!path.length) return 'none';
  for (let i = path.length - 1; i >= 0; i--) {
    const level = path[i].share?.[memberId];
    if (level) return level;
  }
  const role = memberRole(ws, memberId);
  const root = path[0];
  if (root.parent?.type === 'workspace' && root.parent.section === 'private') {
    if (!root.createdBy || root.createdBy === memberId) return 'full';
    return role === 'owner' ? 'full' : 'none';
  }
  if (role === 'owner') return 'full';
  const ts = teamspaceOf(ws, pageId);
  const tsRole = teamspaceRole(ts, memberId);
  if (tsRole === 'owner') return 'full';
  if (tsRole === 'member') return 'edit';
  return role === 'guest' ? 'none' : 'view';
}

export const canView = (ws, pageId, memberId = ws.me) => atLeast(accessOf(ws, pageId, memberId), 'view');
export const canComment = (ws, pageId, memberId = ws.me) => atLeast(accessOf(ws, pageId, memberId), 'comment');
export const canEdit = (ws, pageId, memberId = ws.me) => atLeast(accessOf(ws, pageId, memberId), 'edit') && !ws.page(pageId)?.locked;
export const canShare = (ws, pageId, memberId = ws.me) => atLeast(accessOf(ws, pageId, memberId), 'full');

/** The hook Workspace.change() asks before a page is changed (kind 'edit' | 'comment' | 'suggest' | 'system'). */
export function permissionHook(ws) {
  return (pageId, kind = 'edit') => {
    if (kind === 'system') return true;
    const level = accessOf(ws, pageId);
    if (kind === 'comment' || kind === 'suggest') return atLeast(level, 'comment');
    return atLeast(level, 'edit');
  };
}

/** Sets one member's access to a page (null: back to inherited). */
export function sharePage(ws, pageId, memberId, level) {
  return ws.change('op.share', () => {
    const page = ws.touch(pageId);
    page.share = { ...(page.share ?? {}) };
    if (!level) delete page.share[memberId]; else page.share[memberId] = level;
    if (level && level !== 'none') {
      notify(ws, { to: memberId, kind: 'share', pageId, text: level });
      follow(ws, pageId, memberId, true, { inChange: true });
    }
  }, { kind: 'system' });
}

/** Who has access and how (for the Share menu): [{ member, level, source: 'page'|'inherited'|'role' }]. */
export function accessList(ws, pageId) {
  const page = ws.page(pageId);
  return ws.data.members.map((member) => {
    const own = page?.share?.[member.id];
    const level = accessOf(ws, pageId, member.id);
    const inherited = !own && ws.path(pageId).slice(0, -1).some((p) => p.share?.[member.id]);
    return { member, level, source: own ? 'page' : inherited ? 'inherited' : 'role' };
  });
}

/** Pages shared with a member that they would not see through their teamspaces (the "Shared" section). */
export function sharedWithMe(ws, memberId = ws.me) {
  return Object.values(ws.pages).filter((page) => {
    if (ws.isDeleted(page.id) || page.parent?.type === 'database' || !page.share?.[memberId] || page.share[memberId] === 'none') return false;
    const parent = ws.parentOf(page.id);
    // Only the top-most shared page shows (its sub-pages are under it).
    return !parent || !parent.share?.[memberId];
  }).filter((page) => {
    const ts = teamspaceOf(ws, page.id);
    const mine = page.parent?.type === 'workspace' && page.parent.section === 'private' && page.createdBy === memberId;
    return !mine && !(ts && teamspaceRole(ts, memberId));
  });
}

// ───────────────────────── following and notifications

export function follow(ws, pageId, memberId = ws.me, on = true, { inChange = false } = {}) {
  const run = () => {
    const page = ws.touch(pageId);
    const set = new Set(page.followers ?? (page.createdBy ? [page.createdBy] : []));
    if (on) set.add(memberId); else set.delete(memberId);
    page.followers = [...set];
  };
  if (inChange) run(); else ws.change('op.follow', run, { kind: 'system' });
}

export const followers = (ws, pageId) => {
  const page = ws.page(pageId);
  return page?.followers ?? (page?.createdBy ? [page.createdBy] : []);
};
export const isFollowing = (ws, pageId, memberId = ws.me) => followers(ws, pageId).includes(memberId);

/** Adds a notification (not undoable; saved with the workspace). */
export function notify(ws, { to, kind, pageId = null, blockId = null, actor = ws.me, text = '', at = Date.now(), ref = null }) {
  if (!to) return null;
  // The same thing (one mention, one comment) notifies once, however often the step is merged or redone.
  if (ref && (ws.data.notifications ?? []).some((n) => n.ref === ref && n.to === to)) return null;
  const note = { id: newId(), to, at, kind, pageId, blockId, actor, text: String(text ?? '').slice(0, 400), read: false, archived: false, ...(ref ? { ref } : {}) };
  ws.data.notifications = [note, ...(ws.data.notifications ?? [])].slice(0, 500);
  ws.dirty = true;
  ws.emit?.({ type: 'notification', note });
  return note;
}

export function inbox(ws, memberId = ws.me, filter = 'all') {
  // Notifications without a recipient (database automations) are for everyone.
  return (ws.data.notifications ?? []).filter((n) => (n.to ?? memberId) === memberId && (filter === 'archived' ? n.archived : !n.archived) && (filter !== 'unread' || !n.read));
}

export const unreadCount = (ws, memberId = ws.me) => inbox(ws, memberId, 'unread').length;

export function markRead(ws, ids, read = true) {
  const set = new Set(ids);
  ws.data.notifications = ws.data.notifications.map((n) => (set.has(n.id) ? { ...n, read } : n));
  ws.dirty = true;
}

export function archiveNotifications(ws, ids, archived = true) {
  const set = new Set(ids);
  ws.data.notifications = ws.data.notifications.map((n) => (set.has(n.id) ? { ...n, archived, read: true } : n));
  ws.dirty = true;
}

/** Members mentioned (data-user) in rich text. */
export function mentionedMembers(html) {
  return [...String(html ?? '').matchAll(/data-user="([^"]+)"/g)].map((m) => m[1]);
}

/**
 * After a change: new mentions of members notify them, new comments and replies notify the
 * page's followers (never the actor). `before` is the page JSON before the change.
 */
export function notifyChange(ws, pageId, before) {
  const page = ws.page(pageId);
  if (!page) return [];
  const old = before ? JSON.parse(before) : null;
  const notes = [];
  const oldMentions = new Set();
  if (old) walk(old.blocks, (b) => { for (const m of mentionedMembers(b.text)) oldMentions.add(`${b.id}:${m}`); });
  walk(page.blocks, (b) => {
    for (const m of mentionedMembers(b.text)) {
      if (m !== ws.me && !oldMentions.has(`${b.id}:${m}`)) notes.push(notify(ws, { to: m, kind: 'mention', pageId, blockId: b.id, text: plainText(b.text), ref: `mention:${b.id}:${m}` }));
    }
  });
  const oldComments = new Set((old?.comments ?? []).flatMap((c) => [c.id, ...(c.replies ?? []).map((r) => r.id)]));
  for (const thread of page.comments ?? []) {
    for (const c of [thread, ...(thread.replies ?? [])]) {
      if (oldComments.has(c.id) || c.author !== ws.me) continue;
      const reply = c !== thread;
      const to = new Set(followers(ws, pageId));
      if (reply) { to.add(thread.author); for (const r of thread.replies ?? []) to.add(r.author); }
      for (const m of mentionedMembers(c.text)) to.add(m);
      to.delete(ws.me);
      for (const member of to) notes.push(notify(ws, { to: member, kind: reply ? 'reply' : 'comment', pageId, blockId: thread.blockId, text: plainText(c.text), ref: `comment:${c.id}` }));
    }
  }
  return notes.filter(Boolean);
}

// ───────────────────────── reminders

export const REMIND_OPTIONS = ['none', '0', '5m', '10m', '15m', '30m', '1h', '2h', '1d', '2d', '1w'];
const OFFSETS = { '0': 0, '5m': 5 * 60e3, '10m': 10 * 60e3, '15m': 15 * 60e3, '30m': 30 * 60e3, '1h': 3600e3, '2h': 7200e3, '1d': 86400e3, '2d': 2 * 86400e3, '1w': 7 * 86400e3 };

/** When a reminder fires: the date (a date without a time means 9:00 that day) minus the offset. */
export function remindAt(date, remind) {
  if (!remind || remind === 'none' || !(remind in OFFSETS)) return null;
  const d = parseDate(date);
  if (!d) return null;
  if (!/T\d/.test(String(date))) d.setHours(9, 0, 0, 0);
  return d.getTime() - OFFSETS[remind];
}

/** Every reminder in the workspace: date mentions with data-remind and date properties with remind. */
export function collectReminders(ws) {
  const out = [];
  for (const page of Object.values(ws.pages)) {
    if (ws.isDeleted(page.id)) continue;
    walk(page.blocks, (block) => {
      for (const m of String(block.text ?? '').matchAll(/data-date="([^"]+)"[^>]*data-remind="([^"]+)"|data-remind="([^"]+)"[^>]*data-date="([^"]+)"/g)) {
        const date = m[1] ?? m[4];
        const remind = m[2] ?? m[3];
        const at = remindAt(date, remind);
        if (at != null) out.push({ key: `m:${page.id}:${block.id}:${date}:${remind}`, at, date, pageId: page.id, blockId: block.id, text: plainText(block.text) });
      }
    });
    const db = page.parent?.type === 'database' ? ws.page(page.parent.id) : null;
    for (const [propId, value] of Object.entries(page.props ?? {})) {
      if (!value || typeof value !== 'object' || !value.start || !value.remind) continue;
      const at = remindAt(value.start, value.remind);
      const prop = db?.database?.properties?.[propId];
      if (at != null) out.push({ key: `p:${page.id}:${propId}:${value.start}:${value.remind}`, at, date: value.start, pageId: page.id, blockId: null, text: `${page.title || ''}${prop ? ` · ${prop.name}` : ''}` });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Reminders due now and not fired yet; marks them fired and notifies the user. */
export function dueReminders(ws, now = Date.now()) {
  const fired = ws.data.reminders ?? (ws.data.reminders = {});
  const due = collectReminders(ws).filter((r) => r.at <= now && !fired[r.key] && now - r.at < 7 * 86400e3);
  for (const r of due) {
    fired[r.key] = now;
    notify(ws, { to: ws.me, kind: 'reminder', pageId: r.pageId, blockId: r.blockId, text: `${r.text} · ${r.date}`, actor: ws.me });
  }
  return due;
}

// ───────────────────────── verified pages and analytics

export function verifyPage(ws, pageId, { days = null } = {}) {
  return ws.change('op.verify', () => {
    const page = ws.touch(pageId);
    page.verified = { by: ws.me, at: Date.now(), until: days ? Date.now() + days * 86400e3 : null };
  });
}

export function unverifyPage(ws, pageId) {
  return ws.change('op.verify', () => { const page = ws.touch(pageId); delete page.verified; });
}

/** 'verified' | 'expired' | null */
export function verificationState(page, now = Date.now()) {
  if (!page?.verified) return null;
  return page.verified.until && page.verified.until < now ? 'expired' : 'verified';
}

export function recordView(ws, pageId, memberId = ws.me, at = Date.now()) {
  const a = (ws.data.analytics[pageId] ??= { views: {}, edits: {}, viewers: {} });
  const day = isoDate(new Date(at));
  a.views[day] = (a.views[day] ?? 0) + 1;
  a.viewers[memberId] = at;
}

export function recordEdit(ws, pageId, at = Date.now()) {
  const a = (ws.data.analytics[pageId] ??= { views: {}, edits: {}, viewers: {} });
  const day = isoDate(new Date(at));
  // Typing bursts count once a minute.
  if (a.lastEdit && at - a.lastEdit < 60000) return;
  a.lastEdit = at;
  a.edits[day] = (a.edits[day] ?? 0) + 1;
}

/** Views and edits in the last `days` days, per day (oldest first), and totals. */
export function pageStats(ws, pageId, days = 30, now = Date.now()) {
  const a = ws.data.analytics?.[pageId] ?? { views: {}, edits: {}, viewers: {} };
  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = isoDate(new Date(now - i * 86400e3));
    series.push({ day, views: a.views[day] ?? 0, edits: a.edits[day] ?? 0 });
  }
  const sum = (obj) => Object.values(obj ?? {}).reduce((x, y) => x + y, 0);
  return { series, views: series.reduce((s, d) => s + d.views, 0), edits: series.reduce((s, d) => s + d.edits, 0), totalViews: sum(a.views), totalEdits: sum(a.edits), viewers: Object.keys(a.viewers ?? {}).length };
}

// ───────────────────────── suggested edits

/**
 * Suggesting: an edit to a block is applied in place but remembered with the block's original
 * text, so the page owner can accept it (keep) or reject it (put the original back).
 */
export function recordSuggestion(page, blockId, kind, before, author) {
  page.suggestions ??= [];
  const existing = page.suggestions.find((s) => s.blockId === blockId && s.author === author);
  if (existing) { if (kind === 'delete') existing.kind = 'delete'; return existing; }
  const suggestion = { id: newId(), blockId, kind, before: before ?? null, author, at: Date.now() };
  page.suggestions.push(suggestion);
  return suggestion;
}

export function acceptSuggestion(ws, pageId, id, findBlock) {
  return ws.change('op.suggestion', () => {
    const page = ws.touch(pageId);
    const s = (page.suggestions ?? []).find((x) => x.id === id);
    if (!s) return;
    if (s.kind === 'delete') { const at = findBlock(page.blocks, s.blockId); if (at) at.list.splice(at.index, 1); }
    else { const at = findBlock(page.blocks, s.blockId); if (at) delete at.block.props.suggestDelete; }
    page.suggestions = page.suggestions.filter((x) => x.id !== id);
  });
}

export function rejectSuggestion(ws, pageId, id, findBlock) {
  return ws.change('op.suggestion', () => {
    const page = ws.touch(pageId);
    const s = (page.suggestions ?? []).find((x) => x.id === id);
    if (!s) return;
    const at = findBlock(page.blocks, s.blockId);
    if (at) {
      if (s.kind === 'add') at.list.splice(at.index, 1);
      else if (s.kind === 'delete') delete at.block.props.suggestDelete;
      else if (s.before) { const before = JSON.parse(s.before); at.block.text = before.text; at.block.props = before.props; at.block.type = before.type; }
    }
    page.suggestions = page.suggestions.filter((x) => x.id !== id);
  });
}

export const suggestionFor = (page, blockId) => (page?.suggestions ?? []).find((s) => s.blockId === blockId) ?? null;

export const escapeForNote = escapeHtml;
