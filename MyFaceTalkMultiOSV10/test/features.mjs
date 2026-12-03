// Every feature of MyFaceTalk, and the rule that each one is verified by at least one passing test.
// JS tests name their features as the third element of a test entry: [name, fn, ["call.video", ...]].
// Rust tests are mapped here by name (RUST_FEATURES). `npm test` fails when a feature has no passing test.

export const FEATURES = {
  // protocol and core
  "protocol.codec": "MIP/1.0 messages (RTSP-style) are written and read; bad input is refused",
  "protocol.peer": "the phone port answers OPTIONS/DESCRIBE/MESSAGE and rejects what does not fit",
  "store.persist": "profile, contacts, settings, history and messages are kept in phone.json",
  "net.lanOnly": "only internal-network addresses may call or be called (when switched on)",
  "ui.security": "the UI port refuses other web pages and clients without the token",
  "dnd.sessionReset": "every start takes calls, even if Do not disturb was left on",
  "installer.language": "the installer's language becomes the app's language",
  "media.permissions": "camera and microphone are granted to the app's own page only",
  "media.lanBitrate": "video starts in HD on the LAN (start/max bitrate in the SDP)",
  // calls
  "call.video": "video call: picture and sound flow both ways over a direct host-to-host connection",
  "call.voice": "answering with voice from the incoming window",
  "call.decline": "declining an incoming call",
  "call.busy": "a second call or Do not disturb is answered busy",
  "call.cancel": "the caller hangs up while it rings: the callee sees a missed call",
  "call.timeout": "an unanswered call becomes a missed call after the ring time",
  "call.unreachable": "calling an address where nobody answers",
  "call.muteCamera": "microphone and camera on/off reach the other side",
  "call.screenShare": "sharing the screen in a call",
  "call.chat": "chatting beside the video during a call",
  "call.hangup": "hanging up ends the call on both sides and files it",
  "call.callBack": "calling back from a call record in the conversation",
  "incoming.info": "the incoming call shows the caller's registered information",
  "incoming.unknown": "an unknown caller is shown by IP address only",
  "incoming.window": "the desktop incoming window pops up, fits its card, hides when answered",
  "ringtone.styles": "ringtone style, volume and preview",
  // people
  "profile.edit": "my profile is saved and shown (to me and to the people I call)",
  "photo.upload": "a picture file becomes a profile/contact photo",
  "contact.add": "adding a contact, filled from the other side's profile",
  "contact.edit": "editing a contact",
  "contact.favorite": "favourites come first and carry a star",
  "contact.search": "searching people by name, department or address",
  "contact.contextMenu": "right-click menu on people with colour icons",
  "contact.delete": "deleting a contact after confirming",
  "contact.undoRedo": "undo and redo of contact changes",
  "presence": "reachable/not reachable shown for people",
  "details.panel": "the details panel shows a person's information",
  // messages and history
  "message.send": "messages go both ways and show as bubbles",
  "message.unread": "unread counts and marking as read",
  "message.undelivered": "a message that could not be delivered is marked",
  "message.clear": "clearing a conversation",
  "history.recent": "recent calls list, deleting an entry, clearing all",
  "dial.address": "calling an IP address from the New call dialog",
  "dial.message": "messaging any IP address from the New call dialog",
  // settings
  "settings.themeLanguage": "theme and language (Korean, English, Japanese) switch",
  "settings.ringSeconds": "ring time",
  "settings.dnd": "Do not disturb from the toolbar (slashed bell)",
  "settings.peerPort": "changing the call port; a busy port is reported",
  "settings.lanOnlySwitch": "the internal-network-only switch",
  "settings.devices": "camera/microphone/speaker choice and device test",
  "settings.cameraResolution": "camera resolution (360p–1080p), used by the test and by calls",
  "settings.micGain": "microphone sensitivity, used by the test meter and by calls",
  "settings.autostart": "start with the computer switch",
  // window and tray
  "window.tray": "closing the window keeps the app running in the tray",
  "window.quit": "Quit (tray) ends the app",
  "window.minMax": "maximize and restore",
  "window.geometry": "window position and height are remembered; every start begins at the minimum width",
  "window.layout": "the window starts at its minimum width (the toolbar's own) and no button is cut off anywhere",
  "window.closeHover": "the close button turns red under the mouse",
  "tray.menu": "tray menu items: open, new call, my profile, settings, Do not disturb, about",
  "tray.states": "tray icon shows ringing, Do not disturb and unread states",
  "tray.language": "the tray menu follows the language setting",
  "sidebar.tabs": "side-panel tabs fit the narrowest panel in every language",
  "sidebar.resize": "the side panel starts at its minimum width and can be dragged up to 1.5 times as wide",
  "web.mode": "the web version: page served by myfacetalk-web, notification button, keep-open hint",
  "i18n.complete": "every text exists in Korean, English and Japanese",
  "icons.colour": "every icon, including tray menu icons, is in colour",
};

/** Rust tests (by name fragment) → features. */
export const RUST_FEATURES = [
  ["mip::tests::", ["protocol.codec"]],
  ["store::tests::", ["store.persist"]],
  ["net::tests::", ["net.lanOnly"]],
  ["ui::tests::", ["ui.security"]],
  ["answered_video_call_with_media_setup_and_hang_up", ["call.hangup"]],
  ["messages_presence_and_profile_card", ["message.unread", "presence", "message.undelivered"]],
  ["declined_busy_cancelled_and_unreachable_calls", ["call.decline", "call.busy", "call.cancel", "call.unreachable", "net.lanOnly"]],
  ["unanswered_call_becomes_missed_after_the_ring_time", ["call.timeout"]],
  ["ui_port_refuses_other_pages_and_missing_token", ["ui.security"]],
  ["peer_port_answers_raw_mip_requests", ["protocol.peer"]],
  ["every_start_takes_calls_even_if_do_not_disturb_was_left_on", ["dnd.sessionReset"]],
  ["installer_language_file", ["installer.language"]],
  ["tray_menu_in_every_language", ["tray.language"]],
  ["only_the_apps_own_page_is_granted", ["media.permissions"]],
];

export function rustFeatures(name) {
  return RUST_FEATURES.filter(([part]) => name.includes(part)).flatMap(([, f]) => f);
}
