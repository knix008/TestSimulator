import React, { useEffect, useMemo, useState } from 'react';
import { Section, Check, SelectField, RangeField, NumberField, Seg } from './Form.jsx';
import {
  IconBrush, IconDrops, IconMesh, IconUnwrap, IconRuler, IconBone, IconCheckList, IconBandage, IconSplit, IconPedestal, IconRelief,
  IconWand, IconImage, IconClose, IconSearch, IconAlert, IconCheck,
} from './Icons.jsx';
import { TOOLS, TOOL_GROUPS, RELIEF_SIZES, toolById, toolValues } from '../lib/tasks.js';
import { MemoryNote } from './CreatePanel.jsx';

export const TOOL_ICONS = {
  retexture: IconBrush, colors: IconDrops, remesh: IconMesh, unwrap: IconUnwrap, resize: IconRuler, rig: IconBone,
  'print-check': IconCheckList, 'print-repair': IconBandage, split: IconSplit, base: IconPedestal, relief: IconRelief,
};
const STYLES = ['none', 'realistic', 'cartoon', 'low-poly', 'clay', 'voxel', 'anime', 'sculpture', 'toy', 'metal', 'wood'];

function LookPicture({ look, onPick, onClear, label, t }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!look) { setUrl(''); return undefined; }
    const u = URL.createObjectURL(new Blob([look.data]));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [look]);
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="look-row">
        {url ? <img src={url} alt={look.name} /> : null}
        <button className="btn small" onClick={onPick}><IconImage size={14} /> {look ? look.name : t('tools.lookNone')}</button>
        {look ? <button className="icon-btn" onClick={onClear} title={t('tools.lookClear')} aria-label={t('tools.lookClear')}><IconClose size={13} /></button> : null}
      </div>
    </div>
  );
}

function Option({ o, value, onChange, look, onPickLook, onClearLook, unit, t }) {
  const label = t(`tools.opt.${o.label || o.key}`);
  if (o.type === 'text') {
    return (
      <label className="field">
        <span className="field-label">{label}</span>
        <textarea className="input" rows={3} maxLength={800} value={value} disabled={!!look} placeholder={t('tools.promptHint')} onChange={(e) => onChange(e.target.value)} />
      </label>
    );
  }
  if (o.type === 'image') return <LookPicture look={look} onPick={onPickLook} onClear={onClearLook} label={label} t={t} />;
  if (o.type === 'style') return <SelectField label={label} value={value} disabled={!!look} options={STYLES.map((v) => ({ value: v, label: t(`make.styles.${v}`) }))} onChange={onChange} />;
  if (o.type === 'bool') return <Check label={label} checked={value} onChange={onChange} />;
  if (o.type === 'select') {
    const options = o.choices.map((c) => ({ value: c, label: o.plain ? `${c} ${o.plain}` : t(`tools.choice.${c}`) }));
    return o.choices.length <= 2
      ? <Seg label={label} value={value} options={options} onChange={onChange} />
      : <SelectField label={label} value={value} options={options} onChange={(v) => onChange(o.plain ? Number(v) : v)} />;
  }
  if (o.key === 'size') return <NumberField label={label} value={value} min={o.min} max={o.max} step={o.step} unit={unit} onChange={onChange} />;
  return <RangeField label={label} value={value} min={o.min} max={o.max} step={o.step} unit={o.unit || ''} onChange={onChange} />;
}

function PrintReport({ report, onRepair, busy, t }) {
  const c = (k) => t(`tools.check.${k}`);
  const rows = [
    [c('size'), `${report.sizeMm.join(' × ')} mm`, true],
    [c('watertight'), report.watertight ? c('yes') : c('no'), report.watertight],
    [c('holes'), report.openEdges.toLocaleString(), report.openEdges === 0],
    [c('bodies'), report.parts.toLocaleString(), report.parts === 1],
    [c('minWall'), `${report.minWallMm} mm`, true],
    [c('thinnest'), report.thinnestMm === null ? '—' : `${report.thinnestMm} mm`, report.thinnestMm === null || report.thinnestMm >= report.minWallMm],
    [c('thin'), `${(report.thinShare * 100).toFixed(1)} %`, report.thinShare < 0.02],
    [c('overhang'), `${(report.overhangShare * 100).toFixed(1)} %`, true],
    [c('volume'), `${report.volumeCm3} cm³`, true],
  ];
  return (
    <Section title={t('tools.report')}>
      <p className={`panel-note ${report.ok ? '' : 'warn'}`}>{report.ok ? <IconCheck size={13} /> : <IconAlert size={13} />} {report.ok ? c('ok') : c('bad')}</p>
      <dl className="info-dl print-report">
        {rows.map(([k, v, good]) => (
          <div key={k} className={`info-row${good ? '' : ' bad'}`}><dt>{k}</dt><dd title={v}>{v}</dd></div>
        ))}
      </dl>
      {report.ok ? null : <button className="btn small full" onClick={onRepair} disabled={busy}><IconBandage size={14} /> {c('repair')}</button>}
    </Section>
  );
}

// The right panel's tools: everything that turns a finished model (or, for
// the relief, the input picture) into another one. The options of each come
// from the table in lib/tasks.js.
export default function ToolsTab({
  settings, onSettings, info, health, hasModel, hasImage, busy, report, markers, look, onPickLook, onClearLook, onRun, onFindJoints, quads, onSaveQuads, t, lang,
}) {
  const tool = toolById(settings.make.tool);
  const values = toolValues(tool, settings.toolOptions[tool.id]);
  const set = (p) => onSettings((s) => ({ ...s, toolOptions: { ...s.toolOptions, [tool.id]: { ...s.toolOptions[tool.id], ...p } } }));
  const missing = tool.needs === 'image' ? !hasImage : !hasModel;
  const online = !!health && settings.backend !== 'stability';
  const clips = info?.clips?.[values.skeleton] || [];
  const chosen = useMemo(() => (settings.toolOptions.rig?.clips || ['idle', 'walk', 'run', 'wave']).filter((c) => clips.some((x) => x.id === c)), [settings.toolOptions.rig, clips]);
  const unit = settings.view.units === 'none' ? '' : settings.view.units;
  const empty = tool.id === 'retexture' && !look && !values.prompt.trim();
  const run = (id = tool.id) => {
    if (id !== tool.id) { onRun(id, toolValues(toolById(id), settings.toolOptions[id])); return; }
    onRun(id, tool.id === 'rig' ? { ...values, clips: chosen.join(','), markers: markers?.skeleton === values.skeleton ? JSON.stringify(markers.markers) : '' } : values);
  };

  return (
    <div className="info-body">
      {TOOL_GROUPS.map((g) => (
        <div key={g} className="tool-group">
          <span className="field-label">{t(`tools.group.${g}`)}</span>
          <div className="tool-grid">
            {TOOLS.filter((x) => x.group === g).map((x) => {
              const Icon = TOOL_ICONS[x.id];
              return (
                <button key={x.id} className={`tool-tile${x.id === tool.id ? ' active' : ''}`} onClick={() => onSettings((s) => ({ ...s, make: { ...s.make, tool: x.id } }))}
                  title={t(`tools.tip.${x.id}`)} aria-pressed={x.id === tool.id} data-tool={x.id}>
                  <Icon size={20} /><span>{t(`tools.name.${x.id}`)}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}

      <Section title={t(`tools.name.${tool.id}`)}>
        <p className="panel-note">{t(`tools.tip.${tool.id}`)}</p>
        {tool.presets ? (
          <Seg label={t('tools.presets')} value={values.faces} options={tool.presets.map((n) => ({ value: n, label: `${n / 1000}K` }))} onChange={(v) => set({ faces: v })} />
        ) : null}
        {tool.options.map((o) => (
          <Option key={o.key} o={o} value={values[o.key]} t={t} unit={unit} look={look} onPickLook={onPickLook} onClearLook={onClearLook}
            onChange={(v) => set(tool.id === 'relief' && o.key === 'product' ? { product: v, ...RELIEF_SIZES[v] } : { [o.key]: v })} />
        ))}

        {tool.id === 'rig' ? (
          <div className="field">
            <span className="field-label">{t('tools.clips')} · {chosen.length}</span>
            <div className="clip-grid">
              {clips.map((c) => (
                <Check key={c.id} label={c.name[lang] || c.name.en} checked={chosen.includes(c.id)} disabled={!chosen.includes(c.id) && chosen.length >= 10}
                  onChange={(on) => set({ clips: on ? [...chosen, c.id] : chosen.filter((x) => x !== c.id) })} />
              ))}
            </div>
            <button className="btn small full" onClick={() => onFindJoints(values.skeleton)} disabled={busy || missing || !online} data-find-joints><IconSearch size={14} /> {t('tools.detect')}</button>
            {markers?.skeleton === values.skeleton ? <p className="panel-note">{t('tools.detectNote')}</p> : null}
          </div>
        ) : null}

        {!online ? <p className="panel-note warn">{t('make.engineOnly')}</p> : missing ? <p className="panel-note">{t(tool.needs === 'image' ? 'tools.noImage' : 'tools.noModel')}</p> : null}
        {tool.id === 'retexture' ? <MemoryNote health={health} t={t} /> : null}
        {tool.id === 'retexture' && info && !info.tools.trellis2.installed ? <p className="panel-note warn">{t('make.firstUse', { gb: ((info.tools.trellis2.download + (look ? 0 : info.tools.image.download)) / 1e9).toFixed(1) })}</p> : null}
        <div className="btn-one">
          <button className="btn primary" onClick={() => run()} disabled={busy || missing || !online || empty || (tool.id === 'rig' && !chosen.length)} data-tool-run><IconWand size={15} /> {t('tools.apply')}</button>
        </div>
        {tool.id === 'remesh' && quads ? <button className="btn small full" onClick={onSaveQuads}><IconMesh size={14} /> {t('tools.quadsSaved')}</button> : null}
      </Section>

      {tool.id === 'print-check' && report ? <PrintReport report={report} onRepair={() => run('print-repair')} busy={busy} t={t} /> : null}
    </div>
  );
}
