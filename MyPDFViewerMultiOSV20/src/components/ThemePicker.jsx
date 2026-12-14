import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconTrash, IconTheme, IconPlus, IconSave, IconCancel, IconMoon, IconSun } from './Icons.jsx';
import {
  DEFAULT_CUSTOM_COLORS, MAX_CUSTOM_THEMES, THEME_KINDS,
  normalizeCustomTheme, normalizeCustomThemes, newCustomThemeId,
  parseHex, pickerThemeFromCustom, themesByKind,
} from '../lib/themes.js';

function Swatch({ bars, small }) {
  return (
    <span className={`theme-swatch${small ? ' small' : ''}`}>
      {bars.map((c, i) => <i key={i} style={{ background: c }} />)}
    </span>
  );
}

function ThemeRow({ theme, current, onPick, label }) {
  return (
    <button
      className={`dd-item${current === theme.id ? ' active' : ''}`}
      onClick={() => onPick(theme.id)}
      title={label}
      role="option"
      aria-selected={current === theme.id}
    >
      <Swatch bars={theme.bars} small />
      <span className="dd-name wide">{label}</span>
    </button>
  );
}

// What the detached theme popup sends instead of a theme id when its
// "Custom themes…" button is pressed: the main window opens Settings → Theme.
export const CUSTOM_THEME_ACTION = '__custom-theme__';

// The theme list used by the toolbar dropdown and the detached theme popup.
// At the TOP: the user's own themes ("Custom themes", always shown — with a
// note while there are none) and the "Custom theme settings…" button that
// opens Settings → Theme. Below: the built-in Dark / Light columns.
export function ThemeMenu({ current, onPick, labelledBy, customThemes = [], onCustomize }) {
  const { t } = useTranslation();
  const customs = normalizeCustomThemes(customThemes).map(pickerThemeFromCustom);
  return (
    <>
    <div className="theme-menu-top" data-theme-custom-col>
      <div className="theme-col-title">{t('settings.themeCustomList')}</div>
      {customs.length ? (
        <ul className="dd-list themes custom" role="listbox" aria-label={t('settings.themeCustomList')}>
          {customs.map((th) => (
            <li key={th.id}>
              <ThemeRow theme={th} current={current} onPick={onPick} label={th.name} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="dd-empty theme-custom-empty">{t('settings.themeCustomNone')}</p>
      )}
      {onCustomize ? (
        <button
          type="button"
          className="dd-item theme-customize"
          onClick={onCustomize}
          title={t('settings.themeCustomizeTip')}
          data-theme-customize
        >
          <IconTheme size={15} />
          <span className="dd-name wide">{t('settings.themeCustomize')}</span>
        </button>
      ) : null}
    </div>
    <div className="theme-cols" role="listbox" aria-label={labelledBy || t('toolbar.theme')}>
      {THEME_KINDS.map((kind) => (
        <div key={kind} className="theme-col">
          <div className="theme-col-title">{t(kind === 'dark' ? 'settings.themeDark' : 'settings.themeLight')}</div>
          <ul className="dd-list themes">
            {themesByKind(kind).map((th) => (
              <li key={th.id}>
                <ThemeRow theme={th} current={current} onPick={onPick} label={th.id} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
    </>
  );
}

// Classified chip grids for the settings window.
export function ThemeChipGroups({ current, onPick }) {
  const { t } = useTranslation();
  return (
    <div className="theme-groups">
      {THEME_KINDS.map((kind) => (
        <section key={kind} className="theme-group">
          <h5 className="theme-group-title">{t(kind === 'dark' ? 'settings.themeDark' : 'settings.themeLight')}</h5>
          <div className="theme-grid kind">
            {themesByKind(kind).map((th) => (
              <button
                key={th.id}
                className={`theme-chip${current === th.id ? ' active' : ''}`}
                onClick={() => onPick(th.id)}
                title={th.id}
              >
                <Swatch bars={th.bars} />
                <span className="theme-name">{th.id}</span>
                {current === th.id ? <IconCheck size={13} /> : null}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

const COLOR_FIELDS = [
  ['bg', 'settings.themeBg'],
  ['panel', 'settings.themePanel'],
  ['text', 'settings.themeText'],
  ['accent', 'settings.themeAccent'],
];

function toDraft(theme, fallbackName) {
  const next = normalizeCustomTheme({
    ...theme,
    name: theme?.name || fallbackName,
    kind: theme?.kind === 'light' ? 'light' : 'dark',
    colors: theme?.colors || DEFAULT_CUSTOM_COLORS[theme?.kind === 'light' ? 'light' : 'dark'],
  });
  return next;
}

// Compact create / edit panel for user-defined palettes.
export function CustomThemeEditor({ themes = [], current, onCommit }) {
  const { t } = useTranslation();
  const list = normalizeCustomThemes(themes);
  const [draft, setDraft] = useState(null);
  const fallbackName = t('settings.themeCustomName');

  const startAdd = () => {
    if (list.length >= MAX_CUSTOM_THEMES) return;
    setDraft(toDraft({
      id: newCustomThemeId(),
      name: fallbackName,
      kind: 'dark',
      colors: { ...DEFAULT_CUSTOM_COLORS.dark },
    }, fallbackName));
  };

  const save = () => {
    if (!draft) return;
    const next = normalizeCustomTheme({
      ...draft,
      name: draft.name.trim() || fallbackName,
    });
    if (!next) return;
    const exists = list.some((item) => item.id === next.id);
    if (!exists && list.length >= MAX_CUSTOM_THEMES) return;
    const customThemes = exists
      ? list.map((item) => (item.id === next.id ? next : item))
      : [...list, next];
    onCommit({ customThemes, theme: next.id });
    setDraft(null);
  };

  const remove = (id) => {
    const customThemes = list.filter((item) => item.id !== id);
    onCommit({ customThemes, theme: current === id ? 'dark' : current });
    if (draft?.id === id) setDraft(null);
  };

  const setColor = (key, value) => {
    const hex = parseHex(value);
    if (!hex) return;
    setDraft((prev) => (prev ? { ...prev, colors: { ...prev.colors, [key]: hex } } : prev));
  };

  return (
    <section className="sgroup">
      <div className="theme-custom-head">
        <h4>{t('settings.themeCustom')}</h4>
        <button
          type="button"
          className="btn"
          disabled={list.length >= MAX_CUSTOM_THEMES}
          onClick={startAdd}
          title={t('settings.themeAdd')}
        >
          <IconPlus size={15} />{t('settings.themeAdd')}
        </button>
      </div>
      {list.length ? (
        <div className="theme-grid custom">
          {list.map((th) => {
            const pick = pickerThemeFromCustom(th);
            return (
              <div key={th.id} className={`theme-chip custom${current === th.id ? ' active' : ''}`}>
                <button
                  type="button"
                  className="theme-chip-pick"
                  onClick={() => {
                    onCommit({ theme: th.id });
                    setDraft({ ...th });
                  }}
                  title={th.name}
                >
                  <Swatch bars={pick.bars} />
                  <span className="theme-name">{th.name}</span>
                  {current === th.id ? <IconCheck size={13} /> : null}
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => remove(th.id)}
                  title={t('settings.themeDelete')}
                  aria-label={t('settings.themeDelete')}
                >
                  <IconTrash size={13} />
                </button>
              </div>
            );
          })}
        </div>
      ) : (draft ? null : <p className="theme-custom-empty" data-custom-theme-empty>{t('settings.themeCustomEmpty')}</p>)}
      {draft ? (
        <div className="theme-editor">
          <label className="field">
            <span className="field-label">{t('settings.themeName')}</span>
            <input
              className="input"
              value={draft.name}
              maxLength={24}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <div className="row seg-row seg-fill">
            {THEME_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className={`btn seg${draft.kind === kind ? ' active' : ''}`}
                onClick={() => setDraft({
                  ...draft,
                  kind,
                  colors: list.some((item) => item.id === draft.id)
                    ? draft.colors
                    : { ...DEFAULT_CUSTOM_COLORS[kind] },
                })}
              >
                {kind === 'dark' ? <IconMoon size={15} /> : <IconSun size={15} />}
                {t(kind === 'dark' ? 'settings.themeDark' : 'settings.themeLight')}
              </button>
            ))}
          </div>
          <div className="theme-colors">
            {COLOR_FIELDS.map(([key, label]) => (
              <label key={key} className="theme-color">
                <span>{t(label)}</span>
                <input
                  type="color"
                  value={draft.colors[key]}
                  onChange={(e) => setColor(key, e.target.value)}
                  title={t(label)}
                  aria-label={t(label)}
                />
              </label>
            ))}
          </div>
          <div className="theme-editor-actions">
            <button type="button" className="btn primary" onClick={save}><IconSave size={15} />{t('settings.themeSave')}</button>
            <button type="button" className="btn" onClick={() => setDraft(null)}><IconCancel size={15} />{t('settings.themeCancel')}</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
