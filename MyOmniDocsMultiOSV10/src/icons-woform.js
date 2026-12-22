// Icons of the word processor's form objects and older form fields (formobjects.js): 24×24 strokes like
// icons.js, which merges them.
const frame = '<rect x="2.5" y="5" width="19" height="14" rx="2"/>';
const old = '<path d="M3 20.5h18" stroke-dasharray="2 2"/>';
export const WOFORM_ICONS = {
  formButton: `${frame}<path d="M7 15.5h10" opacity=".45"/><path d="M8 11h8M14 8.5l2.500 2.500L14 13.500"/>`,
  formCheckBox: '<rect x="3" y="5.5" width="11" height="11" rx="1.500"/><path d="M5.500 11l2.300 2.300 4-4.600M16.500 9.500h5M16.500 13h3.500"/>',
  formRadio: '<circle cx="8" cy="8" r="4"/><circle cx="8" cy="8" r="1.600"/><circle cx="8" cy="17" r="4"/><path d="M14.500 8h7M14.500 17h5"/>',
  formCombo: '<rect x="2.500" y="3.500" width="19" height="7" rx="1.500"/><path d="M16 3.500v7M17.300 6l1.300 1.500L20 6M5 7h7M3.500 13.500h12v7h-12zM6 16h7M6 18.500h5"/>',
  formListBox: '<rect x="3" y="3.500" width="18" height="17" rx="1.500"/><path d="M17 3.500v17M18 7.500h2"/><rect x="5" y="9.500" width="10" height="4" rx=".6"/><path d="M6 6.500h7M6 16.500h7"/>',
  formEdit: `${frame}<path d="M7 9v6M5.800 9h2.400M5.800 15h2.400M10.500 12h7"/>`,
  formProps: `${frame}<circle cx="12" cy="12" r="2.200"/><path d="M12 7.800v1.500M12 14.700v1.500M7.800 12h1.500M14.700 12h1.500M9.200 9.200l1 1M13.800 13.800l1 1M14.800 9.200l-1 1M10.200 13.800l-1 1"/>`,
  formRun: `${frame}<path d="M10 9l5 3-5 3z"/>`,
  legacyText: `<rect x="3" y="6" width="18" height="10" rx="1"/><path d="M6.500 9v4M5.500 9h2M5.500 13h2M10 11h7"/>${old}`,
  legacyCheck: `<rect x="3" y="6" width="10" height="10" rx="1"/><path d="M5 8l6 6M11 8l-6 6M15.500 9.500h5M15.500 13h3.500"/>${old}`,
  legacyDrop: `<rect x="3" y="6" width="18" height="10" rx="1"/><path d="M15 6v10M16.500 10l1.500 1.800L19.500 10M6 11h6"/>${old}`,
  legacyProps: `<rect x="3" y="6" width="18" height="10" rx="1"/><path d="M6 9.500h5M6 12.500h3"/><circle cx="16.500" cy="11" r="2"/>${old}`,
};
