// Icons of the drawing, BIM, assembly, CAM, surface, robot, inspection, reverse engineering and material
// additions (24x24 stroke drawings in currentColor).
const dot = (x, y, r = 1.3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor"/>`;

export default {
  // ── BIM
  archCurtainWall: '<rect x="3" y="3" width="18" height="18"/><path d="M9 3v18M15 3v18M3 9h18M3 15h18"/><path d="M4 4l4 4M10 10l4 4" opacity="0.4"/>',
  archPipe: '<path d="M3 9h12a4 4 0 0 1 4 4v8"/><path d="M3 15h10a2 2 0 0 1 2 2v4"/><ellipse cx="3" cy="12" rx="1" ry="3"/>',
  archPipeConnector: '<path d="M2 9h7M2 15h7M15 2v7M9 2v7"/><circle cx="12" cy="12" r="5"/><path d="M15 15h7M15 9h7" opacity="0.5"/>',
  archFrame: '<path d="M4 20V5h16v15"/><path d="M4 5l8 7 8-7" /><path d="M3 20h4M17 20h4"/>',
  archProfile: '<path d="M5 4h14v3h-5.5v10H19v3H5v-3h5.5V7H5z"/>',
  archTruss: '<path d="M2 17h20M5 9h14"/><path d="M2 17l3-8M22 17l-3-8M5 9l4 8 3-8 3 8 4-8"/>',
  archFence: '<path d="M4 6l1-2 1 2v15H4zM11 6l1-2 1 2v15h-2zM18 6l1-2 1 2v15h-2z"/><path d="M6 9h5M13 9h5M6 16h5M13 16h5"/>',
  archTerrain: '<path d="M2 18l5-7 4 4 5-8 6 11z"/><path d="M2 21h20"/><path d="M14 9l2 3" opacity="0.5"/>',
  archWindowLibrary: '<rect x="3" y="3" width="8" height="8"/><path d="M7 3v8M3 7h8"/><rect x="13" y="3" width="8" height="18"/><circle cx="19" cy="13" r="0.9"/><path d="M3 15h8M3 19h8" opacity="0.6"/>',
  archRebarU: '<path d="M6 4v11a6 6 0 0 0 12 0V4" stroke-width="2.2"/><path d="M3 4h4M17 4h4" opacity="0.5"/>',
  archRebarL: '<path d="M7 3v14a3 3 0 0 0 3 3h10" stroke-width="2.2"/><path d="M4 3h6" opacity="0.5"/>',
  archHelicalRebar: '<path d="M6 4c12 0 12 3 0 3s-12 3 0 3 12 3 0 3-12 3 0 3 12 3 0 3"/><path d="M12 2v20" opacity="0.3"/>',
  archAddComponent: '<rect x="3" y="10" width="12" height="10"/><path d="M14 4h7v7h-7z"/><path d="M17.5 5.5v4M15.5 7.5h4"/>',
  archRemoveComponent: '<path d="M3 10h12v10H3z"/><path d="M11 6h8v8h-8z" stroke-dasharray="2 1.5"/><path d="M13 10h4"/>',
  archMergeWalls: '<path d="M3 7h7v4H3zM14 13h7v4h-7z"/><path d="M10 9h2v6h2" /><path d="M3 18h18" opacity="0.5"/>',
  archClone: '<path d="M4 20V10l5-4 5 4v10z" opacity="0.5"/><path d="M10 20V10l5-4 5 4v10z"/><path d="M8 3l2 2-2 2" />',
  archMultiMaterial: '<path d="M4 3v18M9 3v18M12 3v18M18 3v18"/><path d="M4 7l5-4M4 13l5-6M4 19l5-6M12 8l6-5M12 14l6-6" opacity="0.5"/>',
  archMaterial: '<path d="M4 8l8-4 8 4-8 4z"/><path d="M4 8v8l8 4 8-4V8"/><path d="M8 10v6M12 12v8M16 10v6" opacity="0.4"/>',
  archProject: '<path d="M3 6h7l2 2h9v12H3z"/><path d="M8 17v-4l3-2 3 2v4" />',
  archReference: '<path d="M4 4h10l4 4v12H4z"/><path d="M14 4v4h4"/><path d="M8 15l4-4M12 11h-3M12 11v3"/>',
  archViewsManager: '<rect x="3" y="3" width="8" height="8"/><rect x="13" y="3" width="8" height="8"/><rect x="3" y="13" width="8" height="8"/><path d="M14 17h6M17 14v6"/>',
  archPanelCut: '<path d="M4 4h16v16H4z" stroke-dasharray="3 2"/><path d="M7 7h8l2 3v7H7z"/><path d="M3 21l3-3" />',
  archPanelSheet: '<rect x="2" y="4" width="20" height="16"/><path d="M4 6h6v5H4zM12 6h8v7h-8zM4 13h7v5H4z"/>',
  archNest: '<rect x="2" y="4" width="20" height="16"/><path d="M4 6h5v12H4zM11 6h9v5h-9zM11 13h4v5h-4zM17 13h3v5h-3z"/>',
  archSurvey: '<path d="M3 21l7-7"/><path d="M10 14l7-11 4 4-11 7z"/><path d="M14 6l4 4" opacity="0.5"/>',
  archCheck: '<path d="M4 20V10l6-5 6 5v10z"/><path d="M13 16l3 3 6-7" stroke-width="2"/>',
  archIfcProperties: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M7 8h4M7 12h4M7 16h4"/><path d="M13 8h4M13 12h4M13 16h4" opacity="0.6"/>',
  archIfcExplorer: '<path d="M4 4h6l2 2h8v8"/><path d="M4 4v14h7"/><circle cx="16" cy="17" r="3.5"/><path d="M18.5 19.5L22 23"/>',
  // ── Assembly
  asmGears: '<circle cx="8" cy="10" r="4"/><circle cx="17" cy="15" r="3"/><path d="M8 4v2M8 14v2M2 10h2M12 10h2M17 10v2M17 18v2M20 15h2"/>',
  asmBelt: '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="12" r="4"/><path d="M6 8.5l12-.5M6 15.5l12 .5"/>',
  asmRackPinion: '<circle cx="12" cy="9" r="5"/><path d="M2 18h20"/><path d="M4 18v-2M8 18v-2M12 18v-2M16 18v-2M20 18v-2"/>' + dot(12, 9),
  asmScrew: '<path d="M10 2h4v4h-4z"/><path d="M12 6v16"/><path d="M9 8l6 2M9 12l6 2M9 16l6 2"/><path d="M4 20h4" />',
  asmSimulation: '<circle cx="12" cy="12" r="9"/><path d="M10 8l6 4-6 4z" fill="currentColor"/><path d="M3 12h2" />',
  asmRunSimulation: '<path d="M4 4h4v16H4z" opacity="0.5"/><path d="M11 6l9 6-9 6z"/><path d="M11 12h-3" />',
  asmNewPart: '<path d="M4 8l7-4 7 4v8l-7 4-7-4z"/><path d="M19 15v6M16 18h6"/>',
  asmBomSheet: '<rect x="3" y="3" width="18" height="18"/><path d="M3 8h18M3 13h18M3 18h18M8 3v18"/><path d="M11 5.5h7" opacity="0.6"/>',
  // Joint limits: a hinge whose arm swings inside an arc between two stops.
  asmJointLimits: '<circle cx="12" cy="15" r="2"/><path d="M12 15l5-7"/><path d="M5 10a8.5 8.5 0 0 1 14 0" stroke-dasharray="2 1.5"/><path d="M4 8.5l2.5 3M20 8.5l-2.5 3" stroke-width="2"/><path d="M6 21h12"/>',
  // ── CAM
  camPocket3d: '<path d="M3 8l9-4 9 4-9 4z"/><path d="M3 8v8l9 4 9-4V8"/><path d="M7 11c2 3 8 3 10 0" />',
  camSlot: '<rect x="3" y="9" width="18" height="6" rx="3"/><path d="M8 4v5M8 15v5" opacity="0.5"/>',
  camProfileCurves: '<path d="M4 16c3-10 8 4 12-6 2-4 4-3 4-3"/><path d="M4 20c3-10 8 4 12-6" stroke-dasharray="2 1.5" opacity="0.7"/>',
  camVcarve: '<path d="M3 5l9 14 9-14"/><path d="M8 5l4 7 4-7" opacity="0.5"/>',
  camTapping: '<path d="M9 2h6v5H9z"/><path d="M10 7v13l2 2 2-2V7"/><path d="M8 10l8 2M8 14l8 2" opacity="0.7"/>',
  camProbe: '<path d="M12 2v14"/><circle cx="12" cy="18" r="2.5"/><path d="M3 22h18"/><path d="M8 4h8" />',
  camCustom: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M7 9l3 3-3 3M12 15h5"/>',
  camDressBoundary: '<rect x="4" y="4" width="16" height="16" stroke-dasharray="3 2"/><path d="M2 12h6l3-5 3 10 3-5h5"/>',
  camDressAxisMap: '<ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M12 3h8M12 21h8" /><path d="M2 12h6" stroke-dasharray="2 1"/>',
  camDressZCorrect: '<path d="M3 16c4-4 8 2 12-2s6 0 6 0"/><path d="M6 4v8M6 12l-2-2M6 12l2-2M16 4v6"/>',
  camDressArray: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><path d="M5 6h3M16 6h3M5 17h3M16 17h3"/>',
  camToolLibrary: '<path d="M4 3v18M9 3v18M14 3v18"/><path d="M18 3l3 18" /><path d="M2 21h20"/>',
  camSetupSheet: '<rect x="4" y="2" width="16" height="20" rx="1"/><path d="M8 7h8M8 11h8M8 15h5"/><circle cx="17" cy="17" r="2.5"/>',
  camSanity: '<path d="M12 2l8 4v6c0 5-4 9-8 10-4-1-8-5-8-10V6z"/><path d="M8 12l3 3 5-6"/>',
  // Stock from a solid: a lumpy cast body with a dashed grown outline round it.
  camStockSolid: '<path d="M6 9l5-4 7 2 1 8-6 4-7-3z"/><path d="M3 8.5l7.5-6 10 3 1.5 10.5-8.5 6-9.5-4z" stroke-dasharray="2 1.5"/><path d="M11 5v14" opacity="0.5"/>',
  // ── Surface
  srfGeomFill: '<path d="M4 18c2-8 6-12 14-14"/><path d="M4 18c6 0 12 1 16-1"/><path d="M18 4c1 4 2 8 2 13"/><path d="M8 15c3-4 6-6 9-7M11 17c2-3 4-5 7-6" opacity="0.5"/>',
  srfCurveOnMesh: '<path d="M2 18l6-12 6 12 6-12" opacity="0.4"/><path d="M2 18h18M8 6h12" opacity="0.4"/><path d="M3 15c5-2 10 0 16-6" stroke-width="2"/>',
  // ── Robot
  robSetHome: '<path d="M3 11l9-7 9 7v10H3z"/><path d="M10 21v-6h4v6"/><path d="M16 3v4" />' + dot(12, 11),
  robWaypointDefaults: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><path d="M5 5l2 2M17 17l2 2" opacity="0.5"/>',
  robWaypointAtPoint: '<path d="M12 21s-6-6-6-11a6 6 0 0 1 12 0c0 5-6 11-6 11z"/><path d="M12 7v6M9 10h6"/>',
  robEdgeTrajectory: '<path d="M3 20l6-12h12"/>' + dot(3, 20) + dot(6, 14) + dot(9, 8) + dot(15, 8) + dot(21, 8),
  robDressup: '<path d="M3 18c4-10 8-10 12-4s6 0 6-6"/><path d="M16 2l2 2-6 6-2-2z" />',
  robCompound: '<path d="M3 8c3-4 5-4 7 0"/><path d="M10 8c2 4 4 4 6 0"/><path d="M16 8c2-4 4-4 5 0"/><path d="M3 16h18" stroke-dasharray="2 1.5"/>',
  robImportProgram: '<path d="M5 3h10l4 4v14H5z"/><path d="M8 9h4M8 13h7M8 17h5"/><path d="M2 14h5M5 12l2 2-2 2" />',
  // URDF in and out: a two-link arm on a file tag, an arrow coming in / going out.
  robImportUrdf: '<path d="M9 21h10M14 21v-5l4-5-3-4"/><circle cx="14" cy="16" r="1.6"/><circle cx="18" cy="11" r="1.4"/><path d="M2 6h7M7 4l2 2-2 2"/><path d="M3 11h4v6H3z" opacity="0.6"/>',
  robExportUrdf: '<path d="M3 21h10M8 21v-5l4-5-3-4"/><circle cx="8" cy="16" r="1.6"/><circle cx="12" cy="11" r="1.4"/><path d="M15 6h7M20 4l2 2-2 2"/><path d="M17 11h4v6h-4z" opacity="0.6"/>',
  // ── Inspection
  insVisual: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M15 9l3-3" />',
  // ── Reverse engineering
  revBSplineCurve: '<path d="M3 18C6 4 12 20 21 6"/>' + dot(4, 15, 1) + dot(8, 9, 1) + dot(12, 14, 1) + dot(16, 13, 1) + dot(20, 8, 1),
  revFitPolygon: '<path d="M3 18l5-10 6 6 7-9"/>' + dot(4, 15, 1) + dot(6, 11, 1) + dot(10, 10, 1) + dot(13, 13, 1) + dot(17, 9, 1),
  // ── Material
  matModels: '<circle cx="7" cy="7" r="3"/><path d="M14 4h6v6h-6z"/><path d="M4 20l3-6 3 6z"/><path d="M14 17c2-3 4 3 6 0"/>',
  matAppearance: '<circle cx="12" cy="12" r="8"/><path d="M8 9a5 5 0 0 1 5-3" stroke-width="2"/><circle cx="15" cy="15" r="1.5" opacity="0.5"/>',
  matInspect: '<path d="M4 8l7-4 7 4-7 4z"/><path d="M4 8v8l7 4" /><circle cx="17" cy="16" r="3"/><path d="M19 18l3 3"/>',
  matImportCard: '<rect x="8" y="3" width="13" height="18" rx="1"/><path d="M11 8h7M11 12h7M11 16h4"/><path d="M2 12h6M6 10l2 2-2 2"/>',
  matExportCard: '<rect x="3" y="3" width="13" height="18" rx="1"/><path d="M6 8h7M6 12h7M6 16h4"/><path d="M16 12h6M20 10l2 2-2 2"/>',
};
