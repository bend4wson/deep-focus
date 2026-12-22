// The DOM: element lookup, building lists from data, and drawing a view model. No decisions here.
import { byArtist } from './tracks.js';

export const $ = (id) => document.getElementById(id);

const PLAYING_BUTTONS = ['toggle', 'next', 'block', 'end'];
const BREAK_BUTTONS = ['resume-break', 'skip-break'];

export function formatDuration(ms, round = Math.floor) {
  const seconds = Math.max(0, round(ms / 1000));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h ? { text: `${h}:${pad(m)}`, unit: 'hours' } : { text: `${m}:${pad(seconds % 60)}`, unit: 'minutes' };
}

const set = (el, key, value) => {
  if (el[key] !== value) el[key] = value;
};

export function render(view) {
  const { status } = view;
  const running = status === 'playing' || status === 'paused';
  set(document, 'title', view.title);
  set($('state'), 'textContent', view.message);
  set($('figure'), 'textContent', view.figure);
  set($('unit'), 'textContent', view.unit);
  set($('track'), 'hidden', !running || !view.track);
  set($('track-title'), 'textContent', view.track?.title ?? '');
  set($('track-artist'), 'textContent', view.track?.artist ?? '');
  const loved = view.favourite ? 'true' : 'false';
  if ($('favourite').getAttribute('aria-pressed') !== loved) $('favourite').setAttribute('aria-pressed', loved);
  set($('progress'), 'hidden', view.progress === null);
  set($('progress'), 'value', view.progress ?? 0);
  set($('choices'), 'hidden', !(running || status === 'idle'));
  set($('hours'), 'hidden', status !== 'idle');
  set($('start'), 'hidden', status !== 'idle');
  for (const id of PLAYING_BUTTONS) set($(id), 'hidden', !running);
  for (const id of BREAK_BUTTONS) set($(id), 'hidden', status !== 'on-break');
  set($('toggle-label'), 'textContent', status === 'paused' ? 'Resume' : 'Pause');
  $('toggle').classList.toggle('paused', status === 'paused');
  set($('resume-break'), 'textContent', view.breakOver ? 'Resume' : 'Resume now');
  set($('rating'), 'hidden', !view.askRating);
  set($('again'), 'hidden', status !== 'finished' || view.askRating);
}

export const check = (name, value) => {
  for (const input of document.getElementsByName(name)) input.checked = input.value === String(value);
};

function el(tag, text, props = {}) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  Object.assign(node, props);
  return node;
}

const link = (text, href) =>
  /^https?:\/\//.test(href) ? el('a', text, { href, rel: 'noreferrer', target: '_blank' }) : el('span', text);

export function renderOpenings(tracks) {
  $('opening').replaceChildren(
    ...byArtist(tracks).map(([artist, own]) => {
      const group = el('optgroup', '', { label: artist });
      group.append(...own.map((t) => el('option', t.title, { value: t.id })));
      return group;
    }),
  );
}

export function renderCredits(tracks) {
  $('credits').replaceChildren(
    ...byArtist(tracks).map(([artist, own]) => {
      const list = el('ul', '', { className: 'list' });
      list.append(
        ...own.map((t) => {
          const li = el('li', t.title);
          const links = el('span');
          links.append(link('Source', t.source), link(t.licence, t.licenceUrl));
          li.append(el('span', t.album), links);
          return li;
        }),
      );
      const li = el('li');
      li.append(el('h4', artist), list);
      return li;
    }),
  );
}

/** A list of chosen tracks with one button each. id names the list; its section is `${id}-section`. */
export function renderChosen(id, tracks, action, onPress) {
  $(`${id}-section`).hidden = !tracks.length;
  $(id).replaceChildren(
    ...tracks.map((t) => {
      const li = el('li', `${t.title}, ${t.artist}`);
      const button = el('button', action, { type: 'button' });
      button.setAttribute('aria-label', `${action}: ${t.title}`);
      button.addEventListener('click', () => onPress(t.id));
      li.append(button);
      return li;
    }),
  );
}

const NAMES = { off: 'No pulses', 8: '8 Hz', 16: '16 Hz' };
const GUESSING = {
  'too-few': 'Too few sessions to say whether you could tell them apart.',
  chance: 'Your guesses were close to chance (one in three), so you probably could not tell the versions apart.',
  'above-chance': 'You guessed better than chance, so you could probably hear which was which. Your expectations may have shaped the ratings.',
};

export function renderTrial(progress, results) {
  $('trial-progress').textContent =
    `${progress.rated} of ${progress.total} sessions rated (${progress.perCondition} for each version).`;
  if (!results) return $('trial-results').replaceChildren();

  const number = (x) => (x === null ? 'none' : x.toFixed(1));
  const row = (cells, tag) => {
    const tr = el('tr');
    tr.append(...cells.map((c, i) => el(i === 0 || tag === 'th' ? 'th' : 'td', String(c))));
    return tr;
  };
  const table = el('table');
  const head = el('thead');
  head.append(row(['Version', 'Sessions', 'Focus (1 to 7)', 'Drifts'], 'th'));
  const body = el('tbody');
  body.append(
    ...results.conditions.map((c) => row([NAMES[c.condition], c.sessions, number(c.focus), number(c.drifted)])),
  );
  table.append(head, body);

  const guess = results.guessRate === null ? '' : `You guessed right ${Math.round(results.guessRate * 100)}% of the time. `;
  const caution = results.complete
    ? 'Treat focus differences under about half a point as noise. This is one person rating themselves, not proof.'
    : 'The test ended early, so treat any difference as a hint at most.';
  $('trial-results').replaceChildren(table, el('p', guess + GUESSING[results.guessing]), el('p', caution));
}
