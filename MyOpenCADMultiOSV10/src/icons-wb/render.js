// Icons of the Render workbench (24x24 stroke drawings in currentColor).
export default {
  renderWorkbench: '<path d="M4 18l4-9 4 6 3-4 5 7z"/><circle cx="17" cy="6" r="2.4"/><path d="M17 1.8v1M21.2 6h-1M19.9 3.1l-.7.7" opacity="0.6"/>',

  // ── setup
  renderProject: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M6 15l3.5-4.5 2.5 3 2-2.5 3 4"/><circle cx="16.5" cy="8" r="1.4"/><path d="M8 21h8M12 18v3"/>',
  renderCamera: '<path d="M3 8.5a1.5 1.5 0 0 1 1.5-1.5h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 19 8.5V17a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 3 17z"/><circle cx="11" cy="12.5" r="3.4"/><path d="M19 11l3-1.5v6L19 14" opacity="0.6"/>',
  renderMaterial: '<circle cx="12" cy="12" r="8.5"/><path d="M7 9a6 6 0 0 1 4.5-3.3" opacity="0.7"/><ellipse cx="12" cy="15.5" rx="6.5" ry="2" opacity="0.45"/><circle cx="9" cy="8.5" r="1" fill="currentColor"/>',
  renderTexture: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18" opacity="0.5"/><path d="M5 19c2-3 4-1 6-4s4-2 8-6"/>',
  renderEnvironment: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c-3 3-3 15 0 18M12 3c3 3 3 15 0 18" opacity="0.55"/><path d="M5.5 8.5c4 1 9 1 13 0" opacity="0.4"/>',

  // ── lights
  renderPointLight: '<path d="M9 17v-1.5A6 6 0 1 1 15 15.5V17z"/><path d="M9.5 20h5M10.5 22.5h3"/><path d="M12 6.5v2M9.5 9.5l1 1" opacity="0.6"/>',
  renderSpotLight: '<rect x="8" y="2.5" width="8" height="5" rx="1"/><path d="M8.5 7.5L3 20h18L15.5 7.5" opacity="0.65"/><path d="M6 20c2 1.2 10 1.2 12 0"/>',
  renderAreaLight: '<path d="M4 4h16l-2 6H6z"/><path d="M6 13l-2 7M10 13l-1 7M14 13l1 7M18 13l2 7" opacity="0.55"/>',
  renderSunLight: '<circle cx="9" cy="9" r="3.6"/><path d="M9 2v1.6M9 14.4V16M2 9h1.6M14.4 9H16M4 4l1.1 1.1M12.9 12.9L14 14M4 14l1.1-1.1M12.9 5.1L14 4"/><path d="M14 17l5 5M17 15l5 5M11 19l3 3" opacity="0.6"/>',

  // ── rendering
  renderRender: '<path d="M12 3a9 9 0 1 0 9 9"/><path d="M12 7a5 5 0 1 0 5 5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M15 3l6 0 0 6"/>',
  renderPreview: '<path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M17 3.5l1.2 2.3L20.5 7l-2.3 1.2L17 10.5l-1.2-2.3L13.5 7l2.3-1.2z" opacity="0.6"/>',
  renderStop: '<rect x="5" y="5" width="14" height="14" rx="2.5"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" opacity="0.6"/>',
  renderShowResult: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M2.5 9h19"/><path d="M5 7h1.5M8 7h1.5" opacity="0.6"/><path d="M6 16.5l3-3.5 2.5 2 2.5-3 4 4.5"/>',
  renderSaveImage: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M6.5 16.5l3-3.5 2 2 2-2.5 3 4"/><path d="M7 3v4h8V3" opacity="0.55"/>',
  renderCopyImage: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/><path d="M10 18l3-3.2 2 1.7 2-2 2.5 3.5" opacity="0.7"/>',
  renderPrintImage: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="1.5"/><rect x="6" y="14" width="12" height="7" rx="0.5"/><path d="M8 19.5l2.2-2.5 1.8 1.5 1.6-1.8 2.4 2.8" opacity="0.7"/>',
  renderTurntable: '<ellipse cx="12" cy="17" rx="9" ry="3"/><path d="M8 14V8l4-2.5L16 8v6" opacity="0.7"/><path d="M8 8l4 2.5L16 8M12 10.5V16" opacity="0.7"/><path d="M19 11.5a9 3 0 0 1 2 3" /><path d="M21 14.5l-.2-2.4 2 .9"/>',
};
