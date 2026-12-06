// Python scripting: the script-facing type names ('Part::Box', 'PartDesign::Pad', 'Sketcher::SketchObject' …)
// and this program's own type ids ('part.box', 'pd.pad', 'sketch' …). doc.addObject('Part::Box', 'Box') in a
// script looks the name up here; obj.TypeId gives it back. The program's own ids are accepted as they are.
//
// The table lists every type the program has: the well-known names first (the usual scripting names of the
// open parametric CAD tools: Part::Extrusion, Part::MultiFuse, PartDesign::Plane …), then a generic name made
// from the module prefix and the type's own name for the rest (Arch::Wall, Fem::Force, CAM::Pocket …).

/** Module name of each type id prefix. */
export const MODULE_PREFIX = {
  part: 'Part', pd: 'PartDesign', sketch: 'Sketcher', spreadsheet: 'Spreadsheet', mesh: 'Mesh', points: 'Points', draft: 'Draft', app: 'App',
  arch: 'Arch', asm: 'Assembly', cam: 'CAM', fem: 'Fem', ins: 'Inspection', mat: 'Material', rev: 'ReverseEngineering', rob: 'Robot',
  scad: 'Scad', srf: 'Surface', td: 'TechDraw',
};

/** Script names that differ from the generic rule (several names may lead to one type; the first is the TypeId). */
export const NAMED_TYPES = [
  ['Part::Feature', 'part.feature'], ['Part::Box', 'part.box'], ['Part::Cylinder', 'part.cylinder'], ['Part::Sphere', 'part.sphere'],
  ['Part::Cone', 'part.cone'], ['Part::Torus', 'part.torus'], ['Part::Tube', 'part.tube'], ['Part::Prism', 'part.prism'], ['Part::Wedge', 'part.wedge'],
  ['Part::Ellipsoid', 'part.ellipsoid'], ['Part::Plane', 'part.plane'], ['Part::Vertex', 'part.point'], ['Part::Line', 'part.line'],
  ['Part::Circle', 'part.circle'], ['Part::Ellipse', 'part.ellipse'], ['Part::RegularPolygon', 'part.regularPolygon'], ['Part::Helix', 'part.helix'],
  ['Part::Spiral', 'part.spiral'], ['Part::Face', 'part.face'], ['Part::Cut', 'part.cut'], ['Part::MultiFuse', 'part.fuse'], ['Part::Fuse', 'part.fuse'],
  ['Part::MultiCommon', 'part.common'], ['Part::Common', 'part.common'], ['Part::Section', 'part.section'], ['Part::Extrusion', 'part.extrude'],
  ['Part::Revolution', 'part.revolve'], ['Part::Mirroring', 'part.mirror'], ['Part::Fillet', 'part.fillet'], ['Part::Chamfer', 'part.chamfer'],
  ['Part::Loft', 'part.loft'], ['Part::Sweep', 'part.sweep'], ['Part::Offset', 'part.offset'], ['Part::Offset2D', 'part.offset2d'],
  ['Part::Thickness', 'part.thickness'], ['Part::Compound', 'part.compound'], ['Part::Refine', 'part.refine'], ['Part::Reverse', 'part.reverse'],
  ['Part::Scale', 'part.scale'], ['Part::RuledSurface', 'part.ruled'],
  ['PartDesign::Body', 'pd.body'], ['PartDesign::Pad', 'pd.pad'], ['PartDesign::Pocket', 'pd.pocket'], ['PartDesign::Revolution', 'pd.revolution'],
  ['PartDesign::Groove', 'pd.groove'], ['PartDesign::Hole', 'pd.hole'], ['PartDesign::Fillet', 'pd.fillet'], ['PartDesign::Chamfer', 'pd.chamfer'],
  ['PartDesign::Draft', 'pd.draft'], ['PartDesign::Thickness', 'pd.thickness'], ['PartDesign::Mirrored', 'pd.mirrored'],
  ['PartDesign::LinearPattern', 'pd.linearPattern'], ['PartDesign::PolarPattern', 'pd.polarPattern'], ['PartDesign::MultiTransform', 'pd.multiTransform'],
  ['PartDesign::Boolean', 'pd.boolean'], ['PartDesign::Plane', 'pd.datumPlane'], ['PartDesign::Line', 'pd.datumLine'], ['PartDesign::Point', 'pd.datumPoint'],
  ['PartDesign::CoordinateSystem', 'pd.localCS'], ['PartDesign::ShapeBinder', 'pd.shapeBinder'], ['PartDesign::FeatureBase', 'pd.clone'], ['PartDesign::Clone', 'pd.clone'],
  ['Sketcher::SketchObject', 'sketch'], ['Spreadsheet::Sheet', 'spreadsheet.sheet'],
  ['Mesh::Feature', 'mesh.feature'], ['Mesh::Cube', 'mesh.cube'], ['Mesh::Cylinder', 'mesh.cylinder'], ['Mesh::Cone', 'mesh.cone'], ['Mesh::Sphere', 'mesh.sphere'],
  ['Mesh::Ellipsoid', 'mesh.ellipsoid'], ['Mesh::Torus', 'mesh.torus'],
  ['Points::Feature', 'points.feature'],
  ['App::DocumentObjectGroup', 'app.group'], ['App::Part', 'app.group'],
];

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** The generic script name of a type id: 'arch.wall' → 'Arch::Wall', 'pd.additiveBox' → 'PartDesign::AdditiveBox'. */
export function genericTypeName(id) {
  const dot = id.indexOf('.');
  if (dot < 0) return `${MODULE_PREFIX[id] ?? capital(id)}::${capital(id)}`;
  const prefix = id.slice(0, dot);
  return `${MODULE_PREFIX[prefix] ?? capital(prefix)}::${capital(id.slice(dot + 1))}`;
}

/**
 * The whole table for a list of type ids: [{ name, id }] — named types first, then a generic name for each id
 * that has no named one. Names are unique.
 */
export function typeTable(ids) {
  const known = new Set(ids);
  const out = [];
  const names = new Set();
  const covered = new Set();
  for (const [name, id] of NAMED_TYPES) if (known.has(id) && !names.has(name)) { out.push({ name, id }); names.add(name); covered.add(id); }
  for (const id of [...ids].sort()) {
    const name = genericTypeName(id);
    if (names.has(name)) continue;
    out.push({ name, id });
    names.add(name);
  }
  return out;
}

/** Script name → type id (or the id itself), case-sensitive like the names scripts use; null if unknown. */
export function resolveTypeName(name, ids) {
  const text = String(name ?? '').trim();
  const known = ids instanceof Set ? ids : new Set(ids);
  if (known.has(text)) return text;
  for (const [n, id] of NAMED_TYPES) if (n === text && known.has(id)) return id;
  for (const id of known) if (genericTypeName(id) === text) return id;
  // A loose match: case and separators ('part::box', 'Part.Box').
  const loose = text.toLowerCase().replace(/::|\./, '::');
  for (const { name: n, id } of typeTable([...known])) if (n.toLowerCase() === loose) return id;
  return null;
}

/** Type id → its script name (the first named one, else the generic name). */
export function scriptTypeName(id) {
  for (const [n, t] of NAMED_TYPES) if (t === id) return n;
  return genericTypeName(id);
}
