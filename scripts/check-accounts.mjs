// Checks accounts, friends and the rules that keep activity private, on a local Firebase. Needs Java and the Firebase CLI. Run:
// firebase emulators:exec --only auth,database --project demo-focus "node scripts/check-accounts.mjs"
import { createIdentity } from '../public/js/identity.js';
import { createAccount } from '../public/js/account.js';
import { credit, edit } from '../public/js/activity.js';
import { newRoom } from '../public/js/friends.js';

const DATABASE = 'https://db.test';
const real = globalThis.fetch;
globalThis.fetch = (url, options) => {
  const local = String(url).startsWith(DATABASE)
    ? `${url.replace(DATABASE, 'http://127.0.0.1:9000')}&ns=demo-focus-default-rtdb`
    : `http://127.0.0.1:9099/${url.replace('https://', '')}`;
  return real(local, options);
};

let bad = 0;
const check = (ok, name, detail) => { if (!ok) bad++; console.log(ok ? 'pass' : 'FAIL', name, ok ? '' : JSON.stringify(detail) ?? ''); };
const refuses = async (name, promise) => check(await promise.then(() => false, (e) => e.status === 401), `refuses ${name}`);
const allows = async (name, promise) => check(await promise.then(() => true, () => false), `allows ${name}`);

const HOME = 'http://localhost/';
function device() {
  const kept = new Map();
  const identity = createIdentity({
    config: { apiKey: 'x', database: DATABASE }, onLost() {},
    storage: { get: (k) => kept.get(k) ?? null, set: (k, v) => (v === null ? kept.delete(k) : kept.set(k, v)) },
  });
  return { identity, account: createAccount(identity), call: identity.call };
}
async function google(d, who) {
  const state = new URL(await d.identity.googleAddress(HOME)).searchParams.get('state');
  let replaced = false;
  await d.identity.finish({ state, token: JSON.stringify({ sub: who, email: `${who}@example.com`, email_verified: true }) }, HOME, async () => { replaced = true; });
  return replaced;
}

const [ana, phone, bo, eve, anon] = Array.from({ length: 5 }, device);
await anon.identity.auth();
const before = (await ana.identity.auth()).uid;
check(!(await google(ana, 'ana')) && ana.identity.uid() === before, 'signing in keeps the identity this browser had');
await phone.identity.auth();
check((await google(phone, 'ana')) && phone.identity.uid() === before, 'a second device joins the same account');
await Promise.all([google(bo, 'bo'), google(eve, 'eve')]);
await check(await ana.identity.finish({ state: 'forged', token: 'x' }, HOME).then(() => false, () => true), 'refuses a sign-in nobody asked for');
const [A, B] = [ana.identity.uid(), bo.identity.uid()];

await refuses('an invite before choosing a name', ana.account.invite('Ana', null));
check((await Promise.all([ana, eve].map((d) => d.account.rename('Ana', null)))).filter(Boolean).length === 1, 'two people asking for one name at once: one gets it');
if ((await ana.account.username()) !== 'Ana') { await eve.account.rename('Eve', null); await ana.account.rename('Ana', null); }
check(await eve.account.rename('Eve', null) && await bo.account.rename('Bo_', null), 'others take other names');
check((await phone.account.username()) === 'Ana', 'the name belongs to the account, on every device');
check(!(await eve.account.rename('aNa', null)), 'refuses a taken name in other letters');
await refuses('a name without claiming it', eve.call('PUT', `feed/${eve.identity.uid()}/name`, 'Ana'));
await refuses('holding a second name', eve.call('PUT', 'names/spare', eve.identity.uid()));
await refuses('keeping the old name in reserve', eve.call('PATCH', '', { 'names/eve2': eve.identity.uid(), [`feed/${eve.identity.uid()}/name`]: 'Eve2' }));
await refuses('dropping the name but keeping it reserved', eve.call('DELETE', `feed/${eve.identity.uid()}`));
await refuses('giving a name up while still showing it', eve.call('DELETE', 'names/eve'));
await refuses("freeing someone else's name", eve.call('DELETE', 'names/ana'));
await refuses('looking up who has a name', eve.call('GET', 'names/ana'));
await refuses('an anonymous name', anon.call('PATCH', '', { 'names/anon': anon.identity.uid(), [`feed/${anon.identity.uid()}/name`]: 'anon' }));
for (const name of ['ab', 'x'.repeat(21), 'a b', 'ána']) await refuses(`the name ${name}`, eve.call('PATCH', '', { [`names/${encodeURIComponent(name)}`]: eve.identity.uid(), [`feed/${eve.identity.uid()}/name`]: name }));
check(await eve.account.rename('Eve2', null) && await eve.account.rename('EVE2', null) && await eve.account.rename('Eve', null), 'a name can change, also only its letters, and back');

const now = Date.now();
const at = [now - 3e7, now - 2e7, now - 1e7];
let log = credit([], { at: at[0], mode: 'focus', focusMs: 3e6, public: true }, now);
log = credit(log, { at: at[1], mode: 'energy', focusMs: 3e6, public: false }, now);
log = credit(log, { at: at[2], mode: 'focus', focusMs: 3e6, public: true }, now);
log = edit(log, at[0], { note: 'Finished the intro' }, now + 1);
log = edit(log, at[1], { note: 'A secret' }, now + 1);
await ana.account.sync(log, at[2]);
let there = await phone.account.sync([], null);
check(there.length === 2 && there[0].note === 'Finished the intro', 'history reaches the other device, except the session still running', there);
await ana.account.sync(log, null);

for (const [name, d] of [['a stranger', eve], ['an anonymous visitor', anon]]) {
  await refuses(`${name} the private history`, d.call('GET', `activity/${A}`));
  await refuses(`${name} the public sessions`, d.call('GET', `feed/${A}`));
  await refuses(`${name} the list of friends`, d.call('GET', `friends/${A}`));
  await refuses(`${name} writing to someone's feed`, d.call('PUT', `feed/${A}/name`, 'Eve'));
  await refuses(`${name} erasing someone's history`, d.call('DELETE', `activity/${A}`));
  await refuses(`${name} becoming a friend uninvited`, d.call('PUT', `friends/${A}/${d.identity.uid()}`, true));
}
for (const node of ['', 'activity', 'feed', 'friends', 'invites']) await refuses(`reading all of /${node}`, eve.call('GET', node));

const invite = await ana.account.invite('Ana', null);
const E = eve.identity.uid();
await refuses('a made-up invite', eve.call('PUT', `friends/${A}/${E}`, 'x'.repeat(22)));
await refuses('taking over an invite', eve.call('PUT', `invites/${invite.code}`, { by: E, name: 'Eve', expires: now + 1e6 }));
await refuses("an invite in someone else's name", eve.call('PUT', `invites/${'y'.repeat(22)}`, { by: A, name: 'Ana', expires: now + 1e6 }));
await refuses('making someone a friend of yours without asking', eve.call('PUT', `friends/${E}/${A}`, true));
await refuses('an anonymous friend', anon.account.accept(invite.code, A));
const from = await bo.account.whoInvites(invite.code);
check(from?.uid === A && from.name === 'Ana', 'an invite says who sent it', from);
await bo.account.accept(invite.code, A);
await bo.account.sync([], null);

const [seen] = await bo.account.friends();
check(seen.name === 'Ana' && seen.entries.length === 2 && !JSON.stringify(seen).includes('secret'), 'a friend sees public sessions and no private one', seen);
check((await ana.account.friends())[0]?.name === 'Bo_', 'it works both ways');
await refuses('a friend the private history', bo.call('GET', `activity/${A}`));
await refuses('a friend writing to your feed', bo.call('DELETE', `feed/${A}/sessions/s${at[0]}`));

log = edit(log, at[0], { public: false }, now + 2);
log = edit(log, at[1], { public: true }, now + 2);
await ana.account.sync(log, null);
const [after] = await bo.account.friends();
check(!after.entries.some((e) => e.at === at[0]) && after.entries.some((e) => e.at === at[1]), 'making a session private hides it, public shows it', after);
await phone.account.sync(there, null);
check((await bo.account.friends())[0].entries.every((e) => e.at !== at[0]), 'an older copy on another device does not undo that');

for (const [name, extra] of Object.entries({ 'a long note': { note: 'x'.repeat(141) }, 'an extra field': { place: 'x' }, 'an unknown mode': { mode: 'x' }, 'a negative time': { focusMs: -1 } })) {
  await refuses(name, ana.call('PUT', `activity/${A}/s${now}`, { mode: 'focus', focusMs: 1, tasks: 0, friends: 0, edited: now, public: true, ...extra }));
}

await ana.account.unfriend(B);
await refuses('a former friend', bo.call('GET', `feed/${A}`));
await refuses('coming back with the old link', bo.account.accept(invite.code, A));
const again = await ana.account.invite('Ana', null);
await bo.account.accept(again.code, A);
await bo.account.unfriend(A);
await refuses('Ana, once Bo has left', ana.call('GET', `feed/${B}`));
await refuses('someone you removed yourself from', bo.call('GET', `feed/${A}`));

await bo.account.accept(again.code, A);
await ana.account.erase(again);
await allows('a new empty start', ana.account.sync([], null));
check(await eve.account.rename('Ana', null), 'an erased name is free again');
check((await bo.account.friends()).length === 0 && (await ana.call('GET', `activity/${A}`)) === null && (await bo.account.whoInvites(again.code)) === null, 'erasing leaves nothing behind');
await ana.identity.remove();
check(!ana.identity.signedIn(), 'the sign-in is deleted');
// Only the owner of the database can make a room that has already expired.
const old = `rooms/${newRoom()}`;
const eveUid = eve.identity.uid();
const person = { name: 'Eve', state: 'here', seen: { '.sv': 'timestamp' } };
await real(`http://127.0.0.1:9000/${old}.json?ns=demo-focus-default-rtdb`, {
  method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: JSON.stringify({ expires: Date.now() - 1000, members: { [eveUid]: person } }),
});
await refuses('reading an expired room', eve.call('GET', old));
await refuses('reviving an expired room', eve.call('PATCH', old, { [`members/${eveUid}`]: person, expires: Date.now() + 30 * 86_400_000 }));
await allows('deleting an expired room', eve.call('DELETE', old));
console.log(bad ? `${bad} FAILED` : 'Accounts hold.');
process.exitCode = bad ? 1 : 0;
