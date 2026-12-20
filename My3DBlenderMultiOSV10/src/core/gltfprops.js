// The settings of the glTF importer and exporter under the reference's names, with its defaults and limits. `part` starts a group of rows in a form.
import { bool, choice, given, int, text } from './opprops.js';

const part = (en, ko, p) => ({ ...p, part: [en, ko] });
const when = (test, p) => ({ ...p, when: test });
const named = (p, names) => ({ ...p, names });
const ALL = 2147483647;
const LIGHTING = named(choice('export_import_convert_lighting_mode', 'Lighting Mode', '빛의 단위', 'SPEC', ['SPEC', 'COMPAT', 'RAW']), { SPEC: ['Standard', '표준 (물리 단위)'], COMPAT: ['Unitless', '단위 없이'], RAW: ['Raw', '숫자 그대로'] });
const FILES = { name: 'files', type: 'any', def: null, hidden: true };

const moving = (p) => p.export_animations;
const sampled = (p) => moving(p) && !['NLA_TRACKS', 'SCENE'].includes(p.export_animation_mode);
const packed = (p) => p.export_draco_mesh_compression_enable;
const shaped = (p) => p.export_morph;

/** Settings that need a program or an add-on this one does not have: taken from scripts and old files, and named when they ask for something. */
const ELSEWHERE = [
  given('gltf_export_id'), given('export_use_gltfpack', false), given('export_gltfpack_tc', true), given('export_gltfpack_tq', 8), { ...given('export_gltfpack_si', 1), type: 'number' }, given('export_gltfpack_sa', false), given('export_gltfpack_slb', false),
  given('export_gltfpack_vp', 14), given('export_gltfpack_vt', 12), given('export_gltfpack_vn', 8), given('export_gltfpack_vc', 8), given('export_gltfpack_vpi', 'Integer'), given('export_gltfpack_noq', true), given('export_gltfpack_kn', false),
  given('ui_tab', 'GENERAL'), given('export_keep_originals', false), given('export_unused_textures', false), given('export_optimize_disable_viewport', false), given('export_pointer_animation', false), given('export_action_filter', false),
  given('export_nla_strips', true), given('export_original_specular', false), given('export_extra_animations', false), given('export_loglevel', -1), given('will_save_settings', false), given('check_existing', true),
];
const UNMET = { export_use_gltfpack: 'an outside mesh packer', export_unused_textures: 'textures of no material', export_pointer_animation: 'animation of materials, lights and cameras', export_extra_animations: 'extra animations', export_original_specular: 'the specular of old files' };
/** What was asked for and cannot be done here. */
export const unmet = (p) => Object.entries(UNMET).filter(([name]) => p[name]).map(([name, what]) => `${name}: ${what} is not written here`);

export const GLTF_EXPORT = [
  named(choice('export_format', 'Format', '형식', 'GLB', ['GLB', 'GLTF_SEPARATE', 'GLTF_EMBEDDED']), { GLB: ['glTF Binary (.glb)', 'glTF 바이너리 (.glb)'], GLTF_SEPARATE: ['glTF Separate (.gltf + .bin + textures)', 'glTF 나눠서 (.gltf + .bin + 그림)'], GLTF_EMBEDDED: ['glTF Embedded (.gltf)', 'glTF 한 파일 (.gltf)'] }),
  when((p) => p.export_format === 'GLTF_SEPARATE', text('export_texture_dir', 'Textures', '그림 폴더')),
  text('export_copyright', 'Copyright', '저작권'),
  part('Include', '포함할 것', bool('use_selection', 'Selected Objects', '선택한 오브젝트만')), bool('use_visible', 'Visible Objects', '보이는 오브젝트만'), bool('use_renderable', 'Renderable Objects', '렌더되는 오브젝트만'),
  bool('use_active_collection', 'Active Collection', '활성 컬렉션만'), when((p) => p.use_active_collection, bool('use_active_collection_with_nested', 'Include Nested Collections', '안쪽 컬렉션도', true)), bool('use_active_scene', 'Active Scene', '지금 장면만'),
  bool('export_extras', 'Custom Properties', '사용자 속성'), bool('export_cameras', 'Cameras', '카메라'), bool('export_lights', 'Punctual Lights', '라이트'),
  part('Transform', '변환', bool('export_yup', '+Y Up', 'Y축을 위로', true)),
  part('Scene Graph', '장면 구조', bool('export_gn_mesh', 'Geometry Nodes Instances (Experimental)', '지오메트리 노드 인스턴스')), bool('export_gpu_instances', 'GPU Instances', 'GPU 인스턴스'), bool('export_hierarchy_flatten_objs', 'Flatten Object Hierarchy', '오브젝트 계층 없애기'), bool('export_hierarchy_full_collections', 'Full Collection Hierarchy', '컬렉션도 계층에 넣기'),
  part('Mesh', '메시', bool('export_apply', 'Apply Modifiers', '모디파이어 적용')), bool('export_texcoords', 'UVs', 'UV', true), bool('export_normals', 'Normals', '노멀', true), when((p) => p.export_normals, bool('export_tangents', 'Tangents', '탄젠트')), bool('export_attributes', 'Attributes', '밑줄로 시작하는 속성'),
  bool('use_mesh_edges', 'Loose Edges', '홀로 있는 에지'), bool('use_mesh_vertices', 'Loose Points', '홀로 있는 점'), bool('export_shared_accessors', 'Shared Accessors', '재질끼리 버텍스 함께 쓰기'),
  named(choice('export_vertex_color', 'Use Vertex Color', '버텍스 색', 'MATERIAL', ['MATERIAL', 'ACTIVE', 'NAME', 'NONE']), { MATERIAL: ['Material', '재질이 쓰는 것'], ACTIVE: ['Active', '활성 색'], NAME: ['Name', '이름으로'], NONE: ['None', '없음'] }),
  when((p) => p.export_vertex_color === 'NAME', text('export_vertex_color_name', 'Vertex Color Name', '색 속성 이름', 'Color')), when((p) => p.export_vertex_color !== 'NONE', bool('export_all_vertex_colors', 'Export All Vertex Colors', '모든 버텍스 색', true)),
  when((p) => p.export_vertex_color === 'MATERIAL', bool('export_active_vertex_color_when_no_material', 'Export Active Vertex Color When No Material', '재질이 없으면 활성 색', true)),
  part('Material', '재질', named(choice('export_materials', 'Materials', '재질', 'EXPORT', ['EXPORT', 'PLACEHOLDER', 'VIEWPORT', 'NONE']), { EXPORT: ['Export', '내보내기'], PLACEHOLDER: ['Placeholder', '이름만'], VIEWPORT: ['Viewport', '뷰포트 색'], NONE: ['No export', '없음'] })),
  when((p) => p.export_materials === 'EXPORT', named(choice('export_image_format', 'Images', '그림', 'AUTO', ['AUTO', 'JPEG', 'WEBP', 'NONE']), { AUTO: ['Automatic', '자동'], JPEG: ['JPEG Format (.jpg)', 'JPEG (.jpg)'], WEBP: ['WebP Format', 'WebP'], NONE: ['None', '없음'] })),
  when((p) => p.export_image_format === 'JPEG', int('export_jpeg_quality', 'JPEG Quality', 'JPEG 품질', 75, 0, 100)), when((p) => p.export_image_format === 'WEBP' || p.export_image_add_webp, int('export_image_quality', 'Image Quality', 'WebP 품질', 75, 0, 100)),
  when((p) => p.export_materials === 'EXPORT' && p.export_image_format !== 'NONE', bool('export_image_add_webp', 'Create WebP', 'WebP도 함께 만들기')), when((p) => p.export_materials === 'EXPORT' && p.export_image_format !== 'NONE', bool('export_image_webp_fallback', 'WebP Fallback', 'WebP에 PNG 붙이기')),
  bool('export_unused_images', 'Unused Images', '쓰지 않는 그림도'),
  part('Compression', '압축', bool('export_draco_mesh_compression_enable', 'Draco Mesh Compression', 'Draco 메시 압축')), when(packed, int('export_draco_mesh_compression_level', 'Compression Level', '압축 정도', 6, 0, 10)), when(packed, int('export_draco_position_quantization', 'Position Quantization Bits', '위치 비트 수', 14, 0, 30)),
  when(packed, int('export_draco_normal_quantization', 'Normal Quantization Bits', '노멀 비트 수', 10, 0, 30)), when(packed, int('export_draco_texcoord_quantization', 'Texcoord Quantization Bits', 'UV 비트 수', 12, 0, 30)), when(packed, int('export_draco_color_quantization', 'Color Quantization Bits', '색 비트 수', 10, 0, 30)), when(packed, int('export_draco_generic_quantization', 'Generic Quantization Bits', '그 밖의 값 비트 수', 12, 0, 30)),
  part('Shape Keys', '셰이프 키', bool('export_morph', 'Shape Keys', '셰이프 키', true)), when(shaped, bool('export_morph_normal', 'Shape Key Normals', '셰이프 키 노멀', true)), when((p) => shaped(p) && p.export_tangents, bool('export_morph_tangent', 'Shape Key Tangents', '셰이프 키 탄젠트')), when(shaped, bool('export_try_sparse_sk', 'Use Sparse Accessor if Better', '작아지면 바뀐 점만 쓰기', true)), when(shaped, bool('export_try_omit_sparse_sk', 'Omitting Sparse Accessor if Data is Empty', '바뀐 점이 없으면 빼기')),
  part('Armature', '아마추어', bool('export_skins', 'Skinning', '스키닝', true)), when((p) => p.export_skins, bool('export_rest_position_armature', 'Use Rest Position Armature', '레스트 포즈로 쓰기', true)), when((p) => p.export_skins, bool('export_def_bones', 'Export Deformation Bones Only', '변형하는 본만')), when((p) => p.export_skins, bool('export_armature_object_remove', 'Remove Armature Object', '아마추어 오브젝트 빼기')),
  when((p) => p.export_skins, bool('export_hierarchy_flatten_bones', 'Flatten Bone Hierarchy', '본 계층 없애기')), when((p) => p.export_skins, bool('export_leaf_bone', 'Add Leaf Bones', '끝 본 더하기')), when((p) => p.export_skins && !p.export_all_influences, int('export_influence_nb', 'Bone Influences', '버텍스마다 본 수', 4, 1, ALL)), when((p) => p.export_skins, bool('export_all_influences', 'Include All Bone Influences', '모든 본의 영향')),
  part('Lighting', '조명', LIGHTING),
  part('Animation', '애니메이션', bool('export_animations', 'Animations', '애니메이션', true)),
  when(moving, named(choice('export_animation_mode', 'Animation Mode', '애니메이션 방식', 'ACTIONS', ['ACTIONS', 'ACTIVE_ACTIONS', 'BROADCAST', 'NLA_TRACKS', 'SCENE']), { ACTIONS: ['Actions', '액션마다'], ACTIVE_ACTIONS: ['Active actions merged', '활성 액션을 하나로'], BROADCAST: ['Broadcast actions', '액션마다 모든 오브젝트에'], NLA_TRACKS: ['NLA Tracks', 'NLA 트랙마다'], SCENE: ['Scene', '장면 전체'] })),
  when((p) => moving(p) && p.export_animation_mode === 'ACTIVE_ACTIONS', text('export_nla_strips_merged_animation_name', 'Merged Animation Name', '합친 애니메이션 이름', 'Animation')),
  when((p) => moving(p) && p.export_animation_mode === 'ACTIONS', named(choice('export_merge_animation', 'Merge Animation', '합치는 기준', 'ACTION', ['NLA_TRACK', 'ACTION', 'NONE']), { NLA_TRACK: ['NLA Track Names', 'NLA 트랙 이름'], ACTION: ['Actions', '액션'], NONE: ['No Merge', '합치지 않음'] })),
  when((p) => moving(p) && p.export_animation_mode === 'SCENE', bool('export_anim_scene_split_object', 'Split Animation by Object', '오브젝트마다 나누기', true)), when(moving, bool('export_bake_animation', 'Bake All Objects Animations', '모든 오브젝트 굽기')),
  when(moving, bool('export_frame_range', 'Limit to Playback Range', '재생 범위만')), when(moving, bool('export_anim_slide_to_zero', 'Set All glTF Animation Starting at 0', '0초에서 시작')), when(moving, named(choice('export_negative_frame', 'Negative Frames', '0 아래 프레임', 'SLIDE', ['SLIDE', 'CROP']), { SLIDE: ['Slide', '밀기'], CROP: ['Crop', '자르기'] })),
  when((p) => moving(p) && p.export_skins, bool('export_anim_single_armature', 'Export all Armature Actions', '하나뿐인 아마추어의 모든 액션', true)), when((p) => moving(p) && p.export_skins, bool('export_reset_pose_bones', 'Reset Pose Bones Between Actions', '액션 사이에 포즈 되돌리기', true)),
  when((p) => moving(p) && p.export_morph, bool('export_morph_animation', 'Shape Key Animations', '셰이프 키 애니메이션', true)), when((p) => moving(p) && p.export_morph && p.export_morph_animation, bool('export_morph_reset_sk_data', 'Reset Shape Keys Between Actions', '액션 사이에 셰이프 키 되돌리기', true)),
  when(moving, bool('export_current_frame', 'Use Current Frame as Object Rest Transformations', '지금 프레임을 제자리로')),
  when(sampled, bool('export_force_sampling', 'Always Sample Animations', '늘 프레임마다 재기', true)), when(moving, int('export_frame_step', 'Sampling Rate', '몇 프레임마다', 1, 1, 120)), when(moving, named(choice('export_sampling_interpolation_fallback', 'Sampling Interpolation Fallback', '키가 없는 값의 보간', 'LINEAR', ['LINEAR', 'STEP']), { LINEAR: ['Linear', '선형'], STEP: ['Step', '계단'] })),
  when(moving, bool('export_optimize_animation_size', 'Optimize Animation Size', '같은 키 줄이기', true)), when((p) => moving(p) && p.export_optimize_animation_size, bool('export_optimize_animation_keep_anim_armature', 'Force Keeping Channels for Bones', '본의 채널은 남기기', true)), when((p) => moving(p) && p.export_optimize_animation_size, bool('export_optimize_animation_keep_anim_object', 'Force Keeping Channel for Objects', '오브젝트의 채널은 남기기')),
  when(moving, bool('export_convert_animation_pointer', 'Convert TRS/Weights to Animation Pointer', '애니메이션 포인터로 쓰기')),
  given('collection'), given('at_collection_center', false), given('selected', false), ...ELSEWHERE,
];

export const GLTF_IMPORT = [
  named(choice('import_shading', 'Shading', '셰이딩', 'NORMALS', ['NORMALS', 'FLAT', 'SMOOTH']), { NORMALS: ['Use Normal Data', '파일의 노멀'], FLAT: ['Flat Shading', '평평하게'], SMOOTH: ['Smooth Shading', '부드럽게'] }),
  bool('merge_vertices', 'Merge Vertices', '겹친 버텍스 합치기'), LIGHTING,
  part('Materials', '재질', bool('import_merge_material_slots', 'Merge Material Slot when possible', '같은 재질 슬롯 합치기', true)), bool('import_unused_materials', 'Import Unused Materials & Images', '쓰지 않는 재질과 그림도'), bool('import_webp_texture', 'Import WebP Textures', 'WebP 그림 쓰기'),
  part('Scene', '장면', bool('import_scene_as_collection', 'Import Scene as Collection', '장면마다 컬렉션으로', true)), bool('import_scene_extras', 'Import Scene Extras', '장면의 사용자 속성', true), bool('import_select_created_objects', 'Select Imported Objects', '가져온 오브젝트 선택', true),
  part('Bones', '본', named(choice('bone_heuristic', 'Bone Dir', '본의 방향', 'BLENDER', ['BLENDER', 'TEMPERANCE', 'FORTUNE']), { BLENDER: ['Round trip', '그대로 다시 쓰기 좋게'], TEMPERANCE: ['Average', '보기 좋게'], FORTUNE: ['Fortune', '다음 관절로'] })), bool('guess_original_bind_pose', 'Guess Original Bind Pose', '처음 묶은 포즈 짐작', true),
  given('disable_bone_shape', false), { ...given('bone_shape_scale_factor', 1), type: 'number' }, given('import_pack_images', true), given('loglevel', 0), given('directory'), given('filter_glob', '*.glb;*.gltf'), FILES,
];
