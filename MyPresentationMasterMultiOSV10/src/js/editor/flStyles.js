// Styles of the fill / line package (colour popup, More Colors, gradient bar, galleries, shape
// library). Injected as a <style> into the page and into dialog windows (which only link the
// base style sheets), so popups look the same everywhere.
const CSS = `
.fl-cpop { padding: 8px; width: 252px; box-sizing: border-box; font-size: 11px; color: var(--text-primary); }
.fl-head { font-size: 11px; color: var(--text-secondary); margin: 6px 0 3px; }
.fl-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 3px; }
.fl-tints { gap: 0 3px; margin-top: 3px; }
.fl-cell { aspect-ratio: 1; min-width: 0; padding: 0; border-radius: 2px; cursor: pointer; border: 1px solid rgba(128,128,128,.45); }
.fl-cell:hover, .fl-cell.on { outline: 2px solid var(--accent); outline-offset: 0; z-index: 1; }
.fl-tr { display: grid; grid-template-columns: auto 1fr 34px; align-items: center; gap: 6px; margin-top: 8px; }
.fl-tr-l { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.fl-tr-l svg, .fl-btn svg { width: 14px; height: 14px; }
.fl-tr-n { text-align: right; font-variant-numeric: tabular-nums; }
.fl-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 8px; }
.fl-btns .fl-btn { height: 26px; display: flex; align-items: center; gap: 5px; justify-content: flex-start; padding: 0 6px; white-space: nowrap; overflow: hidden; }
.fl-btns .fl-btn span { overflow: hidden; text-overflow: ellipsis; }
.fl-more { display: flex; flex-direction: column; gap: 8px; min-width: 440px; }
.fl-tabs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 2px; background: var(--bg-tertiary); border-radius: 6px; padding: 2px; }
.fl-tabs button { height: 28px; display: flex; align-items: center; justify-content: center; gap: 4px; border: 0; border-radius: 4px; background: transparent; color: var(--text-primary); cursor: pointer; font-size: 11px; white-space: nowrap; }
.fl-tabs button svg { width: 15px; height: 15px; flex: none; }
.fl-tabs button.on { background: var(--accent); color: #fff; }
.fl-main { display: grid; grid-template-columns: 1fr 92px; gap: 10px; align-items: start; }
.fl-pane { min-height: 250px; display: flex; flex-direction: column; gap: 8px; }
.fl-pane > div { display: flex; flex-direction: column; gap: 8px; }
.fl-right { display: flex; flex-direction: column; }
.fl-preview { display: grid; grid-template-rows: auto 34px 34px auto; text-align: center; font-size: 11px; color: var(--text-secondary); }
.fl-pv { border: 1px solid rgba(128,128,128,.6); }
.fl-honey { width: 100%; max-width: 300px; align-self: center; }
.fl-honey polygon { cursor: pointer; }
.fl-honey polygon.on, .fl-honey polygon:hover { stroke: #000; stroke-width: .12; }
.fl-sqwrap { position: relative; display: grid; grid-template-columns: 240px 18px; gap: 8px; width: 266px; }
.fl-sq, .fl-lum { cursor: crosshair; border: 1px solid rgba(128,128,128,.6); }
.fl-dot { position: absolute; width: 10px; height: 10px; margin: -6px 0 0 -6px; border: 2px solid #fff; border-radius: 50%; box-shadow: 0 0 0 1px #000; pointer-events: none; }
.fl-tick { position: absolute; left: 244px; width: 26px; height: 2px; margin-top: -1px; background: #000; box-shadow: 0 0 0 1px #fff; pointer-events: none; }
.fl-fields { display: grid !important; grid-template-columns: repeat(3, 1fr); gap: 6px !important; }
.fl-f { display: grid; grid-template-columns: 52px 1fr; align-items: center; gap: 4px; font-size: 11px; }
.fl-f input { height: 24px; min-width: 0; box-sizing: border-box; }
.fl-hex { grid-column: span 3; grid-template-columns: 52px 100px; }
.fl-row { display: grid !important; grid-template-columns: 110px 1fr 40px; align-items: center; gap: 6px; font-size: 11px; flex-direction: row !important; }
.fl-wheelwrap { position: relative; width: 180px; height: 180px; align-self: center; }
.fl-wheel { width: 180px; height: 180px; cursor: crosshair; display: block; }
.fl-crayons .fl-cell { border-radius: 50% 50% 4px 4px; }
.fl-gbar { position: relative; height: 22px; margin: 6px 7px 14px; border-radius: 3px; border: 1px solid var(--input-border); cursor: copy; background-image: repeating-conic-gradient(#ccc 0 25%, #fff 0 50%); background-size: 8px 8px; }
.fl-gbar .fl-gfill { position: absolute; inset: 0; border-radius: 2px; }
.fl-stop { position: absolute; top: 14px; width: 12px; height: 16px; margin-left: -7px; cursor: ew-resize; border: 1px solid #333; border-radius: 2px 2px 3px 3px; box-shadow: 0 0 0 1px #fff; z-index: 2; touch-action: none; }
.fl-stop::before { content: ''; position: absolute; left: 3px; top: -6px; border: 3px solid transparent; border-bottom-color: #333; }
.fl-stop.on { box-shadow: 0 0 0 2px var(--accent); }
.fl-gal { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.fl-gal > button { aspect-ratio: 1; min-width: 0; padding: 0; border: 1px solid var(--input-border); border-radius: 3px; cursor: pointer; background-size: cover; }
.fl-gal > button:hover, .fl-gal > button.on { outline: 2px solid var(--accent); }
.fl-gal.fl-pat > button { image-rendering: pixelated; }
.fl-lineprev { height: 26px; display: flex; align-items: center; }
.fl-lib { display: grid; grid-template-columns: 170px 1fr; gap: 10px; min-height: 430px; }
.fl-lib-cats { display: flex; flex-direction: column; gap: 2px; overflow: auto; max-height: 470px; }
.fl-lib-cats button { display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border: 0; border-radius: 4px; background: transparent; color: var(--text-primary); cursor: pointer; text-align: left; font-size: 12px; }
.fl-lib-cats button svg { width: 16px; height: 16px; flex: none; }
.fl-lib-cats button.on { background: var(--accent); color: #fff; }
.fl-lib-grid { display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; align-content: start; overflow: auto; max-height: 440px; }
.fl-lib-grid button { aspect-ratio: 1; min-width: 0; padding: 6px; border: 1px solid var(--input-border); border-radius: 6px; background: var(--bg-secondary); cursor: pointer; color: var(--text-primary); }
.fl-lib-grid button:hover { outline: 2px solid var(--accent); }
.fl-lib-grid button svg { width: 100%; height: 100%; display: block; }
.fl-lib-search { width: 100%; height: 28px; box-sizing: border-box; margin-bottom: 8px; }
.fl-lib-empty { grid-column: 1 / -1; color: var(--text-secondary); font-size: 12px; padding: 20px; text-align: center; }
`;
export function ensureFlStyles(doc = document) {
  if (!doc || doc.querySelector('style[data-fl-styles]')) return;
  const s = doc.createElement('style');
  s.dataset.flStyles = '1';
  s.textContent = CSS;
  (doc.head || doc.documentElement).appendChild(s);
}
/** A <style> node to put inside a dialog body (it travels with the dialog into its own window). */
export function flStyleNode(doc = document) {
  const s = doc.createElement('style');
  s.textContent = CSS;
  return s;
}
