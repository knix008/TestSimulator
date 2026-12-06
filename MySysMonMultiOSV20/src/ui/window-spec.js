export const WINDOW_DEFAULT = { width: 760, height: 640 };

/** Natural size of the gauge and its labels, before the window shrinks them together. */
export const SCENE_NATURAL = { width: 440, height: 248 };
export const SCENE_MIN_SCALE = 0.4;
/** The gauge never outgrows the number beside it; the number is what the window is for. */
export const SCENE_MAX_SCALE = 1.8;
const TOOLBAR_HEIGHT = 46;
/** Tight inset around the scene. Matches `.content` padding in styles.css. */
export const CONTENT_PADDING = { top: 2, right: 16, bottom: 2, left: 16 };

/**
 * The title bar, measured from the sizes `styles.css` gives its pieces. The
 * window may be narrowed until these stop fitting, and no further: a button
 * that cannot be clicked is worse than a window that will not shrink.
 */
const TOOL_BUTTON = 32;
const WINDOW_BUTTON = 30;
/** The overview toggle and the five panel buttons. */
const TOOL_COUNT = 6;
const CORNER_BUTTONS = 2;
const WINDOW_BUTTONS = 3;
const CORNER_SEPARATOR = 1;
const TITLE_ICON = 18;
const SHELL_BORDER = 2;

/** Roomy spacing: what `.shell-top` and its groups use by default. */
const ROOMY = { padding: 20, groupGap: 6, toolGap: 4, cornerGap: 2, separatorMargin: 4 };
/** Compact spacing: the narrow-window rules in `styles.css`. */
const COMPACT = { padding: 12, groupGap: 4, toolGap: 4, cornerGap: 2, separatorMargin: 2 };

function titleBarWidth(space, withIcon) {
  const tools = TOOL_COUNT * TOOL_BUTTON + (TOOL_COUNT - 1) * space.toolGap;
  const corner =
    CORNER_BUTTONS * TOOL_BUTTON +
    WINDOW_BUTTONS * WINDOW_BUTTON +
    CORNER_SEPARATOR +
    2 * space.separatorMargin +
    (CORNER_BUTTONS + WINDOW_BUTTONS) * space.cornerGap;
  const icon = withIcon ? TITLE_ICON + space.groupGap : 0;
  return space.padding + icon + tools + space.groupGap + corner + SHELL_BORDER;
}

/**
 * Narrowest main window that still shows every toolbar button in full. The
 * program name has stepped aside and the spacing has tightened, but the app
 * icon stays: it is how the window is recognised, minimised or not.
 */
export function toolbarMinWidth() {
  return titleBarWidth(COMPACT, true);
}

/** From this width up the title bar can afford its normal padding and gaps. */
export function roomyMinWidth() {
  return titleBarWidth(ROOMY, true);
}

/** True while the window is too narrow for the roomy spacing. */
export function isCompactWidth(width) {
  return Math.round(Number(width) || 0) < roomyMinWidth();
}

/** The program name and the gap before it. */
export const TITLE_LABEL_WIDTH = 106;

/** From this width up there is room for "MySysMon V2.0" beside the icon. */
export function titleTextMinWidth() {
  return roomyMinWidth() + TITLE_LABEL_WIDTH;
}

export function showsTitleText(width) {
  return Math.round(Number(width) || 0) >= titleTextMinWidth();
}

export const WINDOW_MIN = {
  width: toolbarMinWidth(),
  height: TOOLBAR_HEIGHT + CONTENT_PADDING.top + CONTENT_PADDING.bottom + Math.ceil(SCENE_NATURAL.height * SCENE_MIN_SCALE),
};

/** Largest scale that fills the content box. The scene grows and shrinks with the window. */
export function sceneScale(box) {
  const width = Math.max(1, Number(box?.width) || SCENE_NATURAL.width);
  const height = Math.max(1, Number(box?.height) || SCENE_NATURAL.height);
  const scale = Math.min(width / SCENE_NATURAL.width, height / SCENE_NATURAL.height);
  return Math.round(Math.max(SCENE_MIN_SCALE, scale) * 1000) / 1000;
}

/** The square the picture is drawn in, and the gap to the labels beside it. */
export const SCENE_ART = 160;
export const SCENE_GAP = 24;
/**
 * Fixed label column, wide enough for a rate such as "123.45 MB/s". A live
 * value must not change the gauge size.
 */
export const SCENE_TEXT = SCENE_NATURAL.width - SCENE_ART - SCENE_GAP;

/**
 * Picture and labels always share one scale, so a bigger window enlarges the
 * number and the chart together. The scale stops at SCENE_MAX_SCALE; past that
 * the scene stays centred instead of letting the picture swallow the window.
 */
export function sceneFit(box, textWidth = SCENE_TEXT) {
  const width = Math.max(1, Number(box?.width) || SCENE_NATURAL.width);
  const height = Math.max(1, Number(box?.height) || SCENE_NATURAL.height);
  const text = Math.max(1, Number(textWidth) || SCENE_TEXT);
  const uniform = Math.min(width / (SCENE_ART + SCENE_GAP + text), height / SCENE_ART);
  const shared = Math.round(Math.min(SCENE_MAX_SCALE, Math.max(SCENE_MIN_SCALE, uniform)) * 1000) / 1000;
  return { text: shared, art: shared };
}

/**
 * The configured size is already the size at the smallest window, so the
 * ratio never drops below 1. The ceiling is only a guard for a box far past
 * a 4K window; a large window still grows in proportion up to that.
 */
export const FONT_SCALE_MIN = 1;
export const FONT_SCALE_MAX = 16;
/**
 * Text that does not fit the window shrinks below the chosen size, but not past this,
 * where it would stop being readable at all.
 */
export const FONT_FIT_MIN = 0.4;

/** The content box inside a window of the given outer size. */
export function contentBoxFor(size = WINDOW_DEFAULT) {
  const width = Math.round(Number(size?.width) || WINDOW_DEFAULT.width);
  const height = Math.round(Number(size?.height) || WINDOW_DEFAULT.height);
  return {
    width: Math.max(1, width - CONTENT_PADDING.left - CONTENT_PADDING.right),
    height: Math.max(1, height - TOOLBAR_HEIGHT - CONTENT_PADDING.top - CONTENT_PADDING.bottom),
  };
}

/**
 * One ratio for every configured font. It is 1 in the smallest window, so the
 * sizes chosen in Settings are what that window shows. A larger window
 * multiplies every size by the same ratio of the two content boxes.
 */
/**
 * Fonts are measured against the window as narrow as it was before the
 * overview button joined the toolbar, so that button changes no font size.
 */
export const FONT_REFERENCE_SIZE = { width: 385, height: WINDOW_MIN.height };

export function fontWindowScale(box, reference = contentBoxFor(FONT_REFERENCE_SIZE)) {
  const baseWidth = Math.max(1, Number(reference?.width) || 1);
  const baseHeight = Math.max(1, Number(reference?.height) || 1);
  const width = Math.max(1, Number(box?.width) || baseWidth);
  const height = Math.max(1, Number(box?.height) || baseHeight);
  const scale = Math.min(width / baseWidth, height / baseHeight);
  const clamped = Math.min(FONT_SCALE_MAX, Math.max(FONT_SCALE_MIN, scale));
  return Math.round(clamped * 1000) / 1000;
}

/** Label column and the gap beside the picture when the font ratio is 1. */
const MIN_SCENE_FIT = sceneFit(contentBoxFor(WINDOW_MIN));
export const SCENE_LABEL_BASE = Math.round(SCENE_TEXT * MIN_SCENE_FIT.text);
export const SCENE_GAP_BASE = Math.round(SCENE_GAP * MIN_SCENE_FIT.text);

/** One row of the metric board: a 32px row and the 2px gap under it. */
export const BOARD_ROW = 34;
export const BOARD_HEAD = 26;
/** Name, value, detail and a chart need room; a board window is never narrower than this. */
export const BOARD_MIN_WIDTH = 620;
export const BOARD_MAX_HEIGHT = 1000;

/**
 * The window that shows every metric is exactly as tall as its rows, so
 * every metric is visible without a scrollbar. The width only ever grows.
 */
export function boardWindowSize(rowCount, currentWidth) {
  const rows = Math.max(1, Math.round(Number(rowCount) || 1));
  const content = BOARD_HEAD + rows * BOARD_ROW + CONTENT_PADDING.top + CONTENT_PADDING.bottom;
  return clampWindowSize({
    width: Math.max(BOARD_MIN_WIDTH, Math.round(Number(currentWidth) || WINDOW_DEFAULT.width)),
    height: Math.min(BOARD_MAX_HEIGHT, TOOLBAR_HEIGHT + content),
  });
}

/** Three cards across and two down, each roomy enough for its list. */
export const OVERVIEW_SIZE = { width: 1240, height: 860 };
/** Kept clear of the screen edge when the overview grows the window. */
const OVERVIEW_MARGIN = 40;

/**
 * The overview needs a large window. It grows the window to OVERVIEW_SIZE,
 * or as much of it as the screen holds, and never shrinks a larger one.
 */
export function overviewWindowSize(current, screenArea) {
  const roomW = Number(screenArea?.width) > 0 ? Number(screenArea.width) - OVERVIEW_MARGIN : OVERVIEW_SIZE.width;
  const roomH = Number(screenArea?.height) > 0 ? Number(screenArea.height) - OVERVIEW_MARGIN : OVERVIEW_SIZE.height;
  const width = Math.max(Number(current?.width) || 0, Math.min(OVERVIEW_SIZE.width, roomW));
  const height = Math.max(Number(current?.height) || 0, Math.min(OVERVIEW_SIZE.height, roomH));
  return clampWindowSize({ width: Math.round(width), height: Math.round(height) });
}

/**
 * A size worth remembering. The test is the window's own minimum, not a round
 * number: a window shrunk all the way down is still a size the reader chose,
 * and must survive a restart.
 */
export function isUsableSize(size) {
  const width = Math.round(Number(size?.width));
  const height = Math.round(Number(size?.height));
  return width >= WINDOW_MIN.width && height >= WINDOW_MIN.height;
}

/** Prefer the size recorded while resizing. Settings often keep the position and drop the size. */
export function recordedWindowPlacement(settings, recorded) {
  const fromRecorded = isUsableSize(recorded);
  const fromSettings = isUsableSize(settings?.windowSize);
  const width = fromRecorded ? Math.round(Number(recorded.width)) : fromSettings ? Math.round(Number(settings.windowSize.width)) : null;
  const height = fromRecorded ? Math.round(Number(recorded.height)) : fromSettings ? Math.round(Number(settings.windowSize.height)) : null;
  const recordedX = Number(recorded?.x);
  const recordedY = Number(recorded?.y);
  const settingsX = Number(settings?.windowPosition?.x);
  const settingsY = Number(settings?.windowPosition?.y);
  return {
    x: Number.isFinite(recordedX) ? Math.round(recordedX) : Number.isFinite(settingsX) ? Math.round(settingsX) : null,
    y: Number.isFinite(recordedY) ? Math.round(recordedY) : Number.isFinite(settingsY) ? Math.round(settingsY) : null,
    width,
    height,
    maximized: Boolean(recorded?.maximized || settings?.windowMaximized),
  };
}

export function stampWindowPlacement(settings, placement) {
  const next = settings && typeof settings === "object" ? settings : {};
  if (!isUsableSize(placement)) return next;
  const width = Math.round(Number(placement.width));
  const height = Math.round(Number(placement.height));
  next.windowSize = { width, height };
  const x = Number(placement?.x);
  const y = Number(placement?.y);
  if (Number.isFinite(x) && Number.isFinite(y)) next.windowPosition = { x: Math.round(x), y: Math.round(y) };
  if (typeof placement?.maximized === "boolean") next.windowMaximized = placement.maximized;
  return next;
}

export function clampWindowSize(size) {
  const width = Math.round(Number(size?.width) || WINDOW_DEFAULT.width);
  const height = Math.round(Number(size?.height) || WINDOW_DEFAULT.height);
  return { width: Math.max(WINDOW_MIN.width, width), height: Math.max(WINDOW_MIN.height, height) };
}

function overlapAmount(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return width * height;
}

/** Enough of the title row is on a display that the window can still be moved. */
export function windowIsVisible(bounds, workAreas) {
  const title = { x: bounds.x, y: bounds.y, width: Math.min(bounds.width, 120), height: Math.min(bounds.height, 46) };
  return (workAreas || []).some((area) => overlapAmount(title, area) >= 32 * 16);
}

function centerIn(area, size) {
  return {
    x: Math.round(area.x + (area.width - size.width) / 2),
    y: Math.round(area.y + (area.height - size.height) / 2),
    width: size.width,
    height: size.height,
  };
}

function fitToArea(size, area) {
  return clampWindowSize({
    width: Math.min(size.width, area.width),
    height: Math.min(size.height, area.height),
  });
}

/**
 * Restore the last window. A position that no longer meets a display
 * (monitor removed or disconnected) opens centered on the first work area.
 */
export function placeWindow(saved, workAreas, fallback = WINDOW_DEFAULT) {
  const areas = (Array.isArray(workAreas) ? workAreas : []).filter((area) => Number(area?.width) > 0 && Number(area?.height) > 0);
  const primary = areas[0] || { x: 0, y: 0, width: 1920, height: 1080 };
  const requested = clampWindowSize({ width: saved?.width || fallback.width, height: saved?.height || fallback.height });
  const x = Number(saved?.x);
  const y = Number(saved?.y);
  const displays = areas.length ? areas : [primary];
  if (Number.isFinite(x) && Number.isFinite(y)) {
    const candidate = { x: Math.round(x), y: Math.round(y), width: requested.width, height: requested.height };
    if (windowIsVisible(candidate, displays)) {
      let home = primary;
      let best = 0;
      for (const area of displays) {
        const amount = overlapAmount(candidate, area);
        if (amount > best) {
          home = area;
          best = amount;
        }
      }
      const fitted = fitToArea(requested, home);
      return { x: candidate.x, y: candidate.y, width: fitted.width, height: fitted.height };
    }
  }
  return centerIn(primary, fitToArea(requested, primary));
}
