// Checks the deployed database rules from outside, as several anonymous people. Run: node scripts/check-rules.mjs
import { friendsConfig as c } from '../public/js/config.js';
import { newRoom } from '../public/js/friends.js';

const signUp = async () => {
  const r = await (await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${c.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"returnSecureToken":true}' })).json();
  if (!r.localId) throw new Error(JSON.stringify(r));
  return { uid: r.localId, token: r.idToken };
};
const [ana, bo, eve] = await Promise.all([signUp(), signUp(), signUp()]);
const call = async (who, method, path, body) => {
  const r = await fetch(`${c.database}/${path}.json${who ? `?auth=${who.token}` : ''}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { ok: r.ok, body: await r.json() };
};
let bad = 0;
const expect = (allowed, name, { ok, body }) => {
  if (ok !== allowed) bad++;
  console.log(ok === allowed ? 'pass' : 'FAIL', allowed ? 'allows ' : 'refuses', name, ok === allowed ? '' : JSON.stringify(body));
};
const NOW = { '.sv': 'timestamp' };
const DAY = 86_400_000;
const me = (extra) => ({ name: 'Ana', state: 'here', seen: NOW, ...extra });
const room = `rooms/${newRoom()}`;
const now = Date.now();
const session = (who, extra) => ({ start: now, end: now + 3_600_000, breakMinutes: 60, mode: 'focus', seed: 5, by: who.uid, ...extra });
const join = (who, extra, expires = now + 30 * DAY) => call(who, 'PATCH', room, { [`members/${who.uid}`]: me(extra), expires });

expect(false, 'joining without signing in', await call(null, 'PATCH', room, { 'members/x': me(), expires: now + DAY }));
expect(false, 'a guessable room name', await call(ana, 'PATCH', 'rooms/test', { [`members/${ana.uid}`]: me(), expires: now + DAY }));
expect(false, 'a member without an expiry date', await call(ana, 'PUT', `${room}/members/${ana.uid}`, me()));
expect(false, 'an expiry date a year away', await join(ana, {}, now + 365 * DAY));
const joined = await join(ana);
expect(true, 'joining', joined);
console.log('     answer:', JSON.stringify(joined.body).replaceAll(ana.uid, 'uid'));
expect(false, 'a session started by a non-member', await call(bo, 'PUT', `${room}/session`, session(bo)));
expect(true, 'a second member', await join(bo, { name: 'Bo' }));
expect(false, 'listing all rooms', await call(eve, 'GET', 'rooms'));
expect(false, 'reading the whole database', await call(eve, 'GET', ''));
expect(false, 'reading a room without signing in', await call(null, 'GET', room));
expect(true, 'reading a room by its link', await call(bo, 'GET', room));
expect(false, "changing someone else's entry", await call(bo, 'PUT', `${room}/members/${ana.uid}`, me({ name: 'Hacked' })));
expect(false, "removing someone else's entry", await call(bo, 'DELETE', `${room}/members/${ana.uid}`));
expect(false, 'deleting a live room', await call(bo, 'DELETE', room));
expect(false, 'removing the expiry date', await call(bo, 'DELETE', `${room}/expires`));
expect(true, 'tasks', await call(ana, 'PUT', `${room}/members/${ana.uid}`, me({ tasks: { t00: { text: 'Intro', done: true }, t19: { text: 'x', done: false } } })));
for (const [name, extra] of Object.entries({
  'a long name': { name: 'x'.repeat(25) }, 'an empty name': { name: '' }, 'a made-up state': { state: 'x' }, 'a faked time': { seen: 1 },
  'an extra field': { email: 'x' }, 'a long task': { tasks: { t00: { text: 'x'.repeat(81), done: false } } },
  'more than 20 tasks': { tasks: { t20: { text: 'x', done: false } } }, 'extra task data': { tasks: { t00: { text: 'x', done: false, more: 1 } } },
})) expect(false, name, await call(ana, 'PUT', `${room}/members/${ana.uid}`, me(extra)));
expect(false, 'a session in someone else’s name', await call(bo, 'PUT', `${room}/session`, session(ana)));
expect(false, 'a session of nine hours', await call(ana, 'PUT', `${room}/session`, session(ana, { end: now + 9 * 3_600_000 })));
expect(false, 'an unknown mode', await call(ana, 'PUT', `${room}/session`, session(ana, { mode: 'x' })));
expect(false, 'extra session data', await call(ana, 'PUT', `${room}/session`, session(ana, { note: 'x' })));
expect(true, 'a session', await call(ana, 'PUT', `${room}/session`, session(ana)));
expect(false, 'replacing a running session', await call(bo, 'PUT', `${room}/session`, session(bo)));
expect(false, 'cancelling someone else’s session', await call(bo, 'DELETE', `${room}/session`));
expect(false, 'other data in the room', await call(ana, 'PUT', `${room}/chat`, 'x'));
expect(false, 'other data in the database', await call(ana, 'PUT', 'other', 'x'));
expect(true, 'cancelling your own session', await call(ana, 'DELETE', `${room}/session`));
expect(true, 'updating only the time', await call(ana, 'PATCH', `${room}/members/${ana.uid}`, { state: 'away', seen: NOW }));
expect(false, 'reading a room unseen, without joining', await call(eve, 'GET', room));
expect(false, 'making a live room expire soon', await join(eve, { name: 'Eve' }, Date.now() + 4000));
for (const [name, tasks] of Object.entries({ 'a long text': 'x'.repeat(1000), 'a number': 5, 'true': true })) {
  expect(false, `${name} in place of tasks`, await call(ana, 'PUT', `${room}/members/${ana.uid}`, me({ tasks })));
}
expect(false, 'a hidden priority on an entry', await call(ana, 'PUT', `${room}/members/${ana.uid}`, me({ '.priority': 'x' })));
expect(false, 'a hidden priority on a name', await call(ana, 'PUT', `${room}/members/${ana.uid}`, me({ name: { '.value': 'Ana', '.priority': 'x' } })));
expect(true, 'a session', await call(ana, 'PUT', `${room}/session`, session(ana)));
expect(false, 'moving only the start past the end', await call(ana, 'PUT', `${room}/session/start`, now + 7_000_000));
expect(true, 'leaving', await call(ana, 'DELETE', `${room}/members/${ana.uid}`));
expect(true, 'ending a session whose starter has left', await call(bo, 'DELETE', `${room}/session`));
expect(true, 'leaving', await call(bo, 'DELETE', `${room}/members/${bo.uid}`));
console.log(bad ? `${bad} FAILED` : 'All rules hold.');
process.exitCode = bad ? 1 : 0;
