// Wires the pure modules (session, queue, trial, store) to the engine, the water and the page.
import { recipe } from './recipe.js';
import { createEngine } from './engine.js';
import { createScene } from './scene.js';
import { createSessionReducer, idle, planComplete, breakDue } from './session.js';
import { emptyQueue, pickNext } from './queue.js';
import { MODES, plays } from './modes.js';
import * as trials from './trial.js';
import { KEY, createStore } from './store.js';
import { validTracks } from './tracks.js';
import { $, check, formatDuration, render, renderChosen, renderCredits, renderOpenings, renderTrial } from './ui.js';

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
let current = null;
let blind = null; // { mode, depth } while this session belongs to the blind test
let muted = false;
let winding = false;

const engine = createEngine({
  recipe,
  getNext() {
    beforePick = queue;
    const options = {
      mode: data.mode, blocked: data.blocked, favourites: data.favourites, isFirst,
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
  onProgress() {
    dispatch({ type: 'tick', at: Date.now() });
    if (winding || !(planComplete(session) || breakDue(session))) return;
    winding = true;
    engine.windDown(() => {
      winding = false;
      dispatch({ type: planComplete(session) ? 'end' : 'break', at: Date.now() });
    });
  },
  onFail() {
    if ($('retry').hidden) say('The music stopped loading. It carries on by itself once the connection is back.', true);
  },
  onInterrupted: () => pause(),
});

const scene = createScene($('water'), {
  level: () => engine.level(),
  depth: () => Math.min(1, (session.focusMs ?? 0) / (recipe.settleMinutes * 60_000)),
  pace: () => MODES[data.mode].pace,
});

/** The set the current mode opens from. Reading has no fixed opening. */
const openers = () => tracks.filter((t) => t.set === MODES[data.mode].opening);
const openingId = () => (openers().find((t) => t.id === data.openings[data.mode]) ?? openers()[0])?.id;

function dispatch(event) {
  const before = session.status;
  session = reduce(session, event);
  if (before !== session.status) {
    winding = false;
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = session.status === 'playing' ? 'playing' : session.status === 'idle' ? 'none' : 'paused';
    }
    if (session.status === 'finished') engine.stop();
    wake();
    const focused = document.activeElement;
    draw();
    keepFocus(focused);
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

function view() {
  const s = session;
  const v = { status: s.status, message: '', track: current, favourite: data.favourites.includes(current?.id), progress: null, askRating: false, breakOver: false };
  let time;
  if (s.status === 'idle') {
    time = { text: `${data.hours}:00`, unit: data.hours === 1 ? 'hour' : 'hours' };
    if (!data.hours) time = { text: '0:00', unit: 'open ended' };
    v.title = 'Deep focus';
  } else if (s.status === 'on-break') {
    const left = s.endsAt - Date.now();
    v.breakOver = left <= 0;
    const t = formatDuration(left, Math.ceil);
    time = { text: t.text, unit: 'of break left' };
    v.message = v.breakOver ? 'Break over. Come back when you are ready.' : 'Time for a break. Stand up and look at something far away.';
    v.title = v.breakOver ? 'Ready when you are' : `Break, ${t.text}`;
  } else if (s.status === 'finished') {
    const t = formatDuration(s.focusMs);
    time = { text: t.text, unit: `${t.unit} focused` };
    v.askRating = Boolean(blind) && trials.canRate(s.focusMs, recipe) && data.trial.pending !== null;
    v.message = 'Session done.';
    if (blind && !trials.canRate(s.focusMs, recipe)) v.message = `Session done. Under ${recipe.trialMinMinutes} focused minutes, so it is not rated.`;
    v.title = 'Session done';
  } else {
    const left = s.plannedMs === null ? null : s.plannedMs - s.focusMs;
    const t = left === null ? formatDuration(s.focusMs) : formatDuration(left, Math.ceil);
    const what = left === null ? 'focused' : 'left';
    time = { text: t.text, unit: `${t.unit} ${what}` };
    v.progress = left === null ? null : Math.min(1, s.focusMs / s.plannedMs);
    if (s.status === 'paused') v.message = 'Paused';
    v.title = s.status === 'paused' ? `Paused, ${t.text} ${what}` : `${t.text} ${what} · Deep focus`;
  }
  return { ...v, figure: time.text, unit: time.unit };
}

function draw() {
  render(view());
  scene.refresh();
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
    volume: muted ? 0 : data.volume,
    quieterDb: MODES[data.mode].quieterDb,
    noise: data.noise,
    noiseBelowDb: data.noiseBelowDb,
    depth: blind ? blind.depth : data.depth,
    pulseTarget: pulseTarget(),
  });
}

function syncSettings() {
  const running = session.status !== 'idle' && session.status !== 'finished';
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
      update({ [list]: data[list].filter((other) => other !== id) });
      draw();
      $('close-settings').focus();
    });
  }
  renderTrial(trials.progress(data.trial, recipe), trials.results(data.trial, recipe));
  $('end-trial').hidden = revealed || !data.trial.results.length;
  $('export').hidden = !revealed;
  $('new-trial').hidden = !revealed;
  if (revealed) $('confirm-end').hidden = true;
}

function start() {
  // A rating still on screen would be lost.
  if (!tracks.length || !$('rating').hidden || (session.status !== 'idle' && session.status !== 'finished')) return;
  blind = null;
  if (data.pulses[data.mode] === 'blind' && !trials.isRevealed(data.trial, recipe)) {
    data = { ...data, trial: trials.assign(data.trial, Math.random, recipe) };
    blind = { mode: data.mode, depth: data.depth };
    save();
  }
  isFirst = true;
  current = null;
  say('');
  dispatch({
    type: 'start', at: Date.now(),
    plannedMs: data.hours ? data.hours * HOUR : null,
    breakEveryMs: data.breakMinutes * 60_000,
  });
  applySound();
  engine.start();
  syncSettings();
}

function pause() {
  dispatch({ type: 'pause', at: Date.now() });
  engine.pause();
}

function resume() {
  say('');
  dispatch({ type: 'resume', at: Date.now() });
  engine.resume();
}

function toggle() {
  if (session.status === 'playing') pause();
  else if (session.status === 'paused') resume();
  else if (session.status === 'on-break') endBreak('end-break');
  else start();
}

function endBreak(type) {
  dispatch({ type, at: Date.now() });
  engine.next(); // swapped while still silent, so the slow fade below is the only fade
  engine.resume(recipe.breakResumeFadeSeconds);
}

function next() {
  if (session.status !== 'playing' && session.status !== 'paused') return;
  winding = false;
  engine.next();
}

function toggleFavourite() {
  if (!current || (session.status !== 'playing' && session.status !== 'paused')) return;
  const { id, title } = current;
  const had = data.favourites.includes(id);
  update({ favourites: had ? data.favourites.filter((other) => other !== id) : [...data.favourites, id] });
  say(had ? `${title} is no longer a favourite.` : `${title} is a favourite. It will come up sooner.`);
  draw();
}

function dropPreload() {
  if (engine.forgetNext()) queue = beforePick;
}

function wake() {
  document.body.classList.remove('still');
  clearTimeout(wake.timer);
  wake.timer = setTimeout(() => {
    const busy = $('settings').open || document.activeElement?.matches('button, input, select, summary, a');
    if (session.status === 'playing' && !busy) document.body.classList.add('still');
  }, STILL_AFTER_MS);
}

function bind() {
  $('start').addEventListener('click', start);
  $('toggle').addEventListener('click', toggle);
  $('next').addEventListener('click', next);
  $('favourite').addEventListener('click', toggleFavourite);
  $('end').addEventListener('click', () => dispatch({ type: 'end', at: Date.now() }));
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
    dispatch({ type: 'resume', at: Date.now() });
    engine.start();
  });
  $('block').addEventListener('click', () => {
    if (!current) return;
    const { id, title } = current;
    update({ blocked: [...new Set([...data.blocked, id])], favourites: data.favourites.filter((other) => other !== id) });
    dropPreload();
    next();
    say(`${title} will not play again. You can undo that in settings.`);
  });

  $('mode').addEventListener('change', (event) => {
    update({ mode: event.target.value });
    applySound();
    dropPreload();
    if (current && !plays(data.mode, current)) next();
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
  });
  $('depth').addEventListener('input', (event) => { update({ depth: Number(event.target.value) }); applySound(); });
  $('noise').addEventListener('change', (event) => { update({ noise: event.target.checked }); applySound(); });
  $('noise-level').addEventListener('input', (event) => { update({ noiseBelowDb: -Number(event.target.value) }); applySound(); });
  $('volume').addEventListener('input', (event) => { muted = false; update({ volume: Number(event.target.value) }); applySound(); });
  $('breaks').addEventListener('change', (event) => {
    update({ breakMinutes: Number(event.target.value) });
    dispatch({ type: 'configure', breakEveryMs: data.breakMinutes * 60_000 });
  });
  $('opening').addEventListener('change', (event) => update({ openings: { ...data.openings, [data.mode]: event.target.value } }));

  $('open-settings').addEventListener('click', () => {
    syncSettings();
    $('confirm-end').hidden = true;
    $('settings').showModal();
    wake();
  });
  $('settings').addEventListener('click', (event) => {
    const backdrop = event.target === $('settings') && event.offsetX < 0;
    if (!backdrop && !event.target.closest('#close-settings')) return;
    $('settings').close();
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
    Object.assign(document.createElement('a'), { href: url, download: 'deep-focus-blind-test.json' }).click();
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
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || $('settings').open) return;
    if (event.target.closest?.('button, input, select, textarea, summary, a, [contenteditable]')) return;
    if (event.code === 'Space') { event.preventDefault(); toggle(); }
    else if (event.key.toLowerCase() === 'n') next();
    else if (event.key.toLowerCase() === 'f') toggleFavourite();
    else if (event.key.toLowerCase() === 'm') {
      muted = !muted;
      applySound();
      say(muted ? 'Muted' : '');
    }
  });
  // After a mouse or touch click, let go of focus so shortcuts and fading keep working.
  document.addEventListener('click', (event) => {
    const control = event.target.closest('button, input[type="radio"], input[type="checkbox"]');
    if (control && event.detail > 0 && !$('settings').open) document.activeElement?.blur();
  });
  for (const type of ['pointermove', 'pointerdown', 'focusin', 'wheel']) {
    document.addEventListener(type, wake, { passive: true });
  }
  document.addEventListener('pointerdown', () => engine.revive());
  document.addEventListener('visibilitychange', () => { engine.revive(); draw(); });
  // Another tab saved something: take it over, or our next save would undo it.
  window.addEventListener('storage', (event) => {
    if (event.key !== KEY) return;
    data = store.load();
    syncSettings();
    applySound();
    draw();
  });
  // The break countdown needs a clock of its own; focus time does not (it follows the audio).
  setInterval(() => { if (session.status === 'on-break') draw(); }, 1000);

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => { if (session.status !== 'playing') toggle(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (session.status === 'playing') pause(); });
    navigator.mediaSession.setActionHandler('nexttrack', next);
  }
}

async function init() {
  bind();
  draw();
  syncSettings();
  try {
    const response = await fetch('tracks.json');
    if (!response.ok) throw new Error(response.statusText);
    tracks = validTracks(await response.json(), document.baseURI);
    renderCredits(tracks);
    syncSettings();
  } catch {
    say('The track list would not load.', true);
  }
}

init();
