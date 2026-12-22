import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indexAt, phaseAt, playlist } from '../public/js/group.js';
import { applyEvent, membersOf, newRoom, ROOM, roomFrom, sessionOf } from '../public/js/friends.js';

const tracks = JSON.parse(readFileSync(new URL('../public/tracks.json', import.meta.url)));
const MIN = 60_000;
const session = { start: 1e12, end: 1e12 + 240 * MIN, breakMinutes: 60, mode: 'focus', seed: 1234567 };

test('the same session gives everyone the same music, whatever order their list is in', () => {
  const mine = playlist(session, tracks);
  const theirs = playlist({ ...session }, [...tracks].reverse());
  assert.deepEqual(mine, theirs);
  assert.notDeepEqual(mine.map((t) => t.id), playlist({ ...session, seed: 1 }, tracks).map((t) => t.id));
  assert.equal(new Set(mine.map((t) => t.id)).size, mine.length);
});

test('tracks follow each other with one crossfade of overlap and cover the session', () => {
  const items = playlist(session, tracks);
  for (let i = 1; i < items.length; i++) {
    assert.equal(items[i].startsAt, items[i - 1].startsAt + (items[i - 1].seconds - 10) * 1000);
  }
  assert.ok(items.at(-1).startsAt + items.at(-1).seconds * 1000 > session.end - 10_000);
  assert.equal(indexAt(items, items[5].startsAt + 1), 5);
  assert.equal(indexAt(items, 0), 0);
});

test('everyone breaks together, and never just before the end', () => {
  const at = (m) => phaseAt(session, session.start + m * MIN);
  assert.deepEqual([-1, 0, 59, 60, 64, 65, 124, 125, 130, 190, 204, 205, 239, 240].map((m) => at(m).phase),
    ['waiting', 'focus', 'focus', 'break', 'break', 'focus', 'focus', 'break', 'focus', 'break', 'break', 'focus', 'focus', 'over']);
  assert.equal(at(61).until, session.start + 65 * MIN);
  assert.equal(phaseAt({ ...session, end: session.start + 70 * MIN }, session.start + 61 * MIN).phase, 'focus');
  assert.equal(phaseAt({ ...session, breakMinutes: 0 }, session.start + 200 * MIN).phase, 'focus');
});

test('stream events build the room and remove what is deleted', () => {
  let tree = applyEvent(null, { type: 'put', path: '/', data: { members: { a: { name: 'Ana', level: 2, state: 'here', seen: 100 } } } });
  tree = applyEvent(tree, { type: 'patch', path: '/members/a', data: { state: 'focusing', seen: 200 } });
  tree = applyEvent(tree, { type: 'patch', path: '/', data: { 'members/b': { name: 'Bo', level: 1, state: 'here', seen: 0 } } });
  assert.deepEqual(membersOf(tree, 200_000).map((m) => [m.name, m.state]), [['Ana', 'away'], ['Bo', 'away']]);
  assert.deepEqual(membersOf(tree, 1000).map((m) => m.state), ['focusing', 'here']);
  tree = applyEvent(tree, { type: 'put', path: '/members/a', data: null });
  assert.deepEqual(membersOf(tree, 0).map((m) => m.name), ['Bo']);
  assert.deepEqual(membersOf(applyEvent(tree, { type: 'put', path: '/', data: null }), 0), []);
});

test('nonsense from others is dropped', () => {
  assert.deepEqual(membersOf({ members: { a: 'x', b: { name: 5 }, c: { name: 'C', tasks: { t00: null } } } }, 0).map((m) => m.tasks), [[{ text: '', done: false }]]);
  assert.equal(sessionOf({ session: { ...session, mode: 'constructor' } }, 0), null);
  assert.equal(sessionOf({ session: { ...session, end: 1e15 } }, 0), null);
  assert.equal(sessionOf({ session }, session.end), null);
  assert.equal(sessionOf({ session }, session.start), session);
});

test('invites', () => {
  const room = newRoom();
  assert.match(room, ROOM);
  assert.equal(roomFrom(`https://example.org/#g=${room} `), room);
  assert.equal(roomFrom(room), room);
  assert.equal(roomFrom('https://example.org/'), null);
});
