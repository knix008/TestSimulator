// One open document between this window and the server: what the server has (`base`, at revision `rev`),
// the change on its way there (`sent`) and what was written since (`next`). The text on the page is
// base + sent + next. Changes of others are carried over ours, ours over theirs, the same way as the
// server does it, so that every window ends with the same text. After a lost connection the document is
// opened again at the revision it had: nothing written meanwhile is lost, and nothing is there twice.
import { compose, diff, invert, moved, sameAttrs, transform } from './delta.js';

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36)).join('').slice(0, 16);
const equal = (a, b) => a.length === b.length && a.every((s, i) => s.i === b[i].i && s.k === b[i].k && s.d === b[i].d && sameAttrs(s.a, b[i].a));
const MERGE_MS = 700;

export class DocSync {
  /** send(message); changed(delta, { mine, all }): the text on the page changed (all: read it anew). */
  constructor(id, { send, changed = () => {}, state = () => {} }) {
    this.id = id;
    this.send = send;
    this.changed = changed;
    this.state = state;
    this.cid = newId();
    this.seq = 0;
    this.rev = 0;
    this.epoch = '';
    this.base = null;
    this.text = null;
    this.sent = null;
    this.next = [];
    this.online = false;
    this.undos = [];
    this.redos = [];
    this.lastEdit = 0;
  }

  get ready() { return this.text !== null; }
  /** Everything written here is on the server. */
  get saved() { return this.online && !this.sent && !this.next.length; }

  /** Asks for the document (again, after the connection was lost: only for what is missing). */
  open() { this.online = false; this.send({ t: 'doc', op: 'open', id: this.id, cid: this.cid, rev: this.rev, epoch: this.epoch }); }
  close() { this.send({ t: 'doc', op: 'close', id: this.id }); }
  offline() { this.online = false; this.state(); }

  onOpened(msg) {
    this.online = true;
    if (msg.edits && this.base) {
      for (const e of msg.edits) this.onEdit(e);
    } else {
      this.replaced(msg.text);
      this.epoch = msg.epoch;
      this.rev = msg.rev;
    }
    // What was on its way when the connection went, carried to the text as it is now.
    if (this.sent) this.post(); else this.flush();
    this.state();
  }

  /** The server's text as a whole: what it does not have yet is written into it. */
  replaced(text) {
    if (!this.base) {
      this.base = text;
      this.text = text;
      this.changed(null, { all: true });
      return;
    }
    // Did the change on its way arrive before the server went away?
    if (this.sent && equal(compose(this.base, this.sent), text)) { this.base = text; this.sent = null; return; }
    const theirs = diff(this.base, text);
    const ours = this.sent ? compose(this.sent, this.next) : this.next;
    this.base = text;
    this.sent = null;
    this.next = transform(theirs, ours, true);
    this.theirs(transform(ours, theirs, false));
  }

  /** A change the server made (one's own, or another's). */
  onEdit(msg) {
    // (While it is being opened again: what it missed comes with the answer.)
    if (!this.base || !this.online || msg.rev <= this.rev) return;
    if (msg.rev !== this.rev + 1) { this.open(); return; }
    this.rev = msg.rev;
    this.base = compose(this.base, msg.delta);
    if (msg.cid === this.cid && this.sent) {
      // One's own: it is in. What was written meanwhile goes next.
      if (msg.seq === this.seq) { this.sent = null; if (this.online) this.flush(); this.state(); }
      return;
    }
    let d = msg.delta;
    if (this.sent) [this.sent, d] = [transform(d, this.sent, true), transform(this.sent, d, false)];
    if (this.next.length) [this.next, d] = [transform(d, this.next, true), transform(this.next, d, false)];
    this.theirs(d);
  }

  /** Another's change reaches the text here; what can be undone is carried over it. */
  theirs(d) {
    if (!d.length) return;
    this.text = compose(this.text, d);
    for (const stack of [this.undos, this.redos]) {
      let other = d;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        const mine = stack[i];
        stack[i] = transform(other, mine, true);
        other = transform(mine, other, false);
      }
    }
    this.changed(d, { mine: false });
  }

  /** The server would not take a change: its text counts, and what is here goes. */
  onRejected(msg) {
    this.base = msg.text;
    this.text = msg.text;
    this.rev = msg.rev;
    this.epoch = msg.epoch;
    this.sent = null;
    this.next = [];
    this.undos = [];
    this.redos = [];
    this.changed(null, { all: true });
    this.state();
  }

  /** A change made here. `typing`: one step with the typing just before it, for undo. */
  edit(delta, { typing = false, history = true } = {}) {
    if (!delta.length) return;
    const back = invert(delta, this.text);
    if (history) {
      const now = Date.now();
      if (typing && this.typing && now - this.lastEdit < MERGE_MS && this.undos.length) this.undos.push(compose(back, this.undos.pop()));
      else this.undos.push(back);
      if (this.undos.length > 300) this.undos.shift();
      this.redos = [];
      this.lastEdit = now;
      this.typing = typing;
    }
    this.text = compose(this.text, delta);
    this.next = compose(this.next, delta);
    this.changed(delta, { mine: true });
    this.flush();
    this.state();
  }

  undo() { return this.step(this.undos, this.redos); }
  redo() { return this.step(this.redos, this.undos); }
  step(from, to) {
    const d = from.pop();
    if (!d) return null;
    // (Another's change may have taken away all it was about.)
    if (!d.length) return this.step(from, to);
    to.push(invert(d, this.text));
    this.typing = false;
    this.edit(d, { history: false });
    return d;
  }

  /** A place in the server's text, in the text as it is here. */
  here(at) { const p = this.sent ? moved(this.sent, at, false) : at; return this.next.length ? moved(this.next, p, false) : p; }

  /** One change at a time is on its way; what is written meanwhile goes together, after it. */
  flush() {
    if (this.sent || !this.next.length || !this.online) return;
    this.sent = this.next;
    this.next = [];
    this.seq += 1;
    this.post();
  }
  post() { this.send({ t: 'doc', op: 'edit', id: this.id, rev: this.rev, cid: this.cid, seq: this.seq, delta: this.sent }); }
}
