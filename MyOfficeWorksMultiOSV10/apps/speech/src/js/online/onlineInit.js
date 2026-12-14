// Package online — start-up of the package in the main window: the poll host (answers, results,
// voting address) and the test hooks.
import { initPollHost } from './pollHost.js';

export async function initOnline() {
  await initPollHost();
  window.__online = {
    model: () => import('./onlineModel.js'),
    pictures: () => import('./onlinePictures.js'),
    polls: () => import('./pollUi.js'),
    host: () => import('./pollHost.js'),
    addins: () => import('./addins.js'),
    render: () => import('./addinRender.js'),
  };
}
