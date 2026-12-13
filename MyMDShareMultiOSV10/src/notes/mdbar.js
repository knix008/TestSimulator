// The Markdown bar of a note tab: every piece of Markdown syntax a note can use, as buttons with the
// syntax beside the icon (or icons only), right above the note. A button runs the app command of the
// same id on the note of its tab. Hidden in the reading view. "<" ">" scroll it when it does not fit.
import { escapeHtml } from '../domain/markdown.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';

/** Groups of [command id, syntax shown on the button]. */
export const MD_BAR = [
  [['headingMenu', 'H'], ['heading1', '#'], ['heading2', '##'], ['heading3', '###']],
  [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['highlight', '=='], ['codeInline', '`'], ['mathInline', '$'], ['comment', '%%']],
  [['insertLink', '[[ ]]'], ['mdLink', '[ ]( )'], ['embedFile', '![[ ]]'], ['insertImage', '![[img]]'], ['attachFile', '[[file]]'], ['insertTag', '#tag']],
  [['bulleted', '-'], ['numbered', '1.'], ['checklist', '- [ ]'], ['quote', '>'], ['callout', '> [!]']],
  [['table', '| |'], ['codeBlock', '```'], ['mathBlock', '$$'], ['mermaid', 'mermaid'], ['queryBlock', 'query'], ['hr', '---'], ['footnote', '[^1]']],
  [['insertDate', 'date'], ['insertTemplate', '{{ }}'], ['insertMenu', '…']],
];

export const MD_BAR_IDS = MD_BAR.flat().map(([id]) => id);

/** The bar's HTML for the app's commands; style 'full' (icon + syntax) or 'icons'. */
export function mdBarHtml(app, style = 'full') {
  const commands = app.commands ?? {};
  const button = ([id, syntax]) => {
    const command = commands[id];
    if (!command) return '';
    const label = t(command.label);
    const tip = `${app.commandTip?.(id) ?? label}  ${syntax}`;
    const menu = id === 'headingMenu' || id === 'insertMenu';
    return `<button type="button" class="md-btn${menu ? ' with-arrow' : ''}" data-md="${id}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(label)}"${menu ? ' aria-haspopup="true"' : ''}>${icon(command.icon)}${style === 'full' ? `<code class="md-syntax">${escapeHtml(syntax)}</code>` : ''}${menu ? icon('chevronDown', 'icon tiny') : ''}</button>`;
  };
  const scroll = (dir, glyph, key) => `<button type="button" class="md-scroll" data-md-scroll="${dir}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}">${icon(glyph)}</button>`;
  return `<div class="md-strip">${MD_BAR.map((group) => `<div class="md-group">${group.map(button).join('')}</div>`).join('<span class="md-sep" aria-hidden="true"></span>')}</div>
    <span class="md-nav">${scroll(-1, 'chevronLeft', 'tabs.left')}${scroll(1, 'chevronRight', 'tabs.right')}</span>`;
}

/** Enables "<" ">" only when there is more of the bar to see that way. */
export function updateMdBarNav(bar) {
  const strip = bar?.querySelector('.md-strip');
  if (!strip) return;
  const over = strip.scrollWidth > strip.clientWidth + 1;
  bar.classList.toggle('overflow', over);
  const [left, right] = bar.querySelectorAll('.md-scroll');
  if (left) left.disabled = !over || strip.scrollLeft <= 0;
  if (right) right.disabled = !over || strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
}
