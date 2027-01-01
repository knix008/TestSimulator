// The tutorial's words are written by lesson and step; the dictionaries hold them as tour.<course>.<step>.<part>.
export function flatten(tree) {
  const out = { ...tree.words };
  for (const [course, c] of Object.entries(tree.courses)) {
    out[`tour.${course}`] = c.name; out[`tour.${course}.about`] = c.about;
    for (const [key, text] of Object.entries(c.x ?? {})) out[`tour.x.${course}.${key}`] = text;
    for (const [step, [title, why, lines, tip]] of Object.entries(c.steps)) {
      out[`tour.${course}.${step}.title`] = title; out[`tour.${course}.${step}.why`] = why;
      out[`tour.${course}.${step}.do`] = lines.join('\n'); if (tip) out[`tour.${course}.${step}.tip`] = tip;
    }
  }
  return out;
}
