// Saving a conversation: the messages as plain text, and everything (text, files and pictures) as one ZIP file.
// Pure functions: the chat window fetches the messages and the files, these turn them into what is saved.
import { zipStored } from '../domain/export/docexport.js';

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;

/** Whether a file name is a picture (shown small in the conversation, saved like any file). */
export const isPicture = (name) => PICTURE.test(String(name || ''));

/** A name that every system accepts as a file name: no path signs or control characters, not too long. */
export function safeFileName(name, fallback = 'file') {
  const cleaned = String(name || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120);
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned || fallback;
}

/** The same list with repeated names told apart: "a.png", "a (2).png", "a (3).png". */
export function uniqueNames(names) {
  const used = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem} (${n})${ext}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

const pad = (n) => String(n).padStart(2, '0');
/** 2026-12-08 in local time (for file names). */
export const dayStamp = (date = new Date()) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** What the saved files are called: "<room>-2026-12-08.txt" / ".zip". */
export function archiveName(title, date = new Date()) {
  return safeFileName(`${title || 'chat'}-${dayStamp(date)}`, 'chat');
}

/**
 * The files of a conversation with the names they get in a ZIP ("files/<name>", repeats told apart), in the
 * order they were sent: [{ fileId, name, path }].
 */
export function filePlan(messages) {
  const files = (messages || []).filter((message) => message.kind === 'file' && message.fileId);
  const names = uniqueNames(files.map((message) => safeFileName(message.fileName || message.body)));
  return files.map((message, index) => ({ fileId: message.fileId, name: names[index], path: `files/${names[index]}` }));
}

/**
 * A conversation as text, one line a message, a line for each new day:
 *
 *   Room: Design team
 *   Saved: 2026-12-08 15:20 · 3 messages
 *   ──────────
 *   [Monday, December 8, 2026]
 *   3:04 PM  Kim: Hello
 *   3:05 PM  Lee: [file] plan.pdf (files/plan.pdf)
 *
 * Lines of a message after its first are indented. Lines end with CRLF (Notepad and others read it).
 * options: { title, messages, people, english, savedAt, paths: Map fileId → path in the ZIP, noticeText(message) }
 */
/** The line a room shows when someone leaves it. */
export function leftText(name, english = false) {
  return english ? `${name} left the room.` : `${name} 님이 대화방을 나갔습니다.`;
}

export function conversationText({ title = '', messages = [], people = [], english = false, savedAt = new Date(), paths = new Map(), noticeText } = {}) {
  const locale = english ? 'en-US' : 'ko-KR';
  const nameOf = (id) => people.find((person) => person.id === id)?.name || id || '';
  const day = (at) => new Date(at).toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const clock = (at) => new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  const saved = `${dayStamp(savedAt)} ${pad(savedAt.getHours())}:${pad(savedAt.getMinutes())}`;
  const count = messages.length;
  const lines = [
    `${english ? 'Room' : '대화방'}: ${title}`,
    `${english ? 'Saved' : '저장한 때'}: ${saved} · ${english ? `${count} message${count === 1 ? '' : 's'}` : `메시지 ${count}개`}`,
    '─'.repeat(24),
  ];
  let lastDay = '';
  for (const message of messages) {
    const valid = message.at && !Number.isNaN(Date.parse(message.at));
    const thisDay = valid ? day(message.at) : '';
    if (thisDay && thisDay !== lastDay) {
      if (lastDay) lines.push('');
      lines.push(`[${thisDay}]`);
      lastDay = thisDay;
    }
    const time = valid ? clock(message.at) : '';
    let who = nameOf(message.userId);
    let body = String(message.body || '');
    if (message.kind === 'file') {
      const path = paths.get(message.fileId);
      body = `[${english ? 'file' : '파일'}] ${message.fileName || body}${path ? ` (${path})` : ''}`;
    } else if (message.kind === 'notice') {
      who = english ? 'Notice' : '알림';
      body = noticeText ? noticeText(message) : body;
    } else if (message.kind === 'left') {
      lines.push(`${time}  ${leftText(people.find((person) => person.id === message.userId)?.name || body || message.userId, english)}`);
      continue;
    }
    const [first, ...rest] = body.split(/\r?\n/);
    lines.push(`${time}  ${who}: ${first}`);
    for (const line of rest) lines.push(`    ${line}`);
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Everything in one ZIP: the conversation text (with a byte order mark, so every editor reads the Korean) and
 * the files under files/. files: [{ path, bytes: Uint8Array }].
 */
export function conversationZip({ textName, text, files = [] }) {
  const body = new TextEncoder().encode(text);
  const withMark = new Uint8Array(body.length + 3);
  withMark.set([0xef, 0xbb, 0xbf]);
  withMark.set(body, 3);
  return zipStored([
    { name: textName, data: withMark },
    ...files.map((file) => ({ name: file.path, data: file.bytes })),
  ]);
}
