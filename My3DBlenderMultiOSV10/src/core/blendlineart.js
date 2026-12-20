// What a .blend file says of line art and of textured strokes and fills: the modifiers' settings, how objects, collections and materials take part, and
// a drawing material's look as a layer's.
import { LAYER_LOOK } from './gpencillook.js';

const DEG = 180 / Math.PI;
const tidy = (x) => (Array.isArray(x) ? x.map(tidy) : typeof x === 'number' ? Number(x.toPrecision(7)) : x);
const bits = (mask) => Array.from({ length: 8 }, (_, i) => Boolean((mask >> i) & 1));
const byFlag = (table) => (n) => table[n] ?? 'INHERIT';
const objectUsage = byFlag({ 1: 'INCLUDE', 2: 'OCCLUSION_ONLY', 4: 'EXCLUDE', 8: 'INTERSECTION_ONLY', 16: 'NO_INTERSECTION', 32: 'FORCE_INTERSECTION' });
const collectionUsage = byFlag({ 0: 'INCLUDE', 1: 'OCCLUSION_ONLY', 2: 'EXCLUDE', 4: 'INTERSECTION_ONLY', 8: 'NO_INTERSECTION', 16: 'FORCE_INTERSECTION' });
const some = (o) => (Object.keys(o).length ? o : null);

/** An object's, a collection's and a material's own words, or null when they say nothing. */
export function objectLineArt(ob) {
  const l = ob.sub('lineart');
  if (!l) return null;
  const flags = l.get('flags') ?? 0;
  return some({
    ...(l.get('usage') ? { usage: objectUsage(l.get('usage')) } : {}),
    ...(flags & 1 ? { creaseOn: true, crease: tidy(l.get('crease_threshold') * DEG) } : {}),
    ...(flags & 2 ? { intersectionPriority: l.get('intersection_priority') } : {}),
  });
}
export function collectionLineArt(rec) {
  const flags = rec.get('lineart_flags') ?? 0;
  return some({
    ...(rec.get('lineart_usage') ? { usage: collectionUsage(rec.get('lineart_usage')) } : {}),
    ...(flags & 1 ? { intersectionMask: bits(rec.get('lineart_intersection_mask')) } : {}),
    ...(flags & 2 ? { intersectionPriority: rec.get('lineart_intersection_priority') } : {}),
  });
}
export function materialLineArt(ma) {
  const l = ma.sub('lineart');
  if (!l) return null;
  const flags = l.get('flags') ?? 0;
  const mask = l.get('material_mask_bits') ?? l.get('transparency_mask') ?? 0;
  return some({
    ...(flags & 1 ? { maskOn: true, mask: bits(mask) } : {}),
    ...((l.get('mat_occlusion') ?? 1) !== 1 ? { occlusion: l.get('mat_occlusion') } : {}),
    ...(flags & 4 ? { intersectionPriority: l.get('intersection_priority') } : {}),
  });
}

/** Ours ← Blender's, in the form blendsettings.js fills a modifier by. */
const named = (pairs) => Object.fromEntries(pairs.split(' ').map((x) => x.split(':')));
export const DRAWING_LINE_MAPS = {
  LINEART: ['LINEART', {
    ...named('sourceType:source_type contour:use_contour silhouette:silhouette_filtering invertSilhouette:use_invert_silhouette crease:use_crease creaseAngle:crease_threshold creaseOnSmooth:use_crease_on_smooth creaseOnSharp:use_crease_on_sharp intersection:use_intersection material:use_material edgeMark:use_edge_mark loose:use_loose looseAsContour:use_loose_as_contour overlapTypes:use_overlap_edge_type_support lightContour:use_light_contour shadow:use_shadow shadowRegion:shadow_region_filtering shadowNear:shadow_camera_near shadowFar:shadow_camera_far shadowSize:shadow_camera_size instances:use_object_instances clipBoundaries:use_clip_plane_boundaries overlappingEdges:use_edge_overlap backFaceCulling:use_back_face_culling customCamera:use_custom_camera overscan:overscan trimToImage:use_image_boundary_trimming occlusionRange:use_multiple_levels levelStart:level_start levelEnd:level_end materialMask:use_material_mask materialMaskBits:use_material_mask_bits materialMaskMatch:use_material_mask_match intersectionMaskBits:use_intersection_mask intersectionMaskMatch:use_intersection_match faceMark:use_face_mark faceMarkInvert:use_face_mark_invert faceMarkBoundaries:use_face_mark_boundaries faceMarkKeepContour:use_face_mark_keep_contour chainIntersections:use_fuzzy_intersections chainAll:use_fuzzy_all chainLoose:use_loose_edge_chain chainGeometry:use_geometry_space_chain chainThreshold:chaining_image_threshold smoothTolerance:smooth_tolerance splitAngle:split_angle strength:opacity depthOffset:stroke_depth_offset offsetToCustomCamera:use_offset_towards_custom_camera sourceGroup:source_vertex_group invertSourceGroup:invert_source_vertex_group matchGroupNames:use_output_vertex_group_match_by_name outputGroup:vertex_group layer:target_layer invertCollection:use_invert_collection'),
    sourceCollection: (_, c) => c.collection?.(c.rec.get('source_collection')) ?? null,
    sourceObject: (s, c) => c.link(s.source_object) ?? null, lightObject: (s, c) => c.link(s.light_contour_object) ?? null, camera: (s, c) => c.link(s.source_camera) ?? null,
    // A stroke's width is twice its radius, in hundredths; before 4.3 it was told in pixels.
    width: (s, c) => tidy(c.rec.has('radius') ? s.radius * 200 : s.thickness / 10),
  }],
  GREASE_PENCIL_TEXTURE: ['TEXTURE', named('mode:mode fitMethod:fit_method uvOffset:uv_offset uvScale:uv_scale alignmentRotation:alignment_rotation fillRotation:fill_rotation fillOffset:fill_offset fillScale:fill_scale')],
  GREASE_PENCIL_VERTEX_WEIGHT_ANGLE: ['WEIGHT_ANGLE', named('targetGroup:target_vertex_group axis:axis space:space angle:angle minimumWeight:minimum_weight multiply:use_multiply invertOutput:use_invert_output')],
  GREASE_PENCIL_VERTEX_WEIGHT_PROXIMITY: ['WEIGHT_PROXIMITY', { ...named('targetGroup:target_vertex_group distanceStart:distance_start distanceEnd:distance_end minimumWeight:minimum_weight multiply:use_multiply invertOutput:use_invert_output'), object: (s, c) => c.link(s.object) ?? null }],
};

/** What a drawing material says beyond its colours, as a layer says it. `image(pointer)` gives a picture of the document. Plain settings are left out. */
/** How a file's material draws strokes, as this program's materials keep it (`mat.gp`), or null when it is none for drawings. */
export function drawnStyle(style, image) {
  if (!style) return null;
  const flag = style.get('flag') ?? 0;
  const [line, fill] = [style.get('stroke_rgba') ?? [0, 0, 0, 1], style.get('fill_rgba') ?? [0.212, 0.212, 0.212, 1]];
  const switches = { hide: flag & 2, lock: flag & 4, ghost: flag & 8, showFill: flag & 512, strokeHoldout: flag & 8192, fillHoldout: flag & 16384 };
  return {
    showStroke: Boolean(flag & 256), color: tidy(line.slice(0, 3)), alpha: tidy(line[3]), ...materialLook(style, image), fillColor: tidy(fill.slice(0, 3)), fillAlpha: tidy(fill[3]),
    ...Object.fromEntries(Object.entries(switches).filter(([, on]) => on).map(([k]) => [k, true])), ...(style.get('index') ? { pass: style.get('index') } : {}),
  };
}
export function materialLook(style, image) {
  const flag = style.get('flag') ?? 0;
  const at = (n, fallback = 0) => style.get(n) ?? fallback;
  const look = {
    lineType: ['LINE', 'DOTS', 'SQUARES'][at('mode')] ?? 'LINE', strokeStyle: at('stroke_style') === 1 ? 'TEXTURE' : 'SOLID', strokeImage: at('stroke_style') === 1 ? image?.(style.get('sima')) ?? null : null, strokeMix: tidy(at('mix_stroke_factor')),
    pixelSize: tidy(at('texture_pixsize', 100)), alignment: ['PATH', 'OBJECT', 'FIXED'][at('alignment_mode')] ?? 'PATH', alignmentRotation: tidy(at('alignment_rotation') * DEG),
    fillStyle: { 1: 'GRADIENT', 3: 'TEXTURE' }[at('fill_style')] ?? 'SOLID',
  };
  if (look.fillStyle !== 'SOLID') {
    const second = at('mix_rgba', [1, 1, 1, 1]);
    Object.assign(look, {
      gradientType: at('gradient_type') === 1 ? 'RADIAL' : 'LINEAR', fillColor2: tidy(second.slice(0, 3)), fillOpacity2: tidy(second[3]), flipFill: Boolean(flag & 64), fillImage: look.fillStyle === 'TEXTURE' ? image?.(style.get('ima')) ?? null : null,
      fillMix: tidy(at('mix_factor')), textureOffset: tidy(at('texture_offset', [-0.5, 0])), textureScale: tidy(at('texture_scale', [1, 1])), textureAngle: tidy(at('texture_angle') * DEG), textureClamp: Boolean(flag & 16),
    });
  }
  return Object.fromEntries(Object.entries(look).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(LAYER_LOOK[k].def)));
}
