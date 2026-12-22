// The shared room: anonymous sign-in, a live stream of the room, and writing your own entry. No session logic.
import { MODES } from './modes.js';

const DAY = 86_400_000;
const BEAT_MS = 45_000;
const STALE_MS = 150_000;
const NOW = { '.sv': 'timestamp' };
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export const ROOM = /^[A-Za-z0-9_-]{22}$/;

export const newRoom = () =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

/** Accepts an invite link or the bare code. */
export const roomFrom = (text) => /(?:^|#g=)([A-Za-z0-9_-]{22})\s*$/.exec(text.trim())?.[1] ?? null;

/** Applies one stream event to the copy of the room we hold. */
export function applyEvent(tree, { type, path, data }) {
  const keys = path.split('/').filter(Boolean);
  if (type === 'patch') {
    return Object.entries(data ?? {}).reduce((t, [key, value]) => write(t, [...keys, ...key.split('/')], value), tree);
  }
  return write(tree, keys, data);
}

function write(node, [key, ...rest], value) {
  if (key === undefined) return value;
  const { [key]: old, ...others } = isObject(node) ? node : {};
  const next = write(old, rest, value);
  return next === null || next === undefined ? others : { ...others, [key]: next };
}

/** What other people wrote is untrusted: keep only what we can show. */
export function membersOf(tree, now) {
  return Object.entries(isObject(tree?.members) ? tree.members : {})
    .filter(([, m]) => isObject(m) && typeof m.name === 'string')
    .map(([uid, m]) => ({
      uid,
      name: m.name.slice(0, 24),
      state: now - m.seen > STALE_MS ? 'away' : String(m.state),
      tasks: Object.entries(isObject(m.tasks) ? m.tasks : {})
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .slice(0, 20)
        .map(([, t]) => ({ text: String(t?.text ?? '').slice(0, 80), done: t?.done === true })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function sessionOf(tree, now) {
  const s = tree?.session;
  const valid = isObject(s) && Object.hasOwn(MODES, s.mode) && [s.start, s.end, s.seed, s.breakMinutes].every(Number.isFinite) && s.end - s.start <= DAY;
  return valid && s.end > now ? s : null;
}

/**
 * onChange() after anything in the room changed. onStatus('connecting' | 'live' | 'offline' | 'expired').
 * identity comes from identity.js.
 */
export function createFriends({ config, identity, onChange, onStatus }) {
  let room = null;
  let wanted = null; // differs from room while a join is under way; whoever leaves meanwhile must not end up in the group
  let tree = null;
  let me = null; // what others see: { name, state, tasks }
  let stream = null;
  let offset = 0;
  let sendTimer, retryTimer;
  let sentAt = 0;
  let wait = 1000;

  const now = () => Date.now() + offset;

  const call = (method, path, body, options) => identity.call(method, `rooms/${path}`, body, options);

  const entry = () => ({
    name: me.name, state: me.state, seen: NOW,
    tasks: Object.fromEntries(me.tasks.map((t, i) => [`t${String(i).padStart(2, '0')}`, { text: t.text, done: t.done }])),
  });

  const remove = async (id) => { const { uid } = await identity.auth(); await call('DELETE', `${id}/members/${uid}`); };

  async function send() {
    const id = room;
    if (!id) return;
    clearTimeout(sendTimer);
    sendTimer = 0;
    sentAt = Date.now();
    try {
      const before = Date.now();
      const { uid } = await identity.auth();
      if (room !== id) return;
      const { seen } = await call('PUT', `${id}/members/${uid}`, entry());
      if (room !== id && wanted !== id) return void remove(id).catch(() => {}); // left while this was on its way
      if (Number.isFinite(seen)) offset = seen - (before + Date.now()) / 2;
    } catch { /* the next beat tries again */ }
  }

  async function open() {
    clearTimeout(retryTimer);
    stream?.close();
    const id = room;
    try {
      const { token } = await identity.auth();
      if (room !== id || !id) return;
      stream?.close();
      stream = new EventSource(`${config.database}/rooms/${room}.json?auth=${token}`);
    } catch {
      return again();
    }
    const own = stream;
    const receive = (type) => (event) => {
      if (own !== stream) return;
      wait = 1000;
      tree = applyEvent(tree, { type, ...JSON.parse(event.data) });
      onStatus('live');
      onChange();
    };
    own.addEventListener('put', receive('put'));
    own.addEventListener('patch', receive('patch'));
    // The hourly token ran out, or the room did.
    own.addEventListener('auth_revoked', () => { identity.renew(); again(); });
    own.addEventListener('cancel', again);
    own.onerror = () => { if (own === stream) { onStatus('offline'); if (own.readyState === EventSource.CLOSED) again(); } };
  }

  function again() {
    stream?.close();
    stream = null;
    if (!room) return;
    onStatus('offline');
    clearTimeout(retryTimer);
    retryTimer = setTimeout(open, wait);
    wait = Math.min(60_000, wait * 2);
  }

  setInterval(() => beat(), 15_000);
  function beat() {
    if (room && me && Date.now() - sentAt > BEAT_MS) send();
  }

  return {
    now,
    beat,
    uid: identity.uid,
    joined: () => room !== null,
    members: () => membersOf(tree, now()),
    session: () => sessionOf(tree, now()),
    /** False when the person left again before it was done. Throws with status 401 when the group has expired. */
    async join(id, profile) {
      wanted = id;
      me = profile;
      try {
        const { uid } = await identity.auth();
        if (wanted !== id) return false;
        // Both or neither: a room without an expiry date cannot be read or written.
        await call('PATCH', id, { [`members/${uid}`]: entry(), expires: Date.now() + 30 * DAY });
      } catch (error) {
        if (wanted === id) wanted = room;
        throw error;
      }
      if (wanted !== id) {
        await remove(id);
        return false;
      }
      if (room && room !== id) remove(room).catch(() => {});
      room = id;
      tree = null;
      sentAt = Date.now();
      onStatus('connecting');
      await send(); // its answer carries the server's time
      await open();
      return room === id;
    },
    remove,
    /** Tell the others about a change. Small changes close together go out as one. */
    publish(profile) {
      if (!room || JSON.stringify(profile) === JSON.stringify(me)) return;
      me = profile;
      sendTimer ||= setTimeout(send, 600);
    },
    async startSession(session) {
      const { uid } = await identity.auth();
      const saved = await call('PUT', `${room}/session`, { ...session, by: uid });
      tree = applyEvent(tree, { type: 'put', path: '/session', data: saved }); // the stream repeats this a moment later
    },
    cancelSession: () => call('DELETE', `${room}/session`),
    away() {
      if (!room || !me || !identity.uid()) return;
      sentAt = 0;
      call('PATCH', `${room}/members/${identity.uid()}`, { state: 'away', seen: NOW }, { keepalive: true }).catch(() => {});
    },
    wake() {
      if (!room) return;
      if (!stream || stream.readyState === EventSource.CLOSED) open();
      beat();
    },
    async leave() {
      const id = room;
      room = null;
      wanted = null;
      tree = null;
      clearTimeout(sendTimer);
      sendTimer = 0;
      clearTimeout(retryTimer);
      stream?.close();
      stream = null;
      if (id) await remove(id);
    },
  };
}
