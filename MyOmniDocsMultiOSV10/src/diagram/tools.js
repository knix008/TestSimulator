// The diagram tools the left panels of the other editors list (a file of its own: the panels load early).
import { MAKERS } from './makers.js';

/** Six ways to a diagram and the twelve quick kinds. */
export const EMBED_TOOLS = ['diagram.new', 'diagram.examples', 'diagram.fromSelection', 'diagram.edit', 'diagram.open', 'insertFromFile', ...MAKERS.map(({ id }) => `diagram.make.${id}`)];
