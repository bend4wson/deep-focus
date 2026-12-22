// Web Audio player: two decks, crossfades, pulse stage, noise. No session logic.
import { recipe as defaultRecipe } from './recipe.js';
import { pulseRate } from './pulse.js';
import { pinkNoise } from './noise.js';

const gainFromDb = (db) => 10 ** (db / 20);

/**
 * getNext() returns the next track or null. onTrack(track) fires when a track becomes audible.
 * onProgress() fires while audio is actually moving. onFail() after repeated load failures.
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
  let pauseTimer = 0;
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

    const d = { el, out, osc, depth, track: null };
    el.addEventListener('timeupdate', () => progress(d));
    el.addEventListener('ended', () => ended(d));
    el.addEventListener('error', () => failed(d));
    el.addEventListener('playing', () => { if (d === deck()) failures = 0; });
    // Headphones unplugged, or the system took the audio away.
    el.addEventListener('pause', () => { if (playing && d === deck() && !el.ended && !el.error) onInterrupted?.(); });
    return d;
  }

  function build() {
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

  function load(d, track) {
    d.track = track;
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
    if (spare().track || fading) return;
    const track = getNext();
    if (track) load(spare(), track);
  }

  /** Bring the spare deck in over the active one. */
  function advance(seconds) {
    if (fading) finishFade();
    preload();
    const from = deck();
    const to = spare();
    if (!to.track) return;
    active = 1 - active;
    onTrack?.(to.track);
    if (!playing) {
      unload(from);
      ramp(from.out.gain, 0, 0.01);
      ramp(to.out.gain, 1, 0.01);
      return;
    }
    to.el.play().catch(() => {});
    equalPower(to.out.gain, 1, seconds);
    equalPower(from.out.gain, 0, seconds);
    fading = { until: ctx.currentTime + seconds };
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
    if (left <= recipe.crossfadeSeconds && !fading) advance(Math.max(1, left));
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
    if (++failures >= recipe.maxFailures) {
      stop();
      failures = 0;
      onFail?.();
    } else if (wasActive) {
      advance(0.05);
    } else {
      preload();
    }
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
    ctx.resume().catch(() => {});
    if (!deck().track) {
      unload(spare());
      const track = getNext();
      if (!track) return;
      load(deck(), track);
      ramp(deck().out.gain, 1, 0.01);
      onTrack?.(track);
    }
    deck().el.play().catch((error) => {
      // Load errors arrive as 'error' events; this is the browser refusing to autoplay.
      if (error.name === 'NotAllowedError') onInterrupted?.();
    });
    if (fading) spare().el.play().catch(() => {});
    ramp(fader.gain, 1, fadeSeconds);
  }

  function stop() {
    if (!ctx) return;
    wind = null;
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
    /** Call from a user gesture. Begins with a fresh track. */
    start() {
      if (!ctx) build();
      clearTimeout(pauseTimer);
      wind = null;
      fading = null;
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
    next() {
      if (!ctx || !deck().track) return;
      wind = null;
      if (playing) ramp(fader.gain, 1, 0.5); // cancels a wind-down in progress
      advance(recipe.skipFadeSeconds);
    },
    /** Let the track finish if it is nearly over, otherwise fade out; then call done(). */
    windDown(done) {
      if (!playing || wind) return;
      const left = deck().el.duration - deck().el.currentTime;
      const nearEnd = left <= recipe.windDownSeconds;
      const seconds = nearEnd ? left : recipe.windDownSeconds;
      wind = { until: ctx.currentTime + seconds, done };
      const tail = nearEnd ? Math.min(seconds, recipe.crossfadeSeconds) : seconds;
      const now = ctx.currentTime;
      fader.gain.cancelScheduledValues(0);
      fader.gain.setValueAtTime(1, now + seconds - tail);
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
