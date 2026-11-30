// Working together, in-page panels: the Inbox (notifications), Share (access, invitations, page link,
// following) and Publish to web (static site to a folder or ZIP, preview), teamspaces and their
// members, workspace members and guests ("View as"), verified pages, page customizing, analytics,
// reminders (in-app and OS notifications) and e-mail (send a page, import .eml files).
import * as C from '../domain/collab.js';
import { buildSite, publishSettings, slugify } from '../domain/site.js';
import { parseEml, mailtoUrl } from '../domain/eml.js';
import { createBlock } from '../domain/blocks.js';
import { htmlToBlocks, pageToText } from '../domain/markdown.js';
import { formatDate, timeAgo } from '../domain/dates.js';
import { escapeHtml, plainText } from '../domain/richtext.js';
import { bytesToBase64, zip } from '../export/files.js';
import * as native from '../platform/native.js';
import { icon } from '../icons.js';
import { pageIconHtml } from './blocks-render.js';
import { closeAllPopovers, openPopover } from './popover.js';

const esc = escapeHtml;
const avatar = (member) => `<span class="avatar" style="background:${esc(member?.color ?? '#999')}">${esc((member?.name ?? '?').slice(0, 1).toUpperCase())}</span>`;
const KIND_ICONS = { mention: 'mentionUser', comment: 'comment', reply: 'comment', reminder: 'alarm', automation: 'aiSparkle', edit: 'edit', share: 'share' };

// ───────────────────────── inbox

export function openInbox(app, anchor) {
  const t = app.t;
  const ws = app.ws;
  let filter = 'unread';
  const render = () => {
    const items = C.inbox(ws, ws.me, filter);
    const rows = items.map((n) => {
      const actor = ws.member(n.actor);
      const page = ws.page(n.pageId);
      return `<div class="inbox-row ${n.read ? 'read' : 'unread'}" data-note="${n.id}">
        <button class="inbox-open" data-pop data-open-note="${n.id}">${n.kind === 'reminder' || (n.kind === 'automation' && !actor) ? `<span class="inbox-kind">${icon(n.kind === 'reminder' ? 'alarm' : 'aiSparkle')}</span>` : avatar(actor)}
          <span class="inbox-text"><span class="inbox-line">${icon(KIND_ICONS[n.kind] ?? 'bell')}<b>${esc(n.kind === 'reminder' ? t('inbox.reminder') : n.kind === 'automation' && !actor ? t('inbox.automation') : actor?.name ?? '?')}</b> ${esc(t(`inbox.kind.${n.kind}`, null, n.kind))}</span>
          ${n.text ? `<span class="inbox-quote">${esc(n.text)}</span>` : ''}
          <small>${page ? `${pageIconHtml(page, { ws }, 'inbox-page-icon')}${esc(ws.title(page.id, t('common.untitled')))} · ` : ''}${esc(timeAgo(n.at, app.lang()))}</small></span>
          ${n.read ? '' : '<span class="inbox-dot" aria-hidden="true"></span>'}</button>
        <span class="inbox-tools"><button class="icon-button tiny" data-pop data-read="${n.id}" title="${esc(t(n.read ? 'inbox.markUnread' : 'inbox.markRead'))}">${icon(n.read ? 'bell' : 'check')}</button><button class="icon-button tiny" data-pop data-archive="${n.id}" title="${esc(t(n.archived ? 'inbox.unarchive' : 'inbox.archive'))}">${icon(n.archived ? 'unarchive' : 'archive')}</button></span></div>`;
    }).join('');
    return `<div class="inbox">
      <div class="inbox-head">${icon('inbox')}<b>${esc(t('inbox.title'))}</b><span class="grow"></span><button class="button small" data-pop="all-read">${icon('check')}<span>${esc(t('inbox.markAllRead'))}</span></button></div>
      <div class="seg inbox-filter">${['unread', 'all', 'archived'].map((f) => `<button class="seg-btn ${filter === f ? 'active' : ''}" data-pop data-filter="${f}">${esc(t(`inbox.filter.${f}`))}${f === 'unread' ? ` <span class="sb-count">${C.unreadCount(ws)}</span>` : ''}</button>`).join('')}</div>
      <div class="pop-scroll inbox-list">${rows || `<p class="panel-hint">${icon('inbox')}<span>${esc(t(`inbox.empty.${filter}`))}</span></p>`}</div></div>`;
  };
  const changed = () => { ws.dirty = true; app.inboxChanged?.(); pop.update(render()); };
  const pop = openPopover({
    anchor, className: 'inbox-pop', width: 420, html: render(),
    onClick: (target) => {
      if (target.dataset.filter) { filter = target.dataset.filter; pop.update(render()); return; }
      if (target.dataset.pop === 'all-read') { C.markRead(ws, C.inbox(ws, ws.me, 'unread').map((n) => n.id)); changed(); return; }
      if (target.dataset.read) { const n = ws.data.notifications.find((x) => x.id === target.dataset.read); C.markRead(ws, [n.id], !n.read); changed(); return; }
      if (target.dataset.archive) { const n = ws.data.notifications.find((x) => x.id === target.dataset.archive); C.archiveNotifications(ws, [n.id], !n.archived); changed(); return; }
      if (target.dataset.openNote) {
        const n = ws.data.notifications.find((x) => x.id === target.dataset.openNote);
        C.markRead(ws, [n.id]);
        ws.dirty = true;
        app.inboxChanged?.();
        pop.close();
        if (n.pageId && ws.page(n.pageId)) app.openPage(n.pageId, { blockId: n.blockId ?? null });
      }
    },
  });
  return pop;
}

// ───────────────────────── share & publish

export function openShare(app, pageId, anchor, { tab = 'share' } = {}) {
  const t = app.t;
  const ws = app.ws;
  let current = tab;
  let status = null;
  const levelOptions = (selected, inherit = true) => `${inherit ? `<option value="" ${!selected ? 'selected' : ''}>${esc(t('share.inherit'))}</option>` : ''}${C.ACCESS_LEVELS.map((l) => `<option value="${l}" ${l === selected ? 'selected' : ''}>${esc(t(`share.level.${l}`))}</option>`).join('')}`;
  const render = () => {
    const page = ws.page(pageId);
    if (!page) return '';
    const canShare = C.canShare(ws, pageId);
    const tabs = `<div class="seg share-tabs"><button class="seg-btn ${current === 'share' ? 'active' : ''}" data-pop data-tab="share">${icon('share')}<span>${esc(t('share.tab.share'))}</span></button><button class="seg-btn ${current === 'publish' ? 'active' : ''}" data-pop data-tab="publish">${icon('publishWeb')}<span>${esc(t('share.tab.publish'))}</span>${page.publish?.on ? '<span class="dot-on"></span>' : ''}</button></div>`;
    if (current === 'share') {
      const list = C.accessList(ws, pageId).map(({ member, level, source }) => `<div class="share-row">${avatar(member)}<span class="share-name"><b>${esc(member.name)}</b>${member.id === ws.data.me ? ` <small>(${esc(t('share.you'))})</small>` : ''}<small>${esc(t(`role.${member.role ?? 'member'}`))} · ${esc(t(`share.source.${source}`))}</small></span>
        <select data-level="${member.id}" ${canShare ? '' : 'disabled'} title="${esc(t('share.levelTip'))}">${levelOptions(page.share?.[member.id] ?? '', true).replace(`value="" ${!page.share?.[member.id] ? 'selected' : ''}>${esc(t('share.inherit'))}`, `value="" ${!page.share?.[member.id] ? 'selected' : ''}>${esc(t('share.inheritAs', { level: t(`share.level.${level}`) }))}`)}</select></div>`).join('');
      return `<div class="share-pop">${tabs}
        ${canShare ? `<div class="share-invite"><input name="invite" data-focus-key="invite" placeholder="${esc(t('share.invitePlaceholder'))}" list="share-members"><datalist id="share-members">${ws.data.members.map((m) => `<option value="${esc(m.name)}">`).join('')}</datalist>
          <select name="inviteRole"><option value="member">${esc(t('role.member'))}</option><option value="guest">${esc(t('role.guest'))}</option></select>
          <select name="inviteLevel">${levelOptions('edit', false)}</select>
          <button class="button primary small" data-pop="invite">${icon('userAdd')}<span>${esc(t('share.invite'))}</span></button></div>` : `<p class="ai-note">${icon('lockOn')}<span>${esc(t('share.noRight'))}</span></p>`}
        <div class="pop-section">${esc(t('share.people'))}</div><div class="pop-scroll share-list">${list}</div>
        ${status ? `<p class="ai-status ok">${icon('check')}<span>${esc(status)}</span></p>` : ''}
        <div class="pop-actions"><label class="pop-check"><input type="checkbox" name="follow" ${C.isFollowing(ws, pageId) ? 'checked' : ''}><span>${icon('follow')}${esc(t('share.follow'))}</span></label><span class="grow"></span>
          <button class="button small" data-pop="copy">${icon('copyLink')}<span>${esc(t('share.copyLink'))}</span></button></div></div>`;
    }
    const s = publishSettings(ws, pageId, t('common.untitled'));
    const served = app.siteServer?.url?.(s.slug);
    return `<div class="share-pop">${tabs}
      <p class="muted small">${esc(t('publish.about'))}</p>
      <label class="pop-check"><input type="checkbox" name="on" ${s.on ? 'checked' : ''} ${canShare ? '' : 'disabled'}><span>${icon('publishWeb')}<b>${esc(t('publish.on'))}</b></span></label>
      <div class="publish-grid">
        <label class="pop-field"><span>${esc(t('publish.siteTitle'))}</span><input name="title" value="${esc(s.title)}"></label>
        <label class="pop-field"><span>${esc(t('publish.slug'))}</span><input name="slug" value="${esc(s.slug)}"></label>
        <label class="pop-field"><span>${esc(t('publish.favicon'))}</span><span class="row"><input name="favicon" value="${esc(s.favicon)}" maxlength="8" class="short"><button class="icon-button" data-pop="favicon" title="${esc(t('publish.pickFavicon'))}">${icon('iconAdd')}</button></span></label>
        <label class="pop-check"><input type="checkbox" name="robots" ${s.robots ? 'checked' : ''}><span>${esc(t('publish.robots'))}</span></label>
      </div>
      ${s.at ? `<p class="muted small">${icon('clock')} ${esc(t('publish.last', { when: formatDate(s.at, { language: app.lang() }), where: s.where ?? '' }))}</p>` : ''}
      ${served ? `<p class="muted small">${icon('globe')} <a href="#" data-pop="open-served">${esc(served)}</a></p>` : ''}
      ${status ? `<p class="ai-status ok">${icon('check')}<span>${esc(status)}</span></p>` : ''}
      <div class="pop-actions"><button class="button small" data-pop="preview">${icon('preview')}<span>${esc(t('publish.preview'))}</span></button><span class="grow"></span>
        <button class="button primary small" data-pop="publish" ${canShare ? '' : 'disabled'}>${icon('publishWeb')}<span>${esc(t(s.at ? 'publish.republish' : 'publish.publish'))}</span></button></div></div>`;
  };
  const readPublish = () => ({
    on: pop.el.querySelector('[name="on"]')?.checked ?? false,
    title: pop.el.querySelector('[name="title"]').value.trim(),
    slug: slugify(pop.el.querySelector('[name="slug"]').value || pop.el.querySelector('[name="title"]').value),
    favicon: pop.el.querySelector('[name="favicon"]').value.trim(),
    robots: pop.el.querySelector('[name="robots"]').checked,
  });
  const savePublish = (patch) => ws.updatePage(pageId, { publish: { ...publishSettings(ws, pageId, t('common.untitled')), ...patch } }, { label: 'op.publish', kind: 'system' });
  const pop = openPopover({
    anchor, className: 'share-popover', width: 460, html: render(),
    onChange: (target) => {
      if (target.dataset.level) { C.sharePage(ws, pageId, target.dataset.level, target.value || null); status = t('share.updated'); pop.update(render()); return; }
      if (target.name === 'follow') { C.follow(ws, pageId, ws.me, target.checked); pop.update(render()); return; }
      if (current === 'publish' && ['on', 'robots', 'title', 'slug', 'favicon'].includes(target.name)) { savePublish(readPublish()); }
    },
    onKey: (e) => { if (e.key === 'Enter' && e.target.name === 'invite') { e.preventDefault(); pop.el.querySelector('[data-pop="invite"]')?.click(); return true; } return false; },
    onClick: async (target) => {
      if (target.dataset.tab) { current = target.dataset.tab; status = null; pop.update(render()); return; }
      switch (target.dataset.pop) {
        case 'invite': {
          const name = pop.el.querySelector('[name="invite"]').value.trim();
          if (!name) return;
          const role = pop.el.querySelector('[name="inviteRole"]').value;
          const level = pop.el.querySelector('[name="inviteLevel"]').value;
          let member = ws.data.members.find((m) => m.name.toLowerCase() === name.toLowerCase());
          if (!member) member = role === 'guest' ? C.inviteGuest(ws, name) : ws.addMember(name);
          if (member) C.sharePage(ws, pageId, member.id, level);
          status = t('share.invited', { name });
          pop.update(render());
          break;
        }
        case 'copy': await app.copyText(`myconcept://page/${pageId}`); status = t('notice.linkCopied'); pop.update(render()); break;
        case 'favicon': { const value = await app.pickEmoji(target); if (value && !value.startsWith('file:')) { pop.el.querySelector('[name="favicon"]').value = value; savePublish(readPublish()); pop.update(render()); } break; }
        case 'preview': previewSite(app, pageId, readPublish()); break;
        case 'publish': { const settings = readPublish(); const where = await publishSite(app, pageId, settings); if (where) { savePublish({ ...settings, on: true, at: Date.now(), where }); status = t('publish.done', { where }); pop.update(render()); } break; }
        case 'open-served': app.openExternal(app.siteServer.url(readPublish().slug)); break;
        default: break;
      }
    },
  });
  return pop;
}

const siteOptions = (app, settings, extra = {}) => ({ title: settings.title, robots: settings.robots, favicon: settings.favicon, language: app.lang(), untitled: app.t('common.untitled'), noResults: app.t('publish.noResults'), searchLabel: app.t('common.search'), ...extra });

/** Writes the site: a folder (desktop) or a ZIP (web); also hands it to the local web server when one runs. */
export async function publishSite(app, pageId, settings) {
  const files = buildSite(app.ws, pageId, siteOptions(app, settings));
  try {
    if (app.siteServer?.publish) await app.siteServer.publish(settings.slug, files).catch(() => {});
    if (native.isDesktop()) {
      const folder = await native.chooseFolder(app.settings.lastDirectory);
      if (!folder) return null;
      const sep = folder.includes('\\') ? '\\' : '/';
      const root = `${folder}${sep}${settings.slug}`;
      for (const file of files) {
        const path = `${root}${sep}${file.name.split('/').join(sep)}`;
        if (typeof file.data === 'string') await native.writeTextFile(path, file.data, 'export');
        else await native.writeBase64File(path, bytesToBase64(file.data), 'export');
      }
      return root;
    }
    const encoder = new TextEncoder();
    const bytes = zip(files.map((f) => ({ name: `${settings.slug}/${f.name}`, data: typeof f.data === 'string' ? encoder.encode(f.data) : f.data })));
    await app.saveBytes(`${settings.slug}.zip`, bytes, 'application/zip');
    return `${settings.slug}.zip`;
  } catch (error) {
    app.showError('error.export', error);
    return null;
  }
}

/** The published site in a frame over the app (links between its pages work, search too). */
export function previewSite(app, pageId, settings) {
  const pages = buildSite(app.ws, pageId, siteOptions(app, settings, { preview: true }));
  const by = new Map(pages.map((p) => [p.name, p.data]));
  closeAllPopovers();
  document.querySelector('.site-preview')?.remove();
  const layer = document.createElement('div');
  layer.className = 'site-preview';
  layer.innerHTML = `<div class="site-preview-bar">${icon('preview')}<b>${esc(app.t('publish.previewTitle'))}</b><span class="site-preview-path"></span><span class="grow"></span>
    <button class="icon-button" data-sp="mobile" title="${esc(app.t('publish.mobilePreview'))}">${icon('mobile')}</button><button class="button small" data-sp="close">${icon('close')}<span>${esc(app.t('common.close'))}</span></button></div><div class="site-preview-frame"><iframe sandbox="allow-scripts allow-same-origin" title="preview"></iframe></div>`;
  document.body.append(layer);
  const frame = layer.querySelector('iframe');
  const show = (name) => {
    const html = by.get(name);
    if (!html) return;
    layer.querySelector('.site-preview-path').textContent = name;
    frame.srcdoc = html;
  };
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    doc?.addEventListener('click', (e) => {
      const a = e.target.closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (/^https?:/.test(href)) { e.preventDefault(); app.openExternal(href); return; }
      const name = href.replace(/^(\.\.\/)+/, '').split('#')[0];
      if (by.has(name)) { e.preventDefault(); show(name); }
    });
  });
  layer.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]');
    if (!b) return;
    if (b.dataset.sp === 'close') layer.remove();
    if (b.dataset.sp === 'mobile') layer.classList.toggle('mobile');
  });
  const onKey = (e) => { if (e.key === 'Escape') { layer.remove(); document.removeEventListener('keydown', onKey, true); } };
  document.addEventListener('keydown', onKey, true);
  show('index.html');
  return layer;
}

// ───────────────────────── teamspaces and members

export async function newTeamspace(app) {
  const name = await app.prompt({ title: app.t('teamspace.new'), label: app.t('teamspace.name'), icon: 'teamspaceAdd', placeholder: app.t('teamspace.namePlaceholder') });
  if (!name?.trim()) return null;
  const ts = C.createTeamspace(app.ws, { name: name.trim(), icon: '🏢' });
  app.notify('success', app.t('teamspace.created', { name: ts.name }));
  return ts;
}

export function teamspaceName(app, ts) {
  return ts.name || app.t('sidebar.teamspace');
}

export function openTeamspaceSettings(app, id, anchor) {
  const t = app.t;
  const ws = app.ws;
  const render = () => {
    const ts = ws.data.teamspaces.find((x) => x.id === id);
    if (!ts) return `<p class="panel-hint">${esc(t('teamspace.gone'))}</p>`;
    const mine = C.teamspaceRole(ts, ws.me);
    const owner = mine === 'owner' || C.memberRole(ws, ws.me) === 'owner';
    const others = ws.data.members.filter((m) => !ts.members.some((x) => x.id === m.id) && m.role !== 'guest');
    const pages = ws.rootPages(id).length;
    return `<div class="ts-pop">
      <div class="ts-head"><button class="ts-icon" data-pop="icon" ${owner ? '' : 'disabled'} title="${esc(t('teamspace.icon'))}">${esc(ts.icon || '🏢')}</button><input name="name" value="${esc(ts.name)}" placeholder="${esc(t('sidebar.teamspace'))}" ${owner ? '' : 'disabled'}></div>
      <label class="pop-field"><span>${esc(t('teamspace.description'))}</span><input name="description" value="${esc(ts.description ?? '')}" ${owner ? '' : 'disabled'}></label>
      <div class="pop-section">${esc(t('teamspace.members', { count: ts.members.length }))}</div>
      <div class="pop-scroll share-list">${ts.members.map((m) => { const member = ws.member(m.id); return member ? `<div class="share-row">${avatar(member)}<span class="share-name"><b>${esc(member.name)}</b><small>${esc(t(`role.${member.role ?? 'member'}`))}</small></span><select data-ts-role="${m.id}" ${owner ? '' : 'disabled'}><option value="owner" ${m.role === 'owner' ? 'selected' : ''}>${esc(t('teamspace.role.owner'))}</option><option value="member" ${m.role === 'member' ? 'selected' : ''}>${esc(t('teamspace.role.member'))}</option><option value="">${esc(t('teamspace.role.remove'))}</option></select></div>` : ''; }).join('')}</div>
      ${owner && others.length ? `<div class="share-invite"><select name="add">${others.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select><button class="button small" data-pop="add">${icon('userAdd')}<span>${esc(t('teamspace.addMember'))}</span></button></div>` : ''}
      <p class="muted small">${esc(t('teamspace.pages', { count: pages }))}</p>
      <div class="pop-actions">${mine ? `<button class="button small" data-pop="leave">${icon('leave')}<span>${esc(t('teamspace.leave'))}</span></button>` : ''}
        ${owner ? `<button class="button small" data-pop="archive">${icon(ts.archived ? 'unarchive' : 'archive')}<span>${esc(t(ts.archived ? 'teamspace.unarchive' : 'teamspace.archive'))}</span></button>` : ''}
        <span class="grow"></span>${owner && (ts.archived || !pages) && ws.data.teamspaces.length > 1 ? `<button class="button small danger" data-pop="delete">${icon('trash')}<span>${esc(t('teamspace.delete'))}</span></button>` : ''}</div></div>`;
  };
  const pop = openPopover({
    anchor, className: 'ts-popover', width: 400, html: render(),
    onChange: (target) => {
      if (target.name === 'name' || target.name === 'description') C.updateTeamspace(ws, id, { [target.name]: target.value.trim() });
      if (target.dataset.tsRole !== undefined) C.setTeamspaceMember(ws, id, target.dataset.tsRole, target.value || null);
      pop.update(render());
    },
    onClick: async (target) => {
      switch (target.dataset.pop) {
        case 'icon': { const value = await app.pickEmoji(target); if (value && !value.startsWith('file:')) { C.updateTeamspace(ws, id, { icon: value }); pop.update(render()); } break; }
        case 'add': C.setTeamspaceMember(ws, id, pop.el.querySelector('[name="add"]').value, 'member'); pop.update(render()); break;
        case 'leave': C.leaveTeamspace(ws, id); pop.close(); app.notify('info', t('teamspace.left')); break;
        case 'archive': { const ts = ws.data.teamspaces.find((x) => x.id === id); C.archiveTeamspace(ws, id, !ts.archived); pop.close(); break; }
        case 'delete': {
          const choice = await app.ask({ icon: 'trashPage', title: t('teamspace.delete'), message: t('teamspace.deleteConfirm'), buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'delete', label: t('common.delete'), icon: 'trash', danger: true, primary: true }] });
          if (choice === 'delete') { C.deleteTeamspace(ws, id); pop.close(); }
          break;
        }
        default: break;
      }
    },
  });
  return pop;
}

/** Archived teamspaces, to bring back. */
export function openArchivedTeamspaces(app, anchor) {
  const ws = app.ws;
  const list = C.visibleTeamspaces(ws, ws.me, { archived: true });
  return app.menu(anchor, list.length ? list.map((ts) => ({ label: `${ts.icon ?? ''} ${teamspaceName(app, ts)}`.trim(), icon: 'unarchive', run: () => C.archiveTeamspace(ws, ts.id, false) })) : [{ label: app.t('teamspace.noArchived'), icon: 'info', disabled: true }], { title: app.t('teamspace.archived'), icon: 'archive' });
}

/** Workspace members and guests: roles, invite, remove, and "View as" to see the workspace as someone else does. */
export function openMembers(app, anchor) {
  const t = app.t;
  const ws = app.ws;
  const render = () => {
    const isOwner = C.memberRole(ws, ws.data.me) === 'owner';
    return `<div class="ts-pop">
      <div class="ai-panel-head">${icon('members')}<b>${esc(t('members.title'))}</b></div>
      ${ws.viewAs ? `<p class="ai-note">${icon('eye')}<span>${esc(t('members.viewingAs', { name: ws.member(ws.viewAs)?.name ?? '?' }))}</span><button class="button small" data-pop="view-self">${esc(t('members.stopViewAs'))}</button></p>` : ''}
      <div class="pop-scroll share-list">${ws.data.members.map((m) => `<div class="share-row">${avatar(m)}<span class="share-name"><b>${esc(m.name)}</b>${m.id === ws.data.me ? ` <small>(${esc(t('share.you'))})</small>` : ''}</span>
        <select data-role="${m.id}" ${isOwner ? '' : 'disabled'}>${C.ROLES.map((r) => `<option value="${r}" ${(m.role ?? 'member') === r ? 'selected' : ''}>${esc(t(`role.${r}`))}</option>`).join('')}</select>
        ${m.id !== ws.data.me ? `<button class="icon-button tiny" data-pop data-view-as="${m.id}" title="${esc(t('members.viewAs'))}">${icon('eye')}</button>${isOwner ? `<button class="icon-button tiny" data-pop data-remove="${m.id}" title="${esc(t('common.remove'))}">${icon('trash')}</button>` : ''}` : ''}</div>`).join('')}</div>
      ${isOwner ? `<div class="share-invite"><input name="name" placeholder="${esc(t('members.namePlaceholder'))}"><select name="role"><option value="member">${esc(t('role.member'))}</option><option value="guest">${esc(t('role.guest'))}</option></select><button class="button primary small" data-pop="add">${icon('userAdd')}<span>${esc(t('share.invite'))}</span></button></div>` : ''}
      <p class="muted small">${esc(t('members.note'))}</p></div>`;
  };
  const pop = openPopover({
    anchor, className: 'ts-popover', width: 440, html: render(),
    onChange: (target) => {
      if (target.dataset.role) { if (!C.setMemberRole(ws, target.dataset.role, target.value)) app.notify('warn', t('members.lastOwner')); pop.update(render()); }
    },
    onKey: (e) => { if (e.key === 'Enter' && e.target.name === 'name') { e.preventDefault(); pop.el.querySelector('[data-pop="add"]')?.click(); return true; } return false; },
    onClick: (target) => {
      if (target.dataset.pop === 'add') {
        const name = pop.el.querySelector('[name="name"]').value.trim();
        if (!name) return;
        if (pop.el.querySelector('[name="role"]').value === 'guest') C.inviteGuest(ws, name); else ws.addMember(name);
        pop.update(render());
      } else if (target.dataset.remove) { ws.removeMember(target.dataset.remove); pop.update(render()); }
      else if (target.dataset.viewAs) { app.viewAs(target.dataset.viewAs); pop.close(); }
      else if (target.dataset.pop === 'view-self') { app.viewAs(null); pop.close(); }
    },
  });
  return pop;
}

// ───────────────────────── verified pages, customize, analytics

export function verifyMenuItems(app, pageId) {
  const ws = app.ws;
  const state = C.verificationState(ws.page(pageId));
  const t = app.t;
  return [
    ...[7, 30, 90, 0].map((days) => ({ label: days ? t('verify.forDays', { days }) : t('verify.forever'), icon: 'verified', run: () => { C.verifyPage(ws, pageId, { days: days || null }); app.notify('success', t('verify.done')); } })),
    ...(state ? [{ separator: true }, { label: t('verify.remove'), icon: 'close', run: () => C.unverifyPage(ws, pageId) }] : []),
  ];
}

export function verifiedBadge(app, page) {
  const state = C.verificationState(page);
  if (!state) return '';
  const by = app.ws.memberName(page.verified.by) || '?';
  const until = page.verified.until ? formatDate(page.verified.until, { language: app.lang(), time: false }) : app.t('verify.noExpiry');
  return `<span class="topbar-badge verified ${state}" title="${esc(app.t(`verify.tip.${state}`, { by, until }))}">${icon('verified')}<span>${esc(app.t(`verify.${state}`))}</span></span>`;
}

export function openCustomize(app, pageId, anchor) {
  const t = app.t;
  const ws = app.ws;
  const render = () => {
    const c = ws.page(pageId)?.customize ?? {};
    const seg = (key, options, value) => `<div class="seg">${options.map((o) => `<button class="seg-btn ${value === o ? 'active' : ''}" data-pop data-key="${key}" data-value="${o}">${esc(t(`customize.${key}.${o}`))}</button>`).join('')}</div>`;
    return `<div class="ts-pop">
      <div class="ai-panel-head">${icon('customize')}<b>${esc(t('customize.title'))}</b></div>
      <div class="customize-row"><span>${icon('backlinks')}${esc(t('customize.backlinks'))}</span>${seg('backlinks', ['show', 'popover', 'off'], c.backlinks ?? (app.settings.showBacklinks ? 'popover' : 'off'))}</div>
      <div class="customize-row"><span>${icon('comment')}${esc(t('customize.comments'))}</span>${seg('comments', ['show', 'off'], c.comments ?? 'show')}</div>
      <div class="customize-row"><span>${icon('outline')}${esc(t('customize.toc'))}</span>${seg('toc', ['sticky', 'off'], c.toc ?? 'off')}</div>
      ${ws.page(pageId)?.parent?.type === 'database' ? `<div class="customize-row"><span>${icon('eyeOff')}${esc(t('customize.emptyProps'))}</span>${seg('emptyProps', ['show', 'hide'], c.emptyProps ?? 'show')}</div>` : ''}
      <p class="muted small">${esc(t('customize.note'))}</p></div>`;
  };
  const pop = openPopover({
    anchor, className: 'ts-popover', width: 420, html: render(),
    onClick: (target) => {
      if (!target.dataset.key) return;
      const page = ws.page(pageId);
      ws.updatePage(pageId, { customize: { ...(page.customize ?? {}), [target.dataset.key]: target.dataset.value } }, { label: 'op.customize' });
      pop.update(render());
    },
  });
  return pop;
}

/** The analytics part of the right panel's Info tab: views and edits in the last 30 days. */
export function analyticsHtml(app, pageId) {
  const t = app.t;
  const stats = C.pageStats(app.ws, pageId, 30);
  const max = Math.max(1, ...stats.series.map((d) => Math.max(d.views, d.edits)));
  const bars = stats.series.map((d, i) => `<g><rect x="${i * 8}" y="${40 - (d.views / max) * 38}" width="3.4" height="${(d.views / max) * 38}" class="bar-views"><title>${esc(`${d.day} · ${t('analytics.views')}: ${d.views}`)}</title></rect><rect x="${i * 8 + 3.6}" y="${40 - (d.edits / max) * 38}" width="3.4" height="${(d.edits / max) * 38}" class="bar-edits"><title>${esc(`${d.day} · ${t('analytics.edits')}: ${d.edits}`)}</title></rect></g>`).join('');
  const page = app.ws.page(pageId);
  const v = C.verificationState(page);
  return `<div class="analytics">
    <div class="pop-section">${icon('analytics')}${esc(t('analytics.title'))}</div>
    <div class="analytics-totals"><span><b>${stats.views}</b><small><i class="key-views"></i>${esc(t('analytics.views'))}</small></span><span><b>${stats.edits}</b><small><i class="key-edits"></i>${esc(t('analytics.edits'))}</small></span><span><b>${stats.viewers}</b><small>${esc(t('analytics.viewers'))}</small></span></div>
    <svg class="analytics-chart" viewBox="0 0 240 42" preserveAspectRatio="none" role="img" aria-label="${esc(t('analytics.title'))}">${bars}</svg>
    <small class="muted">${esc(t('analytics.range'))} · ${esc(t('analytics.total', { views: stats.totalViews, edits: stats.totalEdits }))}</small>
    <div class="info-row">${icon('verified')}<span class="info-label">${esc(t('verify.title'))}</span><span class="info-value">${v ? esc(t(`verify.${v}`)) : '—'}</span></div>
    <div class="info-row">${icon('follow')}<span class="info-label">${esc(t('share.followers'))}</span><span class="info-value">${esc(C.followers(app.ws, pageId).map((id) => app.ws.memberName(id)).filter(Boolean).join(', ') || '—')}</span></div>
    <div class="info-row">${icon('share')}<span class="info-label">${esc(t('share.access'))}</span><span class="info-value">${esc(t(`share.level.${C.accessOf(app.ws, pageId)}`))}</span></div>
  </div>`;
}

// ───────────────────────── reminders

/** Checks reminders every half minute: due ones go to the Inbox, the status bar and the system's notifications. */
export function startReminders(app) {
  const tick = () => {
    const ws = app.ws;
    if (!ws) return;
    const due = C.dueReminders(ws);
    if (!due.length) return;
    ws.dirty = true;
    app.inboxChanged?.();
    for (const r of due) {
      const title = app.t('reminder.title');
      const body = `${r.text || ws.title(r.pageId, app.t('common.untitled'))} · ${formatDate(r.date, { language: app.lang() })}`;
      app.notify('info', `${title}: ${body}`);
      systemNotify(title, body);
    }
  };
  tick();
  return { tick, timer: setInterval(tick, 30_000) };
}

export function systemNotify(title, body) {
  const N = globalThis.Notification;
  if (!N) return;
  const show = () => { try { new N(title, { body, tag: `myconcept-${Date.now()}` }); } catch { /* not allowed here */ } };
  if (N.permission === 'granted') show();
  else if (N.permission === 'default') N.requestPermission?.().then((p) => { if (p === 'granted') show(); }).catch(() => {});
}

// ───────────────────────── e-mail

/** Sends the page through the system's mail program (its text in the message body). */
export function sendPageByMail(app, pageId) {
  const ws = app.ws;
  const page = ws.page(pageId);
  if (!page) return;
  const body = `${pageToText(ws, page, app.lang())}\n\n— MyConcept`;
  app.openExternal(mailtoUrl({ subject: ws.title(pageId, app.t('common.untitled')), body }));
}

/** An .eml file as a page: subject as title, sender / recipients / date, the message and its attachments. */
export function emlToPage(app, raw, parent = { type: 'workspace', section: 'private' }) {
  const ws = app.ws;
  const mail = parseEml(raw);
  const t = app.t;
  const blocks = [];
  const head = createBlock('callout', [`<b>${esc(t('mail.from'))}</b> ${esc(mail.from)}`, `<b>${esc(t('mail.to'))}</b> ${esc(mail.to)}`, `<b>${esc(t('mail.date'))}</b> ${esc(mail.date)}`].join('<br>'), { icon: '✉️' });
  blocks.push(head);
  if (mail.html) blocks.push(...htmlToBlocks(mail.html));
  else blocks.push(...mail.text.replace(/\r\n/g, '\n').split(/\n{2,}/).map((para) => createBlock('text', esc(para.trim()).replace(/\n/g, '<br>'))).filter((b) => plainText(b.text).trim()));
  for (const a of mail.attachments) {
    const src = ws.addFile({ name: a.name, type: a.type, size: Math.round(a.base64.length * 0.75), data: `data:${a.type};base64,${a.base64}` });
    blocks.push(createBlock(a.type.startsWith('image/') ? 'image' : 'file', '', a.type.startsWith('image/') ? { src } : { src, name: a.name }));
  }
  return ws.createPage({ parent, title: mail.subject || t('mail.noSubject'), icon: '✉️', blocks });
}
