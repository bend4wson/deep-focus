// Plays through the person's own Spotify app: this page only tells it when to start, pause and skip.
// Same shape as engine.js, so the session does not care which of the two is playing.
const API = 'https://api.spotify.com/v1';
const ACCOUNTS = 'https://accounts.spotify.com';
const SCOPES = 'user-read-playback-state user-modify-playback-state playlist-read-private';
const LOOK_MS = 15_000;
const AWAY_MS = 30_000; // a longer gap between ticks means the page was asleep

const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64(crypto.getRandomValues(new Uint8Array(48)));

/** What Spotify appended to our address, or null. */
export function spotifyReturn(search) {
  const q = new URLSearchParams(search);
  return q.has('state') && (q.has('code') || q.has('error')) ? { state: q.get('state'), code: q.get('code') } : null;
}

/** storage: get(key), set(key, value or null). onLost() when Spotify no longer accepts the connection. */
export function createSpotifyLink({ client, storage, onLost = () => {} }) {
  let access = null; // { token, until }
  let pending = null;
  let quietUntil = 0;

  async function token(body) {
    const response = await fetch(`${ACCOUNTS}/api/token`, { method: 'POST', body: new URLSearchParams({ client_id: client, ...body }) });
    if (!response.ok) throw Object.assign(new Error('token'), { status: response.status });
    const r = await response.json();
    if (r.refresh_token) storage.set('spotify', r.refresh_token);
    access = { token: r.access_token, until: Date.now() + r.expires_in * 1000 };
  }

  async function refresh() {
    try {
      await token({ grant_type: 'refresh_token', refresh_token: storage.get('spotify') });
    } catch (error) {
      if (error.status === 400) {
        storage.set('spotify', null);
        onLost();
      }
      throw error;
    }
  }

  return {
    connected: () => Boolean(client && storage.get('spotify')),
    async address(home) {
      const verifier = random();
      const state = random();
      storage.set('spotify-asked', JSON.stringify({ verifier, state }));
      const challenge = base64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      return `${ACCOUNTS}/authorize?${new URLSearchParams({
        client_id: client, response_type: 'code', redirect_uri: home, scope: SCOPES, state,
        code_challenge_method: 'S256', code_challenge: challenge,
      })}`;
    },
    async finish({ state, code }, home) {
      const asked = JSON.parse(storage.get('spotify-asked') ?? 'null');
      storage.set('spotify-asked', null);
      if (!code || !asked || asked.state !== state) throw new Error('not asked for');
      await token({ grant_type: 'authorization_code', code, redirect_uri: home, code_verifier: asked.verifier });
    },
    disconnect() {
      access = null;
      storage.set('spotify', null);
    },
    /** null when Spotify has nothing to say. Errors carry status and Spotify's reason. */
    async call(method, path, body) {
      if (Date.now() < quietUntil) throw Object.assign(new Error('quota'), { status: 429 });
      if (!access || access.until < Date.now() + 60_000) await (pending ??= refresh().finally(() => { pending = null; }));
      const response = await fetch(`${API}/${path}`, {
        method, headers: { Authorization: `Bearer ${access.token}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
      });
      const answer = await response.json().catch(() => null);
      if (response.ok) return answer;
      if (response.status === 401) access = null;
      if (response.status === 429) quietUntil = Date.now() + 1000 * (Number(response.headers.get('Retry-After')) || 30);
      throw Object.assign(new Error(answer?.error?.message ?? 'Spotify'), { status: response.status, reason: answer?.error?.reason });
    },
  };
}

export async function playlists(link) {
  const found = await link.call('GET', 'me/playlists?limit=50');
  return (found?.items ?? []).filter((p) => p?.uri && p.name).map((p) => ({ uri: p.uri, name: p.name }));
}

const https = (url) => (typeof url === 'string' && url.startsWith('https://') ? url : null);
const asTrack = (item) => item && {
  id: item.uri, title: String(item.name ?? ''), artist: (item.artists ?? []).map((a) => a.name).join(', ') || String(item.show?.name ?? ''),
  url: https(item.external_urls?.spotify), art: https((item.album?.images ?? item.images ?? []).at(-1)?.url),
};

function explain(error) {
  if (error.reason === 'PREMIUM_REQUIRED') return 'Spotify only allows this with Premium.';
  if (error.status === 403) return 'Spotify refused. This account may not have been added to the app yet.';
  if (error.status === 429) return 'Spotify wants a break from us. Try again in a while.';
  if (error.status === 404 || error.reason === 'NO_ACTIVE_DEVICE') return 'Open Spotify on this device, play something for a second, then press Resume here.';
  return 'Could not reach Spotify. Check your connection and press Resume.';
}

/**
 * playlist() is the chosen address, or null to carry on with whatever is on in Spotify.
 * onProgress(asleep) about once a second while it plays; asleep says the page has just woken up and Spotify was still playing.
 * onInterrupted(text) when the music stopped for any reason but ours; text explains it, or is empty.
 */
export function createSpotifyPlayer({ link, playlist, onTrack, onProgress, onInterrupted }) {
  let playing = false;
  let track = null;
  let timer = null;
  let tickedAt = 0;
  let lookAt = 0;
  let looking = false;
  let turn = 0; // answers that belong to an earlier start or pause are ignored

  async function look(asleep) {
    if (looking) return;
    looking = true;
    const mine = turn;
    let settled = true;
    try {
      const now = await link.call('GET', 'me/player');
      if (mine !== turn || !playing) return;
      const left = (now?.item?.duration_ms ?? Infinity) - (now?.progress_ms ?? 0);
      lookAt = Date.now() + Math.min(LOOK_MS, Math.max(1000, left + 500));
      const next = asTrack(now?.item);
      if (next && next.id !== track?.id) onTrack((track = next));
      if (!now?.is_playing) return stopped('');
      if (asleep) onProgress(true);
    } catch (error) {
      if (mine !== turn) return;
      settled = !asleep; // a phone often wakes before its connection does: ask again, or that time is lost
      lookAt = Date.now() + (asleep ? 3000 : LOOK_MS * 2); // the music does not depend on us, so a failed look changes nothing
      if (error.status === 401 || error.status === 400) stopped('Spotify has disconnected. Connect it again in settings.');
    } finally {
      looking = false;
      if (settled) tickedAt = Date.now();
    }
  }

  function stopped(text) {
    halt();
    onInterrupted(text);
  }

  function tick() {
    if (!playing || looking) return;
    const asleep = Date.now() - tickedAt > AWAY_MS;
    if (asleep) return Date.now() >= lookAt ? look(true) : undefined;
    tickedAt = Date.now();
    onProgress(false);
    if (playing && Date.now() >= lookAt) look(false);
  }

  function halt() {
    playing = false;
    turn++;
    clearInterval(timer);
  }

  async function play(body) {
    halt();
    playing = true;
    const mine = turn;
    try {
      await link.call('PUT', 'me/player/play', body).catch(async (error) => {
        if (error.status !== 404) throw error;
        const { devices = [] } = (await link.call('GET', 'me/player/devices')) ?? {};
        const free = devices.filter((d) => d.id && !d.is_restricted);
        const phone = matchMedia('(pointer: coarse)').matches;
        const device = free.find((d) => d.type === (phone ? 'Smartphone' : 'Computer')) ?? free[0];
        if (!device) throw error;
        await link.call('PUT', `me/player/play?device_id=${encodeURIComponent(device.id)}`, body);
      });
      if (mine !== turn) return;
      tickedAt = Date.now();
      lookAt = Date.now() + 1200; // Spotify needs a moment before it reports the new track
      timer = setInterval(tick, 1000);
    } catch (error) {
      if (mine === turn) stopped(explain(error));
    }
  }

  function pause() {
    if (!playing) return;
    halt();
    link.call('PUT', 'me/player/pause').catch(() => {}); // refused when it is already paused
  }

  return {
    start: () => play(playlist() ? { context_uri: playlist() } : undefined),
    resume: () => play(),
    pause,
    stop: pause,
    next() {
      if (!playing) return;
      link.call('POST', 'me/player/next').then(() => { lookAt = Date.now() + 700; }, () => {});
    },
    /** Spotify does not allow fading its music, so it simply pauses. */
    windDown(done) {
      pause();
      done();
    },
    revive() { if (playing) tick(); },
    // Spotify does not allow its music to drive visuals, so the scene gets a constant.
    level: () => 0.35,
    position: () => 0,
    forgetNext: () => false,
    set() {}, prime() {}, hush() {},
  };
}
