// The 3D commands on show: tabs, and in each tab groups with a line between them.
const T = (key, icon, ko, en, sketch, ...groups) => ({ key, icon: `tool:3:${icon}`, ko, en, sketch, groups: groups.map((g) => g.trim().split(/\s+/)) });
export const TABS = [
  T('sdraw', 'sketch.line', '스케치', 'Sketch', true,
    'sketch.create',
    'sketch.line sketch.line.midpoint sketch.centerline sketch.point',
    'sketch.rectangle.two_point sketch.rectangle.center sketch.rectangle.three_point sketch.rectangle.edge_center sketch.rectangle.rounded',
    'sketch.circle.center sketch.circle.two_point sketch.circle.three_point sketch.circle.two_tangent sketch.circle.three_tangent sketch.ellipse',
    'sketch.arc.three_point sketch.arc.center_point sketch.arc.tangent sketch.conic',
    'sketch.polygon.inscribed sketch.polygon.circumscribed sketch.polygon.edge',
    'sketch.slot.center_to_center sketch.slot.overall sketch.slot.center_point sketch.slot.arc_three_point sketch.slot.arc_center',
    'sketch.spline.fit_point sketch.spline.control_point sketch.spline.control_point_5 sketch.spline.control_knots sketch.spline.fit_tolerance sketch.equation_curve',
    'sketch.text sketch.cancel'),
  T('srule', 'sketch.constraint.perpendicular', '구속', 'Constraints', true,
    'sketch.dimension',
    'sketch.constraint.coincident sketch.constraint.horizontal_vertical sketch.constraint.horizontal sketch.constraint.vertical sketch.constraint.parallel sketch.constraint.perpendicular sketch.constraint.collinear',
    'sketch.constraint.tangent sketch.constraint.concentric sketch.constraint.curvature sketch.constraint.equal sketch.constraint.midpoint sketch.constraint.symmetry sketch.constraint.polygon sketch.constraint.fix',
    'sketch.auto_constrain sketch.auto_constrain_from_datum sketch.constrainer', 'sketch.inspect sketch.finish_auto_constrain'),
  T('schange', 'sketch.trim', '스케치 수정', 'Edit sketch', true,
    'sketch.fillet sketch.chamfer.equal_distance sketch.chamfer.two_distance sketch.chamfer.distance_angle sketch.blend_curve', 'sketch.trim sketch.extend sketch.break sketch.merge_lines sketch.point.divide', 'sketch.offset sketch.move sketch.scale sketch.transform',
    'sketch.mirror sketch.pattern.rectangular sketch.pattern.circular', 'sketch.construction sketch.construction_line sketch.construction_line.horizontal sketch.construction_line.vertical sketch.construction_line.angle sketch.construction_line.bisector sketch.construction_line.parallel sketch.construction_line.perpendicular sketch.construction_line.tangent_at sketch.construction_line.tangent_external sketch.construction_line.tangent_two sketch.crosshairs',
    'sketch.project sketch.intersect sketch.include_3d sketch.project_to_surface sketch.intersection_curve sketch.isoparametric_curve sketch.fit_curves_to_section sketch.spun_profile', 'sketch.insert_dxf sketch.insert_svg sketch.insert_airfoil'),
  T('solid', 'solid.extrude', '솔리드', 'Solid', false,
    'sketch.create', 'solid.extrude solid.revolve solid.sweep solid.loft', 'solid.box solid.cylinder solid.cone solid.sphere solid.torus solid.coil solid.pipe',
    'solid.hole solid.thread solid.rib solid.web solid.emboss solid.dome', 'solid.mirror solid.pattern.rectangular solid.pattern.circular solid.pattern.path', 'solid.boundary_fill solid.bounding_solid shaft_spline.insert'),
  T('change', 'solid.fillet', '솔리드 수정', 'Edit solid', false,
    'solid.press_pull solid.fillet solid.chamfer solid.shell solid.draft', 'solid.combine solid.split_body solid.split_face', 'solid.offset_face solid.replace_face solid.transform_face face.delete',
    'solid.move solid.align solid.scale solid.remove', 'solid.dogbone solid.finger_joint scan.align', 'parameters.change appearance.assign material.assign', 'timeline.compute_all timeline.play timeline.delete'),
  T('datum', 'construct.plane', '기준', 'Datums', false,
    'construct.plane.offset construct.plane.at_angle construct.plane.tangent construct.plane.midplane construct.plane.two_edges construct.plane.three_points construct.plane.along_path construct.plane.axis_point construct.plane.perpendicular construct.plane.square_to_line construct.plane',
    'construct.axis.edge construct.axis.through_cylinder construct.axis.normal_to_face construct.axis.two_planes construct.axis.two_points construct.axis', 'construct.point.vertex construct.point.center construct.point.two_edges construct.point.three_planes construct.point.edge_plane construct.point.along_path construct.point.average construct.point'),
  T('surface', 'surface.loft', '곡면', 'Surface', false,
    'surface.extrude surface.revolve surface.sweep surface.loft surface.patch surface.ruled surface.boundary surface.blend', 'surface.offset surface.offset_curve surface.midsurface surface.thicken',
    'surface.trim surface.untrim surface.extend surface.stitch surface.unstitch surface.reverse_normal', 'surface.fillet surface.chamfer surface.fair surface.match surface.morph', 'form.prototype.create form.surface form.pipe form.blend.import form.blend.export'),
  T('sheet', 'sheet.flange', '판금·플라스틱', 'Sheet, plastic', false,
    'sheet.tab sheet.flange sheet.path_flange sheet.hem sheet.fold', 'sheet.unfold sheet.refold sheet.flat_pattern sheet.corner_join', 'sheet.convert sheet.recognize sheet.perforate sheet.hardware sheet.manage_rules', 'plastic.boss plastic.lip plastic.rest plastic.snap_fit plastic.assign_rule plastic.manage_rules'),
  T('frame', 'frame.member', '용접 구조', 'Weldments', false, 'frame.member frame.trim frame.rotate_member', 'frame.end_cap frame.gusset frame.plate', 'weld.create'),
  T('assembly', 'joint.create', '조립', 'Assembly', false,
    'component.create component.insert_design', 'joint.create joint.as_built joint.origin joint.rigid_group assembly.constraint.create', 'joint.drive joint.motion_link joint.gear joint.rack_pinion joint.cam joint.screw', 'component.capture_position component.revert_position', 'contact.create contact.enable_all contact.enable_sets contact.disable_all', 'explode.create motion.study motion.trace', 'assembly.bom config.configure config.table'),
  T('inspect', 'inspect.measure', '검사', 'Inspect', false,
    'inspect.measure inspect.center_of_mass inspect.section inspect.interference', 'inspect.draft inspect.zebra inspect.curvature_comb inspect.curvature_map inspect.minimum_radius inspect.isocurve inspect.environment_map inspect.continuity inspect.accessibility', 'inspect.colored_components'),
  T('insert', 'file.insert_step', '넣기·도면', 'Insert, sheets', false, 'file.insert_step file.insert_mesh file.insert_gerber pointcloud.insert parts.fastener', 'canvas.insert canvas.edit canvas.decal', 'drawing.create file.save_mesh'),
];
/** Which tab a command sits in. */
export const tabOf = (id) => TABS.find((t) => t.groups.some((g) => g.includes(id)))?.key;
let names = {};
/** Names and explanations in both languages: { id: [ko, en, koHelp, enHelp] }. */
export async function loadWords() { names = await fetch(new URL('./words.json', import.meta.url)).then((r) => (r.ok ? r.json() : {}), () => ({})); }
export const wordsOf = (id) => names[id];
