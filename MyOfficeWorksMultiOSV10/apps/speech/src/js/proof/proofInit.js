// Start-up of the proofing package: squiggles, the dictionary in the background, design suggestions
// on picture insert, and the hooks tests use (window.__msmProof).
import { initSpell } from './spell.js';
import { watchPictures } from './designSuggestPane.js';
import { renderChecker } from './accessibility.js';

let done = false;
export function initProof() {
  if (done) return;
  done = true;
  initSpell();
  watchPictures();
  window.__msmA11yChecker = renderChecker;   // ui.runChecker draws the accessibility checker with it
  window.__msmProof = {
    spell: () => import('./spell.js'), core: () => import('./proofCore.js'), speech: () => import('./speech.js'), coach: () => import('./coach.js'),
    a11y: () => import('./a11yCore.js'), designSuggest: () => import('./designSuggest.js'), review: () => import('./reviewPane.js'), outline: () => import('./outlineImport.js'), extras: () => import('./aiExtras.js'),
  };
}
