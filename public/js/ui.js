// The DOM: element lookup, building lists from data, and drawing a view model. No decisions here.
import { byArtist } from './tracks.js';
import { dayStart } from './activity.js';

export const $ = (id) => document.getElementById(id);

const PLAYING_BUTTONS = ['toggle', 'music'];
const SOLO_BUTTONS = ['next', 'block']; // in a group everyone hears the same
const BREAK_BUTTONS = ['resume-break', 'skip-break'];
const STATES = { here: 'Here', focusing: 'Focusing', paused: 'Paused', break: 'On a break', away: 'Away' };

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
  set($('music-choice'), 'hidden', !view.maySpotify);
  set($('playlist'), 'hidden', !view.viaSpotify);
  set($('own-keys'), 'hidden', running ? view.spotify : view.viaSpotify);
  set($('mode'), 'hidden', running ? view.spotify : view.viaSpotify); // the modes choose our own music
  const { art = null, url = null } = (view.spotify && view.track) || {};
  $('track').classList.toggle('from-spotify', Boolean(view.spotify));
  set($('track-art'), 'hidden', !art);
  if (art) set($('track-art'), 'src', art);
  set($('on-spotify'), 'hidden', !url);
  if (url) set($('on-spotify'), 'href', url);
  set($('favourite'), 'hidden', view.spotify);
  const loved = view.favourite ? 'true' : 'false';
  if ($('favourite').getAttribute('aria-pressed') !== loved) $('favourite').setAttribute('aria-pressed', loved);
  set($('progress'), 'hidden', view.progress === null);
  set($('progress'), 'value', view.progress ?? 0);
  set($('choices'), 'hidden', !((running && !view.shared) || (status === 'idle' && view.mayPlan)));
  set($('company'), 'hidden', status !== 'idle' || view.shared);
  set($('join'), 'hidden', !view.joining);
  set($('delay-row'), 'hidden', !view.planning);
  set($('open-ended'), 'hidden', view.planning);
  set($('cancel-session'), 'hidden', !view.mayCancel);
  set($('hours'), 'hidden', status !== 'idle');
  set($('start'), 'hidden', !view.start);
  set($('start'), 'textContent', view.start ?? '');
  set($('start'), 'disabled', Boolean(view.waiting));
  for (const id of PLAYING_BUTTONS) set($(id), 'hidden', !running);
  for (const id of SOLO_BUTTONS) set($(id), 'hidden', !running || view.shared);
  for (const id of BREAK_BUTTONS) set($(id), 'hidden', status !== 'on-break' || view.shared);
  if (view.spotify) for (const id of ['music', 'block']) set($(id), 'hidden', true);
  set($('end'), 'hidden', !(running || view.shared));
  set($('end'), 'textContent', view.shared ? 'Leave session' : 'End session');
  set($('music-label'), 'textContent', view.music ? 'Music off' : 'Music on');
  $('music').classList.toggle('silent', !view.music); // the label already says what a press does
  set($('toggle-label'), 'textContent', status === 'paused' ? 'Resume' : 'Pause');
  $('toggle').classList.toggle('paused', status === 'paused');
  if (view.breakOver) set($('skip-break'), 'hidden', true);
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

export function renderPlaylists(lists, chosen) {
  const known = !chosen || lists.some((l) => l.uri === chosen.uri) ? lists : [chosen, ...lists];
  $('playlist').replaceChildren(
    el('option', 'What is on in Spotify now', { value: '' }), ...known.map((l) => el('option', l.name, { value: l.uri })),
  );
  $('playlist').value = chosen?.uri ?? '';
}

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

/** A list of chosen tracks with one button each. */
export function renderChosen(id, tracks, action, onPress, onPlay) {
  $(id).replaceChildren(
    ...tracks.map((t) => {
      const li = el('li');
      const name = el('p');
      name.append(el('strong', t.title), el('span', t.artist));
      const button = el('button', action, { type: 'button' });
      button.setAttribute('aria-label', `${action}: ${t.title}`);
      button.addEventListener('click', () => onPress(t.id));
      if (onPlay) {
        const play = el('button', 'Play now', { type: 'button' });
        play.setAttribute('aria-label', `Play now: ${t.title}`);
        play.addEventListener('click', () => onPlay(t));
        button.className = 'bare small';
        name.append(button);
        li.append(name, play);
      } else li.append(name, button);
      return li;
    }),
  );
}

/** 52 min, or 1 h 20 min. */
export function formatSpan(ms) {
  const minutes = Math.floor(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return [h && `${h} h`, (minutes % 60 || !h) && `${minutes % 60} min`].filter(Boolean).join(' ');
}

const MODE_NAMES = { focus: 'Focus', energy: 'Energy', reading: 'Reading and writing' };
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function when(at, now) {
  const day = at >= dayStart(now) ? 'Today' : at >= dayStart(now, 1) ? 'Yesterday'
    : new Date(at).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${day}, ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

const RECENT = 3;

function sessionRow(e, now, seenBy) {
  const li = el('li');
  const company = e.friends ? `with ${count(e.friends, 'friend')}` : 'solo';
  li.append(
    el('strong', `${formatSpan(e.focusMs)} ${MODE_NAMES[e.mode]}, ${company}`),
    el('span', [when(e.at, now), e.tasks && `${count(e.tasks, 'task')} finished`, seenBy].filter(Boolean).join(' · ')),
  );
  if (e.note) {
    const note = el('p', '', { className: 'session-note' });
    note.append(el('span', 'Note'), e.note);
    li.append(note);
  }
  return li;
}

function noteForm(entry, onNote) {
  const form = el('form', '', { className: 'add' });
  const input = el('input', '', { type: 'text', maxLength: 140, value: entry.note, autocomplete: 'off' });
  input.setAttribute('aria-label', 'What you got done');
  const save = () => { input.blur(); onNote(entry.at, input.value); };
  input.addEventListener('keydown', (event) => { if (event.key === 'Escape') { input.value = entry.note; save(); } });
  form.addEventListener('submit', (event) => { event.preventDefault(); save(); });
  form.append(input, el('button', 'Save', { type: 'submit' }));
  return form;
}

export function renderActivity({ entries, today, week, total }, now, { signedIn, onNote, onShare }) {
  $('total-today').textContent = formatSpan(today);
  $('total-week').textContent = formatSpan(week);
  $('total-all').textContent = formatSpan(total);
  $('see-activity').textContent = `${formatSpan(today)} focused today. See your progress`;
  $('no-sessions').hidden = entries.length > 0;
  const rows = entries.slice(0, 100).map((e) => {
    const li = sessionRow(e, now, signedIn && (e.public ? 'Friends can see this' : 'Only you can see this'));
    const actions = el('div', '', { className: 'row-actions' });
    const note = el('button', e.note ? 'Edit note' : 'Add a note', { type: 'button', className: 'bare small' });
    note.addEventListener('click', () => {
      const form = noteForm(e, onNote);
      li.querySelector('.session-note')?.remove();
      actions.replaceWith(form);
      form.querySelector('input').focus();
    });
    actions.append(note);
    if (signedIn) {
      const share = el('button', e.public ? 'Make private' : 'Make public', { type: 'button', className: 'bare small' });
      share.addEventListener('click', () => onShare(e.at, !e.public));
      actions.append(share);
    }
    li.append(actions);
    return li;
  });
  $('sessions').replaceChildren(...rows.slice(0, RECENT));
  $('earlier').replaceChildren(...rows.slice(RECENT));
  $('earlier-box').hidden = rows.length <= RECENT;
}

/** Everyone's public sessions together, newest first. */
export function renderFeed(people, now) {
  const all = people.flatMap((p) => p.entries.map((e) => ({ ...e, name: p.name }))).filter((e) => e.focusMs >= 60_000);
  $('feed').hidden = !all.length;
  $('feed-list').replaceChildren(...all.sort((a, b) => b.at - a.at).slice(0, 8).map((e) => {
    const li = sessionRow(e, now);
    li.prepend(el('span', e.name));
    return li;
  }));
}

export function renderFriendList(people, onRemove) {
  $('no-friends').hidden = people.length > 0;
  $('friend-list').replaceChildren(...people.map((p) => {
    const li = el('li', p.name);
    const button = el('button', 'Remove', { type: 'button' });
    button.setAttribute('aria-label', `Remove ${p.name}`);
    button.addEventListener('click', () => onRemove(p));
    li.append(button);
    return li;
  }));
}

export function renderTasks(tasks, { onTick, onRemove }) {
  $('tasks').replaceChildren(
    ...tasks.map((t) => {
      const li = el('li');
      const label = el('label');
      const box = el('input', '', { type: 'checkbox', checked: t.done });
      box.dataset.task = t.id;
      box.addEventListener('change', () => onTick(t.id, box.checked));
      label.append(box, el('span', t.text, { className: t.done ? 'done' : '' }));
      const remove = el('button', '', { type: 'button', className: 'bare round' });
      remove.append($('close-settings').querySelector('svg').cloneNode(true));
      remove.setAttribute('aria-label', `Remove: ${t.text}`);
      remove.addEventListener('click', () => onRemove(t.id));
      li.append(label, remove);
      return li;
    }),
  );
  $('clear-done').hidden = !tasks.some((t) => t.done);
}

export function renderMembers(members) {
  $('members').replaceChildren(
    ...members.map((m) => {
      const li = el('li');
      const head = el('p');
      head.append(el('strong', m.name), el('span', STATES[m.state] ?? 'Here'));
      const list = el('ul');
      list.append(
        ...m.tasks.map((t) => {
          const item = el('li', '', { className: t.done ? 'done' : '' });
          const tick = el('span', '', { className: 'tick' });
          item.append(tick, el('span', t.text), el('span', t.done ? 'finished' : 'to do', { className: 'sr' }));
          return item;
        }),
      );
      li.append(head, list);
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
