// The "Live" tab of the bottom panel: the connection, and a table that says what each
// tag of the equipment means in the model, with the newest value next to the model's own.
import { BLOCK_TYPES } from '../sim/blocks.js';
import { referenceNames } from '../sim/model.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { fmtNum } from '../ui/charts.js';
import { defaultLive, LIVE_SECURITY, LIVE_USES } from './hub.js';

const INPUT_SKIP = new Set(['digits', 'opacity', 'min', 'max', 'width', 'height', 'inputs', 'outputs', 'cols', 'rows', 'size', 'thickness', 'reach', 'lanes', 'spacing', 'vehicleLength', 'levels', 'bays', 'spaces', 'fleet', 'invest']);
/** What a tag can set while the model runs: parameters, and numbers or times of the flow blocks. */
export function liveInputs(model) {
  const out = [];
  for (const b of model.blocks) {
    if (b.type === 'parameter' || BLOCK_TYPES[b.type].cat === 'sd') { if (b.type === 'parameter') out.push(b.name); continue; }
    if (['layout', 'fluid', 'agent', 'analysis'].includes(BLOCK_TYPES[b.type].cat)) continue;
    for (const p of BLOCK_TYPES[b.type].props) if (['number', 'int', 'dist'].includes(p.type) && !INPUT_SKIP.has(p.key) && (!p.when || p.when(b.props))) out.push(`${b.name}.${p.key}`);
  }
  return out;
}

const STATUS_ICON = { off: 'fUnplug', connecting: 'hourglass', on: 'fLive', waiting: 'warning' };
export const liveStatusText = (link) => [t(`live.status.${link.status}`), link.error ? (link.error.startsWith('live.') ? t(link.error) : link.error) : ''].filter(Boolean).join(' · ');

/** The cells that change with every message: [latest, model, difference]. */
export function liveCells(tag, link, modelValue) {
  const got = link.valueOf(tag); const v = got?.value ?? null;
  const latest = got ? (v != null ? `<b>${fmtNum(v, 4)}</b> <small class="muted">${e(new Date(got.at).toLocaleTimeString())}</small>` : `<span class="danger-text">${e(got.problem.startsWith('live.') ? t(got.problem) : got.problem)}</span>`) : '—';
  if (tag.use !== 'compare') return [latest, '—', '—'];
  const m = modelValue(tag.target); const diff = v != null && Number.isFinite(m) ? m - v : NaN;
  const share = Number.isFinite(diff) && Math.abs(v) > 1e-9 ? (diff / Math.abs(v)) * 100 : NaN;
  return [latest, Number.isFinite(m) ? fmtNum(m, 4) : '—', Number.isFinite(diff) ? `<span class="${Number.isFinite(share) && Math.abs(share) > 10 ? 'danger-text' : ''}">${diff > 0 ? '+' : ''}${fmtNum(diff, 4)}${Number.isFinite(share) ? ` (${share > 0 ? '+' : ''}${share.toFixed(1)}%)` : ''}</span>` : '—'];
}

export function liveTabHtml(model, link, { password = '', modelValue }) {
  const c = model.live ?? defaultLive(); const on = link.on; const lock = on ? 'disabled' : '';
  const box = (key, label, control) => `<label class="live-field live-${key}"><small>${e(label)}</small>${control}</label>`;
  const text = (key, value, extra = '') => `<input ${extra.includes('type=') ? '' : 'type="text"'} data-live="${key}" value="${e(value)}" spellcheck="false" autocomplete="off" ${extra} ${lock}/>`;
  const head = `<div class="live-head">
    ${box('kind', t('live.kind'), `<select data-live="kind" ${lock}><option value="mqtt" ${c.kind === 'mqtt' ? 'selected' : ''}>MQTT</option><option value="opcua" ${c.kind === 'opcua' ? 'selected' : ''}>OPC UA</option></select>`)}
    ${box('url', t('live.url'), text('url', c.url, `placeholder="${c.kind === 'opcua' ? 'opc.tcp://192.168.0.10:4840' : 'mqtt://192.168.0.10:1883'}"`))}
    ${box('user', t('live.user'), text('user', c.user))}
    ${box('password', t('live.password'), `<input type="password" data-live-password value="${e(password)}" autocomplete="off" title="${e(t('live.passwordHint'))}" ${lock}/>`)}
    ${c.kind === 'opcua' ? box('security', t('live.security'), `<select data-live="security" ${lock}>${LIVE_SECURITY.map((x) => `<option value="${x}" ${x === (c.security ?? 'none') ? 'selected' : ''}>${e(t(`live.security.${x}`))}</option>`).join('')}</select>`) : ''}
    ${c.kind === 'opcua' ? box('interval', t('live.interval'), `<input type="number" data-live="interval" data-unit="s" min="0.1" step="0.1" value="${e(c.interval)}" ${lock}/>`) : ''}
    <button class="small-button live-connect" data-command="${on ? 'liveDisconnect' : 'liveConnect'}">${icon(on ? 'fUnplug' : 'fPlug')}<span>${e(t(on ? 'live.disconnect' : 'live.connect'))}</span></button>
    <span class="live-status live-${link.status}" data-live-status>${icon(STATUS_ICON[link.status])}<span>${e(liveStatusText(link))}</span></span>
  </div>`;
  const tools = `<div class="live-tools">
    <button class="small-button" data-live-add>${icon('plus')}<span>${e(t('live.addTag'))}</span></button>
    <button class="small-button" data-live-search ${link.status === 'on' && !link.searching ? '' : 'disabled'}>${icon('search')}<span>${e(link.searching ? t('live.searching') : t('live.search'))}</span></button>
    <button class="small-button" data-command="realTimeSpeed" title="${e(t('live.realTimeHint'))}">${icon('clock')}<span>${e(t('action.realTimeSpeed'))}</span></button>
    ${c.kind === 'opcua' && c.security !== 'none' ? `<button class="small-button" data-command="liveCertificate" title="${e(t('live.certificateHint'))}">${icon('lock')}<span>${e(t('action.liveCertificate'))}</span></button>` : ''}
    <span class="muted">${e(link.found.length ? t('live.found', { n: link.found.length }) : t('live.hint'))}</span></div>`;
  const rows = c.tags.map((tag, i) => {
    const [latest, mine, diff] = liveCells(tag, link, modelValue); const cell = (k, extra) => `data-live-tag="${i}:${k}" ${extra}`;
    return `<tr><td><input type="text" ${cell('address', 'list="live-found"')} value="${e(tag.address)}" title="${e(tag.address)}" spellcheck="false" placeholder="${c.kind === 'opcua' ? 'ns=2;s=Line1.Speed' : 'line1/cnc1/time'}"/></td>
      <td><input type="text" ${cell('field', '')} value="${e(tag.field)}" spellcheck="false" placeholder="motor.speed"/></td>
      <td><input type="number" step="any" ${cell('factor', '')} data-unit="×" value="${e(tag.factor)}"/></td>
      <td><select ${cell('use', '')}>${LIVE_USES.map((u) => `<option value="${u}" ${u === tag.use ? 'selected' : ''}>${e(t(`live.use.${u}`))}</option>`).join('')}</select></td>
      <td>${tag.use === 'show' ? '<span class="muted">—</span>' : `<input type="text" ${cell('target', `list="${tag.use === 'set' ? 'live-inputs' : 'ref-names'}"`)} value="${e(tag.target)}" spellcheck="false" placeholder="${tag.use === 'set' ? 'CNC1.time' : 'CNC1.utilization'}"/>`}</td>
      <td data-live-cell="${i}:0">${latest}</td><td data-live-cell="${i}:1">${mine}</td><td data-live-cell="${i}:2">${diff}</td>
      <td><button class="icon-button" data-live-del="${i}" title="${e(t('action.delete'))}">${icon('close')}</button></td></tr>`;
  }).join('');
  const list = (id, items) => `<datalist id="${id}">${items.map((x) => `<option value="${e(x.id ?? x)}">${e(x.name ?? '')}</option>`).join('')}</datalist>`;
  const table = c.tags.length ? `<div class="live-scroll"><table class="exp-table live-table"><thead><tr>${['address', 'field', 'factor', 'use', 'target', 'latest', 'model', 'difference'].map((k) => `<th>${e(t(`live.col.${k}`))}</th>`).join('')}<th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="bottom-empty live-empty">${icon('fLive')}<span>${e(t('live.empty'))}</span></div>`;
  return `<div class="live-view">${head}${tools}${table}${list('live-found', link.found)}${list('live-inputs', liveInputs(model))}</div>`;
}

/** Tags whose target the model does not have: their row numbers. */
export function wrongTargets(model) {
  const inputs = new Set(liveInputs(model)); const names = referenceNames(model);
  return (model.live?.tags ?? []).flatMap((tag, i) => (tag.use === 'show' || !tag.address ? [] : (tag.use === 'set' ? inputs.has(tag.target) : names.has(tag.target)) ? [] : [i + 1]));
}
