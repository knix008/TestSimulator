// The exchange-format jobs (the formats worker's, and the app's own when there are no workers, as under Node):
// IGES through the full OpenCASCADE build, Parasolid XT through cad/parasolid-brep.js; also Set tolerance's
// written tolerances (the modelling kernel's build has no tool for that).
import { igesToBrep, brepToIges, setBrepTolerance } from '../cad/occt-full.js';

export async function formatsJob(message) {
  const { kind } = message;
  if (kind === 'import-iges' || kind === 'export-iges') {
    return kind === 'import-iges' ? igesToBrep(message.data) : brepToIges(message.brep, message);
  }
  if (kind === 'import-xt' || kind === 'export-xt') {
    const m = await import('../cad/parasolid-brep.js');
    if (kind === 'import-xt') return m.xtToBrep(message.data);
    return m.brepToXt(message.brep, { binary: Boolean(message.binary), file: message.file ?? '' });
  }
  if (kind === 'set-tolerance') return setBrepTolerance(message.brep, message);
  throw new Error(`unknown request ${kind}`);
}
