// Package "collab": Version History, co-authoring, comments, Compare, protection, Inspect Document,
// compatibility and properties. One entry point for app.js (initCollab) and commands.js.
import { initCoauthor, pull, opts, enabled as coauthorEnabled } from './coauthor.js';
import { initCollabUi } from './collabUi.js';
import { initVersions, openVersionHistory, snapshot } from './versions.js';
import { initProtect, encryptDialog, modifyPasswordDialog, toggleFinal, toggleAlwaysReadOnly, isFinal, isAlwaysReadOnly, isEncryptedDoc } from './protect.js';
import { initCompare, compareWithFile, review, acceptAll, rejectAll, endReview } from './compare.js';
import { infoDialog, inspectDialog, compatibilityDialog, propertiesDialog, initDocInfo } from './docInfo.js';
import { view as commentView, navigate, deleteComment, deleteAllOnSlide, deleteAllInDoc, markersShown, setMarkers, refreshUsers, newMemo, memosOf, viewMemos, confirmDeleteObject, confirmDeleteSlide, confirmDeleteAll } from './comments.js';

export {
  pull, opts, coauthorEnabled, openVersionHistory, snapshot, encryptDialog, modifyPasswordDialog, toggleFinal, toggleAlwaysReadOnly, isFinal, isAlwaysReadOnly, isEncryptedDoc,
  compareWithFile, review, acceptAll, rejectAll, endReview, infoDialog, inspectDialog, compatibilityDialog, propertiesDialog,
  commentView, navigate, deleteComment, deleteAllOnSlide, deleteAllInDoc, markersShown, setMarkers, newMemo, memosOf, viewMemos, confirmDeleteObject, confirmDeleteSlide, confirmDeleteAll,
};

let started = false;
export function initCollab() {
  if (started) return;
  started = true;
  initProtect();
  initCoauthor();
  initCollabUi();
  initVersions();
  initCompare();
  initDocInfo();
  refreshUsers().catch(() => {});
}
