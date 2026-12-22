// Who this browser is to the server: anonymous until someone signs in with Google. Plain requests, no SDK.
const IDENTITY = 'https://identitytoolkit.googleapis.com/v1';
const REFRESH = 'https://securetoken.googleapis.com/v1/token';

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = () => hex(crypto.getRandomValues(new Uint8Array(16)));
const sha256 = async (text) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** What Google appended to our address, or null. */
export function returnedFrom(hash) {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  return q.has('state') && (q.has('id_token') || q.has('error')) ? { state: q.get('state'), token: q.get('id_token') } : null;
}

/** storage: get(key), set(key, value or null). onLost() when a Google sign-in stopped being valid. */
export function createIdentity({ config, storage, onLost }) {
  let who = null; // { uid, token, until, google }
  let pending = null;

  async function post(url, body) {
    const response = await fetch(`${url}?key=${config.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(answer.error?.message ?? 'sign-in'), { status: response.status });
    return answer;
  }

  function remember(uid, token, refresh, seconds, google) {
    storage.set('friend', refresh);
    storage.set('google', google ? '1' : null);
    return (who = { uid, token, until: Date.now() + seconds * 1000, google });
  }

  async function signIn() {
    const saved = storage.get('friend');
    const google = storage.get('google') === '1';
    if (saved) {
      try {
        const r = await post(REFRESH, { grant_type: 'refresh_token', refresh_token: saved });
        return remember(r.user_id, r.id_token, r.refresh_token, r.expires_in, google);
      } catch (error) {
        if (error.status !== 400) throw error; // offline or busy: keep the identity and try later
        if (google) onLost();
      }
    }
    const r = await post(`${IDENTITY}/accounts:signUp`, { returnSecureToken: true });
    return remember(r.localId, r.idToken, r.refreshToken, r.expiresIn, false);
  }

  async function auth() {
    if (who && who.until > Date.now() + 5 * 60_000) return who;
    pending ??= signIn().finally(() => { pending = null; });
    return pending;
  }

  async function call(method, path, body, { query = '', keepalive = false } = {}) {
    const { token } = await auth();
    const response = await fetch(`${config.database}/${path}.json?auth=${token}${query}`, { method, keepalive, body: body && JSON.stringify(body) });
    if (!response.ok) throw Object.assign(new Error(`${method} refused`), { status: response.status });
    return response.json();
  }

  function forget() {
    who = null;
    storage.set('friend', null);
    storage.set('google', null);
  }

  return {
    auth,
    call,
    uid: () => who?.uid ?? null,
    signedIn: () => storage.get('google') === '1',
    /** The server refused the token before its time was up. */
    renew() { if (who) who.until = 0; },
    /** Where to send the browser. It comes back with what returnedFrom() reads. */
    async googleAddress(home) {
      const nonce = random();
      const state = random();
      storage.set('asked', JSON.stringify({ nonce, state }));
      return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: config.googleClient, redirect_uri: home, response_type: 'id_token', scope: 'openid email',
        nonce: await sha256(nonce), state, prompt: 'select_account',
      })}`;
    },
    /** onReplace() runs while the anonymous identity still works, if the account turns out to have one of its own. */
    async finish({ state, token }, home, onReplace) {
      const asked = JSON.parse(storage.get('asked') ?? 'null');
      storage.set('asked', null);
      if (!token || !asked || asked.state !== state) throw new Error('not asked for');
      const body = {
        postBody: new URLSearchParams({ id_token: token, providerId: 'google.com', nonce: asked.nonce }).toString(),
        requestUri: home, returnSecureToken: true, returnIdpCredential: false,
      };
      let r = null;
      if (storage.get('friend')) {
        const { token: idToken } = await auth();
        r = await post(`${IDENTITY}/accounts:signInWithIdp`, { ...body, idToken }).catch((error) => {
          if (error.status === 400) return null; // this Google account is already in use, on another device
          throw error;
        });
        if (!r?.idToken) await onReplace().catch(() => {});
      }
      if (!r?.idToken) r = await post(`${IDENTITY}/accounts:signInWithIdp`, body);
      return remember(r.localId, r.idToken, r.refreshToken, r.expiresIn, true);
    },
    forget,
    /** Google sign-ins can only be deleted soon after signing in; throws otherwise. */
    async remove() {
      const { token } = await auth();
      await post(`${IDENTITY}/accounts:delete`, { idToken: token });
      forget();
    },
  };
}
