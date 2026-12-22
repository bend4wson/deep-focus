// Web Audio player: two decks, crossfades, pulse stage, noise. No session logic.
import { recipe as defaultRecipe } from './recipe.js';
import { pulseRate } from './pulse.js';
import { pinkNoise } from './noise.js';

const gainFromDb = (db) => 10 ** (db / 20);

/**
 * getNext() returns the next track or null. onTrack(track) fires when a track becomes audible.
 * onProgress() fires while audio is actually moving. onFail() when there is silence because nothing loads;
 * the engine keeps trying, and onTrack fires again once it succeeds.
 * onInterrupted() when something outside the app stops playback.
 */
export function createEngine({ recipe = defaultRecipe, getNext, onTrack, onProgress, onFail, onInterrupted }) {
  let ctx, master, fader, analyser, noiseGain, bins;
  let decks = [];
  let active = 0;
  let playing = false;
  let fading = null; // { until } while two decks overlap
  let wind = null; // { until, done }
  let failures = 0;
  let wanted = null; // seconds of crossfade, while waiting for the spare deck to really play
  let retryAt = 0;
  let moved = { time: 0, at: 0 }; // when the active deck last made progress
  let pauseTimer = 0;
  let hushed = false;
  const settings = { volume: 0.8, quieterDb: 0, pulseTarget: null, depth: recipe.pulseDepth, noise: false, noiseBelowDb: recipe.noiseBelowMusicDb };

  const deck = () => decks[active];
  const spare = () => decks[1 - active];

  function ramp(param, to, seconds) {
    const now = ctx.currentTime;
    const from = param.value;
    param.cancelScheduledValues(0);
    param.setValueAtTime(from, now);
    param.linearRampToValueAtTime(to, now + seconds);
  }

  function equalPower(param, to, seconds) {
    const now = ctx.currentTime;
    const from = param.value;
    const curve = Float32Array.from({ length: 64 }, (_, i) => {
      const x = (i / 63) * (Math.PI / 2);
      return to > from ? from + (to - from) * Math.sin(x) : to + (from - to) * Math.cos(x);
    });
    param.cancelScheduledValues(0);
    param.setValueCurveAtTime(curve, now, seconds);
  }

  function makeDeck() {
    const el = new Audio();
    el.crossOrigin = 'anonymous'; // without it, audio from another origin reaches Web Audio as silence
    el.preload = 'auto';
    const source = ctx.createMediaElementSource(el);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = Math.sqrt(recipe.pulseLowHz * recipe.pulseHighHz);
    band.Q.value = band.frequency.value / (recipe.pulseHighHz - recipe.pulseLowHz);
    const modulated = ctx.createGain();
    modulated.gain.value = 0;
    const depth = ctx.createGain();
    depth.gain.value = 0;
    const osc = ctx.createOscillator();
    osc.frequency.value = recipe.pulseTargetHz;
    const out = ctx.createGain();
    out.gain.value = 0;
    source.connect(out);
    source.connect(band).connect(modulated).connect(out);
    osc.connect(depth).connect(modulated.gain);
    osc.start();
    source.connect(analyser);
    out.connect(master);

    const d = { el, out, osc, depth, track: null, asked: 0 };
    el.addEventListener('loadedmetadata', () => align(d));
    el.addEventListener('timeupdate', () => progress(d));
    el.addEventListener('ended', () => ended(d));
    el.addEventListener('error', () => failed(d));
    el.addEventListener('playing', () => (d === deck() ? (failures = 0) : cross(d)));
    // Headphones unplugged, or the system took the audio away.
    el.addEventListener('pause', () => { if (playing && d === deck() && !el.ended && !el.error) onInterrupted?.(); });
    return d;
  }

  function build() {
    // Tells iOS this is a music player, so it is not cut off when the screen locks. Must come before the context.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    ctx = new AudioContext();
    master = ctx.createGain();
    fader = ctx.createGain();
    fader.gain.value = 0;
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.9;
    bins = new Uint8Array(analyser.frequencyBinCount);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 3;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.005;
    limiter.release.value = 0.25;
    master.connect(fader).connect(limiter).connect(ctx.destination);
    decks = [makeDeck(), makeDeck()];
    ctx.addEventListener('statechange', revive);
    setInterval(tick, 1000);
    window.addEventListener('online', () => { retryAt = 0; tick(); });
    applyVolume(0);
    applyNoise();
  }

  function revive() {
    if (playing && ctx.state !== 'running') ctx.resume().catch(() => {});
  }

  function applyVolume(seconds = 0.2) {
    if (ctx) ramp(master.gain, settings.volume ** 2 * gainFromDb(-settings.quieterDb), seconds);
  }

  function applyNoise() {
    if (!ctx) return;
    if (settings.noise && !noiseGain) {
      const length = Math.round(recipe.noiseLoopSeconds * ctx.sampleRate);
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
      buffer.copyToChannel(pinkNoise(length, ctx.sampleRate), 0);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      noiseGain = ctx.createGain();
      noiseGain.gain.value = 0;
      source.connect(noiseGain).connect(master);
      source.start();
    }
    if (noiseGain) {
      ramp(noiseGain.gain, settings.noise ? gainFromDb(recipe.musicReferenceDb - settings.noiseBelowDb) : 0, 0.5);
    }
  }

  function applyPulse(d, seconds = 0.5) {
    const on = settings.pulseTarget !== null && d.track;
    if (on) ramp(d.osc.frequency, pulseRate(d.track.bpm, settings.pulseTarget), seconds);
    ramp(d.depth.gain, on ? settings.depth : 0, seconds);
  }

  /** A shared track has a set starting moment; come in at the same place as everyone else. */
  function align(d) {
    if (d.track?.from && !d.el.currentTime && d.track.from < d.el.duration) d.el.currentTime = d.track.from;
    if (!d.track?.startsAt) return;
    const behind = (Date.now() - d.track.startsAt) / 1000;
    if (Math.abs(behind - d.el.currentTime) > 1 && behind > 1 && behind < d.el.duration) d.el.currentTime = behind;
  }

  function load(d, track) {
    d.track = track;
    d.asked = 0;
    d.el.src = track.file;
    applyPulse(d, 0.01);
  }

  function unload(d) {
    d.track = null;
    d.el.pause();
    d.el.removeAttribute('src');
    d.el.load();
  }

  function preload() {
    if (spare().track || fading || Date.now() < retryAt) return;
    const track = getNext();
    if (track) load(spare(), track);
  }

  /** Ask for the next track. The current one plays on until the next is really playing. */
  function advance(seconds) {
    if (fading) finishFade();
    preload();
    if (playing) {
      wanted ??= seconds;
      ask();
      return;
    }
    const from = deck();
    const to = spare();
    if (!to.track) return;
    wanted = null;
    active = 1 - active;
    onTrack?.(to.track);
    unload(from);
    ramp(from.out.gain, 0, 0.01);
    ramp(to.out.gain, 1, 0.01);
  }

  /** Start the spare deck silently; its 'playing' event does the crossfade. */
  function ask() {
    const d = spare();
    if (!d.track || d.asked) return;
    d.asked = Date.now();
    if (d.el.readyState) align(d);
    const { track } = d;
    d.el.play().catch((error) => {
      if (error.name !== 'NotAllowedError' || d.track !== track) return; // load errors arrive as events
      d.asked = 0;
      if (silent()) onInterrupted?.();
    });
  }

  function cross(to) {
    if (!playing || wanted === null || wind || to !== spare() || !to.track) return;
    const from = deck();
    const left = silent() ? 0 : from.el.duration - from.el.currentTime;
    const seconds = Math.max(0.05, Math.min(wanted, Number.isFinite(left) ? left : wanted));
    wanted = null;
    failures = 0;
    active = 1 - active;
    moved = { time: 0, at: Date.now() };
    onTrack?.(to.track);
    equalPower(to.out.gain, 1, seconds);
    equalPower(from.out.gain, 0, seconds);
    fading = { until: ctx.currentTime + seconds };
  }

  const silent = () => !deck().track || deck().el.ended;
  const patience = () => recipe.loadPatienceSeconds * 1000 * (1 + failures);

  /** Runs without audio, so silence can end by itself. */
  function tick() {
    if (!playing || ctx.state !== 'running') return;
    if (wind) {
      if (ctx.currentTime >= wind.until) windDone();
      return;
    }
    if (fading && ctx.currentTime >= fading.until) finishFade();
    const now = Date.now();
    if (deck().track && deck().el.currentTime !== moved.time) moved = { time: deck().el.currentTime, at: now };
    const stuck = !silent() && now - moved.at > patience();
    if ((silent() || stuck) && wanted === null) advance(0.5);
    if (wanted === null) return;
    if (spare().asked && now - spare().asked > patience()) failed(spare());
    preload();
    ask();
    if ((silent() || stuck) && now - moved.at > recipe.loadPatienceSeconds * 1000) onFail?.();
  }

  function finishFade() {
    fading = null;
    ramp(spare().out.gain, 0, 0.01);
    unload(spare());
  }

  function progress(d) {
    if (!playing || d !== deck()) return;
    revive();
    onProgress?.();
    if (fading && ctx.currentTime >= fading.until) finishFade();
    if (wind) {
      if (ctx.currentTime >= wind.until) windDone();
      return;
    }
    const left = d.el.duration - d.el.currentTime;
    if (!Number.isFinite(left)) return;
    if (left <= recipe.preloadSeconds) preload();
    if (left <= recipe.crossfadeSeconds && !fading && wanted === null) advance(Math.max(1, left));
  }

  function ended(d) {
    if (d !== deck()) return;
    if (wind) windDone();
    else if (playing) advance(0.05);
  }

  function failed(d) {
    if (!d.track) return;
    const wasActive = d === deck();
    unload(d);
    failures++;
    retryAt = failures < 2 ? 0 : Date.now() + 1000 * Math.min(recipe.retryMaxSeconds, 2 ** (failures - 2));
    if (wasActive && playing && !wind) advance(0.05);
    else preload();
    if (wanted !== null) ask();
  }

  function windDone() {
    const { done } = wind;
    wind = null;
    halt(0.05);
    done();
  }

  function halt(fadeSeconds) {
    playing = false;
    clearTimeout(pauseTimer);
    ramp(fader.gain, 0, fadeSeconds);
    pauseTimer = setTimeout(() => {
      if (fading) finishFade();
      decks.forEach((d) => d.el.pause());
      ctx.suspend();
    }, fadeSeconds * 1000 + 50);
  }

  function resume(fadeSeconds = recipe.pauseFadeSeconds) {
    if (!ctx) return;
    clearTimeout(pauseTimer);
    playing = true;
    moved = { time: deck().el.currentTime, at: Date.now() };
    spare().asked = 0; // a request from before the pause has to be made again
    ctx.resume().catch(() => {});
    if (!deck().track) {
      unload(spare());
      const track = getNext();
      if (!track) return;
      load(deck(), track);
      ramp(deck().out.gain, 1, 0.01);
      onTrack?.(track);
    }
    if (!deck().el.ended) deck().el.play().catch((error) => {
      // Load errors arrive as 'error' events; this is the browser refusing to autoplay.
      if (error.name === 'NotAllowedError') onInterrupted?.();
    });
    if (fading) spare().el.play().catch(() => {});
    ramp(fader.gain, hushed ? 0 : 1, fadeSeconds);
  }

  function stop() {
    if (!ctx) return;
    wind = null;
    wanted = null;
    playing = false;
    fading = null;
    clearTimeout(pauseTimer);
    ramp(fader.gain, 0, 0.3);
    pauseTimer = setTimeout(() => {
      decks.forEach((d) => { ramp(d.out.gain, 0, 0.01); unload(d); });
      ctx.suspend();
    }, 350);
  }

  return {
    /** Call from a user gesture when the music itself starts later. */
    prime() {
      if (!ctx) build();
      ctx.resume().catch(() => {});
      if (!playing) decks.forEach(unload);
    },
    /** Call from a user gesture. Begins with a fresh track. */
    start() {
      if (!ctx) build();
      clearTimeout(pauseTimer);
      wind = null;
      fading = null;
      wanted = null;
      retryAt = 0;
      failures = 0;
      decks.forEach((d) => { ramp(d.out.gain, 0, 0.01); unload(d); });
      resume(1.5);
    },
    pause() {
      if (!ctx || !playing) return;
      wind = null;
      halt(recipe.pauseFadeSeconds);
    },
    resume,
    stop,
    /** The current track plays on until the next one is ready, then they overlap for this long. */
    next(seconds = recipe.skipFadeSeconds) {
      if (!ctx || !deck().track) return;
      wind = null;
      if (playing) ramp(fader.gain, 1, 0.5); // cancels a wind-down in progress
      advance(seconds);
    },
    /** Seconds into the audible track. */
    position: () => (ctx && deck().track ? deck().el.currentTime : 0),
    /** Silence without stopping, so a phone keeps the page alive and the music returns by itself. */
    hush(on, fadeSeconds) {
      if (hushed === on) return;
      hushed = on;
      if (playing) ramp(fader.gain, on ? 0 : 1, fadeSeconds);
    },
    /** Let the track finish if it is nearly over, otherwise fade out; then call done(). */
    windDown(done) {
      if (!playing || wind) return;
      const left = deck().el.duration - deck().el.currentTime;
      const nearEnd = left <= recipe.windDownSeconds;
      const seconds = nearEnd ? left : recipe.windDownSeconds;
      if (wanted !== null) { // a skip that had not come through yet
        wanted = null;
        spare().el.pause();
        spare().asked = 0;
      }
      wind = { until: ctx.currentTime + seconds, done };
      const tail = nearEnd ? Math.min(seconds, recipe.crossfadeSeconds) : seconds;
      const now = ctx.currentTime;
      const from = fader.gain.value; // below 1 if an earlier wind-down was interrupted
      fader.gain.cancelScheduledValues(0);
      fader.gain.setValueAtTime(from, now);
      if (from < 1 && !hushed && seconds > 3) fader.gain.linearRampToValueAtTime(1, now + 1.5); // just started, after a reload
      if (seconds > tail) fader.gain.linearRampToValueAtTime(1, now + seconds - tail);
      fader.gain.linearRampToValueAtTime(0, now + seconds);
    },
    /** Drop the preloaded track, e.g. after the mode or the block list changes. True if one was dropped. */
    forgetNext() {
      if (!ctx || fading || !spare().track) return false;
      unload(spare());
      return true;
    },
    set(changes) {
      Object.assign(settings, changes);
      if (!ctx) return;
      if ('volume' in changes || 'quieterDb' in changes) applyVolume();
      if ('noise' in changes || 'noiseBelowDb' in changes) applyNoise();
      if ('pulseTarget' in changes || 'depth' in changes) decks.forEach((d) => applyPulse(d));
    },
    /** Low-frequency level of the music, 0 to 1, before the pulse stage. */
    level() {
      if (!ctx || !playing) return 0;
      analyser.getByteFrequencyData(bins);
      const top = Math.ceil(250 / (ctx.sampleRate / analyser.fftSize));
      let sum = 0;
      for (let i = 1; i <= top; i++) sum += bins[i];
      return sum / top / 255;
    },
    revive: () => ctx && revive(),
  };
}
