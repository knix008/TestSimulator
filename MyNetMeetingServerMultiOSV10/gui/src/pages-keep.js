// The page "Clips and documents" (what people put on the server beside meetings) and the page "Retention"
// (how long things are kept, what is held, and what went). pages.js gives its row and button makers (`ui`).
import { formatBytes, getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml } from './ui/dom.js';
import { openPopup } from './ui/popups.js';

const h = escapeHtml;
const when = (ms) => new Date(ms).toLocaleString(getLanguage(), { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const length = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Who can open it: everyone here, whoever has the link, so many people, or its owner only. */
function reach(x) {
  const parts = [];
  if (x.everyone) parts.push(t('content.everyone'));
  if (x.link) parts.push(t('content.link'));
  if (x.people) parts.push(t('unit.peopleN', { n: x.people }));
  return parts.join(', ') || t('content.ownerOnly');
}

const held = (x) => (x.held ? `<i class="mark" title="${h(t('holds.isHeld'))}">${icon('lock')}</i>` : '');

export function contentPageHtml(app, ui) {
  const clips = app.state.clips ?? [];
  const docs = app.state.docs ?? [];
  const empty = (glyph, key) => `<div class="row empty">${icon(glyph)}<span>${h(t(key))}</span></div>`;
  const table = (name, heads, rows) => `<div class="list-table ${name}"><div class="list-head">${heads.map((k) => `<span>${k ? h(t(k)) : ''}</span>`).join('')}</div>${rows.join('')}</div>`;
  const trash = (action, x) => `<span class="row-buttons">${ui.iconButton(action, 'trash', t(x.held ? 'holds.isHeld' : 'action.delete'), { value: x.id, cls: 'danger', disabled: x.held })}</span>`;
  const total = clips.reduce((n, c) => n + c.bytes, 0);
  return `<div class="page-cards one">
    <section class="page-card wide" data-card="clips"><h3>${icon('tutorialVideo')}<span>${h(t('content.clips'))}</span><span class="nav-count">${clips.length}</span><span class="grow"></span><span class="muted">${h(formatBytes(total))}</span>${ui.button('go-storage', 'gear', t('content.settings'))}</h3>
      ${clips.length ? table('clips', ['content.title', 'content.by', 'content.reach', 'content.size', 'content.at', ''], clips.map((c) => `<div class="list-row" data-clip="${h(c.id)}">
        <span class="name-cell" title="${h(c.title)}">${icon('tutorialVideo')}<b>${h(c.title)}</b>${held(c)}</span><span title="${h(c.by)}">${h(c.by)}</span><span title="${h(reach(c))}">${h(reach(c))}</span>
        <span>${h(`${length(c.ms)} · ${formatBytes(c.bytes)}`)}</span><span>${h(when(c.at))}</span>${trash('clip-delete', c)}</div>`)) : empty('tutorialVideo', 'content.noClips')}</section>
    <section class="page-card wide" data-card="docs"><h3>${icon('notes')}<span>${h(t('content.docs'))}</span><span class="nav-count">${docs.length}</span></h3>
      ${docs.length ? table('docs', ['content.title', 'content.by', 'content.reach', 'content.size', 'content.changed', ''], docs.map((d) => `<div class="list-row" data-doc="${h(d.id)}">
        <span class="name-cell" title="${h(d.title)}">${icon('notes')}<b>${h(d.title || t('content.untitled'))}</b>${held(d)}</span><span title="${h(d.by)}">${h(d.by)}</span><span title="${h(reach(d))}">${h(reach(d))}</span>
        <span>${h(t('content.chars', { n: d.chars.toLocaleString(getLanguage()) }))}</span><span title="${h(d.changedBy)}">${h(when(d.at))}</span>${trash('doc-delete', d)}</div>`)) : empty('notes', 'content.noDocs')}
    <p class="page-note">${icon('info')}<span>${h(t('note.content'))}</span></p></section></div>`;
}

/** The rules: the setting of each, what it counts in (retention's `due` and `kept`), and its glyph. */
export const RULES = [
  ['keepRecordingsDays', 'recordings', 'cloudRecord'], ['keepTeamChatDays', 'messages', 'chat'], ['keepHistoryDays', 'history', 'recent'],
  ['keepSurveysDays', 'surveys', 'reportData'], ['keepClipsDays', 'clips', 'tutorialVideo'],
];
const KIND_ICONS = { all: 'shieldLock', person: 'user', channel: 'chat', meeting: 'meetingInfo', recording: 'cloudRecord', clip: 'tutorialVideo', doc: 'notes' };

/** What the rules would delete now, in the words of one rule's row. */
export function dueWords(app, cfg, key, what) {
  const r = app.state.retention;
  if (!r) return ['', ''];
  const kept = t('retention.keptN', { n: r.kept[what].toLocaleString(getLanguage()) });
  if (!cfg[key]) return [`${kept} · ${t('retention.forEver')}`, 'info'];
  const n = r.due[what];
  return [`${kept} · ${n ? t('retention.dueN', { n: n.toLocaleString(getLanguage()) }) : t('retention.dueNone')}`, n ? 'warn' : 'ok'];
}

export function retentionCards(app, cfg, { card, F, button, iconButton }) {
  const r = app.state.retention ?? { holds: [], log: [], due: {}, kept: {} };
  const rule = ([key, what, glyph]) => [
    F.num(key, glyph, 0, key === 'keepRecordingsDays' ? 3650 : 36500, { unit: 'unit.daysZero' }),
    F.custom(`due-${what}`, () => { const [text, kind] = dueWords(app, cfg, key, what); return `<div class="row due-row"><span class="row-label"></span><span class="row-control"><span class="badge ${kind}" data-due="${what}">${h(text)}</span></span></div>`; }),
  ];
  const holds = r.holds.length ? `<div class="list-table holds"><div class="list-head">${['holds.what', 'holds.reason', 'holds.by', ''].map((k) => `<span>${k ? h(t(k)) : ''}</span>`).join('')}</div>${r.holds.map((x) => `<div class="list-row" data-hold="${h(x.id)}">
      <span class="name-cell" title="${h(x.name)}">${icon(KIND_ICONS[x.kind] ?? 'lock')}<span class="muted">${h(t(`holds.kind.${x.kind}`))}</span><b>${h(x.name)}</b></span><span title="${h(x.reason)}">${h(x.reason || '—')}</span>
      <span title="${h(when(x.at))}">${h(`${x.by} · ${when(x.at)}`)}</span><span class="row-buttons">${iconButton('hold-lift', 'lockOpen', t('holds.lift'), { value: x.id, cls: 'danger' })}</span></div>`).join('')}</div>`
    : `<div class="row empty">${icon('lockOpen')}<span>${h(t('holds.none'))}</span></div>`;
  const log = r.log.length ? `<div class="list-table keep-log">${r.log.map((e) => `<div class="list-row"><span class="muted">${h(when(e.at))}</span><span title="${h(e.name)}">${h(t(`retention.log.${e.what}`, { n: e.count, name: e.name || t('holds.kind.all') }))}</span><span class="muted">${h(e.by || t('retention.byRules'))}</span></div>`).join('')}</div>`
    : `<div class="row empty">${icon('log')}<span>${h(t('retention.noLog'))}</span></div>`;
  return [
    card('rules', 'hourglass', [...RULES.flatMap(rule), F.note('note.rules')], cfg, { wide: true }),
    card('holds', 'lock', [F.custom('holdList', () => holds), F.note('note.holds')], cfg, { wide: true, extra: button('hold-add', 'lock', t('holds.add')) }),
    card('keepLog', 'log', [F.custom('keepLogList', () => log)], cfg, { wide: true }),
  ];
}

/** A hold to put on: on what, which one, and why. `targets`: holdTargets. Resolves with addHold's arguments or null. */
export function holdPopup(app, targets) {
  const kinds = Object.keys(KIND_ICONS);
  const row = (glyph, text, control, name) => `<div class="row" data-row="${name}"><span class="row-label">${icon(glyph)}<span>${h(text)}</span></span><span class="row-control">${control}</span></div>`;
  const popup = openPopup({
    kind: 'hold',
    title: t('holds.add'),
    glyph: 'lock',
    width: 620,
    height: 560,
    className: 'hold-popup',
    body: `<p class="popup-hint">${icon('info')}<span>${h(t('holds.hint'))}</span></p>
      ${row('layers', t('holds.what'), `<select data-h="kind" aria-label="${h(t('holds.what'))}">${kinds.map((k) => `<option value="${k}" data-icon="${KIND_ICONS[k]}" ${k === 'person' ? 'selected' : ''}>${h(t(`holds.kind.${k}`))}</option>`).join('')}</select>`, 'kind')}
      ${row('search', t('holds.find'), `<input type="search" data-h="find" aria-label="${h(t('holds.find'))}" />`, 'find')}
      <div class="hold-list" role="radiogroup" data-hold-list></div>
      ${row('edit', t('holds.reason'), `<input type="text" data-h="reason" maxlength="300" placeholder="${h(t('holds.reason.placeholder'))}" aria-label="${h(t('holds.reason'))}" />`, 'reason')}
      <p class="popup-error" data-error hidden></p>`,
    foot: `<span class="grow"></span><button class="button" data-action="close">${icon('close')}<span>${h(t('action.cancel'))}</span></button><button class="button primary" data-ok>${icon('lock')}<span>${h(t('holds.add'))}</span></button>`,
    onMount(el, p) {
      const f = (k) => el.querySelector(`[data-h="${k}"]`);
      const list = el.querySelector('[data-hold-list]');
      const error = el.querySelector('[data-error]');
      let chosen = '';
      const draw = () => {
        const kind = f('kind').value;
        const words = f('find').value.trim().toLowerCase();
        f('find').disabled = kind === 'all';
        error.hidden = true;
        if (kind === 'all') { list.innerHTML = `<p class="muted">${h(t('holds.allHint'))}</p>`; return; }
        const found = (targets[kind] ?? []).filter((x) => !words || x.name.toLowerCase().includes(words));
        list.innerHTML = found.length ? found.slice(0, 200).map((x) => `<label class="member-line"><input type="radio" name="hold-target" value="${h(x.id)}" ${x.id === chosen ? 'checked' : ''} />${icon(KIND_ICONS[kind])}<b title="${h(x.name)}">${h(x.name)}</b></label>`).join('') : `<p class="muted">${h(t('holds.nothing'))}</p>`;
      };
      draw();
      f('kind').addEventListener('change', () => { chosen = ''; draw(); });
      f('find').addEventListener('input', draw);
      list.addEventListener('change', (event) => { chosen = event.target.value; error.hidden = true; });
      el.querySelector('[data-ok]').addEventListener('click', () => {
        const kind = f('kind').value;
        if (kind !== 'all' && !chosen) { error.textContent = t('holds.choose'); error.hidden = false; return; }
        p.close({ kind, target: kind === 'all' ? '' : chosen, reason: f('reason').value.trim() });
      });
    },
  });
  return popup.result;
}
