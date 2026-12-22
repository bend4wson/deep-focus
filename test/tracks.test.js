import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validTracks, byArtist } from '../public/js/tracks.js';

const track = (file, extra) => ({ id: file, title: 't', artist: 'a', set: 'flow', bpm: 100, file, ...extra });
const base = 'https://player.example/';

test('plays same-origin files and the audio host, nothing else', () => {
  const good = ['audio/a.m4a', 'https://bend4wson.github.io/deep-focus-audio/a.m4a'];
  const bad = [
    'https://evil.example/a.m4a', 'http://bend4wson.github.io/a.m4a', 'https://bend4wson.github.io.evil.example/a.m4a',
    '//evil.example/a.m4a', 'data:audio/mp4;base64,AA', '',
  ];
  assert.deepEqual(validTracks([...good, ...bad].map((f) => track(f)), base).map((t) => t.file), good);
});

test('drops malformed entries', () => {
  const list = [null, 3, {}, track('a', { bpm: 0 }), track('b', { set: 'loud' }), track('c', { title: 1 })];
  assert.deepEqual(validTracks(list, base), []);
  assert.deepEqual(validTracks({ not: 'a list' }, base), []);
});

test('groups by artist in order', () => {
  const list = [track('1', { artist: 'b', title: 'z' }), track('2', { artist: 'a' }), track('3', { artist: 'b', title: 'a' })];
  assert.deepEqual(byArtist(list).map(([artist, own]) => [artist, own.map((t) => t.id)]), [['a', ['2']], ['b', ['3', '1']]]);
});
