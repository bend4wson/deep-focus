// A signed-in person's history on the server, and what their friends share with them.
import { fromServer, keyOf, merge, toServer } from './activity.js';
import { newRoom, roomFrom } from './friends.js';

const WEEK = 7 * 86_400_000;
/** Upper and lower case look alike to people, so they count as the same name. */
export const validUsername = (name) => typeof name === 'string' && /^[A-Za-z0-9_-]{3,20}$/.test(name);
const isObject = (value) => typeof value === 'object' && value !== null;
export const codeFrom = (hash) => (hash.startsWith('#f=') ? roomFrom(hash.replace('#f=', '#g=')) : null);

export function createAccount(identity) {
  const { call, auth } = identity;

  const friendIds = async () => Object.keys((await call('GET', `friends/${(await auth()).uid}`)) ?? {});

  return {
    /**
     * Brings both sides level and returns the merged history. running is the session still going on, which waits.
     * The history is private; public sessions are also written to the feed, which only friends can read.
     */
    async sync(log, running) {
      const { uid } = await auth();
      const remote = await call('GET', `activity/${uid}`);
      const theirs = fromServer(remote);
      const merged = merge(log, theirs);
      const known = new Map(theirs.map((e) => [e.at, e]));
      const changes = {};
      for (const entry of merged) {
        const old = known.get(entry.at);
        if (entry.at === running || (old && old.edited >= entry.edited)) continue;
        changes[`activity/${uid}/${keyOf(entry)}`] = toServer(entry);
        const { public: shared, ...rest } = toServer(entry);
        changes[`feed/${uid}/sessions/${keyOf(entry)}`] = shared ? rest : null;
      }
      if (Object.keys(changes).length) await call('PATCH', '', changes);
      return merged;
    },

    /** The username this person holds, or null. */
    async username() {
      const { uid } = await auth();
      const name = await call('GET', `feed/${uid}/name`);
      if (!validUsername(name)) return null;
      return call('GET', `names/${name.toLowerCase()}`).then(() => name, (error) => {
        if (error.status === 401) return null; // from before names were unique
        throw error;
      });
    },

    /** False when somebody else has it. The old name becomes free. */
    async rename(name, invite) {
      const { uid } = await auth();
      const old = await call('GET', `feed/${uid}/name`);
      const changes = { [`names/${name.toLowerCase()}`]: uid, [`feed/${uid}/name`]: name };
      if (validUsername(old) && old.toLowerCase() !== name.toLowerCase() && (await this.username())) changes[`names/${old.toLowerCase()}`] = null;
      if (invite && invite.until > Date.now()) changes[`invites/${invite.code}/name`] = name;
      try {
        await call('PATCH', '', changes);
        return true;
      } catch (error) {
        if (error.status === 401) return false;
        throw error;
      }
    },

    /** [{ uid, name, entries }], newest entries first. */
    async friends() {
      return Promise.all((await friendIds()).map(async (id) => {
        const [name, sessions] = await Promise.all([
          call('GET', `feed/${id}/name`).catch(() => null),
          call('GET', `feed/${id}/sessions`, undefined, { query: '&orderBy=%22%24key%22&limitToLast=15' }).catch(() => null),
        ]);
        return { uid: id, name: typeof name === 'string' ? name.slice(0, 24) : 'A friend', entries: fromServer(sessions).reverse() };
      }));
    },

    /** A new link for a week. It replaces the old one. */
    async invite(name, old) {
      const { uid } = await auth();
      const invite = { code: newRoom(), until: Date.now() + WEEK };
      await call('PATCH', 'invites', { [invite.code]: { by: uid, name, expires: invite.until }, ...(old ? { [old.code]: null } : {}) });
      return invite;
    },

    /** The name on an invite, or null once it has expired or been withdrawn. */
    async whoInvites(code) {
      const invite = await call('GET', `invites/${code}`);
      return isObject(invite) && invite.expires > Date.now() ? { uid: invite.by, name: String(invite.name).slice(0, 24) } : null;
    },

    async accept(code, from) {
      const { uid } = await auth();
      await call('PATCH', `friends`, { [`${from}/${uid}`]: code, [`${uid}/${from}`]: true });
    },

    /** Ends it for both, and withdraws the link they used so that it cannot be used again. */
    async unfriend(id) {
      const { uid } = await auth();
      const used = await call('GET', `friends/${uid}/${id}`);
      const changes = { [`friends/${uid}/${id}`]: null, [`friends/${id}/${uid}`]: null };
      if (typeof used === 'string') changes[`invites/${used}`] = null;
      await call('PATCH', '', changes);
    },

    async erase(invite) {
      const { uid } = await auth();
      const [ids, name] = await Promise.all([friendIds(), this.username()]);
      await call('PATCH', '', {
        [`activity/${uid}`]: null, [`feed/${uid}`]: null, [`friends/${uid}`]: null,
        ...(name ? { [`names/${name.toLowerCase()}`]: null } : {}),
        ...(invite ? { [`invites/${invite.code}`]: null } : {}),
        ...Object.fromEntries(ids.map((id) => [`friends/${id}/${uid}`, null])),
      });
    },
  };
}
