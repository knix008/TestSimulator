// More of the meeting (methods of Session, session.js puts them on it): a part of the screen, a video
// file and the presenter's overlay in a share; turning someone's slides; hand signs; the whiteboard's
// pages and the boards kept on the server; surveys; questions about the meeting; chapters; the sign
// language interpreters; team chat's threads and files; notifications; two-step sign-in.
import { host, isDesktop } from '../platform/api.js';
import { HandReader } from './gestures.js';
import { Share } from './share.js';
import { accountOf, teamSecret } from './store.js';

/** Messages of these features that make sense outside a meeting. */
export const PLUS_OUTSIDE = ['push', 'board', 'surveyAnswer', 'surveyResults', 'doc', 'clip'];
/** Which question an error of the server answers. */
const ERRORS = [['push', /^push\./], ['board', /^(board\.|wb\.full|wb\.hostsOnly|team\.notOpen)/], ['survey', /^survey\./], ['surveyResults', /^(host\.only|meeting\.notFound|meeting\.badCode)$/],
  ['doc', /^(doc\.|hold\.kept|meeting\.notIn|team\.notOpen|files\.disk|bad$)/], ['clip', /^(clip\.|hold\.kept|team\.notOpen|files\.disk|bad$)/]];
/** What the server answers to a question about a document (the others: the name of the question). */
const DOC_ANSWERS = { create: 'created', keep: 'versionKept', restore: 'restored', share: 'shared', meeting: 'shared', delete: 'deleted', rename: 'renamed' };
const CLIP_ANSWERS = { list: 'list', delete: 'deleted' };

export const plus = {
  plusInit() {
    this.waits = new Map();
    this.share = null;
    this.wbPage = 1;
    this.boards = [];
    this.answers = [];
    this.surveyAsked = null;
    this.hands = new HandReader({
      onSign: (name, does) => this.onHandSign(name, does),
      onError: () => this.emit('notice', { kind: 'error', key: 'gesture.failed' }),
    });
  },

  /** Sends a question and waits for its answer (settle) or its refusal (plusError). */
  ask(kind, msg, ms = 15000) {
    this.waits.get(kind)?.reject(new Error('net.timeout'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (this.waits.get(kind)?.timer === timer) { this.waits.delete(kind); reject(new Error('net.timeout')); } }, ms);
      this.waits.set(kind, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); }, timer });
      this.send(msg);
    });
  },
  settle(kind, value) { const w = this.waits.get(kind); this.waits.delete(kind); w?.resolve(value); return Boolean(w); },
  /** An error that answers a question still open: its asker shows it. */
  plusError(code) {
    for (const [kind, which] of ERRORS) {
      const w = which.test(code) && this.waits.get(kind);
      if (!w) continue;
      this.waits.delete(kind);
      w.reject(new Error(code));
      return true;
    }
    // A document that is open here: its page says what is wrong.
    if (code.startsWith('doc.')) { this.emit('doc', { op: 'error', code }); return true; }
    return false;
  },

  onPlus(msg) {
    switch (msg.t) {
      case 'push': this.settle('push', msg); break;
      case 'board':
        if (msg.op === 'list') this.boards = msg.boards ?? [];
        this.settle('board', msg);
        this.emit('boards', msg);
        break;
      case 'wbAll':
        this.wbOps = msg.ops ?? [];
        this.wbPage = msg.page ?? 1;
        this.settle('board', msg);
        this.emit('wb', { all: true, from: msg.from });
        break;
      case 'survey': this.surveyAsked = msg; this.emit('survey', msg); break;
      case 'surveyThanks': this.settle('survey', msg); break;
      case 'surveyResults': this.settle('surveyResults', msg); break;
      case 'pollCsv': this.emit('pollCsv', msg); break;
      case 'answer': {
        const a = this.answers.find((x) => x.n === msg.n);
        if (a) Object.assign(a, { text: msg.text ?? '', engine: msg.engine, error: msg.error ?? '', done: true });
        this.emit('answer', msg);
        break;
      }
      case 'slides': this.onSlides(msg); break;
      case 'doc':
      case 'clip': {
        const want = this.wants?.[msg.t];
        if (want && want.op === msg.op && (!want.id || want.id === (msg.id ?? msg.doc?.id ?? msg.clip?.id))) { this.wants[msg.t] = null; this.settle(msg.t, msg); }
        this.emit(msg.t, msg);
        break;
      }
      default: break;
    }
  },

  // ───────── what is shared: the screen or a part of it, a video file, the presenter over it

  /** Puts a share on the air (in place of the one before). */
  startShare(share) {
    this.stopScreen(false);
    this.share = share;
    this.screenStream = new MediaStream([share.track, share.sound].filter(Boolean));
    this.mesh.setTrack('screenVideo', share.track);
    this.mesh.setTrack('screenAudio', share.sound);
    this.local.screen = true;
    this.send({ t: 'state', screen: true, screenStream: this.mesh.screen.id });
    this.emit('local');
    this.emit('media');
    this.emit('share');
  },

  async shareVideo(file) {
    if (this.local.viewer) return;
    this.startShare(await Share.file(file, { onEnd: () => this.stopScreen(true), onState: () => this.emit('shareClock') }));
  },

  /** The part or the overlay changed: the track that goes out may be another one now. */
  shareTrackChanged() {
    const s = this.share;
    if (!s || !this.local.screen) return;
    if (this.mesh.tracks.screenVideo !== s.track) {
      this.mesh.setTrack('screenVideo', s.track);
      this.screenStream = new MediaStream([s.track, s.sound].filter(Boolean));
    }
    this.emit('media');
    this.emit('share');
  },
  async shareRegion(region) { if (this.share) { await this.share.setRegion(region); this.shareTrackChanged(); } },
  async shareFace(face) {
    if (!this.share) return;
    await this.share.setFace(face, this.settings(), this.camera.raw?.getVideoTracks()[0] ?? null);
    this.shareTrackChanged();
  },

  // ───────── turning the presenter's slides

  /** Who may turn this presenter's slides ([presenter, the one who may]). */
  get slideTurners() { return (this.m?.slides ?? []).filter(([p]) => p === this.myId).map(([, c]) => c); },
  /** The presenter whose slides this window may turn (0: none). */
  get slidesOf() { return (this.m?.slides ?? []).find(([, c]) => c === this.myId)?.[0] ?? 0; },
  slides(op, to) { this.send({ t: 'slides', op, to }); },
  onSlides(msg) {
    if (['next', 'prev', 'first', 'last'].includes(msg.op)) {
      if (!this.local.screen || !this.slideTurners.includes(msg.from)) return;
      // The key goes to the program that was in front before this one; a browser cannot press keys elsewhere.
      if (isDesktop()) host('slides_key', { key: msg.op }).catch((e) => this.emit('notice', { kind: 'warn', key: `error.${String(e?.message ?? e)}`, fallback: 'error.rc.blocked' }));
      this.emit('slides', { ...msg, turned: true });
      return;
    }
    this.emit('slides', msg);
  },

  // ───────── hand signs

  /** Reads the camera for hand signs while the setting is on and the camera goes out. */
  watchHands() {
    const raw = this.settings().gestures && this.inMeeting && this.local.video ? this.camera.raw?.getVideoTracks()[0] ?? null : null;
    return this.hands.watch(raw);
  },
  onHandSign(name, does) {
    if (!this.inMeeting || !this.local.video) return;
    if (does === 'hand') { if (!this.local.hand) this.setHand(true); } else {
      if (this.m?.settings?.allowReactions === false && !this.isMod) return;
      this.react(does);
    }
    this.emit('sign', { name, does });
  },

  // ───────── the whiteboard's pages, the boards kept on the server

  get wbPages() { const p = this.m?.wbPages; return p?.length ? p : [{ id: 1, name: '' }]; },
  /** The page an operation is on (one without a page is on the first). */
  wbPageOf(op) { return op.page || this.wbPages[0].id; },
  /** What an operation from the server does to the drawings and the page shown here. */
  wbApply(op, from) {
    switch (op.k) {
      case 'clear': this.wbOps = op.page ? this.wbOps.filter((o) => this.wbPageOf(o) !== op.page) : []; break;
      case 'remove': this.wbOps = this.wbOps.filter((o) => o.id !== op.id); break;
      case 'pageGone':
        this.wbOps = this.wbOps.filter((o) => o.page !== op.page);
        if (this.wbPage === op.page) this.wbPage = op.next;
        break;
      // A new page: its maker goes there. "Everyone to this page" (a host): everyone does.
      case 'go': if (!op.own || from === this.myId) this.wbPage = op.page; break;
      case 'cursor': break;
      default: this.wbOps.push(op);
    }
  },
  boardsList() { return this.ask('board', { t: 'board', op: 'list' }); },
  boardSave(name, { id = 0, shared = false } = {}) { return this.ask('board', { t: 'board', op: 'save', name, id: id || undefined, shared }); },
  boardOpen(id, mode) { return this.ask('board', { t: 'board', op: 'open', id, mode }); },
  boardRename(id, name) { return this.ask('board', { t: 'board', op: 'rename', id, name }); },
  boardShare(id, on) { return this.ask('board', { t: 'board', op: 'share', id, on }); },
  boardDelete(id) { return this.ask('board', { t: 'board', op: 'delete', id }); },

  // ───────── documents written together, clips

  /** A question about documents (docAsk) or clips (clipAsk): one at a time, each with its own answer. */
  inTurn(kind, msg, answer) {
    this.turns ??= {};
    const go = () => { this.wants = { ...this.wants, [kind]: { op: answer, id: msg.op === 'create' || msg.op === 'list' ? '' : msg.id } }; return this.ask(kind, { t: kind, ...msg }); };
    const p = (this.turns[kind] ?? Promise.resolve()).then(go, go);
    this.turns[kind] = p;
    return p;
  },
  docAsk(msg) { return this.inTurn('doc', msg, DOC_ANSWERS[msg.op] ?? msg.op); },
  clipAsk(msg) { return this.inTurn('clip', msg, CLIP_ANSWERS[msg.op] ?? 'clip'); },
  get docsOn() { return this.welcome?.docs !== false; },
  get clipsOn() { return this.welcome?.clips?.on !== false; },

  // ───────── surveys, the polls as a file, questions about the meeting

  surveyAnswer(ticket, values, anonymous) { return this.ask('survey', { t: 'surveyAnswer', ticket, values, anonymous }); },
  async surveyResults({ address = this.conn.address, code, hostKey = '', remove = '' }) {
    await this.connect(address);
    return this.ask('surveyResults', { t: 'surveyResults', code, hostKey, delete: remove || undefined });
  },
  askMeeting(text, lang) {
    const n = (this.answers.at(-1)?.n ?? 0) + 1;
    this.answers.push({ n, question: text, text: '', engine: '', error: '', done: false });
    if (this.answers.length > 40) this.answers.shift();
    this.send({ t: 'ask', n, text, lang });
    return n;
  },

  // ───────── team chat: threads, files, changes

  teamPost(channel, { text = '', file = null, thread = 0 }) {
    if (!text.trim() && !file) return;
    this.send({ t: 'team', op: 'send', channel, text, file: file ? { id: file.id } : undefined, thread: thread || undefined });
  },
  teamThread(channel, id) { this.send({ t: 'team', op: 'thread', channel, id }); },
  teamEdit(channel, id, text) { this.send({ t: 'team', op: 'edit', channel, id, text }); },
  teamDelete(channel, id) { this.send({ t: 'team', op: 'delete', channel, id }); },
  teamReact(channel, id, emoji) { this.send({ t: 'team', op: 'react', channel, id, emoji }); },
  async teamUpload(channel, source, { text = '', thread = 0, onProgress = null } = {}) {
    const file = await this.upload(source, { channel, onProgress });
    this.teamPost(channel, { text, file, thread });
    return file;
  },
  /** A message came: into its list, or into the thread it answers. True when it is an answer. */
  teamAdd1(msg) {
    const tm = this.team;
    const m = msg.msg;
    if (!m.thread) return false;
    const top = tm.messages.get(msg.channel)?.find((x) => x.id === m.thread);
    if (top) { top.replies = (top.replies ?? 0) + 1; top.lastReply = m.at; }
    const open = tm.thread;
    if (open?.channel === msg.channel && open.id === m.thread) {
      open.messages.push(m);
      if (open.messages[0]?.id === m.thread) Object.assign(open.messages[0], { replies: (open.messages[0].replies ?? 0) + 1, lastReply: m.at });
    }
    return true;
  },
  onTeamPlus(msg) {
    const tm = this.team;
    // Old messages the server no longer keeps: what is shown is read anew.
    if (msg.op === 'expired') {
      for (const c of msg.channels ?? []) { tm.channels.set(c.id, c); if (tm.messages.delete(c.id)) this.teamHistory(c.id); }
      tm.thread = null;
      return;
    }
    if (msg.op === 'thread') { tm.thread = { channel: msg.channel, id: msg.id, messages: msg.messages ?? [] }; return; }
    if (msg.op !== 'changed') return;
    const put = (list) => { const i = list?.findIndex((x) => x.id === msg.msg.id) ?? -1; if (i >= 0) list[i] = { ...msg.msg, replies: msg.msg.replies ?? list[i].replies, lastReply: msg.msg.lastReply ?? list[i].lastReply }; };
    put(tm.messages.get(msg.channel));
    if (tm.thread?.channel === msg.channel) put(tm.thread.messages);
    const ch = tm.channels.get(msg.channel);
    if (ch && msg.last) ch.last = msg.last;
  },

  // ───────── notifications when nobody is looking at the page (a phone, a closed tab)

  /** off: this server or this browser cannot; ask: may be turned on; on; denied. */
  async pushState() {
    if (isDesktop() || !this.welcome?.push || !('PushManager' in globalThis) || !navigator.serviceWorker || !globalThis.Notification) return 'off';
    if (Notification.permission === 'denied') return 'denied';
    const reg = await navigator.serviceWorker.getRegistration();
    return (await reg?.pushManager.getSubscription()) ? 'on' : 'ask';
  },
  async pushOn(lang) {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('push.denied');
    // Notifications go to the person team chat knows.
    this.send({ t: 'team', op: 'open', secret: teamSecret(), name: this.profileName() });
    const { key } = await this.ask('push', { t: 'push', op: 'key' });
    const reg = await navigator.serviceWorker.ready;
    const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const old = await reg.pushManager.getSubscription();
    await old?.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
    await this.ask('push', { t: 'push', op: 'subscribe', subscription: sub.toJSON(), lang });
  },
  async pushOff() {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (!sub) return;
    await this.ask('push', { t: 'push', op: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe();
  },
  async pushTest() { return (await this.ask('push', { t: 'push', op: 'test' })).count ?? 0; },

  // ───────── two-step sign-in

  totpStart() { return this.accountAsk({ op: 'totpStart' }); },
  totpOn(code) { return this.accountAsk({ op: 'totpOn', code, token: accountOf(this.conn.address)?.token ?? '' }); },
  totpCodes(code) { return this.accountAsk({ op: 'totpCodes', code }); },
  totpOff(code) { return this.accountAsk({ op: 'totpOff', code }); },

  /** What the meeting's policy (set by the server's admin for a group) holds in place. */
  locked(key) { return Boolean(this.m?.policy?.locked?.includes(key)); },
  policyOff(what) { return this.m?.policy?.[what] === false; },
};

/** Puts the methods and the read-only properties on a class. */
export function installPlus(cls) {
  for (const [name, d] of Object.entries(Object.getOwnPropertyDescriptors(plus))) Object.defineProperty(cls.prototype, name, { ...d, enumerable: false });
}
