/** Three cards across and two and a half down: the half says there is more below. */
export const WINDOW_DEFAULT = { width: 1120, height: 860 };

const TOOLBAR_HEIGHT = 46;

/**
 * The title bar, measured from the sizes `styles.css` gives its pieces. The window may
 * be narrowed until these stop fitting, and no further: a button that cannot be clicked
 * is worse than a window that will not shrink.
 */
const TOOL_BUTTON = 32;
const WINDOW_BUTTON = 30;
/** Refresh, save, print and settings. */
const CORNER_BUTTONS = 4;
const WINDOW_BUTTONS = 3;
const CORNER_SEPARATOR = 1;
const TITLE_ICON = 18;
const SHELL_BORDER = 2;

const ROOMY = { padding: 20, groupGap: 6, cornerGap: 2, separatorMargin: 4 };
/** The narrow-window rules in `styles.css`. */
const COMPACT = { padding: 12, groupGap: 4, cornerGap: 2, separatorMargin: 2 };

function titleBarWidth(space) {
  const corner =
    CORNER_BUTTONS * TOOL_BUTTON + WINDOW_BUTTONS * WINDOW_BUTTON + CORNER_SEPARATOR + 2 * space.separatorMargin + (CORNER_BUTTONS + WINDOW_BUTTONS) * space.cornerGap;
  return space.padding + TITLE_ICON + space.groupGap + corner + SHELL_BORDER;
}

/** From this width up the title bar can afford its normal padding and gaps. */
export function roomyMinWidth() {
  return titleBarWidth(ROOMY);
}

export function isCompactWidth(width) {
  return Math.round(Number(width) || 0) < roomyMinWidth();
}

/** "MyOnul V1.0.0" and the gap before it, then today's date. */
export const TITLE_LABEL_WIDTH = 112;
export const TITLE_DATE_WIDTH = 190;

export function showsTitleText(width) {
  return Math.round(Number(width) || 0) >= roomyMinWidth() + TITLE_LABEL_WIDTH;
}

export function showsTitleDate(width) {
  return Math.round(Number(width) || 0) >= roomyMinWidth() + TITLE_LABEL_WIDTH + TITLE_DATE_WIDTH;
}

/** One card at its smallest, with the title bar above and the status bar below. Same as WINDOW_MIN in placement.rs. */
export const WINDOW_MIN = { width: 300, height: TOOLBAR_HEIGHT + 260 };

export function clampWindowSize(size) {
  const width = Math.round(Number(size?.width) || WINDOW_DEFAULT.width);
  const height = Math.round(Number(size?.height) || WINDOW_DEFAULT.height);
  return { width: Math.max(WINDOW_MIN.width, width), height: Math.max(WINDOW_MIN.height, height) };
}
