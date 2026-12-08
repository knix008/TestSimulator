import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { openRepository } from '../../server/repository.mjs';
import { leaveRoom, listMessages, listRooms, openRoom, postFile, postMessage, readFile } from '../../server/chat.mjs';
import { conversationText } from '../../src/talk/archive.js';

const people = [
  { id: 'u1', name: 'Seoyeon Kim' },
  { id: 'u2', name: 'Minjun Park' },
  { id: 'u3', name: 'Haeun Lee' },
];

async function engineOf() {
  const repository = await openRepository({ engine: 'sqlite', file: ':memory:' });
  return repository.engine;
}

const count = async (engine, sql, args) => (await engine.query(sql, args)).length;

describe('Leaving a talk', () => {
  test('the others keep the room and see who left; the one who left no longer has it', async () => {
    const engine = await engineOf();
    const group = await openRoom(engine, 'u1', { kind: 'group', name: 'Payments', members: ['u2', 'u3'] }, people);
    await postMessage(engine, 'u1', group.id, 'Hello');
    const result = await leaveRoom(engine, 'u1', group.id, people);
    assert.deepEqual(result, { roomId: group.id, left: true, removed: false });
    assert.equal((await listRooms(engine, 'u1', people)).some((room) => room.id === group.id), false);
    const kept = (await listRooms(engine, 'u2', people)).find((room) => room.id === group.id);
    assert.ok(kept, 'the room stays for the others');
    assert.deepEqual(kept.members.map((item) => item.id).sort(), ['u2', 'u3']);
    assert.equal(kept.last.kind, 'left');
    assert.equal(kept.unread, 2, 'the hello and the leaving line are new to them');
    const messages = await listMessages(engine, 'u2', group.id, '');
    const line = messages.at(-1);
    assert.equal(line.kind, 'left');
    assert.equal(line.userId, 'u1');
    assert.equal(line.body, 'Seoyeon Kim', 'the name is kept, sealed like any message');
    await assert.rejects(() => postMessage(engine, 'u1', group.id, 'back?'), /permission/);
    await assert.rejects(() => listMessages(engine, 'u1', group.id, ''), /permission/);
  });

  test('a personal talk keeps its title and says nobody else is there', async () => {
    const engine = await engineOf();
    const direct = await openRoom(engine, 'u1', { kind: 'direct', members: ['u2'] }, people);
    await leaveRoom(engine, 'u2', direct.id, people);
    const room = (await listRooms(engine, 'u1', people)).find((item) => item.id === direct.id);
    assert.equal(room.name, 'Minjun Park');
    assert.equal(room.alone, true);
    // Talking to the same person again opens a new personal talk, since the old one has only one side.
    const fresh = await openRoom(engine, 'u2', { kind: 'direct', members: ['u1'] }, people);
    assert.notEqual(fresh.id, direct.id);
    assert.equal(fresh.alone, false);
  });

  test('when the last person leaves, the room goes away with its messages, files and checks', async () => {
    const engine = await engineOf();
    const direct = await openRoom(engine, 'u1', { kind: 'direct', members: ['u2'] }, people);
    await postMessage(engine, 'u1', direct.id, 'Plan attached');
    const file = await postFile(engine, 'u2', direct.id, { name: 'plan.txt', mime: 'text/plain', data: Buffer.from('plan').toString('base64') });
    assert.equal((await leaveRoom(engine, 'u1', direct.id, people)).removed, false);
    assert.deepEqual(await leaveRoom(engine, 'u2', direct.id, people), { roomId: direct.id, left: true, removed: true });
    assert.equal(await count(engine, 'SELECT id FROM chat_rooms WHERE id = ?', [direct.id]), 0);
    assert.equal(await count(engine, 'SELECT id FROM chat_messages WHERE room_id = ?', [direct.id]), 0);
    assert.equal(await count(engine, 'SELECT id FROM chat_files WHERE id = ?', [file.fileId]), 0);
    assert.equal(await count(engine, 'SELECT room_id FROM chat_members WHERE room_id = ?', [direct.id]), 0);
    await assert.rejects(() => readFile(engine, 'u2', file.fileId), /not-found/);
  });

  test('the notices room cannot be left, and a stranger cannot leave a room', async () => {
    const engine = await engineOf();
    const notices = (await listRooms(engine, 'u1', people)).find((room) => room.kind === 'notices');
    await assert.rejects(() => leaveRoom(engine, 'u1', notices.id, people), /permission/);
    const direct = await openRoom(engine, 'u1', { kind: 'direct', members: ['u2'] }, people);
    await assert.rejects(() => leaveRoom(engine, 'u3', direct.id, people), /permission/);
  });

  test('a saved conversation writes the leaving line in words', () => {
    const at = '2026-12-08T03:00:00Z';
    const text = conversationText({ title: 'Payments', messages: [{ userId: 'u1', kind: 'left', body: 'Seoyeon Kim', at }], people, english: true, savedAt: new Date(at) });
    assert.match(text, /Seoyeon Kim left the room\./);
    const korean = conversationText({ title: '결제', messages: [{ userId: 'u1', kind: 'left', body: 'Seoyeon Kim', at }], people, english: false, savedAt: new Date(at) });
    assert.match(korean, /Seoyeon Kim 님이 대화방을 나갔습니다\./);
  });
});
