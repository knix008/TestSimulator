// The meeting as this window takes part in it: the connection to the server, the meeting's state and
// its people, this computer's microphone, camera and screen, the connections to the others, chat,
// captions (and their translation), the whiteboard's operations, recording (here or on the server),
// live streaming, summaries, the phone bridge, remote control. The window (app.js) draws it and calls
// its methods; `emit(kind, detail)` tells the window what changed.
import { host, isDesktop } from '../platform/api.js';
import { Link, isSameServer, parseCode } from './link.js';
import { Camera, Microphone, mediaError, openCameraShare, openScreen } from './media.js';
import { Share } from './share.js';
import { installPlus, PLUS_OUTSIDE } from './session-plus.js';
import { Mesh, iceServersOf } from './rtc.js';
import { Captioner } from './captions.js';
import { Recorder } from './recorder.js';
import { PhoneBridge } from './phone.js';
import { RoomVideoIn, RoomVideoOut } from './phonevideo.js';
import { playSound } from './sounds.js';
import { MeetingKey, SEALED, fingerprints } from './e2ee.js';
import { accountOf, addRecent, applyCalendar, calendarKey, forgetHostKey, hostKeyOf, putAccount, putRegistration, putSso, putTeamRead, registrationOf, rememberServer, serverOf, ssoOf, store, teamReadOf, teamSecret } from './store.js';

export const MAX_CHAT = 2000;
/** Messages that make sense outside a meeting (to the server, or to get in or out). */
const OUTSIDE = new Set(['account', 'invite', 'team', 'ssoPoll', 'ssoSignOut', 'register', 'registration', 'registrants', 'hello', 'ping', 'create', 'schedule', 'unschedule', 'lookup', 'join', 'leave', 'end', 'cloudList', 'cloudDelete', 'caldav', ...PLUS_OUTSIDE]);
const HOSTS = Number.MAX_SAFE_INTEGER;
/** What the server says when it will not start a recording or a live stream. */
const MEDIA_ERRORS = new Set(['host.only', 'record.notAllowed', 'live.badUrl', 'live.already', 'cloud.full', 'cloud.disk', 'policy.off']);
/** Formats a streaming service takes (H.264 video, in Matroska), first the browser can make. */
export const SERVICE_MIMES = ['video/x-matroska;codecs=avc1,opus', 'video/webm;codecs=h264,opus', 'video/webm;codecs=avc1,opus'];
/** The server's "to the hosts" (u64::MAX) arrives as a float above 2^53. */
export const toHosts = (to) => Number(to) > HOSTS;

export class Session {
  constructor({ emit, settings, version }) {
    // The window's handler, then any popup that listens a while (on() → off()).
    this.listeners = new Set();
    this.emit = (kind, detail) => {
      const r = emit(kind, detail);
      for (const l of [...this.listeners]) if (l.kind === kind) { try { l.fn(detail); } catch { /* a closed popup */ } }
      return r;
    };
    this.settings = settings;
    this.version = version;
    this.conn = { state: 'off', address: '', server: '', error: '', fingerprint: '', tls: false, host: '', port: 0 };
    this.welcome = null;
    this.phase = 'idle';
    this.m = null;
    this.code = '';
    this.title = '';
    this.passcode = '';
    this.hostKey = '';
    // The host key came with being made host (not from starting or scheduling the meeting).
    this.keyHanded = false;
    this.people = new Map();
    this.me = null;
    this.chat = [];
    this.transcript = [];
    this.wbOps = [];
    this.notes = { text: '', version: 0 };
    /** What people told the hosts about others in this meeting (hosts and co-hosts only). */
    this.reports = [];
    this.speaking = new Set();
    this.local = { audio: false, video: false, screen: false, hand: false, companion: false, viewer: false };
    this.listenLang = '';
    this.muteOriginal = false;
    this.waiting = null;
    this.pending = [];
    this.unread = 0;
    this.joinedAt = 0;
    this.stats = [];
    this.rec = null;
    this.recState = null;
    this.mic = new Microphone();
    this.camera = new Camera();
    this.camera.levelOf = () => (this.local?.audio ? this.mic.level() : 0);
    this.screenStream = null;
    this.selfStream = new MediaStream();
    this.mesh = new Mesh({ send: (to, data) => this.send({ t: 'signal', to, data }), onChange: () => this.emit('media') });
    this.mesh.sendSfu = (data) => this.send({ t: 'sfu', data });
    // Pictures drawn elsewhere than on the page: recordings, live streams, what room systems see.
    this.mesh.alsoShown = () => {
      const list = [this.rec, this.cloud?.rec, this.liveRec?.rec, this.serviceRec?.rec].flatMap((r) => (r ? [...r.lines] : []));
      if (this.roomOut.running && this.roomOut.video?.srcObject) list.push([this.roomOut.video.srcObject.id, 360]);
      return list;
    };
    // End-to-end encryption: the key goes from person to person over the data channels.
    this.e2eeKey = new MeetingKey((inUse) => {
      if (inUse) for (const id of this.mesh.peers.keys()) this.mesh.sendData(id, this.e2eeKey.message());
      this.reopenChat();
      this.emit('e2ee');
    });
    this.e2eeTimer = 0;
    this.chatChain = Promise.resolve();
    this.mesh.onData = (id, data) => {
      if (data === null) { if (this.e2eeKey.ready) this.mesh.sendData(id, this.e2eeKey.message()); return; }
      this.e2eeKey.receive(data);
    };
    this.captioner = new Captioner({
      send: (c) => this.send({ t: 'caption', ...c }),
      sendAudio: (a) => this.send({ t: 'transcribe', ...a }),
      stream: () => (this.mic.track ? new MediaStream([this.mic.track]) : null),
      active: () => this.local.audio,
      onError: (code) => { this.captionsOn = false; this.emit('notice', { kind: 'error', key: code }); this.emit('captions'); },
      onLocal: (text, final) => this.addCaption({ from: this.me?.id, name: this.me?.name ?? '', text, final, at: Date.now() }),
    });
    this.captionsOn = false;
    this.cloud = null;
    this.cloudState = null;
    this.liveRec = null;
    this.serviceRec = null;
    this.summary = null;
    this.phone = new PhoneBridge({
      send: (m) => this.send(m),
      sources: () => this.phoneSources(),
      setTrack: (track) => { this.mesh.setTrack('phone', track); this.send({ t: 'state', phoneStream: track ? this.mesh.phone.id : '' }); },
      deaf: () => this.local.companion,
    });
    this.phone.callers = () => [...this.people.values()].filter((p) => p.device === 'phone' && !p.waiting).map((p) => p.id);
    // Room systems' video: their pictures here; what they see, made by the bridge.
    this.roomIn = new RoomVideoIn({ send: (m) => this.send(m), changed: () => this.emit('media', {}) });
    this.roomOut = new RoomVideoOut({
      send: (m) => this.send(m),
      pick: () => this.roomPick(),
      callers: () => [...this.people.values()].filter((p) => p.device === 'phone' && p.video && !p.waiting).map((p) => p.id),
    });
    this.mic.onSpeaking = (on, level) => {
      if (on) this.speaking.add(this.me?.id); else this.speaking.delete(this.me?.id);
      this.send({ t: 'state', speaking: on, level: Math.round(level * 100) / 100 });
      this.emit('speaking');
    };
    this.plusInit();
    this.link = new Link({ onMessage: (msg) => this.onMessage(msg), onState: (s) => this.onLinkState(s) });
  }

  get inMeeting() { return this.phase === 'in'; }
  get isMod() { return this.me?.role === 'host' || this.me?.role === 'cohost'; }
  get isHost() { return this.me?.role === 'host'; }
  get myId() { return this.me?.id ?? 0; }
  /** An end-to-end encrypted meeting (fixed when the meeting is made). */
  get e2ee() { return Boolean(this.m?.settings?.e2ee); }

  /** The code people read aloud to check that nobody sits between them ('' until the key is here). */
  async securityCode() { return this.e2ee ? this.e2eeKey.securityCode(this.mesh.fingerprints(fingerprints)) : ''; }

  /** Meeting messages go only while in a meeting (not from the waiting room, not after being removed). */
  send(msg) {
    if (!OUTSIDE.has(msg.t) && this.phase !== 'in') return;
    this.link.send(msg);
  }

  // ───────── the connection

  /** Connects (or stays connected) to a server; resolves once the server said welcome. */
  connect(address) {
    const desktop = isDesktop();
    const target = desktop ? address.trim() : '';
    if (this.conn.address === target && ['open', 'connecting', 'retry'].includes(this.conn.state) && this.welcome) return Promise.resolve(this.welcome);
    // An invitation may name another address of the server this window is on: the connection (and the sign-in) stays.
    if (desktop && target && isSameServer(target, this.conn, this.welcome)) return Promise.resolve(this.welcome);
    if (this.conn.address !== target || this.conn.state === 'off' || this.conn.state === 'closed') {
      this.welcome = null;
      this.conn = { ...this.conn, state: 'connecting', address: target, error: '', server: '' };
      this.emit('conn');
      const trusted = desktop ? serverOf(target)?.fingerprint ?? '' : '';
      this.link.connect(target, trusted).catch((error) => {
        this.conn.state = 'closed';
        this.conn.error = String(error?.message ?? error);
        this.emit('conn');
      });
    }
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
    });
  }

  disconnect() {
    this.leaveLocal();
    this.link.close();
    this.welcome = null;
    this.conn = { ...this.conn, state: 'off', error: '' };
    for (const p of this.pending.splice(0)) p.reject(new Error('net.closed'));
    this.emit('conn');
  }

  /** The user trusts a server whose certificate changed (or is new to a pinned address). */
  async trust(address, fingerprint) {
    await rememberServer(address, { fingerprint });
    this.conn.state = 'off';
    this.welcome = null;
    this.conn.address = '';
    return this.connect(address);
  }

  onLinkState(s) {
    if (s.state === 'trust') {
      this.conn.state = 'closed';
      this.conn.error = 'tls.fingerprint';
      this.emit('trust', { address: s.address, fingerprint: s.fingerprint });
      for (const p of this.pending.splice(0)) p.reject(new Error('tls.fingerprint'));
      this.emit('conn');
      return;
    }
    if (s.state === 'open') {
      Object.assign(this.conn, { state: 'open', error: '', fingerprint: s.fingerprint ?? '', host: s.host ?? '', port: s.port ?? 0, tls: Boolean(s.tls) });
      // (A new connection: the server does not know who this is in team chat until openTeam.)
      if (this.team) this.team.open = false;
      this.send({ t: 'hello', name: this.profileName(), device: isDesktop() ? 'app' : 'web', version: this.version, deviceId: store().deviceId, ssoToken: ssoOf(this.conn.address)?.token ?? '', accountToken: accountOf(this.conn.address)?.token ?? '' });
      if (isDesktop() && this.conn.address) {
        const known = serverOf(this.conn.address);
        // The first connection to an address trusts its certificate (shown in Servers; a change is asked about).
        rememberServer(this.conn.address, { fingerprint: known?.fingerprint || this.conn.fingerprint });
      }
      this.emit('log', { level: 'info', key: 'log.connected', args: { address: this.conn.address || location.host } });
    } else if (s.state === 'retry') {
      this.conn.state = 'retry';
      this.conn.error = s.error ?? '';
      this.emit('log', { level: 'warn', key: 'log.retry', args: { seconds: s.seconds, error: s.error ?? '' } });
    } else if (s.state === 'closed') {
      this.conn.state = 'closed';
      this.conn.error = s.error ?? '';
      for (const p of this.pending.splice(0)) p.reject(new Error(s.error || 'net.closed'));
    }
    this.emit('conn');
  }

  /** The name others see: the one set in the profile, else the signed-in account's, else "Guest". */
  profileName() { return store().profile?.name || this.account?.name || (globalThis.navigator?.language?.startsWith('ko') ? '참가자' : 'Guest'); }

  // ───────── meetings

  async create({ address, title, passcode, settings, createPassword }) {
    await this.connect(address);
    this.passcode = passcode ?? '';
    this.joinName = '';
    // A browser window stays with the server that served it; the app goes to a quieter one of a cluster.
    this.asked = { create: { title, passcode, settings, createPassword } };
    this.send({ t: 'create', noRedirect: !isDesktop() || undefined, title, passcode, settings, createPassword, name: this.profileName(), audio: this.local.audio, video: this.local.video, cameraStream: this.mesh.camera.id });
  }

  // ───────── single sign-on (the server's identity provider, in a browser)

  // ───────── the server's user accounts (an ID and a password the server's admin gave)

  /** { policy: off | on | required, signUp, minPassword } of the server this window is connected to. */
  get accounts() { return this.welcome?.accounts ?? { policy: 'off' }; }
  /** The account this connection is signed in to ({ login, name, email, role, … }) or null. */
  get account() { return this.welcome?.account ?? null; }
  /** Starting meetings needs a signed-in account here, and there is none yet. */
  get needsSignIn() { return Boolean(this.welcome) && this.accounts.policy === 'required' && !this.account; }

  /** Signs in with an ID (or email) and a password; resolves with the account, rejects with the reason. */
  signInAccount(login, password, code = '') {
    if (this.accounts.policy === 'off') return Promise.reject(new Error('account.off'));
    this.accountWait?.reject(new Error('account.again'));
    return new Promise((resolve, reject) => {
      this.accountWait = { resolve, reject };
      this.send({ t: 'account', op: 'signIn', login, password, code: code || undefined });
      setTimeout(() => { if (this.accountWait?.resolve === resolve) { this.accountWait = null; reject(new Error('net.timeout')); } }, 15000);
    });
  }

  signOutAccount() {
    this.send({ t: 'account', op: 'signOut', token: accountOf(this.conn.address)?.token ?? '' });
    putAccount(this.conn.address, null);
    if (this.welcome) this.welcome = { ...this.welcome, account: null };
    this.emit('account', { signedIn: false });
  }

  /** A request about accounts; resolves with the server's answer, rejects with its reason. */
  accountAsk(msg) {
    if (this.accounts.policy === 'off') return Promise.reject(new Error('account.off'));
    this.accountWait?.reject(new Error('account.again'));
    return new Promise((resolve, reject) => {
      this.accountWait = { resolve, reject };
      this.send({ t: 'account', ...msg });
      setTimeout(() => { if (this.accountWait?.resolve === resolve) { this.accountWait = null; reject(new Error('net.timeout')); } }, 15000);
    });
  }

  /** Makes an account (where the server lets people do that) and signs in to it. */
  signUpAccount({ name, email, password }) { return this.accountAsk({ op: 'signUp', name, email, password }); }
  /** Has the server mail a code to set a new password with; then sets it and signs in. */
  forgotPassword(email) { return this.accountAsk({ op: 'forgot', email }); }
  resetPassword({ email, code, password }) { return this.accountAsk({ op: 'reset', email, code, password }); }
  /** Changes the password of the account signed in to (its other devices are signed out). */
  changePassword(old, next) { return this.accountAsk({ op: 'password', old, new: next, token: accountOf(this.conn.address)?.token ?? '' }); }

  /** The server mails the meeting's invitation; resolves with how many it went to. */
  inviteByMail({ code, hostKey = '', passcode = '', emails, message = '' }) {
    this.inviteWait?.reject(new Error('net.timeout'));
    return new Promise((resolve, reject) => {
      this.inviteWait = { resolve, reject };
      this.send({ t: 'invite', code, hostKey, passcode, emails, message });
      setTimeout(() => { if (this.inviteWait?.resolve === resolve) { this.inviteWait = null; reject(new Error('net.timeout')); } }, 15000);
    });
  }

  /** The meeting is on another server of the cluster (or a quieter one is to hold a new one): go there. */
  async onRedirect(msg) {
    const asked = this.asked;
    if (this.phase === 'joining') { this.phase = 'idle'; this.emit('phase', {}); }
    let url;
    try { url = new URL(msg.url); } catch { return; }
    if (!/^https?:$/.test(url.protocol)) return;
    this.emit('notice', { kind: 'info', key: 'notice.redirect', args: { server: msg.server || url.host } });
    if (!isDesktop()) {
      const q = new URLSearchParams();
      if (asked?.join?.passcode) q.set('pwd', asked.join.passcode);
      if (asked?.join?.regToken) q.set('tk', asked.join.regToken);
      if (asked?.join?.panelistKey) q.set('pk', asked.join.panelistKey);
      // (encodeURIComponent's spaces: the link's reader does not take "+" for one.)
      const query = q.toString().replace(/\+/g, '%20');
      this.emit('navigate', { url: `${url.origin}/#${msg.code ?? ''}${query ? `?${query}` : ''}` });
      return;
    }
    // The server vouches for the other one's certificate, unless this computer knows it already.
    const address = url.protocol === 'http:' ? url.origin : url.host;
    const home = store().lastServer;
    await rememberServer(address, { name: msg.server ?? '', fingerprint: serverOf(address)?.fingerprint || msg.fingerprint || '' });
    if (home) await rememberServer(home);
    try {
      if (msg.reason === 'create' && asked?.create) {
        await this.connect(address);
        this.send({ t: 'create', noRedirect: true, ...asked.create, name: this.profileName(), audio: this.local.audio, video: this.local.video, cameraStream: this.mesh.camera.id });
      } else if (asked?.join) await this.join({ ...asked.join, address });
    } catch (error) { this.emit('notice', { kind: 'error', key: `error.${error?.message}`, fallback: String(error?.message ?? error) }); }
  }

  onAccount(msg) {
    // Two-step sign-in: the secret to scan, the recovery codes, or turned off (the account's new view follows).
    if (['resetSent', 'passwordChanged', 'passwordReset', 'totp', 'totpOn', 'totpOff'].includes(msg.op)) { this.accountWait?.resolve(msg); this.accountWait = null; return; }
    if (msg.op === 'signedIn') {
      const me = msg.me ?? {};
      if (msg.token) putAccount(this.conn.address, { token: msg.token, login: me.login || me.email || '', name: me.name ?? '' });
      if (this.welcome) this.welcome = { ...this.welcome, account: me };
      this.accountWait?.resolve(me);
      this.accountWait = null;
      this.emit('account', { signedIn: true, me });
    } else if (msg.op === 'signedOut') {
      if (this.welcome) this.welcome = { ...this.welcome, account: null };
      this.emit('account', { signedIn: false });
    } else if (msg.op === 'me' && msg.me && this.welcome) {
      this.welcome = { ...this.welcome, account: msg.me };
      this.emit('account', { signedIn: true, me: msg.me });
    }
  }

  /** The server's sign-in policy and who this connection is signed in as. */
  get sso() { return this.welcome?.sso ?? { policy: 'off' }; }

  /** Signs in: opens the server's /sso/start in a browser (`open`) and asks the server until the
   *  person is back. Resolves with { name, email }; rejects with the reason. */
  async signIn(open, { timeoutMs = 300000 } = {}) {
    if (this.sso.policy === 'off') throw new Error('sso.off');
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const base = isDesktop() ? `https://${this.conn.host.includes(':') ? `[${this.conn.host}]` : this.conn.host}:${this.conn.port}` : location.origin;
    clearInterval(this.ssoTimer);
    const result = new Promise((resolve, reject) => {
      const started = Date.now();
      this.ssoWait = { state, resolve, reject };
      this.ssoTimer = setInterval(() => {
        if (Date.now() - started > timeoutMs) { clearInterval(this.ssoTimer); this.ssoWait = null; reject(new Error('sso.timeout')); return; }
        this.send({ t: 'ssoPoll', state });
      }, 1200);
    });
    await open(`${base}/sso/start?state=${state}`);
    return result;
  }

  signOut() {
    const mine = ssoOf(this.conn.address);
    this.send({ t: 'ssoSignOut', token: mine?.token ?? '' });
    putSso(this.conn.address, null);
  }

  // ───────── team chat (outside meetings): channels, direct messages, the people and how they are

  /** Opens team chat on this connection (after each welcome and sign-in). */
  openTeam() {
    this.team = { open: false, me: '', status: 'available', users: new Map(), channels: new Map(), messages: new Map(), more: new Map(), thread: null };
    this.send({ t: 'team', op: 'open', secret: teamSecret(), name: this.profileName() });
  }

  onTeam(msg) {
    const tm = this.team;
    if (!tm) return;
    switch (msg.op) {
      case 'state':
        tm.open = true;
        tm.me = msg.me;
        tm.status = msg.status || 'available';
        tm.users = new Map(msg.users.map((u) => [u.key, u]));
        tm.channels = new Map(msg.channels.map((c) => [c.id, c]));
        break;
      case 'user':
        tm.users.set(msg.user.key, msg.user);
        if (msg.user.key === tm.me) tm.status = msg.user.presence === 'meeting' || msg.user.presence === 'offline' ? tm.status : msg.user.presence;
        break;
      case 'channel':
        if (msg.left || (msg.channel.kind === 'channel' && !msg.channel.public && !msg.channel.members.includes(tm.me))) tm.channels.delete(msg.channel.id);
        else tm.channels.set(msg.channel.id, msg.channel);
        if (msg.by && msg.by === this.welcome?.id && this.teamWait) { this.teamWait(msg.channel.id); this.teamWait = null; }
        break;
      case 'msg': {
        const ch = tm.channels.get(msg.channel);
        if (ch) { ch.last = msg.msg; ch.count = (ch.count ?? 0) + 1; }
        const list = tm.messages.get(msg.channel);
        if (!this.teamAdd1(msg) && list) list.push(msg.msg);
        if (msg.msg.from !== tm.me && this.settings().soundChat !== false) playSound('chat');
        break;
      }
      case 'history': {
        const list = tm.messages.get(msg.channel) ?? [];
        tm.messages.set(msg.channel, msg.before ? [...msg.messages, ...list] : msg.messages);
        tm.more.set(msg.channel, msg.messages.length >= 100);
        break;
      }
      default: this.onTeamPlus(msg); break;
    }
    this.emit('team', msg);
  }

  /** Unread messages of a conversation (the latest one read is remembered). */
  teamUnread(id) {
    const ch = this.team?.channels.get(id);
    if (!ch?.last || ch.last.from === this.team.me) return 0;
    const read = teamReadOf(this.conn.address, id);
    if (ch.last.id <= read) return 0;
    const list = this.team.messages.get(id);
    return list ? Math.max(1, list.filter((m) => m.id > read && m.from !== this.team.me).length) : 1;
  }
  teamMarkRead(id) {
    const ch = this.team?.channels.get(id);
    if (ch?.last && ch.last.id > teamReadOf(this.conn.address, id)) putTeamRead(this.conn.address, id, ch.last.id);
  }
  teamHistory(channel, before = 0) { this.send({ t: 'team', op: 'history', channel, before }); }
  teamSend(channel, text) { if (text.trim()) this.send({ t: 'team', op: 'send', channel, text }); }
  teamStatus(status) { this.send({ t: 'team', op: 'status', status }); }
  teamLeave(channel) { this.send({ t: 'team', op: 'leaveChannel', channel }); }
  teamAdd(channel, key) { this.send({ t: 'team', op: 'add', channel, key }); }
  /** A new channel, or the direct conversation with a person: resolves with its id. */
  teamCreate(name, isPublic, members = []) { return this.teamAsk({ t: 'team', op: 'create', name, public: isPublic, members }); }
  teamDm(key) { return this.teamAsk({ t: 'team', op: 'dm', to: key }); }
  teamAsk(msg) {
    return new Promise((resolve) => {
      this.teamWait = resolve;
      this.send(msg);
      setTimeout(() => { if (this.teamWait === resolve) { this.teamWait = null; resolve(0); } }, 5000);
    });
  }
  /** The name shown for a conversation: a channel's, or the other person's. */
  teamTitle(ch) {
    if (ch.kind !== 'dm') return ch.name;
    const other = ch.members.find((k) => k !== this.team.me) ?? this.team.me;
    return this.team.users.get(other)?.name ?? '?';
  }

  onSso(msg) {
    if (msg.view && this.welcome) this.welcome = { ...this.welcome, sso: msg.view };
    if (msg.signedOut) { this.emit('sso', { signedOut: true }); return; }
    const wait = this.ssoWait;
    if (!wait || msg.state !== wait.state || !msg.done) return;
    clearInterval(this.ssoTimer);
    this.ssoWait = null;
    if (msg.error) { wait.reject(new Error(msg.error)); return; }
    putSso(this.conn.address, { token: msg.token, name: msg.name, email: msg.email });
    wait.resolve({ name: msg.name, email: msg.email });
    this.emit('sso', { name: msg.name, email: msg.email });
    // Signed in: team chat as the person the provider named.
    this.openTeam();
  }

  /** Listens to one kind of event until the returned function is called. */
  on(kind, fn) { const l = { kind, fn }; this.listeners.add(l); return () => this.listeners.delete(l); }

  // ───────── registration (a meeting that asks people to register first)
  /** Registers on the server; resolves with { code, token, status, title, name }. */
  async register({ address, code, name, email }) {
    await this.connect(address);
    return new Promise((resolve, reject) => {
      this.regWait = { resolve, reject };
      this.send({ t: 'register', code: parseCode(code), name, email });
    });
  }
  /** How a registration stands now (the answer comes as the 'registered' event). */
  async registrationStatus({ address, code, token }) {
    await this.connect(address);
    this.send({ t: 'registration', code: parseCode(code), token });
  }
  /** The registrants of a meeting (and a decision: token + status); for its host or a host in it. */
  async registrants({ address, code, hostKey = '', token = '', status = '' }) {
    await this.connect(address);
    return new Promise((resolve, reject) => {
      this.registrantsWait = { resolve, reject };
      this.send({ t: 'registrants', code: parseCode(code), hostKey, token: token || undefined, status: status || undefined });
    });
  }

  async schedule({ address, ...item }) {
    await this.connect(address);
    return new Promise((resolve, reject) => {
      this.scheduleWait = { resolve, reject };
      this.send({ t: 'schedule', calendar: calendarKey(), ...item });
    });
  }

  /** Two-way calendar sync on a server (op: status, set {url, user, password, base}, sync).
   *  Resolves with how it stands ({on, url, user, last, error, items, removed}). */
  async caldav(address, op, extra = {}) {
    await this.connect(address);
    return new Promise((resolve, reject) => {
      const wait = { resolve, reject };
      this.caldavWait = wait;
      this.send({ t: 'caldav', op, calendar: calendarKey(), ...extra });
      setTimeout(() => { if (this.caldavWait === wait) { this.caldavWait = null; reject(new Error('caldav.timeout')); } }, 30000);
    });
  }

  async onCaldav(msg) {
    this.caldavState = msg;
    const changed = await applyCalendar(this.conn.address, msg.items ?? [], msg.removed ?? []);
    if (this.caldavWait) { this.caldavWait.resolve(msg); this.caldavWait = null; }
    this.emit('caldav', { ...msg, changed });
  }

  async unschedule({ address, code, hostKey }) {
    await this.connect(address);
    this.send({ t: 'unschedule', code, hostKey });
  }

  async lookup(address, code) {
    await this.connect(address);
    return new Promise((resolve) => {
      this.lookupWait = resolve;
      this.send({ t: 'lookup', code });
      setTimeout(() => { if (this.lookupWait === resolve) { this.lookupWait = null; resolve(null); } }, 4000);
    });
  }

  /** Joins; opts: code, passcode, name, audio, video, companion, viewer. */
  async join({ address, code, passcode = '', name = '', audio = true, video = true, companion = false, viewer = false, regToken = '', panelistKey = '' }) {
    const c = parseCode(code);
    if (!c) throw new Error('meeting.badCode');
    this.joinComing = true;
    try { await this.connect(address); } finally { this.joinComing = false; }
    this.code = c;
    this.passcode = passcode;
    this.local.companion = companion;
    this.local.viewer = viewer;
    this.local.audio = audio && !companion && !viewer;
    this.local.video = video && !companion && !viewer;
    this.hostKey = hostKeyOf(c, this.conn.address);
    this.keyHanded = false;
    this.regToken = regToken || registrationOf(c, this.conn.address)?.token || '';
    this.panelistKey = panelistKey;
    this.joinName = name;
    this.asked = { join: { code: c, passcode, name, audio, video, companion, viewer, regToken, panelistKey } };
    this.sendJoin();
    this.phase = 'joining';
    this.emit('phase');
  }

  sendJoin() {
    this.send({
      t: 'join', code: this.code, passcode: this.passcode, name: this.joinName || this.profileName(), hostKey: this.hostKey, regToken: this.regToken || undefined, panelistKey: this.panelistKey || undefined,
      audio: this.local.audio, video: this.local.video, companion: this.local.companion, viewer: this.local.viewer, cameraStream: this.mesh.camera.id,
    });
  }

  leave() {
    if (this.phase === 'idle') return;
    this.send({ t: 'leave' });
    this.leaveLocal();
  }

  endForAll() { this.send({ t: 'end' }); }

  /** Everything of the meeting on this side goes; the connection to the server stays. */
  leaveLocal(reason = '') {
    const was = this.phase;
    if (this.rec) this.stopRecording().catch(() => {});
    for (const r of [this.cloud, this.liveRec, this.serviceRec]) { if (r) { r.rec.quiet = true; r.rec.stop().catch(() => {}); } }
    this.cloud = null;
    this.liveRec = null;
    this.serviceRec = null;
    this.phone.stop();
    this.roomOut.stop();
    this.roomIn.clear();
    this.captioner.stop();
    this.captionsOn = false;
    this.stopScreen(false);
    this.hands.stop();
    this.answers = [];
    this.camera.close();
    this.mic.close();
    this.mesh.setTrack('audio', null);
    this.mesh.setTrack('video', null);
    this.mesh.closeAll();
    this.mesh.dataChannel = false;
    this.e2eeKey.clear();
    clearTimeout(this.e2eeTimer);
    this.selfStream = new MediaStream();
    if (was === 'in' && this.code) {
      addRecent({ code: this.code, title: this.title, server: this.conn.address, minutes: Math.round((Date.now() - this.joinedAt) / 60000), hostKey: this.hostKey });
    }
    this.phase = 'idle';
    this.m = null;
    this.me = null;
    this.people.clear();
    this.speaking.clear();
    this.waiting = null;
    this.rcOwner = 0;
    this.unread = 0;
    this.local.screen = false;
    this.local.hand = false;
    this.emit('phase', { reason, was });
  }

  // ───────── messages from the server

  onMessage(msg) {
    switch (msg.t) {
      case 'welcome':
        this.welcome = msg;
        this.conn.server = msg.server ?? '';
        this.mesh.setIce(iceServersOf(msg, this.conn.host || location.hostname, this.conn.port || Number(location.port) || 47800));
        if (isDesktop() && this.conn.address) rememberServer(this.conn.address, { name: msg.server });
        for (const p of this.pending.splice(0)) p.resolve(msg);
        // Back after a lost connection: into the meeting again.
        if ((this.phase === 'in' || this.phase === 'waiting' || this.phase === 'joining') && this.code) {
          this.mesh.closeAll();
          this.sendJoin();
        }
        this.emit('conn');
        this.openTeam();
        // A stored sign-in the server no longer knows (signed out elsewhere, account removed): forgotten.
        if (!msg.account && accountOf(this.conn.address)) putAccount(this.conn.address, null);
        // This server lets only its registered users start meetings: the app asks for the ID and password now.
        if (this.needsSignIn) this.emit('accountRequired', { welcome: true });
        // The calendar sync of this app's meetings here, and what it changed meanwhile.
        if (store().scheduled.some((m) => (m.server ?? '') === (this.conn.address ?? ''))) this.send({ t: 'caldav', op: 'status', calendar: calendarKey() });
        break;
      case 'created':
        this.code = msg.code;
        this.keyHanded = false;
        this.hostKey = msg.hostKey;
        this.title = msg.title;
        this.phase = 'joining';
        addRecent({ code: msg.code, title: msg.title, server: this.conn.address, hostKey: msg.hostKey, minutes: 0 });
        this.emit('log', { level: 'info', key: 'log.created', args: { code: msg.code } });
        break;
      case 'dial': this.emit('dial', msg); break;
      case 'sso': this.onSso(msg); break;
      case 'team': this.onTeam(msg); break;
      case 'caldav': this.onCaldav(msg); break;
      case 'registered':
        putRegistration({ server: this.conn.address, code: msg.code, token: msg.token, status: msg.status, title: msg.title, name: msg.name });
        if (this.regWait) { this.regWait.resolve(msg); this.regWait = null; }
        this.emit('registered', msg);
        break;
      case 'registrants':
        if (this.registrantsWait) { this.registrantsWait.resolve(msg.list ?? []); this.registrantsWait = null; }
        this.emit('registrants', msg);
        break;
      case 'scheduled':
        this.scheduleWait?.resolve(msg);
        this.scheduleWait = null;
        break;
      case 'unscheduled':
        this.emit('unscheduled', msg);
        break;
      case 'lookup':
        // Another server of the cluster may hold it: the window goes there on joining.
        this.lookupWait?.(msg.found ? { ...msg.found, code: msg.code } : msg.redirect ? { elsewhere: msg.redirect.server || msg.redirect.url, code: msg.code } : null);
        this.lookupWait = null;
        break;
      case 'waiting':
        this.phase = 'waiting';
        this.waiting = { title: msg.title, reason: msg.reason, message: msg.message ?? '', chat: this.phase === 'waiting' && this.code === msg.code ? this.waiting?.chat ?? [] : [] };
        this.code = msg.code;
        this.title = msg.title;
        this.emit('phase');
        break;
      case 'joined': this.onJoined(msg); break;
      case 'meeting': this.onMeeting(msg.m); break;
      case 'participant': this.onParticipant(msg.p); break;
      case 'left': this.onLeft(msg); break;
      case 'signal': if (this.inMeeting) this.mesh.signal(msg.from, msg.data); break;
      case 'sfu': if (this.inMeeting) this.mesh.sfuSignal(msg.data, msg.owners); break;
      case 'speaking':
        if (msg.on) this.speaking.add(msg.id); else this.speaking.delete(msg.id);
        this.emit('speaking');
        break;
      case 'chat': this.onChat(msg); break;
      case 'chatDeleted':
        this.chat = this.chat.filter((c) => c.id !== msg.id);
        this.emit('chat');
        break;
      case 'chatUpdate':
        // New reactions, or the writer's new words (never for sealed messages: their text stays opened here).
        this.chat = this.chat.map((c) => (c.id !== msg.id ? c : { ...c, reactions: msg.reactions ?? {}, ...(msg.edited && !String(msg.text ?? '').startsWith('e2ee:') ? { text: msg.text, edited: true } : {}) }));
        this.emit('chat');
        break;
      case 'react':
        this.emit('react', msg);
        if (this.settings().soundReactions) playSound('reaction', 0.08);
        break;
      case 'caption': this.addCaption(msg); if (msg.final) this.localTranslate(msg); break;
      case 'captionTr': this.onCaptionTr(msg); break;
      case 'summary':
        this.summary = msg;
        this.emit('summary', msg);
        break;
      case 'media': this.onMedia(msg); break;
      case 'cloudList': this.emit('cloudList', msg); break;
      case 'cloudDeleted': this.emit('cloudDeleted', msg); break;
      case 'phoneBridge':
        if (msg.on) this.phone.start().catch(() => {}); else this.phone.stop();
        if (msg.on) this.roomOut.start().catch(() => {}); else this.roomOut.stop();
        this.emit('meeting', {});
        break;
      case 'phoneAudio': this.phone.input(msg.id, msg.d); break;
      case 'phoneVideo': this.roomIn.input(msg.id, msg.d, msg.key); break;
      case 'phoneVideoKey': this.roomOut.keyFrame(); break;
      case 'wb':
        if (msg.op) this.wbApply(msg.op, msg.from);
        this.emit('wb', msg);
        break;
      case 'annotate': this.emit('annotate', msg); break;
      case 'notes':
        this.notes = { text: msg.notes, version: msg.version, by: msg.by, from: msg.from };
        this.emit('notes', { from: msg.from });
        break;
      case 'notesConflict':
        this.notes = { text: msg.notes, version: msg.version };
        this.emit('notes', { conflict: true });
        break;
      case 'recordAsk': this.emit('recordAsk', msg); break;
      case 'boHelp': this.emit('boHelp', msg); break;
      case 'report': this.reports.push(msg); this.emit('report', msg); break;
      case 'waitingInfo': if (this.waiting) { this.waiting.message = msg.message ?? ''; this.emit('phase'); } break;
      case 'waitingChat':
        if (this.phase === 'waiting' && this.waiting) { this.waiting.chat = [...this.waiting.chat, msg].slice(-50); this.emit('phase'); } else this.emit('waitingChat', msg);
        break;
      case 'boBroadcast': this.emit('boBroadcast', msg); break;
      case 'hostKey':
        this.keyHanded ||= this.hostKey !== msg.hostKey;
        this.hostKey = msg.hostKey;
        addRecent({ code: this.code, title: this.title, server: this.conn.address, hostKey: msg.hostKey, minutes: 0 });
        break;
      case 'rc': this.onRemote(msg); break;
      case 'attendance': this.emit('attendance', { csv: msg.csv }); break;
      case 'forced': this.onForced(msg); break;
      case 'notice': this.emit('notice', { kind: 'info', key: msg.key, args: msg.args }); break;
      case 'account': this.onAccount(msg); break;
      case 'redirect': this.onRedirect(msg); break;
      case 'invited': this.inviteWait?.resolve(msg.count ?? 0); this.inviteWait = null; break;
      case 'error': this.onError(msg.code); break;
      default: this.onPlus(msg); break;
    }
  }

  onJoined(msg) {
    const fresh = this.phase !== 'in';
    this.phase = 'in';
    this.waiting = null;
    this.me = msg.self;
    this.mesh.myId = msg.self.id;
    this.mesh.receiveOnly = msg.self.role === 'viewer';
    this.m = msg.meeting;
    this.code = msg.meeting.code;
    this.title = msg.meeting.title;
    if (msg.hostKey) this.hostKey = msg.hostKey;
    this.people = new Map(msg.people.map((p) => [p.id, p]));
    this.chat = msg.chat ?? [];
    for (const c of this.chat) this.lockSealed(c);
    this.mesh.dataChannel = Boolean(msg.meeting.settings?.e2ee);
    if (this.mesh.dataChannel) this.startKey();
    this.mesh.layers = Boolean(this.welcome?.sfuLayers);
    this.mesh.setSfu(msg.meeting.sfu);
    this.transcript = (msg.transcript ?? []).map((c) => ({ ...c }));
    this.wbOps = msg.whiteboard ?? [];
    if (fresh || !this.wbPages.some((p) => p.id === this.wbPage)) this.wbPage = this.wbPages[0].id;
    this.notes = { text: msg.meeting.notes ?? '', version: msg.meeting.notesVersion ?? 0 };
    if (fresh) { this.joinedAt = Date.now(); this.reports = []; }
    for (const p of this.people.values()) if (p.id !== this.myId && !p.waiting && p.device !== 'phone') this.mesh.ensure(p.id);
    this.mesh.startStats((s) => { this.stats = s; this.emit('stats'); });
    if (this.me.cameraStream !== this.mesh.camera.id) this.send({ t: 'state', cameraStream: this.mesh.camera.id });
    this.emit('phase', { joined: true, fresh });
    // The microphone and camera as asked (the server may have said no: mute on entry, no video).
    this.setAudio(this.me.audio, { quiet: true, fromJoin: true });
    this.setVideo(this.me.video, { quiet: true });
    if (this.local.screen && this.screenStream) this.send({ t: 'state', screen: true, screenStream: this.mesh.screen.id });
    if (this.local.hand) this.send({ t: 'state', hand: true });
    if (this.m.recording?.length) this.emit('notice', { kind: 'warn', key: 'notice.beingRecorded' });
    if (this.local.companion) this.emit('notice', { kind: 'info', key: 'notice.companion' });
    const lang = this.settings().captionTranslate;
    if (lang && this.welcome?.ai) this.send({ t: 'state', translate: lang });
  }

  onMeeting(m) {
    const before = this.m;
    this.m = m;
    if (this.inMeeting) this.mesh.setSfu(m.sfu);
    this.title = m.title;
    if (this.notes.version < (m.notesVersion ?? 0)) this.notes = { text: m.notes, version: m.notesVersion };
    const was = new Set(before?.recording ?? []);
    const started = (m.recording ?? []).filter((id) => !was.has(id) && id !== this.myId);
    if (started.length) {
      this.emit('notice', { kind: 'warn', key: 'notice.recordingStarted', args: { name: this.people.get(started[0])?.name ?? '' } });
      if (this.settings().soundRecord) playSound('record');
    }
    if (before && before.whiteboardOpen !== m.whiteboardOpen) this.emit('boardOpen', { open: m.whiteboardOpen });
    const owner = (m.remote ?? []).find(([, c]) => c === this.myId)?.[0] ?? 0;
    if (owner !== this.rcOwner) { this.rcOwner = owner; this.emit('rc'); }
    this.emit('meeting', { before });
  }

  onParticipant(p) {
    const old = this.people.get(p.id);
    this.people.set(p.id, p);
    if (p.id === this.myId) {
      const roleChanged = old && old.role !== p.role;
      this.me = p;
      // No longer a host: the key that came with it goes, or the next lost connection would bring
      // one back in as a co-host.
      if (this.keyHanded && !this.isMod) { this.keyHanded = false; this.hostKey = ''; forgetHostKey(this.code, this.conn.address); }
      // Back after a lost connection, one comes in under the name one has now (renamed by oneself or the host).
      this.joinName = p.name;
      // A viewer made a participant (or the other way) may talk, show video and share as the role says.
      this.local.viewer = p.role === 'viewer';
      // The host turned the microphone or the camera off on the server's side.
      if (!p.audio && this.local.audio && !this.onItsWay('audio', p)) { this.local.audio = false; this.mic.setMuted(true); }
      if (!p.video && this.local.video && !this.onItsWay('video', p)) { this.local.video = false; this.camera.close(); this.mesh.setTrack('video', null); this.selfTracks(); }
      if (!p.screen && this.local.screen) this.stopScreen(false);
      this.local.hand = Boolean(p.handAt);
      if (roleChanged) this.emit('role', { role: p.role });
    } else if (!p.waiting) {
      if (p.device !== 'phone') this.mesh.ensure(p.id);
      if (!old || old.waiting) {
        if (this.settings().soundJoin && this.m?.settings?.showJoinLeave) playSound('join');
        this.emit('log', { level: 'info', key: 'log.joined', args: { name: p.name } });
      }
      if (old && !old.handAt && p.handAt) { if (this.settings().soundHand) playSound('hand'); this.emit('notice', { kind: 'info', key: 'notice.hand', args: { name: p.name } }); }
    } else if (!old && this.isMod) {
      if (this.settings().soundWaiting) playSound('waiting');
      this.emit('waitingNew', p);
    }
    this.emit('people', { id: p.id });
  }

  onLeft(msg) {
    if (msg.self) return;
    const p = this.people.get(msg.id);
    if (msg.toWaiting && this.isMod) { this.emit('people', { id: msg.id }); return; }
    // A webinar's attendee now (or an attendee leaving, seen by the hosts): out of the list, quietly.
    if (msg.hidden || (p?.role === 'viewer' && this.m?.settings?.webinar)) { this.people.delete(msg.id); this.mesh.drop(msg.id); this.emit('people', { id: msg.id }); return; }
    this.people.delete(msg.id);
    this.speaking.delete(msg.id);
    this.roomIn.drop(msg.id);
    this.mesh.drop(msg.id);
    if (p && !p.waiting) {
      if (this.settings().soundJoin && this.m?.settings?.showJoinLeave) playSound('leave');
      this.emit('log', { level: 'info', key: 'log.left', args: { name: p.name } });
    }
    this.emit('people', { id: msg.id, left: true });
  }

  /** The first one in makes the key; the others wait for it (and make one if none comes). */
  startKey() {
    if (this.e2eeKey.ready) return;
    const others = [...this.people.values()].some((p) => p.id !== this.myId && !p.waiting && p.device !== 'phone');
    clearTimeout(this.e2eeTimer);
    if (!others) { this.e2eeKey.generate(); return; }
    this.e2eeTimer = setTimeout(() => { if (this.inMeeting && this.e2ee && !this.e2eeKey.ready) this.e2eeKey.generate(); }, 10000);
  }

  /** A sealed message waits, unreadable, for a key that opens it. */
  lockSealed(msg) {
    if (!msg?.text?.startsWith(SEALED)) return false;
    msg.cipher = msg.text;
    msg.text = '';
    msg.locked = true;
    return true;
  }

  async unseal(msg) {
    const plain = await this.e2eeKey.open(msg.cipher);
    if (plain !== null) { msg.text = plain; msg.locked = false; }
  }

  /** A key came: open what it opens. */
  reopenChat() {
    const locked = this.chat.filter((c) => c.locked);
    if (!locked.length) return;
    this.chatChain = this.chatChain.then(() => Promise.all(locked.map((c) => this.unseal(c)))).then(() => this.emit('chat', {}));
  }

  onChat(msg) {
    // Sealed messages open in the order they came.
    if (this.lockSealed(msg)) { this.chatChain = this.chatChain.then(() => this.unseal(msg)).then(() => this.addChat(msg)); return; }
    this.addChat(msg);
  }

  addChat(msg) {
    this.chat.push(msg);
    if (this.chat.length > MAX_CHAT) this.chat.splice(0, this.chat.length - MAX_CHAT);
    const mine = msg.from === this.myId;
    if (!mine) {
      this.unread += 1;
      if (this.settings().soundChat) playSound('chat');
    }
    this.emit('chat', { msg, mine });
  }

  addCaption(c) {
    if (!c?.text) return;
    if (c.final) {
      this.transcript.push(c);
      if (this.transcript.length > 3000) this.transcript.shift();
    }
    this.emit('caption', c);
  }

  onForced(msg) {
    const by = msg.by ?? '';
    switch (msg.action) {
      case 'mute': this.local.audio = false; this.mic.setMuted(true); this.emit('notice', { kind: 'warn', key: 'forced.mute', args: { by } }); break;
      case 'stopVideo': this.setVideo(false, { quiet: true, local: true }); this.emit('notice', { kind: 'warn', key: 'forced.stopVideo', args: { by } }); break;
      case 'stopShare': this.stopScreen(false); this.emit('notice', { kind: 'warn', key: 'forced.stopShare', args: { by } }); break;
      case 'askUnmute': this.emit('ask', { what: 'unmute', by }); break;
      case 'askVideo': this.emit('ask', { what: 'video', by }); break;
      case 'stopRecord': this.stopRecording().catch(() => {}); this.emit('notice', { kind: 'warn', key: 'forced.stopRecord', args: { by } }); break;
      case 'toWaiting':
        this.mesh.closeAll();
        this.camera.close();
        this.mic.close();
        this.stopScreen(false);
        this.phase = 'waiting';
        this.emit('phase');
        break;
      case 'removed': case 'denied': case 'ended': case 'timeUp':
        this.leaveLocal(msg.action);
        this.emit('notice', { kind: msg.action === 'ended' ? 'info' : 'warn', key: `forced.${msg.action}`, args: { by } });
        break;
      default: break;
    }
  }

  onError(code) {
    // A refused sign-in: its form shows why. A stored sign-in the server no longer knows is forgotten.
    if (this.accountWait && (code.startsWith('account.') || code === 'mail.off')) { this.accountWait.reject(new Error(code)); this.accountWait = null; return; }
    if (this.inviteWait && ['mail.off', 'invite.noEmail', 'host.only', 'meeting.notFound'].includes(code)) { this.inviteWait.reject(new Error(code)); this.inviteWait = null; return; }
    if (code === 'account.required') {
      if (this.phase === 'joining') { this.phase = 'idle'; this.emit('phase', { error: code }); }
      this.scheduleWait?.reject(new Error(code));
      this.scheduleWait = null;
      this.emit('accountRequired', {});
      return;
    }
    if (this.plusError(code)) return;
    // A message that crossed the server's "you are out / still waiting" on the way: nothing to tell.
    if (code === 'meeting.notIn' || code === 'meeting.waiting') return;
    // A refused start: whoever asked shows the reason.
    if (this.mediaWait && MEDIA_ERRORS.has(code)) { this.mediaWait.reject(new Error(code)); this.mediaWait = null; return; }
    // Refusals of a change of one's own state put the button back.
    if (code === 'audio.hostMuted' || code === 'audio.notAllowed') { this.local.audio = false; this.mic.setMuted(true); this.emit('local'); }
    if (code === 'video.notAllowed') this.setVideo(false, { quiet: true, local: true });
    if (code === 'share.hostsOnly') this.stopScreen(false);
    if (code.startsWith('meeting.') && this.phase === 'joining') { this.phase = 'idle'; this.emit('phase', { error: code }); }
    // Registration: a refused join says why (the app opens the form or tells the state); a refused form answers its asker.
    if (code.startsWith('registration.') && this.phase === 'joining') { this.phase = 'idle'; this.emit('phase', { error: code }); this.emit('registration', { code: this.code, reason: code.slice(13), address: this.conn.address }); return; }
    if (this.regWait && (code.startsWith('registration.') || code === 'meeting.notFound')) { this.regWait.reject(new Error(code)); this.regWait = null; return; }
    if (this.registrantsWait && (code === 'host.only' || code === 'meeting.badCode')) { this.registrantsWait.reject(new Error(code)); this.registrantsWait = null; return; }
    if (code === 'meeting.passcodeNeeded' || code === 'meeting.wrongPasscode') { this.emit('passcode', { code: this.code, wrong: code === 'meeting.wrongPasscode' }); return; }
    if (this.caldavWait && code.startsWith('caldav.')) { this.caldavWait.reject(new Error(code)); this.caldavWait = null; return; }
    if (this.scheduleWait && (code === 'create.denied' || code === 'sso.required')) { this.scheduleWait.reject(new Error(code)); this.scheduleWait = null; }
    // The server wants a sign-in first: the app offers it.
    if (code === 'sso.required') {
      if (this.phase === 'joining') { this.phase = 'idle'; this.emit('phase', { error: code }); }
      this.emit('ssoRequired', {});
    }
    // This meeting takes signed-in people only (it was set to by its hosts).
    if (code === 'meeting.signInNeeded') this.emit('ssoRequired', { meeting: true });
    this.emit('notice', { kind: 'error', key: `error.${code}`, fallback: code });
  }

  // ───────── this computer's media

  selfTracks() {
    const s = new MediaStream();
    if (this.camera.track) s.addTrack(this.camera.track);
    this.selfStream = s;
    this.emit('media');
  }

  /** Tells the server that the microphone or the camera is on or off. */
  tellState(what, on) {
    this.told = { ...this.told, [what]: { on, at: Date.now() } };
    this.send({ t: 'state', [what]: on });
  }

  /**
   * Off and quickly on again: the server's answer to "off" arrives after "on" was sent, and must not
   * turn it off here. What the host turns off comes as an order of its own (onForced).
   */
  onItsWay(what, p) {
    const told = this.told?.[what];
    return Boolean(told?.on && !p[what] && Date.now() - told.at < 3000);
  }

  async setAudio(on, { quiet = false, fromJoin = false } = {}) {
    if (this.local.companion || this.local.viewer) on = false;
    if (on && !this.mic.track) {
      try {
        await this.mic.open(this.settings());
        this.soundMode();
        this.mesh.setTrack('audio', this.mic.track);
      } catch (error) {
        this.local.audio = false;
        this.emit('notice', { kind: 'error', key: mediaError(error) });
        if (!fromJoin) this.send({ t: 'state', audio: false });
        this.emit('local');
        return;
      }
    }
    this.local.audio = on;
    this.mic.setMuted(!on);
    if (!quiet || fromJoin || this.me?.audio !== on) this.tellState('audio', on);
    this.emit('local');
  }

  /** Speech, or music as it is (original sound), to everyone this window sends to. */
  soundMode() { const s = this.settings(); this.mesh.setSound({ music: s.originalSound, stereo: s.stereo }); }

  async setVideo(on, { quiet = false, local = false } = {}) {
    if (this.local.companion || this.local.viewer) on = false;
    if (on) {
      try {
        if (!this.camera.track) await this.camera.open(this.settings());
        this.mesh.setTrack('video', this.camera.track);
      } catch (error) {
        on = false;
        this.emit('notice', { kind: 'error', key: mediaError(error) });
      }
    } else {
      this.camera.close();
      this.mesh.setTrack('video', null);
    }
    this.local.video = on;
    this.selfTracks();
    if (!local && (!quiet || this.me?.video !== on)) this.tellState('video', on);
    this.watchHands();
    this.emit('local');
  }

  /** A device or an effect changed in the preferences: the open tracks follow. */
  async mediaSettingsChanged(keys) {
    const s = this.settings();
    if (this.mic.track && keys.some((k) => ['mic', 'noise', 'echoCancel', 'autoGain', 'originalSound', 'stereo'].includes(k))) {
      const muted = this.mic.muted;
      await this.mic.open(s).catch(() => {});
      this.mic.setMuted(muted);
      this.soundMode();
      this.mesh.setTrack('audio', this.mic.track);
    }
    if (keys.includes('micVolume')) this.mic.setVolume(s.micVolume);
    if (this.camera.track && keys.some((k) => ['camera', 'quality'].includes(k))) {
      await this.camera.open(s).catch(() => {});
      this.mesh.setTrack('video', this.camera.track);
      this.selfTracks();
    } else if (this.camera.track && keys.some((k) => ['filter', 'background', 'backgroundImage', 'backgroundVideo', 'backgroundVideoToken', 'light', 'touchUp', 'avatar'].includes(k))) {
      const next = await this.camera.apply(s);
      if (next) { this.mesh.setTrack('video', next); this.selfTracks(); }
    }
    if (keys.some((k) => ['camera', 'quality', 'filter', 'background', 'avatar', 'gestures', 'touchUp', 'light'].includes(k))) this.watchHands();
    if (keys.includes('quality')) this.mesh.setQuality(s.quality);
    if (keys.includes('captionTranslate') && this.inMeeting && this.welcome?.ai) this.send({ t: 'state', translate: s.captionTranslate ?? '' });
  }

  /** Shares the screen (the browser asks which), or, with `camera` (a device id), a second camera. */
  async startScreen({ audio = false, camera = null } = {}) {
    if (this.local.viewer) return;
    let stream;
    try {
      stream = camera !== null ? await openCameraShare(camera) : await openScreen({ audio, fps: this.settings().screenFps, detail: this.settings().screenDetail !== false });
    } catch (error) {
      if (error?.name !== 'NotAllowedError' && error?.name !== 'AbortError') this.emit('notice', { kind: 'error', key: 'share.failed' });
      return;
    }
    const share = Share.screen(stream, { fps: this.settings().screenFps, onEnd: () => { if (this.share === share) this.stopScreen(true); } });
    this.startShare(share);
  }

  stopScreen(tell = true) {
    if (!this.screenStream && !this.local.screen) return;
    this.share?.close();
    this.share = null;
    this.screenStream = null;
    this.mesh.setTrack('screenVideo', null);
    this.mesh.setTrack('screenAudio', null);
    this.local.screen = false;
    if (tell && this.inMeeting) this.send({ t: 'state', screen: false });
    if (this.rcController) { this.send({ t: 'rc', action: 'revoke', to: this.rcController }); this.endControl(); }
    this.emit('local');
    this.emit('media');
    this.emit('share');
  }

  setHand(on) {
    this.local.hand = on;
    this.send({ t: 'state', hand: on });
    this.emit('local');
  }

  setStatus(status) { this.send({ t: 'state', status }); }

  rename(name) { this.send({ t: 'state', name }); }

  // ───────── interpretation: the channel I listen to, and (as an interpreter) the one I speak into
  /** '' = the floor (original sound); otherwise a language channel of the meeting. */
  setListen(lang, muteOriginal = this.muteOriginal) {
    this.listenLang = lang;
    this.muteOriginal = Boolean(muteOriginal);
    this.emit('media', {});
  }
  setInterpLang(lang) { this.send({ t: 'state', interpLang: lang }); }
  get interpretation() { return this.m?.interpretation?.on ? this.m.interpretation : null; }
  /** My pair when I interpret: { a, b }, or null. */
  get myInterp() { return this.interpretation?.interpreters.find((x) => x.id === this.myId) ?? null; }

  /** What room systems see: the one speaking now (not a caller), else the last one shown, else the
   *  first camera there is, else this window's own. */
  roomPick() {
    const camera = (id) => { const p = this.people.get(id); return p && p.device !== 'phone' && p.video ? this.streamOf(p, 'camera') : null; };
    for (const id of this.speaking) { const s = camera(id); if (s) { this.roomShown = id; return s; } }
    const last = camera(this.roomShown);
    if (last) return last;
    for (const p of this.people.values()) { const s = camera(p.id); if (s) { this.roomShown = p.id; return s; } }
    return this.selfStream ?? null;
  }

  /** The stream to show for a person: this computer's own for itself. */
  streamOf(p, kind) {
    if (p.id === this.myId) return kind === 'screen' ? this.screenStream : this.selfStream;
    if (p.device === 'phone' && kind !== 'phone' && kind !== 'screen') return this.roomIn.stream(p.id);
    if (kind === 'screen') return this.mesh.stream(p.id, p.screenStream);
    if (kind === 'phone') return p.phoneStream ? this.mesh.stream(p.id, p.phoneStream) : null;
    const own = this.mesh.stream(p.id, p.cameraStream);
    if (own) return own;
    // Not named (yet): the stream that is not the shared screen or the callers' sound.
    const peer = this.mesh.peers.get(p.id);
    return peer ? [...peer.streams.values()].find((s) => s.id !== p.screenStream && s.id !== p.phoneStream) ?? null : null;
  }

  /** What the callers hear: everyone's sound that reaches this window and its own microphone. */
  phoneSources() {
    const list = [];
    if (this.mic.track && this.local.audio) list.push(this.mic.track);
    for (const peer of this.mesh.peers.values()) for (const st of peer.streams.values()) list.push(...st.getAudioTracks());
    return list;
  }

  // ───────── chat and files

  async sendChat(to, text, file = null, reply = null) {
    if (!text.trim() && !file) return;
    let body = text.trim();
    if (this.e2ee) {
      if (file) { this.emit('notice', { kind: 'warn', key: 'error.e2ee.off' }); return; }
      if (!this.e2eeKey.ready) { this.emit('notice', { kind: 'warn', key: 'e2ee.noKey' }); return; }
      body = await this.e2eeKey.seal(body);
    }
    this.send({ t: 'chat', to: to === 'hosts' ? 'hosts' : Number(to), text: body, file, reply });
  }

  /** Puts a file on the server: for the meeting's chat, or for a team channel; resolves with { id, name, size, xfer }. */
  async upload(source, { channel = 0, onProgress = null } = {}) {
    const token = this.welcome?.token ?? '';
    const xfer = `up-${Date.now()}`;
    let result;
    if (isDesktop() && typeof source === 'string') {
      result = await host('meet_upload', { path: source, token, xfer, channel });
    } else if (isDesktop()) {
      const { hostBytes } = await import('../platform/api.js');
      result = await hostBytes('meet_upload_bytes', new Uint8Array(await source.arrayBuffer()), { 'x-name': encodeURIComponent(source.name), 'x-token': token, 'x-xfer': xfer, 'x-channel': String(channel) });
    } else {
      result = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/files');
        xhr.setRequestHeader('X-Meet-Token', token);
        xhr.setRequestHeader('X-File-Name', encodeURIComponent(source.name));
        if (channel) xhr.setRequestHeader('X-Team-Channel', String(channel));
        xhr.upload.onprogress = (e) => onProgress?.({ id: xfer, done: e.loaded, total: e.total });
        xhr.onload = () => { try { const body = JSON.parse(xhr.responseText); if (xhr.status === 200) resolve(body); else reject(new Error(body.error ?? `http.${xhr.status}`)); } catch { reject(new Error(`http.${xhr.status}`)); } };
        xhr.onerror = () => reject(new Error('net.failed'));
        xhr.send(source);
      });
    }
    return { ...result, xfer };
  }

  async uploadAndSend(to, source, onProgress) {
    const result = await this.upload(source, { onProgress });
    this.sendChat(to, '', { id: result.id, name: result.name, size: result.size });
    return result;
  }

  async download(file) {
    const token = this.welcome?.token ?? '';
    if (isDesktop()) return host('meet_download', { id: file.id, name: file.name, token, xfer: `down-${file.id}` });
    const a = Object.assign(document.createElement('a'), { href: `/files/${encodeURIComponent(file.id)}?token=${encodeURIComponent(token)}`, download: file.name });
    document.body.append(a);
    a.click();
    a.remove();
    return file.name;
  }

  // ───────── host, polls, questions, rooms, notes, whiteboard

  hostAction(action, args = {}) { this.send({ t: 'host', action, ...args }); }
  poll(action, args = {}) { this.send({ t: 'poll', action, ...args }); }
  qa(action, args = {}) { this.send({ t: 'qa', action, ...args }); }
  bo(action, args = {}) { this.send({ t: 'bo', action, ...args }); }
  /** Tells the hosts about a person (reason: inappropriate, harassment, spam, disruption, other). */
  report(id, reason, text = '') { this.send({ t: 'report', id, reason, text }); }
  /** A reaction on a chat message: on, or off again. */
  chatReact(id, emoji) { this.send({ t: 'chatReact', id, emoji }); }
  /** New words for one's own chat message. */
  chatEdit(id, text) { this.send({ t: 'chatEdit', id, text }); }
  wb(op) { this.send({ t: 'wb', op: op.k === 'cursor' ? { ...op, name: this.me?.name ?? '' } : op }); }
  annotate(op) { this.send({ t: 'annotate', op }); }
  attendance() { this.send({ t: 'attendance' }); }
  react(emoji) { this.send({ t: 'react', emoji }); }
  saveNotes(text) { this.send({ t: 'notes', text, base: this.notes.version }); }

  // ───────── captions

  setCaptions(on, lang) {
    if (on === this.captionsOn) return;
    if (on) {
      this.captionsOn = this.captioner.start(lang, this.settings().captionEngine ?? 'auto', Boolean(this.welcome?.ai));
    } else {
      this.captioner.stop();
      this.captionsOn = false;
    }
    this.emit('captions');
  }

  /** The captioner the host named types; each line goes out as a final caption. */
  typeCaption(text) { if (text.trim()) { this.send({ t: 'caption', text: text.trim(), final: true, lang: 'typed' }); this.addCaption({ from: this.myId, name: this.me?.name ?? '', text: text.trim(), final: true, at: Date.now() }); } }

  /** A caption in the language one asked for (the server's AI service). */
  onCaptionTr(msg) {
    const line = [...this.transcript].reverse().find((c) => c.from === msg.from && c.text === msg.source);
    if (line) line.tr = msg.text;
    this.emit('captionTr', msg);
  }

  /** Without the server's AI service: the browser's own translator, where it has one. */
  async localTranslate(c) {
    const to = this.settings().captionTranslate;
    const from = String(c.lang ?? '').split('-')[0];
    if (!to || this.welcome?.ai || !globalThis.Translator || !from || from === 'typed' || from === to) return;
    try {
      this.translators ??= new Map();
      const key = `${from}>${to}`;
      if (!this.translators.has(key)) this.translators.set(key, globalThis.Translator.create({ sourceLanguage: from, targetLanguage: to }));
      const tr = await this.translators.get(key);
      this.onCaptionTr({ from: c.from, name: c.name, at: c.at, lang: to, text: await tr.translate(c.text), source: c.text });
    } catch { /* this pair of languages is not there */ }
  }

  /** A summary of the meeting so far: by the server's AI service when it has one, otherwise built in. */
  requestSummary(lang, engine = '') { this.send({ t: 'summary', lang, engine }); }

  // ───────── recording on the server, live streaming

  mediaStart(args) {
    return new Promise((resolve, reject) => {
      const wait = { resolve, reject };
      this.mediaWait = wait;
      this.send({ t: 'media', action: 'start', ...args });
      setTimeout(() => { if (this.mediaWait === wait) { this.mediaWait = null; reject(new Error('net.timeout')); } }, 10000);
    });
  }

  onMedia(msg) {
    if (msg.action === 'started') { this.mediaWait?.resolve(msg); this.mediaWait = null; return; }
    if (msg.action === 'stopped') {
      // The server ended it (the streaming service failed, the meeting ended): the recorder stops too.
      for (const slot of ['cloud', 'liveRec', 'serviceRec']) {
        const r = this[slot];
        if (r?.sid === msg.sid) { this[slot] = null; r.rec.quiet = true; r.rec.stop().catch(() => {}); }
      }
      if (msg.recording) this.emit('cloudSaved', msg.recording);
      this.emit('cloud');
    }
  }

  /** Starts a recorder that sends what it records to the server. */
  async mediaRecorder(slot, args, sources, mimes = null) {
    const r = await this.mediaStart(args);
    const rec = new Recorder({ sources, title: this.title || this.code, label: this.title || this.code, upload: { sid: r.sid, token: this.welcome?.token ?? '' }, mimes, onState: (st) => { if (slot === 'cloud') this.cloudState = st; if (st.error) this.emit('notice', { kind: 'error', key: 'cloud.sendFailed', args: { error: st.error } }); this.emit('cloud'); } });
    this[slot] = { sid: r.sid, rec, url: r.liveUrl };
    try {
      await rec.start();
    } catch (error) {
      this[slot] = null;
      this.send({ t: 'media', action: 'stop', sid: r.sid });
      throw error;
    }
    this.emit('cloud');
    return r;
  }

  async stopMedia(slot) {
    const r = this[slot];
    if (!r) return;
    this[slot] = null;
    // The last pieces reach the server before it closes the session.
    await r.rec.stop().catch(() => {});
    this.send({ t: 'media', action: 'stop', sid: r.sid });
    this.emit('cloud');
  }

  startCloud(sources) { return this.cloud ? null : this.mediaRecorder('cloud', { record: true }, sources); }
  stopCloud() { return this.stopMedia('cloud'); }

  /** The live page on the server (`page`) and/or a streaming service (`url`, `key`). */
  async startLive({ page, url, key }, sources) {
    if (page && !this.liveRec) await this.mediaRecorder('liveRec', { live: true }, sources);
    if (url && !this.serviceRec) {
      if (!SERVICE_MIMES.some((m) => globalThis.MediaRecorder?.isTypeSupported(m))) throw new Error('live.noH264');
      await this.mediaRecorder('serviceRec', { rtmp: { url, key } }, sources, SERVICE_MIMES);
    }
  }

  async stopLive({ page = true, service = true } = {}) {
    if (page) await this.stopMedia('liveRec');
    if (service) await this.stopMedia('serviceRec');
  }

  /** The cloud recordings of the meetings this window hosted (their host keys are in the recent list). */
  cloudList(meetings) { this.send({ t: 'cloudList', meetings }); }
  cloudDelete(id, hostKey) { this.send({ t: 'cloudDelete', id, hostKey }); }

  // ───────── remote control

  requestControl(owner) { this.send({ t: 'rc', action: 'request', to: owner }); }
  grantControl(to) { this.rcController = to; this.send({ t: 'rc', action: 'grant', to }); }
  /** Nobody controls this computer any more: what they held down is let go. */
  endControl() {
    if (!this.rcController) return;
    this.rcController = 0;
    if (isDesktop()) host('rc_release').catch(() => {});
  }
  denyControl(to) { this.send({ t: 'rc', action: 'deny', to }); }
  stopControl() {
    if (this.rcOwner) this.send({ t: 'rc', action: 'stop', to: this.rcOwner });
    if (this.rcController) this.send({ t: 'rc', action: 'revoke', to: this.rcController });
    this.endControl();
  }
  rcInput(ev) { if (this.rcOwner) this.send({ t: 'rc', action: 'input', to: this.rcOwner, ev }); }

  onRemote(msg) {
    if (msg.action === 'input') {
      if (msg.from === this.rcController && this.local.screen) host('rc_play', { ev: msg.ev }).catch(() => {});
      return;
    }
    if (msg.action === 'revoke' || msg.action === 'stop') {
      if (msg.from === this.rcController) this.endControl();
    }
    this.emit('remote', msg);
  }

  // ───────── recording

  async startRecording(sources) {
    if (this.rec) return;
    if (!this.isMod && !this.me?.mayRecord) {
      this.hostAction('record', { on: true });
      return;
    }
    this.rec = new Recorder({ sources, title: this.title || this.code, label: this.title || this.code, onState: (s) => { this.recState = s; this.emit('record'); } });
    try {
      await this.rec.start();
      this.hostAction('record', { on: true });
      if (this.settings().soundRecord) playSound('record');
    } catch (error) {
      this.rec = null;
      this.recState = null;
      this.emit('notice', { kind: 'error', key: 'record.failed', args: { error: String(error?.message ?? error) } });
      this.emit('record');
    }
  }

  async stopRecording() {
    const rec = this.rec;
    if (!rec) return null;
    this.rec = null;
    const result = await rec.stop();
    this.recState = null;
    if (this.inMeeting) this.hostAction('record', { on: false });
    this.emit('record', { done: result });
    return result;
  }
}

installPlus(Session);
