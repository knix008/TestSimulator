// File names and paths (both / and \ separators): the parts the app shows and the kinds it opens.

export const baseName = (path) => String(path ?? '').split(/[\\/]/).pop() ?? '';
export const directoryOf = (path) => {
  const text = String(path ?? '');
  const at = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return at > 0 ? text.slice(0, at) : '';
};
export const extensionOf = (name) => {
  const base = baseName(name);
  const at = base.lastIndexOf('.');
  return at > 0 ? base.slice(at + 1).toLowerCase() : '';
};
export const stripExtension = (name) => {
  const base = baseName(name);
  const at = base.lastIndexOf('.');
  return at > 0 ? base.slice(0, at) : base;
};
export const withExtension = (path, ext) => {
  const text = String(path ?? '');
  const base = baseName(text);
  const at = base.lastIndexOf('.');
  return at > 0 ? `${text.slice(0, text.length - base.length + at)}.${ext}` : `${text}.${ext}`;
};

export const DESIGN_EXTENSIONS = ['mapd', 'mapdt'];
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico'];

export const isDesignFileName = (name) => DESIGN_EXTENSIONS.includes(extensionOf(name));
export const isTemplateFileName = (name) => extensionOf(name) === 'mapdt';
export const isSvgFileName = (name) => extensionOf(name) === 'svg';
export const isImageFileName = (name) => IMAGE_EXTENSIONS.includes(extensionOf(name));
/** A design file (.fig) from another design tool, opened by the importer. */
export const isFigFileName = (name) => extensionOf(name) === 'fig';
/** Files the app can open or place: designs, design files (.fig), SVG drawings and pictures. */
export const isOpenableFileName = (name) => isDesignFileName(name) || isFigFileName(name) || isSvgFileName(name) || isImageFileName(name);
/** A safe file name from any text. */
export const fileSafe = (text) => String(text ?? '').replace(/[\\/:*?"<>|]/g, '_').trim() || 'design';
