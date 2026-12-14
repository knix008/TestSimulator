import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Modal from './Modal.jsx';
import {
  IconSettings, IconTrash, IconFolder, IconFlag, IconText, IconTheme, IconEye, IconHome, IconCopy,
  IconMinus, IconPlus, IconBold, IconItalic, IconUnderline, IconReset, IconClose, IconImage,
  IconFitPage, IconFitWidth, IconFitHeight, IconActual, IconPageSingle, IconPageContinuous, IconPageSpread,
  IconEffectNone, IconEffectFade, IconEffectSlide, IconEffectFlip,
} from './Icons.jsx';
import { LANGUAGES } from '../i18n.js';
import { CustomThemeEditor, ThemeChipGroups } from './ThemePicker.jsx';
import { getSystemFonts } from '../lib/fonts.js';
import { DEFAULT_SETTINGS, FONT_SIZE_MAX, FONT_SIZE_MIN, stepFontSize } from '../lib/settings.js';
import { IMAGE_FORMATS } from '../lib/image.js';
import { isDesktop, appInfo } from '../lib/platform.js';
import { FIT_ZOOM_MODES, zoomModeLabelKey } from '../lib/view.js';
import BackgroundPicker from './BackgroundPicker.jsx';

const TABS = ['appearance', 'theme', 'viewer', 'start', 'copy', 'files'];
// Every button in the window carries an icon: the tabs, the choices, the steppers.
const TAB_ICONS = { appearance: IconText, theme: IconTheme, viewer: IconEye, start: IconHome, copy: IconCopy, files: IconFolder };
const FIT_ICONS = { 'fit-page': IconFitPage, 'fit-width': IconFitWidth, 'fit-height': IconFitHeight, actual: IconActual };
const EFFECT_ICONS = { none: IconEffectNone, fade: IconEffectFade, slide: IconEffectSlide, flip: IconEffectFlip };
const Fit = ({ mode }) => { const I = FIT_ICONS[mode] || IconFitPage; return <I size={15} />; };

// Every application setting lives here. Changes apply immediately (and are
// persisted by App), so there is no OK/Apply dance.
export default function SettingsDialog({ open, settings, onChange, onClose, onPickOpenDir, onClearDirs, onReset, initialTab = 'appearance' }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState(TABS.includes(initialTab) ? initialTab : 'appearance');
  // Each opening starts on the tab it was opened for.
  useEffect(() => {
    if (open) setTab(TABS.includes(initialTab) ? initialTab : 'appearance');
  }, [open, initialTab]);
  const [fonts, setFonts] = useState([]);
  const [storagePath, setStoragePath] = useState('');

  useEffect(() => {
    if (!open) return;
    getSystemFonts().then(setFonts).catch(() => setFonts([]));
    if (isDesktop) appInfo().then((i) => setStoragePath(i.userData || '')).catch(() => {});
  }, [open]);

  const set = (patch) => onChange({ ...settings, ...patch });

  const previewStyle = useMemo(() => ({
    fontFamily: settings.fontFamily ? `'${settings.fontFamily}'` : undefined,
    fontSize: `${settings.fontSize}px`,
    fontWeight: settings.fontWeight,
    fontStyle: settings.fontStyle,
    textDecoration: settings.fontUnderline ? 'underline' : 'none',
  }), [settings]);

  if (!open) return null;

  return (
    <Modal
      open
      title={t('settings.title')}
      icon={IconSettings}
      onClose={onClose}
      width={780}
      className="settings-modal"
      closeLabel={t('settings.close')}
      footer={(
        <>
          <button className="btn danger-ghost" onClick={() => {
            if (window.confirm(t('settings.resetConfirm'))) onReset();
          }}>
            <IconReset size={16} />{t('settings.resetAll')}
          </button>
          <div className="spacer" />
          <button className="btn primary" onClick={onClose} data-autofocus><IconClose size={16} />{t('settings.close')}</button>
        </>
      )}
    >
      <div className="tabs">
        {TABS.map((id) => (
          <button
            key={id}
            className={`tab${tab === id ? ' active' : ''}`}
            onClick={() => setTab(id)}
            title={t(`settings.tabs.${id}`)}
          >
            {React.createElement(TAB_ICONS[id], { size: 15 })}{t(`settings.tabs.${id}`)}
          </button>
        ))}
      </div>

      {/* All tabs stay in the layout (stacked) so the dialog never changes size. */}
      <div className="settings-pane">
        <div className={`settings-panel${tab === 'appearance' ? ' on' : ''}`} aria-hidden={tab !== 'appearance'} {...(tab !== 'appearance' ? { inert: '' } : {})}>
          <div className="settings-split">
            <div className="settings-side">
              <section className="sgroup">
                <h4>{t('settings.language')}</h4>
                <div className="row seg-row seg-fill">
                  {LANGUAGES.map((lng) => (
                    <button
                      key={lng.id}
                      className={`btn seg${settings.lang === lng.id ? ' active' : ''}`}
                      onClick={() => set({ lang: lng.id })}
                      title={lng.native}
                    >
                      <IconFlag lang={lng.id} size={16} />
                      {lng.native}
                    </button>
                  ))}
                </div>
              </section>
            </div>

            <div className="settings-side">
              <section className="sgroup">
                <h4>{t('settings.font')}</h4>
                <label className="field">
                  <span className="field-label">
                    {t('settings.fontFamily')}
                    {fonts.length ? <em className="hint"> · {t('settings.systemFonts', { n: fonts.length })}</em> : null}
                  </span>
                  <select
                    className="input"
                    value={settings.fontFamily}
                    onChange={(e) => set({ fontFamily: e.target.value })}
                    title={t('settings.fontFamily')}
                  >
                    <option value="">{t('settings.defaultFont')}</option>
                    {fonts.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </label>

                <div className="field">
                  <span className="field-label">{t('settings.fontSize')}</span>
                  <div className="stepper" role="group" aria-label={t('settings.fontSize')}>
                    <button
                      type="button"
                      className="btn stepper-btn"
                      disabled={settings.fontSize <= FONT_SIZE_MIN}
                      onClick={() => set({ fontSize: stepFontSize(settings.fontSize, -1) })}
                      title={t('settings.fontSmaller')}
                      aria-label={t('settings.fontSmaller')}
                    ><IconMinus size={15} /></button>
                    <span className="stepper-value">{settings.fontSize}px</span>
                    <button
                      type="button"
                      className="btn stepper-btn"
                      disabled={settings.fontSize >= FONT_SIZE_MAX}
                      onClick={() => set({ fontSize: stepFontSize(settings.fontSize, 1) })}
                      title={t('settings.fontLarger')}
                      aria-label={t('settings.fontLarger')}
                    ><IconPlus size={15} /></button>
                  </div>
                </div>

                <div className="row seg-row">
                  <span className="field-label">{t('settings.fontStyle')}</span>
                  <button
                    className={`btn seg${settings.fontWeight === 'bold' ? ' active' : ''}`}
                    style={{ fontWeight: 700 }}
                    onClick={() => set({ fontWeight: settings.fontWeight === 'bold' ? 'normal' : 'bold' })}
                    title={t('settings.bold')}
                    aria-label={t('settings.bold')}
                  ><IconBold size={15} /></button>
                  <button
                    className={`btn seg${settings.fontStyle === 'italic' ? ' active' : ''}`}
                    style={{ fontStyle: 'italic' }}
                    onClick={() => set({ fontStyle: settings.fontStyle === 'italic' ? 'normal' : 'italic' })}
                    title={t('settings.italic')}
                    aria-label={t('settings.italic')}
                  ><IconItalic size={15} /></button>
                  <button
                    className={`btn seg${settings.fontUnderline ? ' active' : ''}`}
                    style={{ textDecoration: 'underline' }}
                    onClick={() => set({ fontUnderline: !settings.fontUnderline })}
                    title={t('settings.underline')}
                    aria-label={t('settings.underline')}
                  ><IconUnderline size={15} /></button>
                </div>

                <div className="font-preview" style={previewStyle}>{t('settings.previewText')}</div>
              </section>
            </div>
          </div>
        </div>

        {/* Theme: the built-in themes, and the custom theme settings beside them. */}
        <div className={`settings-panel${tab === 'theme' ? ' on' : ''}`} aria-hidden={tab !== 'theme'} {...(tab !== 'theme' ? { inert: '' } : {})} data-settings-tab="theme">
          <div className="settings-split theme-split">
            <section className="sgroup">
              <h4>{t('settings.theme')}</h4>
              <ThemeChipGroups current={settings.theme} onPick={(id) => set({ theme: id })} />
            </section>
            <div className="settings-side" data-custom-theme-settings>
              <CustomThemeEditor
                themes={settings.customThemes}
                current={settings.theme}
                onCommit={(patch) => set(patch)}
              />
            </div>
          </div>
        </div>

        <div className={`settings-panel${tab === 'viewer' ? ' on' : ''}`} aria-hidden={tab !== 'viewer'} {...(tab !== 'viewer' ? { inert: '' } : {})}>
          <div className="settings-split">
            <div className="settings-side">
              <section className="sgroup">
                <h4>{t('settings.zoomMode')}</h4>
                <div className="row seg-row seg-fill">
                  {FIT_ZOOM_MODES.slice(0, 2).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn seg${settings.zoomMode === m ? ' active' : ''}`}
                      onClick={() => set({ zoomMode: m })}
                      title={t(`toolbar.${zoomModeLabelKey(m)}`)}
                      disabled={settings.pageLayout === 'spread'}
                    >
                      <Fit mode={m} />{t(`toolbar.${zoomModeLabelKey(m)}`)}
                    </button>
                  ))}
                </div>
                <div className="row seg-row seg-fill">
                  {FIT_ZOOM_MODES.slice(2).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`btn seg${settings.zoomMode === m ? ' active' : ''}`}
                      onClick={() => set({ zoomMode: m })}
                      title={t(`toolbar.${zoomModeLabelKey(m)}`)}
                      disabled={settings.pageLayout === 'spread'}
                    >
                      <Fit mode={m} />{t(`toolbar.${zoomModeLabelKey(m)}`)}
                    </button>
                  ))}
                </div>
              </section>

              <section className="sgroup">
                <h4>{t('settings.pageLayout')}</h4>
                <div className="row seg-row seg-fill">
                  <button
                    className={`btn seg${settings.pageLayout === 'single' ? ' active' : ''}`}
                    onClick={() => set({ pageLayout: 'single', zoomMode: 'fit-page' })}
                    title={t('settings.single')}
                  ><IconPageSingle size={15} />{t('settings.single')}</button>
                  <button
                    className={`btn seg${settings.pageLayout === 'continuous' ? ' active' : ''}`}
                    onClick={() => set({ pageLayout: 'continuous' })}
                    title={t('settings.continuous')}
                  ><IconPageContinuous size={15} />{t('settings.continuous')}</button>
                  <button
                    className={`btn seg${settings.pageLayout === 'spread' ? ' active' : ''}`}
                    onClick={() => set({ pageLayout: 'spread', zoomMode: 'fit-page' })}
                    title={t('settings.twoPage')}
                  ><IconPageSpread size={15} />{t('settings.twoPage')}</button>
                </div>
              </section>

              <section className="sgroup">
                <h4>{t('settings.pageEffect')}</h4>
                <div className="row seg-row seg-fill">
                  {['none', 'fade', 'slide', 'flip'].map((id) => (
                    <button
                      key={id}
                      className={`btn seg${settings.pageEffect === id ? ' active' : ''}`}
                      onClick={() => set({ pageEffect: id })}
                      title={t(`settings.effect${id[0].toUpperCase()}${id.slice(1)}`)}
                    >{React.createElement(EFFECT_ICONS[id], { size: 15 })}{t(`settings.effect${id[0].toUpperCase()}${id.slice(1)}`)}</button>
                  ))}
                </div>
              </section>
            </div>

            <section className="sgroup">
              <h4>{t('settings.tabs.viewer')}</h4>
              <Check label={t('settings.showStatusBar')} value={settings.showStatusBar} onChange={(v) => set({ showStatusBar: v })} />
              <Check label={t('settings.toolbarLabels')} value={settings.showToolbarLabels} onChange={(v) => set({ showToolbarLabels: v })} />
              <Check label={t('settings.invertPages')} value={settings.invertPages} onChange={(v) => set({ invertPages: v })} />
              <Check label={t('settings.rememberLastPage')} value={settings.rememberLastPage} onChange={(v) => set({ rememberLastPage: v })} />
            </section>
          </div>
        </div>

        <div className={`settings-panel${tab === 'copy' ? ' on' : ''}`} aria-hidden={tab !== 'copy'} {...(tab !== 'copy' ? { inert: '' } : {})}>
          <div className="settings-split">
            <section className="sgroup">
              <label className="field">
                <span className="field-label">{t('settings.minImageSize')} — {settings.minImageSize}px</span>
                <input
                  className="range"
                  type="range"
                  min="1"
                  max="256"
                  step="1"
                  value={settings.minImageSize}
                  onChange={(e) => set({ minImageSize: Number(e.target.value) })}
                  title={t('settings.minImageSize')}
                />
              </label>
              <label className="field">
                <span className="field-label">{t('settings.captureFormat')}</span>
                <div className="row seg-row seg-fill">
                  {IMAGE_FORMATS.map((f) => (
                    <button
                      key={f.id}
                      className={`btn seg${settings.captureFormat === f.id ? ' active' : ''}`}
                      onClick={() => set({ captureFormat: f.id })}
                      title={t(`capture.fmt.${f.id}`)}
                    >
                      <IconImage size={15} />{f.label}
                    </button>
                  ))}
                </div>
              </label>
              <label className="field">
                <span className="field-label">
                  {t('settings.captureQuality')} — {Math.round(settings.captureQuality * 100)}%
                </span>
                <input
                  className="range"
                  type="range"
                  min="10"
                  max="100"
                  step="1"
                  value={Math.round(settings.captureQuality * 100)}
                  onChange={(e) => set({ captureQuality: Number(e.target.value) / 100 })}
                  title={t('settings.captureQuality')}
                />
              </label>
            </section>

            <section className="sgroup">
              <h4>{t('settings.autoCopy')}</h4>
              <Check
                label={t('settings.autoCopyText')}
                value={settings.autoCopyText}
                onChange={(v) => set({ autoCopyText: v })}
              />
              <Check
                label={t('settings.autoCopyImage')}
                value={settings.autoCopyImage}
                onChange={(v) => set({ autoCopyImage: v })}
              />
              <Check
                label={t('settings.autoCopyRegion')}
                value={settings.autoCopyRegion}
                onChange={(v) => set({ autoCopyRegion: v, captureAction: v ? 'copy' : 'ask' })}
              />
              <p className="hint">{t('settings.autoCopyHint')}</p>
            </section>
          </div>
        </div>

        <div className={`settings-panel${tab === 'start' ? ' on' : ''}`} aria-hidden={tab !== 'start'} {...(tab !== 'start' ? { inert: '' } : {})} data-settings-start>
            <section className="sgroup">
              <h4>{t('start.title')}</h4>
              <label className="bg-check">
                <input
                  type="checkbox"
                  checked={settings.showStartPage !== false}
                  onChange={(e) => set({ showStartPage: e.target.checked })}
                />
                <span>{t('start.showOnStart')}</span>
              </label>
            </section>
            <section className="sgroup">
              <h4>{t('startbg.title')}</h4>
              <BackgroundPicker settings={settings} onChange={set} compact />
            </section>
        </div>

        <div className={`settings-panel${tab === 'files' ? ' on' : ''}`} aria-hidden={tab !== 'files'} {...(tab !== 'files' ? { inert: '' } : {})}>
            <section className="sgroup">
              <h4>{t('settings.defaultOpenDir')}</h4>
              <p className="hint dir-hint">{t('settings.defaultOpenDirHint')}</p>
              <p className="mono-path" title={settings.defaultOpenDir || ''}>
                {settings.defaultOpenDir || t('settings.defaultOpenDirEmpty')}
              </p>
              <div className="row">
                <button
                  className="btn"
                  onClick={async () => {
                    const picked = await onPickOpenDir?.(settings.defaultOpenDir || settings.lastDir);
                    if (picked) set({ defaultOpenDir: picked });
                  }}
                  title={t('settings.pickOpenDir')}
                >
                  <IconFolder size={15} />{t('settings.pickOpenDir')}
                </button>
                <button
                  className="btn"
                  onClick={() => set({ defaultOpenDir: '' })}
                  disabled={!settings.defaultOpenDir}
                  title={t('settings.clearOpenDir')}
                >
                  <IconTrash size={15} />{t('settings.clearOpenDir')}
                </button>
              </div>
            </section>

            <section className="sgroup">
              <h4>{t('recent.dirs')}</h4>
              {settings.recentDirs.length === 0 ? (
                <p className="empty">{t('recent.empty')}</p>
              ) : (
                <ul className="recent-list">
                  {settings.recentDirs.map((d) => (
                    <li key={d}><IconFolder size={15} /><span className="recent-name" title={d}>{d}</span></li>
                  ))}
                </ul>
              )}
              <div className="row">
                <button className="btn" onClick={onClearDirs} disabled={!settings.recentDirs.length} title={t('settings.clearDirs')}>
                  <IconTrash size={15} />{t('settings.clearDirs')}
                </button>
              </div>
            </section>

            {storagePath ? (
              <section className="sgroup">
                <h4>{t('settings.storage')}</h4>
                <p className="mono-path" title={storagePath}>{storagePath}</p>
              </section>
            ) : null}
        </div>
      </div>
    </Modal>
  );
}

function Check({ label, value, onChange }) {
  return (
    <label className="check" title={label}>
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

export { DEFAULT_SETTINGS };
