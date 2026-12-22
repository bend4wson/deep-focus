// Wires the pure modules (session, queue, trial, store) to the engine, the water and the page.
import { recipe } from './recipe.js';
import { createEngine } from './engine.js';
import { createScene } from './scene.js';
import { createGrid } from './grid.js';
import { createSessionReducer, idle, planComplete, breakDue } from './session.js';
import { emptyQueue, pickNext, putNext } from './queue.js';
import { MODES, plays } from './modes.js';
import * as trials from './trial.js';
import { addTask, setDone } from './tasks.js';
import { credit, edit, merge, summary, tidyNote } from './activity.js';
import { indexAt, phaseAt, playlist } from './group.js';
import { createFriends, newRoom, roomFrom } from './friends.js';
import { createIdentity, returnedFrom } from './identity.js';
import { codeFrom, createAccount, validUsername } from './account.js';
import { friendsConfig, spotifyClient } from './config.js';
import { createSpotifyLink, createSpotifyPlayer, playlists, spotifyReturn } from './spotify.js';
import { KEY, createStore } from './store.js';
import { validTracks } from './tracks.js';
import { $, check, formatDuration, formatSpan, render, renderActivity, renderChosen, renderFeed, renderFriendList, renderCredits, renderMembers, renderOpenings, renderPlaylists, renderTasks, renderTrial } from './ui.js';

const HOUR = 3_600_000;
const STILL_AFTER_MS = 4000;

const store = createStore();
const reduce = createSessionReducer(recipe);
let data = store.load();
let session = idle;
let tracks = [];
let queue = emptyQueue;
let beforePick = emptyQueue;
let isFirst = true;
let chosen = null; // a favourite picked by hand, to play next
let current = null;
let blind = null; // { mode, depth } while this session belongs to the blind test
let live = null; // { session, items, next } while taking part in a shared session
let connection = null; // 'connecting' | 'live' | 'offline' once in a room
let invited = null; // a room from an invite link, not joined yet
let busy = false; // waiting for the group server
let unsavedMs = 0;
let snapshotAt = 0;
let pickUp = null; // { track, from } after a reload, until the music starts again
let returning = null; // the shared session we were in before a reload, until the group answers
let startedAt = 0; // when this session began, which names its entry in the activity list
let winding = false;

const local = createEngine({
  recipe,
  getNext() {
    if (pickUp && !live) {
      const { track, from } = pickUp;
      pickUp = null;
      isFirst = false;
      return { ...track, from };
    }
    if (live) {
      const now = indexAt(live.items, friends.now());
      const item = live.items[live.next === null ? now : Math.max(now, live.next)];
      if (!item) return null;
      live.next = live.items.indexOf(item) + 1;
      return { ...item, startsAt: item.startsAt - (friends.now() - Date.now()) };
    }
    beforePick = queue;
    if (chosen) {
      const track = chosen;
      chosen = null;
      isFirst = false;
      queue = putNext(queue, track);
      return track;
    }
    const options = {
      mode: data.mode, blocked: data.blocked, favourites: data.favourites, onlyFavourites: data.onlyFavourites, isFirst,
      openingId: openingId(), focusSeconds: (session.focusMs ?? 0) / 1000,
    };
    const picked = pickNext(queue, tracks, options, Math.random, recipe);
    queue = picked.queue;
    isFirst = false;
    return picked.track;
  },
  onTrack(track) {
    current = track;
    if (!$('retry').hidden) say('');
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album, artwork: [{ src: 'icons/512.png', sizes: '512x512', type: 'image/png' }] });
    }
    draw();
  },
  onProgress: () => progress(),
  onFail() {
    if ($('retry').hidden) say('The music stopped loading. It carries on by itself once the connection is back.', true);
  },
  onInterrupted: () => pause(),
});

function progress(heard = false) {
  dispatch({ type: 'tick', at: Date.now(), heard });
  friends.beat();
  if (Date.now() - snapshotAt > 3000) snapshot();
  if (live) return follow();
  if (winding || !(planComplete(session) || breakDue(session))) return;
  winding = true;
  engine.windDown(() => {
    winding = false;
    dispatch({ type: planComplete(session) ? 'end' : 'break', at: Date.now() });
  });
}

const keep = {
  get: (key) => { try { return localStorage.getItem(`deep-focus:${key}`); } catch { return null; } },
  set: (key, value) => {
    try {
      if (value === null) localStorage.removeItem(`deep-focus:${key}`);
      else localStorage.setItem(`deep-focus:${key}`, value);
    } catch { /* a new identity next time */ }
  },
};
const identity = createIdentity({
  config: friendsConfig, storage: keep,
  onLost: () => { say('You were signed out. Sign in again to keep your devices in step.'); drawAccount(); },
});
const spotify = createSpotifyLink({
  client: spotifyClient, storage: keep,
  onLost: () => { say('Spotify has disconnected. Connect it again in settings.'); drawSpotify(); },
});
const remote = createSpotifyPlayer({
  link: spotify,
  playlist: () => data.playlist?.uri ?? null,
  onTrack(track) { current = track; draw(); },
  onProgress: progress,
  onInterrupted(text) { pause(); if (text) say(text); },
});
let engine = local; // whichever of the two plays this session
const viaSpotify = () => !grouped() && data.source === 'spotify' && spotify.connected();
let lists = [];

async function loadPlaylists() {
  if (!spotify.connected()) return;
  try {
    lists = await playlists(spotify);
    drawSpotify();
  } catch { /* the chosen one still works */ }
}

function drawSpotify() {
  const on = spotify.connected();
  $('spotify-section').hidden = !spotifyClient;
  $('spotify-connect').hidden = on;
  $('spotify-disconnect').hidden = !on;
  $('spotify-hint').textContent = on
    ? 'Connected. Choose Spotify on the first page before you start. Your music plays in your Spotify app, without our pulses, noise or fades.'
    : 'Play your own playlists in solo sessions, through your Spotify app. You need Spotify Premium, and your account has to be added to this app first.';
  renderPlaylists(lists, data.playlist);
  check('source', data.source);
  draw();
}

const account = createAccount(identity);
const home = location.origin + location.pathname;
let people = []; // friends and what they share
let asking = null; // { code, uid, name } from a friend link, waiting for a yes
let syncing = null;

const friends = createFriends({
  config: friendsConfig, identity,
  onStatus(status) {
    if (status === connection) return;
    connection = status;
    drawFriends();
  },
  onChange() {
    const shared = friends.session();
    if (returning) returnTo(shared);
    if (live && !(shared && shared.start === live.session.start && shared.seed === live.session.seed)) leaveSession();
    drawFriends();
    draw();
  },
});

const mood = {
  level: () => engine.level(),
  depth: () => Math.min(1, (session.focusMs ?? 0) / (recipe.settleMinutes * 60_000)),
  pace: () => MODES[data.mode].pace,
};
const scene = createScene($('water'), mood);
let land = null;

const DISSOLVE_MS = 500; // a little longer than the fade in styles.css
let dissolving = 0;

/** The landscape is built again on each start, because its arrival belongs to the first minute of a session. */
function drawWorld(dissolve = false) {
  clearTimeout(dissolving);
  const box = $('land');
  if (data.world && !(land && dissolve)) {
    land?.destroy();
    box.hidden = false;
    land = createGrid(box, mood);
    if (!land) {
      data = { ...data, world: false };
      say('This device cannot draw the moving landscape.');
    }
  }
  const on = data.world;
  const settle = () => {
    scene.show(!on);
    scene.meet(on);
    if (on) return;
    land?.destroy();
    land = null;
    box.hidden = true;
  };
  if (!on) scene.show(true);
  scene.meet(Boolean(land)); // on the way back the sun waits until the landscape has gone
  void box.offsetWidth; // a layout with the old opacity, so the fade has something to start from
  box.classList.toggle('shown', on);
  if (dissolve && land) dissolving = setTimeout(settle, DISSOLVE_MS);
  else settle();
  $('world').setAttribute('aria-pressed', String(on));
}

/** The set the current mode opens from. Reading has no fixed opening. */
const openers = () => tracks.filter((t) => t.set === MODES[data.mode].opening);
const openingId = () => (openers().find((t) => t.id === data.openings[data.mode]) ?? openers()[0])?.id;

function dispatch(event) {
  const before = session.status;
  const focused = session.focusMs ?? 0;
  session = reduce(session, event);
  if (event.type !== 'start') unsavedMs += Math.max(0, (session.focusMs ?? focused) - focused);
  if (unsavedMs >= 20_000 || (unsavedMs && before !== session.status)) keepProgress();
  if (before !== session.status) {
    winding = false;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = session.status === 'playing' ? 'playing' : session.status === 'idle' ? 'none' : 'paused';
    }
    if (session.status === 'finished') engine.stop();
    wake();
    const had = document.activeElement;
    draw();
    keepFocus(had);
    publish();
    snapshot();
    return;
  }
  draw();
}

/** A keyboard user's button can vanish with the view; hand focus to its successor. */
function keepFocus(was) {
  if (!was?.closest?.('[hidden]')) return;
  const successor = { idle: 'start', 'on-break': 'resume-break', finished: 'again' }[session.status] ?? 'toggle';
  ($(successor).hidden ? $('rating').querySelector('input') : $(successor)).focus();
}

// One tab at a time owns the saved session; otherwise two tabs would play it and both count the time.
let release = null;
let claiming = null;
function claim() {
  if (release) return Promise.resolve(true);
  return (claiming ??= new Promise((answer) => {
    const got = (free) => { release = free; answer(true); };
    if (!navigator.locks) return got(() => {});
    navigator.locks.request('deep-focus:session', { ifAvailable: true }, (lock) => (lock ? new Promise(got) : answer(false))).catch(() => got(() => {}));
  }).finally(() => { claiming = null; }));
}

/** Enough to carry on after a reload. */
function snapshot(closed = false) {
  snapshotAt = Date.now();
  if (!release) return;
  if (session.status === 'idle' || session.status === 'finished') {
    store.saveSession(null);
    release();
    release = null;
    return;
  }
  const shared = live?.session ?? returning;
  store.saveSession({
    session, queue, blind, startedAt, closed, spotify: engine === remote, savedAt: Date.now(),
    trackId: current?.id ?? pickUp?.id, position: pickUp?.from ?? engine.position(),
    shared: shared && { start: shared.start, seed: shared.seed },
  });
}

/** Browsers allow no sound before a tap, so a restored session waits, paused. */
function restore() {
  const saved = store.loadSession(Date.now());
  if (!saved) return;
  ({ session, queue, blind, startedAt } = saved);
  returning = saved.shared;
  isFirst = false;
  engine = saved.spotify && spotify.connected() ? remote : local;
  if (engine === local) pickUp = { id: saved.trackId, track: null, from: saved.position };
}

function restoreTrack() {
  if (!pickUp) return;
  const track = tracks.find((t) => t.id === pickUp.id);
  if (track) pickUp.track = current = track;
  else pickUp = null;
}

function returnTo(shared) {
  const same = shared && shared.start === returning.start && shared.seed === returning.seed;
  if (same && !tracks.length) return;
  returning = null;
  pickUp = null;
  // No sound is possible before a tap, so a break cannot end by itself here.
  if (session.status === 'on-break') session = { ...session, status: 'paused' };
  if (!same) return dispatch({ type: 'end', at: Date.now() });
  live = { session: shared, items: playlist(shared, tracks, recipe), next: null };
  current = null;
  publish();
  draw();
}

function keepProgress() {
  record({ focusMs: unsavedMs });
  unsavedMs = 0;
  save();
  publish();
}

function record(what) {
  const friendsHere = live ? friends.members().filter((m) => m.uid !== friends.uid() && m.state === 'focusing').length : 0;
  data = { ...data, activity: credit(data.activity, { at: startedAt, mode: data.mode, friends: friendsHere, public: identity.signedIn() && data.shareNew, ...what }, Date.now()) };
  drawActivity();
  syncSoon();
}

const running = () => !['idle', 'finished'].includes(session.status);

function drawActivity() {
  if ($('activity').contains(document.activeElement) && document.activeElement.matches('input')) return; // a note being written
  renderActivity(summary(data.activity, Date.now()), Date.now(), {
    signedIn: identity.signedIn(),
    onNote: (at, text) => change(at, { note: tidyNote(text) }),
    onShare: (at, shared) => change(at, { public: shared }),
  });
}

function change(at, changes) {
  data = { ...data, activity: edit(data.activity, at, changes, Date.now()) };
  save();
  drawActivity();
  drawNote();
  syncSoon();
}

/** The question on the finished page. */
function drawNote() {
  const entry = data.activity.find((e) => e.at === startedAt && e.focusMs >= 60_000);
  $('note-form').hidden = session.status !== 'finished' || !entry || Boolean(entry.note) || !$('rating').hidden;
}

function syncSoon(delay = 1500) {
  if (!identity.signedIn()) return;
  clearTimeout(syncSoon.timer);
  syncSoon.timer = setTimeout(sync, delay);
}

/** True when the server has everything but the session still running. */
async function sync() {
  if (!identity.signedIn()) return false;
  clearTimeout(syncSoon.timer);
  if (syncing) await syncing.catch(() => {});
  try {
    syncing = account.sync(data.activity, running() ? startedAt : null);
    const merged = await syncing;
    data = { ...data, activity: merge(data.activity, merged) }; // something may have changed meanwhile
    save();
    drawActivity();
    draw();
    return true;
  } catch {
    return false; // the next change, or coming back to the page, tries again
  } finally {
    syncing = null;
  }
}

async function loadPeople() {
  if (!identity.signedIn() || document.hidden || (running() && !$('account').open)) return;
  try {
    const username = await account.username();
    if (username !== data.username) {
      naming = false;
      useName(username);
    }
    people = await account.friends();
    drawAccount();
  } catch { /* the old feed stays */ }
}

/** Friends in a group see the username too, once there is one. */
function useName(username) {
  update({ username, ...(username ? { name: username } : {}) });
  $('name').value = data.name;
  publish();
}

let naming = false; // the username is being edited

function drawName() {
  const form = naming || !data.username;
  $('name-view').hidden = form;
  $('name-form').hidden = !form;
  $('username').textContent = data.username ?? '';
  $('cancel-name').hidden = !data.username;
  $('name-row').hidden = Boolean(data.username);
}

function editName() {
  naming = true;
  $('new-name').value = data.username ?? data.name.trim().replace(/\s+/g, '-').replace(/[^\w-]/g, '');
  $('name-hint').textContent = '';
  drawName();
  $('new-name').focus();
}

async function saveName() {
  const name = $('new-name').value.trim();
  const tell = (text) => { $('name-hint').textContent = text; };
  if (!validUsername(name)) return tell('Use 3 to 20 letters, numbers, hyphens or underscores, without spaces.');
  if (name !== data.username) {
    $('save-name').disabled = true;
    try {
      if (!(await account.rename(name, data.invite))) return tell(`${name} is taken. Try another.`);
      useName(name);
    } catch { return tell('Could not save it. Check your connection and try again.'); } finally { $('save-name').disabled = false; }
  }
  naming = false;
  tell(`Saved. Friends see you as ${name}.`);
  drawName();
  $('edit-name').focus();
}

function openAccount() {
  drawActivity();
  drawAccount();
  for (const id of ['name-hint', 'friend-hint', 'account-hint']) $(id).textContent = '';
  $('account').showModal();
  $('account').scrollTop = 0;
  if (identity.signedIn() && !data.username) editName();
  loadPeople();
  wake();
}

function drawAccount() {
  const signedIn = identity.signedIn();
  $('signed-out').hidden = signedIn;
  for (const id of ['profile', 'friends-section', 'account-section']) $(id).hidden = !signedIn;
  drawName();
  $('share-new').checked = data.shareNew;
  renderFriendList(people, async (person) => {
    if (!confirm(`Remove ${person.name}? You will no longer see each other's sessions.`)) return;
    try {
      await account.unfriend(person.uid);
      people = people.filter((p) => p.uid !== person.uid);
      update({ invite: null });
    } catch { say('Could not remove them. Check your connection.'); }
    drawAccount();
  });
  renderFeed(people, Date.now());
  $('asking').hidden = !asking;
  if (asking) {
    $('asking-text').textContent = `${asking.name} wants to share activity with you. You will see each other's public sessions.`;
    $('accept').textContent = signedIn ? 'Accept' : 'Sign in with Google to accept';
  }
  draw();
}

async function signIn() {
  try {
    snapshot(true);
    location.assign(await identity.googleAddress(home));
  } catch { say('Could not reach Google. Check your connection.'); }
}

/** Back from Google. */
async function finishSignIn(answer) {
  try {
    await identity.finish(answer, home, async () => {
      if (data.room) await identity.call('DELETE', `rooms/${data.room}/members/${identity.uid()}`);
    });
    say('You are signed in.');
  } catch { say(answer.token ? 'Signing in did not work. Please try again.' : 'You did not sign in.'); }
}

function signedOut() {
  people = [];
  connection = null;
  naming = false;
  update({ username: null, activity: [], invite: null, room: null, company: 'solo' });
  drawActivity();
  drawAccount();
  drawFriends();
  draw();
}

async function readFriendLink() {
  const code = codeFrom(location.hash);
  if (code) {
    keep.set('asking', code);
    forgetInvite();
  }
  const waiting = code ?? keep.get('asking');
  if (!waiting) return;
  try {
    const from = await account.whoInvites(waiting);
    if (!from) {
      keep.set('asking', null);
      return say('That friend link has expired. Ask for a new one.');
    }
    if (from.uid === identity.uid()) {
      keep.set('asking', null);
      return say('That is your own friend link. Send it to someone else.');
    }
    asking = { code: waiting, ...from };
    drawAccount();
  } catch { say('Could not open the friend link. Check your connection and reload.'); }
}

function drawTasks() {
  const active = document.activeElement?.dataset?.task;
  renderTasks(data.tasks, {
    onTick(id, done) {
      if (session.status !== 'idle') record({ tasks: done ? 1 : -1 });
      changeTasks(setDone(data.tasks, id, done));
    },
    onRemove: (id) => { changeTasks(data.tasks.filter((t) => t.id !== id)); $('new-task').focus(); },
  });
  if (active) document.querySelector(`[data-task="${CSS.escape(active)}"]`)?.focus();
}

function changeTasks(tasks) {
  data = { ...data, tasks };
  save();
  drawTasks();
  publish();
}

const STATE = { idle: 'here', finished: 'here', playing: 'focusing', paused: 'paused', 'on-break': 'break' };
const profile = () => ({
  name: data.name, state: STATE[session.status],
  tasks: data.tasks.map(({ text, done }) => ({ text, done })),
});
const publish = () => { if (inRoom()) friends.publish(profile()); };

const grouped = () => data.company === 'group';
const inRoom = () => connection !== null && data.room !== null;
const inviteLink = () => `${location.origin}${location.pathname}#g=${data.room}`;

function drawFriends() {
  $('friends').hidden = !inRoom() || !grouped();
  const others = friends.members().filter((m) => m.uid !== friends.uid());
  renderMembers(others);
  $('friends-state').textContent =
    connection === 'offline' ? 'Reconnecting to your group.'
    : connection === 'connecting' ? 'Connecting to your group.'
    : others.length ? '' : 'Nobody else is here yet. Send them the link.';
}

/** On the way back into the group from last time; nothing can start until we are in. */
const rejoining = () => grouped() && !invited && connection === 'connecting' && !friends.joined();

/** Everything the idle page needs to know about the group. */
function groupView() {
  if (!grouped()) return { start: 'Start', mayPlan: true };
  if (!inRoom() || invited) {
    return { start: busy ? 'One moment' : invited || data.room ? 'Join the group' : 'Start a group', joining: true, mayPlan: false };
  }
  if (rejoining()) return { start: 'One moment', waiting: true, mayPlan: false };
  const shared = friends.session();
  if (!shared) return { start: 'Start for everyone', mayPlan: true, planning: true };
  const by = friends.members().find((m) => m.uid === shared.by);
  const mine = shared.by === friends.uid();
  const who = mine ? 'You' : by?.name ?? 'A friend';
  const clock = (at) => new Date(at - (friends.now() - Date.now())).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const label = { focus: 'Focus', energy: 'Energy', reading: 'Reading and writing' }[shared.mode];
  return {
    start: 'Join the session', mayPlan: false, mayCancel: mine || !by, shared, // nobody else can end it once the starter has left
    message: `${who} set up ${label}, ${clock(shared.start)} to ${clock(shared.end)}.`,
  };
}

function view() {
  const s = session;
  const v = { spotify: engine === remote, maySpotify: s.status === 'idle' && !grouped() && spotify.connected(), viaSpotify: viaSpotify(), shared: Boolean(live || returning), music: data.music, status: s.status, message: '', track: current, favourite: data.favourites.includes(current?.id), progress: null, askRating: false, breakOver: false };
  let time;
  if (s.status === 'idle' && live) {
    const t = formatDuration(live.session.start - friends.now(), Math.ceil);
    time = { text: t.text, unit: `${t.unit} until it starts` };
    v.title = `Starts in ${t.text}`;
    v.message = 'You are in. The music starts by itself.';
  } else if (s.status === 'idle') {
    const { shared, ...group } = groupView();
    Object.assign(v, group);
    v.waiting = busy || group.waiting || (!tracks.length && !group.joining); // the music list is still on its way
    if (group.planning && !data.hours) data = { ...data, hours: 4 };
    if (shared) {
      const t = formatDuration(shared.end - friends.now(), Math.ceil);
      time = { text: t.text, unit: `${t.unit} left` };
    } else time = { text: `${data.hours}:00`, unit: data.hours === 1 ? 'hour' : 'hours' };
    if (!shared && !data.hours) time = { text: '0:00', unit: 'open ended' };
    v.title = 'FlowMaster';
  } else if (s.status === 'on-break') {
    const left = s.endsAt - Date.now();
    v.breakOver = left <= 0;
    const t = formatDuration(left, Math.ceil);
    time = { text: t.text, unit: 'of break left' };
    v.message = live ? 'Everyone is on a break. The music comes back by itself.' : v.breakOver ? 'Break over. Come back when you are ready.' : 'Time for a break. Stand up and look at something far away.';
    v.title = v.breakOver ? 'Ready when you are' : `Break, ${t.text}`;
  } else if (s.status === 'finished') {
    const t = formatDuration(s.focusMs);
    time = { text: t.text, unit: `${t.unit} focused` };
    v.askRating = Boolean(blind) && trials.canRate(s.focusMs, recipe) && data.trial.pending !== null;
    v.message = `Session done. ${formatSpan(summary(data.activity, Date.now()).today)} focused today.`;
    if (blind && !trials.canRate(s.focusMs, recipe)) v.message = `Session done. Under ${recipe.trialMinMinutes} focused minutes, so it is not rated.`;
    v.title = 'Session done';
  } else {
    const left = live ? live.session.end - friends.now() : s.plannedMs === null ? null : s.plannedMs - s.focusMs;
    const t = left === null ? formatDuration(s.focusMs) : formatDuration(left, Math.ceil);
    const what = left === null ? 'focused' : 'left';
    time = { text: t.text, unit: `${t.unit} ${what}` };
    v.progress = left === null ? null : live ? 1 - left / (live.session.end - live.session.start) : Math.min(1, s.focusMs / s.plannedMs);
    if (s.status === 'paused') v.message = returning ? 'Finding your friends’ session again.' : pickUp ? 'Picked up where you left off. Press Resume.' : 'Paused';
    v.title = s.status === 'paused' ? `Paused, ${t.text} ${what}` : `${t.text} ${what} · FlowMaster`;
  }
  return { ...v, figure: time.text, unit: time.unit };
}

function draw() {
  render(view());
  drawNote();
  scene.refresh();
  land?.refresh();
}

function say(text, retry = false) {
  $('note').textContent = text;
  $('retry').hidden = !retry;
  clearTimeout(say.timer);
  if (text && !retry) say.timer = setTimeout(() => say(''), 12_000);
}

function save() {
  if (!store.save(data)) say('This browser is not saving settings.');
}

function update(changes) {
  data = { ...data, ...changes };
  save();
  syncSettings();
}

function pulseTarget() {
  if (blind) return data.trial.pending === 'off' ? null : Number(data.trial.pending);
  const choice = data.pulses[data.mode];
  // 'blind' chosen mid-session waits for the next one; until then use the mode's default.
  const on = choice === 'on' || (choice === 'blind' && MODES[data.mode].pulses === 'on');
  return on ? recipe.pulseTargetHz : null;
}

function applySound() {
  engine.set({
    volume: data.music ? data.volume : 0,
    quieterDb: MODES[data.mode].quieterDb,
    noise: data.noise,
    noiseBelowDb: data.noiseBelowDb,
    depth: blind ? blind.depth : data.depth,
    pulseTarget: pulseTarget(),
  });
}

function syncSettings() {
  const running = session.status !== 'idle' && session.status !== 'finished';
  check('company', data.company);
  check('mode', data.mode);
  check('hours', data.hours);
  check('pulses', data.pulses[data.mode]);
  $('pulses-legend').textContent = { focus: 'Pulses in Focus', energy: 'Pulses in Energy', reading: 'Pulses while reading and writing' }[data.mode];
  const revealed = trials.isRevealed(data.trial, recipe);
  document.querySelector('input[name="pulses"][value="blind"]').disabled = revealed;
  $('pulses-hint').textContent =
    running && blind ? 'This session is part of the blind test. Changing pulses now means it is not rated.'
    : revealed ? 'The blind test is over. Start a new one below to use it again.'
    : 'A soft, fast flutter in the middle of the sound.';
  $('depth').value = data.depth;
  $('depth').disabled = Boolean(running && blind);
  $('noise').checked = data.noise;
  $('noise-level').value = -data.noiseBelowDb;
  $('noise-level').disabled = !data.noise;
  $('volume').value = data.volume;
  $('breaks').value = data.breakMinutes;
  $('opening-choice').hidden = !openers().length;
  renderOpenings(openers());
  $('opening').value = openingId() ?? '';
  for (const [list, action] of [['favourites', 'Remove'], ['blocked', 'Play again']]) {
    renderChosen(list, tracks.filter((t) => data[list].includes(t.id)), action, (id) => {
      const left = data[list].filter((other) => other !== id);
      update({ [list]: left, ...(list === 'favourites' && !left.length ? { onlyFavourites: false } : {}) });
      draw();
      $('close-settings').focus();
    }, list === 'favourites' && ((track) => {
      const problem = playNow(track);
      if (problem) $('favourites-hint').textContent = problem;
      else $('settings').close();
    }));
  }
  $('blocked-section').hidden = !data.blocked.length;
  $('only-favourites').checked = data.onlyFavourites;
  $('only-favourites').disabled = !data.favourites.length;
  $('favourites-hint').textContent =
    !data.favourites.length ? 'Tap the heart beside a track while it plays and it is kept here.'
    : data.onlyFavourites ? 'Only these play, in every mode. Sessions with friends keep their shared music.'
    : 'These come up sooner in a session.';
  renderTrial(trials.progress(data.trial, recipe), trials.results(data.trial, recipe));
  $('end-trial').hidden = revealed || !data.trial.results.length;
  $('export').hidden = !revealed;
  $('new-trial').hidden = !revealed;
  if (revealed) $('confirm-end').hidden = true;
}

async function start() {
  // A rating still on screen would be lost.
  if ((!tracks.length && !groupView().joining) || !$('rating').hidden || busy || live || (session.status !== 'idle' && session.status !== 'finished')) return;
  if (rejoining()) return;
  engine = viaSpotify() ? remote : local;
  if (!grouped()) return begin(data.hours ? data.hours * HOUR : null, data.breakMinutes * 60_000);
  if (session.status === 'finished') dispatch({ type: 'reset' });
  if (inRoom() && !invited && friends.session()) return joinSession(friends.session());
  engine.prime(); // while this still counts as a tap; the answer below takes a moment
  busy = true;
  draw();
  const joining = !inRoom() || invited;
  try {
    if (joining) await joinRoom();
    else {
      const from = Math.round(friends.now() + Number($('delay').value) * 60_000);
      await friends.startSession({
        start: from, end: from + (data.hours || 4) * HOUR, breakMinutes: data.breakMinutes, mode: data.mode,
        seed: crypto.getRandomValues(new Uint32Array(1))[0],
      });
      const shared = friends.session();
      if (shared?.by === friends.uid()) joinSession(shared);
    }
  } catch (error) {
    if (error.status === 401 && !joining) say('Could not start. Someone else may have started a session at the same moment.');
    else say(error.status === 401 ? 'That group is no longer available. Ask for a new link or start your own.' : 'Could not reach your group. Check your connection and try again.');
    if (error.status === 401 && joining) { invited = null; forgetInvite(); if (!inRoom()) update({ room: null }); }
  }
  busy = false;
  draw();
}

async function joinRoom() {
  const name = $('name').value.trim().slice(0, 24);
  if (!name) {
    say('Add your name first, so your friends know who you are.');
    $('name').focus();
    return;
  }
  const typed = $('invite').value.trim();
  const pasted = typed && roomFrom(typed);
  if (typed && !pasted) return say('That does not look like an invite link.');
  const room = pasted || invited || data.room || newRoom();
  update({ name });
  if (!(await friends.join(room, profile()))) return;
  update({ room });
  invited = null;
  forgetInvite();
  $('invite').value = '';
  say('');
  drawFriends();
}

/** Nobody in the group sees us from here on, also when a join is still under way. */
async function goSilent(room) {
  connection = null;
  try {
    await friends.leave();
    return true;
  } catch {
    update({ unleft: room });
    return false;
  }
}

async function finishLeaving() {
  const room = data.unleft;
  if (!room) return;
  if (!(grouped() && data.room === room)) await friends.remove(room).catch((error) => { if (error.status !== 401) throw error; });
  update({ unleft: null });
}

function joinSession(shared) {
  live = { session: shared, items: playlist(shared, tracks, recipe), next: null };
  if (data.mode !== shared.mode) update({ mode: shared.mode });
  engine.prime();
  follow();
  draw();
}

/** Keeps this player in step with the shared session. */
function follow() {
  if (!live) return;
  const { phase, until } = phaseAt(live.session, friends.now(), recipe);
  const { status } = session;
  if (phase === 'over') return leaveSession();
  if (phase === 'waiting') return draw();
  if (status === 'idle') begin(null, 0);
  if (phase === 'break' && session.status === 'playing') {
    engine.hush(true, 8);
    dispatch({ type: 'break', at: Date.now(), endsAt: until - (friends.now() - Date.now()) });
  } else if (phase === 'focus' && status === 'on-break') {
    dispatch({ type: 'end-break', at: Date.now() });
    engine.hush(false, recipe.breakResumeFadeSeconds);
  }
}

function leaveSession() {
  if (!live) return;
  live = null;
  engine.hush(false, 0.1);
  if (session.status === 'idle') draw();
  else dispatch({ type: 'end', at: Date.now() });
}

function begin(plannedMs, breakEveryMs) {
  blind = null;
  if (engine === local && data.pulses[data.mode] === 'blind' && !trials.isRevealed(data.trial, recipe)) {
    data = { ...data, trial: trials.assign(data.trial, Math.random, recipe) };
    blind = { mode: data.mode, depth: data.depth };
    save();
  }
  isFirst = true;
  current = null;
  pickUp = null;
  startedAt = Date.now();
  claim().then(() => snapshot());
  say('');
  dispatch({
    type: 'start', at: Date.now(), plannedMs, breakEveryMs,
  });
  if (land) drawWorld();
  applySound();
  engine.start();
  syncSettings();
}

function pause() {
  dispatch({ type: 'pause', at: Date.now() });
  engine.pause();
}

function resume() {
  if (returning || (pickUp && !pickUp.track && !tracks.length)) return;
  say('');
  dispatch({ type: 'resume', at: Date.now() });
  if (engine === remote) return engine.resume();
  applySound(); // the engine may be new after a reload
  if (!live) return pickUp || !current ? engine.start() : engine.resume();
  live.next = null; // come back in where the others are
  engine.start();
  follow();
}

function toggle() {
  if (returning) { say(''); return connect(); }
  if (session.status === 'playing') pause();
  else if (session.status === 'paused') resume();
  else if (session.status === 'on-break') { if (!live) endBreak('end-break'); }
  else start();
}

function endBreak(type) {
  dispatch({ type, at: Date.now() });
  if (engine === remote) return engine.resume();
  if (pickUp || !current) { // reloaded during the break
    pickUp = null;
    applySound();
    return engine.start();
  }
  engine.next(); // swapped while still silent, so the slow fade below is the only fade
  engine.resume(recipe.breakResumeFadeSeconds);
}

function next() {
  if (live || (session.status !== 'playing' && session.status !== 'paused')) return;
  if (winding) return say('This track is already fading out.');
  if (pickUp) {
    pickUp = null;
    current = null;
    return resume();
  }
  engine.next();
}

/** The track no longer suits the settings. After a reload nothing has loaded yet, so forgetting the place is enough. */
function replaceTrack() {
  if (!pickUp) return next();
  pickUp = null;
  current = null;
  draw();
}

/** Blends into this track now; afterwards the queue goes on as usual. Returns why it cannot, or nothing. */
function playNow(track) {
  const { status } = session;
  if (live || returning || (grouped() && !running())) return 'With friends everyone hears the same music. Choose Solo to play a favourite.';
  if (running() && engine === remote) return 'This session plays from Spotify. End it first.';
  if (winding) return 'The music is already fading out. Try again in a moment.';
  if (busy || !$('rating').hidden) return 'Finish what is on the page first.';
  if (current?.id === track.id && status === 'playing') return `${track.title} is already playing.`;
  if (current?.id === track.id && status === 'paused') { resume(); return ''; }
  dropPreload();
  chosen = track;
  if (!running()) {
    engine = local;
    begin(data.hours ? data.hours * HOUR : null, data.breakMinutes * 60_000);
  } else if (status === 'on-break') endBreak('end-break');
  else if (pickUp) {
    pickUp = null;
    current = null;
    resume();
  } else {
    engine.next(recipe.crossfadeSeconds);
    if (status === 'paused') resume();
  }
  return '';
}

function toggleFavourite() {
  if (!current || engine === remote || (session.status !== 'playing' && session.status !== 'paused')) return;
  const { id, title } = current;
  const had = data.favourites.includes(id);
  const favourites = had ? data.favourites.filter((other) => other !== id) : [...data.favourites, id];
  update({ favourites, onlyFavourites: data.onlyFavourites && favourites.length > 0 });
  say(had ? `${title} is no longer a favourite.` : `${title} is a favourite. It will come up sooner.`);
  draw();
}

function toggleMusic() {
  if (!running() || engine === remote) return; // Spotify can only be paused
  update({ music: !data.music });
  applySound();
  draw();
}

function dropPreload() {
  if (!live && engine.forgetNext()) queue = beforePick;
}

function wake() {
  document.body.classList.remove('still');
  clearTimeout(wake.timer);
  wake.timer = setTimeout(() => {
    const busy = document.querySelector('dialog[open]') || document.activeElement?.matches('button, input, select, summary, a');
    if (session.status === 'playing' && !busy) document.body.classList.add('still');
  }, STILL_AFTER_MS);
}

function welcome(on) {
  document.body.classList.toggle('welcoming', on);
  scene.refresh();
  scrollTo(0, 0);
}

function bind() {
  const enter = () => { welcome(false); save(); }; // saving is what makes the next visit a return
  $('about').addEventListener('click', () => welcome(!document.body.classList.contains('welcoming')));
  $('enter').addEventListener('click', enter);
  $('returning').addEventListener('click', () => { enter(); openAccount(); });
  $('start').addEventListener('click', start);
  $('toggle').addEventListener('click', toggle);
  $('next').addEventListener('click', next);
  $('favourite').addEventListener('click', toggleFavourite);
  $('end').addEventListener('click', () => {
    returning = null;
    if (live) leaveSession();
    else dispatch({ type: 'end', at: Date.now() });
  });
  $('music').addEventListener('click', toggleMusic);
  $('world').addEventListener('click', () => { update({ world: !data.world }); drawWorld(true); });
  $('company').addEventListener('change', (event) => {
    update({ company: event.target.value });
    if (!grouped()) goSilent(data.room); // solo means nobody sees you; the group is kept for next time
    connect();
    drawFriends();
    draw();
  });
  $('name').addEventListener('keydown', (event) => { if (event.key === 'Enter') start(); });
  $('invite').addEventListener('keydown', (event) => { if (event.key === 'Enter') start(); });
  $('add-task').addEventListener('submit', (event) => {
    event.preventDefault();
    const tasks = addTask(data.tasks, $('new-task').value, crypto.randomUUID());
    if (tasks === data.tasks) return $('new-task').value.trim() ? say('Twenty tasks is the most. Clear the finished ones first.') : undefined;
    $('new-task').value = '';
    changeTasks(tasks);
  });
  $('clear-done').addEventListener('click', () => { changeTasks(data.tasks.filter((t) => !t.done)); $('new-task').focus(); });
  $('copy-invite').addEventListener('click', async () => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Focus with me', url: inviteLink() });
      else {
        await navigator.clipboard.writeText(inviteLink());
        say('Link copied. Anyone who has it can join.');
      }
    } catch (error) {
      if (error.name !== 'AbortError') say(inviteLink());
    }
  });
  $('leave').addEventListener('click', async () => {
    if (!confirm('Leave this group? Your name and tasks are removed from it.')) return;
    leaveSession();
    const { room } = data;
    update({ room: null });
    if (!(await goSilent(room))) say('You left, but your entry is still there because the connection failed. It is removed the next time this page is open and online.');
    drawFriends();
    draw();
  });
  $('note-form').addEventListener('submit', (event) => {
    event.preventDefault();
    if (!tidyNote($('note-text').value)) return;
    change(startedAt, { note: tidyNote($('note-text').value) });
    $('note-text').value = '';
    $('again').focus();
  });
  $('sign-in').addEventListener('click', signIn);
  $('spotify-connect').addEventListener('click', async () => {
    snapshot(true);
    location.assign(await spotify.address(home));
  });
  $('spotify-disconnect').addEventListener('click', () => {
    if (engine === remote && running()) { $('spotify-hint').textContent = 'End your session first.'; return; }
    spotify.disconnect();
    lists = [];
    update({ source: 'own', playlist: null });
    drawSpotify();
  });
  $('source').addEventListener('change', (event) => { update({ source: event.target.value }); draw(); });
  $('playlist').addEventListener('change', (event) => {
    update({ playlist: lists.find((l) => l.uri === event.target.value) ?? null });
  });
  $('accept').addEventListener('click', async () => {
    if (!identity.signedIn()) return signIn();
    if (!data.username) {
      openAccount();
      $('name-hint').textContent = 'Choose a username first, so your friend knows it is you. Then press Accept again.';
      return;
    }
    try {
      await account.accept(asking.code, asking.uid);
      keep.set('asking', null);
      asking = null;
      say('Done. You can now see each other’s public sessions.');
      await sync();
      await loadPeople();
    } catch { say('That did not work. The link may have expired.'); }
    drawAccount();
  });
  $('decline').addEventListener('click', () => { keep.set('asking', null); asking = null; drawAccount(); });
  $('open-account').addEventListener('click', openAccount);
  $('see-activity').addEventListener('click', openAccount);
  $('edit-name').addEventListener('click', editName);
  $('cancel-name').addEventListener('click', () => { naming = false; $('name-hint').textContent = ''; drawName(); $('edit-name').focus(); });
  $('name-form').addEventListener('submit', (event) => { event.preventDefault(); saveName(); });
  $('share-new').addEventListener('change', (event) => update({ shareNew: event.target.checked }));
  $('friend-link').addEventListener('click', async () => {
    if (!data.username) {
      editName();
      $('name-hint').textContent = 'Choose a username first, so your friends know it is you.';
      return;
    }
    $('friend-hint').textContent = '';
    try {
      if (!data.invite || data.invite.until < Date.now() + 86_400_000) update({ invite: await account.invite(data.username, data.invite) });
      const url = `${home}#f=${data.invite.code}`;
      await navigator.clipboard.writeText(url).then(
        () => { $('friend-hint').textContent = 'Link copied. It works for a week, for anyone who has it.'; },
        () => { $('friend-hint').textContent = url; },
      );
    } catch { $('friend-hint').textContent = 'Could not make a link. Check your connection.'; }
  });
  $('sign-out').addEventListener('click', async () => {
    if (running()) { $('account-hint').textContent = 'End your session first.'; return; }
    if (!(await sync())) { $('account-hint').textContent = 'Your latest changes are not saved yet. Check your connection and try again.'; return; }
    await friends.leave().catch(() => {});
    identity.forget();
    signedOut();
  });
  $('delete-account').addEventListener('click', async () => {
    if (running()) { $('account-hint').textContent = 'End your session first.'; return; }
    if (!confirm('Delete your account? This erases your activity, notes and friends, here and on the server. It cannot be undone.')) return;
    try {
      await friends.leave().catch(() => {});
      await account.erase(data.invite);
      const gone = await identity.remove().then(() => true, () => false);
      identity.forget();
      signedOut();
      $('account').close();
      say(gone ? 'Your account is deleted.' : 'Your history is erased. To delete the empty sign-in too, sign in and delete once more.');
    } catch { $('account-hint').textContent = 'Could not delete everything. Check your connection and try again.'; }
  });
  $('cancel-session').addEventListener('click', () => friends.cancelSession().catch(() => say('Could not end it. Check your connection.')));
  $('resume-break').addEventListener('click', () => endBreak('end-break'));
  $('skip-break').addEventListener('click', () => endBreak('skip-break'));
  $('again').addEventListener('click', () => {
    blind = null;
    current = null;
    say('');
    dispatch({ type: 'reset' });
  });
  $('retry').addEventListener('click', () => {
    if (!tracks.length) return location.reload();
    say('');
    if (session.status !== 'playing' && session.status !== 'paused') return;
    dispatch({ type: 'resume', at: Date.now() });
    engine.start();
  });
  $('block').addEventListener('click', () => {
    if (!current) return;
    const { id, title } = current;
    const favourites = data.favourites.filter((other) => other !== id);
    update({ blocked: [...new Set([...data.blocked, id])], favourites, onlyFavourites: data.onlyFavourites && favourites.length > 0 });
    dropPreload();
    replaceTrack();
    say(`${title} will not play again. You can undo that in settings.`);
  });

  $('mode').addEventListener('change', (event) => {
    update({ mode: event.target.value });
    applySound();
    dropPreload();
    if (engine === local && current && !data.onlyFavourites && !plays(data.mode, current)) replaceTrack();
    draw();
  });
  $('hours').addEventListener('change', (event) => {
    update({ hours: Number(event.target.value) });
    draw();
  });
  $('pulses').addEventListener('change', (event) => {
    const trial = blind ? trials.unblind(data.trial, Math.random) : data.trial;
    blind = null; // a change mid-session spoils the rating
    update({ trial, pulses: { ...data.pulses, [data.mode]: event.target.value } });
    if (event.target.value === 'blind' && session.status !== 'idle' && session.status !== 'finished') {
      $('pulses-hint').textContent = 'The blind test starts with your next session.';
    }
    applySound();
    draw();
  });
  $('depth').addEventListener('input', (event) => { update({ depth: Number(event.target.value) }); applySound(); });
  $('noise').addEventListener('change', (event) => { update({ noise: event.target.checked }); applySound(); });
  $('noise-level').addEventListener('input', (event) => { update({ noiseBelowDb: -Number(event.target.value) }); applySound(); });
  $('volume').addEventListener('input', (event) => { update({ volume: Number(event.target.value), music: true }); applySound(); draw(); });
  $('breaks').addEventListener('change', (event) => {
    update({ breakMinutes: Number(event.target.value) });
    dispatch({ type: 'configure', breakEveryMs: data.breakMinutes * 60_000 });
  });
  $('opening').addEventListener('change', (event) => update({ openings: { ...data.openings, [data.mode]: event.target.value } }));

  $('only-favourites').addEventListener('change', (event) => {
    update({ onlyFavourites: event.target.checked });
    dropPreload();
    const fits = data.onlyFavourites ? data.favourites.includes(current?.id) : plays(data.mode, current ?? {});
    if (engine === local && current && !fits) replaceTrack();
  });

  const openSettings = (section) => {
    syncSettings();
    $('confirm-end').hidden = true;
    $('settings').showModal();
    $('settings').scrollTop = section ? section.offsetTop - 80 : 0;
    wake();
  };
  $('open-settings').addEventListener('click', () => openSettings());
  $('open-favourites').addEventListener('click', () => openSettings($('favourites-section')));
  for (const dialog of document.querySelectorAll('dialog')) dialog.addEventListener('click', (event) => {
    const backdrop = event.target === dialog && event.offsetX < 0;
    if (!backdrop && !event.target.closest('.close')) return;
    dialog.close();
    // The dialog hands focus back to its opener; a mouse or touch user does not need it there.
    if (event.detail > 0) document.activeElement?.blur();
  });

  $('end-trial').addEventListener('click', () => {
    $('confirm-end').hidden = false;
    $('confirm-end-no').focus();
  });
  $('confirm-end-no').addEventListener('click', () => { $('confirm-end').hidden = true; $('end-trial').focus(); });
  $('confirm-end-yes').addEventListener('click', () => {
    blind = null;
    update({ trial: trials.endTrial(data.trial) });
    applySound();
    draw();
    $('export').focus();
  });
  $('new-trial').addEventListener('click', () => {
    if (confirm('Delete these results and start again? Export them first if you want to keep them.')) {
      update({ trial: trials.newTrial() });
    }
  });
  $('export').addEventListener('click', () => {
    const { results } = data.trial;
    const file = new Blob([JSON.stringify({ exported: new Date().toISOString(), sessions: results }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    Object.assign(document.createElement('a'), { href: url, download: 'flowmaster-blind-test.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  $('rating').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = new FormData(event.target);
    const trial = trials.rate(data.trial, {
      focus: Number(form.get('focus')),
      drifted: Number(form.get('drifted')),
      guess: form.get('guess'),
      focusMs: session.focusMs,
      date: new Date().toISOString(),
      ...blind,
    }, recipe);
    blind = null;
    event.target.reset();
    update({ trial });
    say('Rating saved.');
    draw();
    $('again').focus();
  });
  $('skip-rating').addEventListener('click', () => { blind = null; $('rating').reset(); draw(); });

  document.addEventListener('keydown', (event) => {
    wake();
    engine.revive();
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open], .welcoming')) return;
    if (event.target.closest?.('button, input, select, textarea, summary, a, [contenteditable]')) return;
    if (event.code === 'Space') { event.preventDefault(); toggle(); }
    else if (event.key.toLowerCase() === 'n') next();
    else if (event.key.toLowerCase() === 'f') toggleFavourite();
    else if (event.key.toLowerCase() === 'm') toggleMusic();
  });
  // After a mouse or touch click, let go of focus so shortcuts and fading keep working.
  document.addEventListener('click', (event) => {
    const control = event.target.closest('button, input[type="radio"], input[type="checkbox"]');
    if (control && event.detail > 0 && !document.querySelector('dialog[open]')) document.activeElement?.blur();
  });
  for (const type of ['pointermove', 'pointerdown', 'focusin', 'wheel']) {
    document.addEventListener(type, wake, { passive: true });
  }
  document.addEventListener('pointerdown', () => engine.revive());
  document.addEventListener('visibilitychange', () => { engine.revive(); if (document.hidden && unsavedMs) keepProgress(); if (!document.hidden) friends.wake(); follow(); drawActivity(); draw(); if (!document.hidden) { syncSoon(); loadPeople(); finishLeaving().catch(() => {}); } });
  window.addEventListener('pagehide', () => { if (unsavedMs) keepProgress(); snapshot(true); friends.away(); });
  window.addEventListener('hashchange', () => { readInvite(); if (codeFrom(location.hash)) readFriendLink(); });
  // Another tab saved something: take it over, or our next save would undo it.
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    const { room } = data;
    data = store.load();
    if (!grouped() || data.room !== room) goSilent(room).then(connect); // another tab went solo or changed group
    drawActivity();
    drawTasks();
    syncSettings();
    applySound();
    draw();
  });
  // The break countdown needs a clock of its own; focus time does not (it follows the audio).
  setInterval(() => {
    follow();
    if (session.status === 'on-break' || (session.status === 'idle' && grouped())) draw();
  }, 1000);
  setInterval(() => { if (inRoom()) drawFriends(); }, 30_000);

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => { if (session.status !== 'playing') toggle(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (session.status === 'playing') pause(); });
    navigator.mediaSession.setActionHandler('nexttrack', next);
  }
}

const forgetInvite = () => { if (location.hash) history.replaceState(null, '', location.pathname); };

function readInvite() {
  const room = roomFrom(location.hash);
  if (!room) return;
  if (room === data.room) forgetInvite();
  else invited = room; // the address keeps it until you join, so a reload does not lose it
  update({ company: 'group' });
  connect();
  draw();
}

/** Back into the group from last time. */
async function connect() {
  if (!grouped() || !data.room || !data.name || invited || inRoom()) return;
  connection = 'connecting';
  draw();
  try {
    await friends.join(data.room, profile());
  } catch (error) {
    connection = null;
    if (error.status === 401) {
      if (returning) { returning = null; dispatch({ type: 'end', at: Date.now() }); }
      update({ room: null });
      say('Your last group has expired. Start a new one when you like.');
    } else say('Could not reach your group. Press the button to try again.');
  }
  drawFriends();
  draw();
}

async function init() {
  bind();
  if (store.isNew() && !location.hash && !location.search) welcome(true);
  $('name').value = data.name;
  if (store.loadSession(Date.now())) {
    // The page before a reload may take a moment to let go.
    for (let i = 0; i < 4 && !(await claim()); i++) await new Promise((done) => setTimeout(done, 150));
    if (release) restore();
  }
  document.body.inert = false; // until now a click on Add would have submitted the form and stalled the page
  readInvite();
  drawActivity();
  drawAccount();
  draw();
  drawTasks();
  drawWorld();
  syncSettings();
  drawSpotify();
  finishLeaving().catch(() => {}); // tried again the next time the page is shown
  const code = spotifyReturn(location.search);
  if (code) {
    history.replaceState(null, '', location.pathname);
    spotify.finish(code, home).then(
      () => { say('Spotify is connected. FlowMaster music stays on until you choose Spotify.'); return loadPlaylists(); },
      () => say(code.code ? 'Connecting Spotify did not work. Please try again.' : 'Spotify was not connected.'),
    ).then(drawSpotify);
  } else loadPlaylists();
  const answer = returnedFrom(location.hash);
  if (answer) {
    forgetInvite(); // the token must not stay in the address
    finishSignIn(answer).then(() => { drawAccount(); connect(); readFriendLink(); return sync(); }).then(loadPeople).then(() => { if (identity.signedIn() && !data.username) openAccount(); });
  } else {
    connect();
    readFriendLink();
    sync().then(loadPeople);
  }
  try {
    const response = await fetch('tracks.json');
    if (!response.ok) throw new Error(response.statusText);
    tracks = validTracks(await response.json(), document.baseURI);
    renderCredits(tracks);
    restoreTrack();
    if (returning && connection === 'live') returnTo(friends.session());
    syncSettings();
    draw();
  } catch {
    say('The track list would not load.', true);
  }
}

init();
