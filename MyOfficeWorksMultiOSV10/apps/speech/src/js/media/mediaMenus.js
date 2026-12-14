// Menu rows of the media package (Insert, Slide Show, the object context menu).
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';
import { item } from '../editor/commands.js';

const SEP = { separator: true };
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

/** Insert: Video ▸ (file, live camera), Audio ▸ (file, record), Screen Recording, 3D Model. */
export function mediaInsertItems() {
  return [
    sub(t('md.menuVideo'), 'video', [item('video'), item('onlineVideo'), item('stockVideos'), item('cameraInsert')]),   // onlineVideo: package extras; stockVideos: package online
    sub(t('md.menuAudio'), 'audio', [item('audio'), item('recordAudio'), SEP, item('soundtrack')]),
    item('screenRecording'), item('model3d'), item('online3d'),   // online3d: package online
  ];
}
/** Slide Show: Record ▸, Clear ▸, Use recorded timings and narrations. */
export function mediaShowItems() {
  return [
    sub(t('cmd.recordShow'), 'recordShow', [item('recordFromCurrent'), item('recordFromStart')]),
    sub(t('md.clearRecording'), 'clearRec', [item('clearRecordingCurrent'), item('clearRecordingAll')]),
    item('useRecordings'), item('soundtrack'),
  ];
}
/** Object context menu rows (with a trailing separator), or nothing. */
export function mediaElementItems(el) {
  if (el.type === 'media') {
    const list = [item('mediaPlay'), item('mediaTrim'), item('mediaBookmark')];
    if (el.kind !== 'audio') list.push(item('mediaPoster'), item('mediaCaptions'));
    return [...list, SEP];
  }
  if (el.type === 'model3d') return [item('model3dPanZoom'), item('model3dReset'), SEP];
  return [];
}
