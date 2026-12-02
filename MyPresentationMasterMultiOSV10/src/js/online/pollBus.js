// Package online — in-page events between the poll host (main window) and the show bindings
// ('results' { id, poll }, 'url' address, 'active' id, 'reveal' { id, revealed }). Other windows
// get the same news as platform events (poll-results, poll-url, poll-reveal).
import { Emitter } from '../core/util.js';

export const pollBus = new Emitter();
/** BroadcastChannel of the web build's voting page (vote.html?bc=1). */
export const POLL_CHANNEL = 'myspeech-poll';
