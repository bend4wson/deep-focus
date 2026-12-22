// Pure session state machine. All times are timestamps in milliseconds passed in by the caller.
import { recipe } from './recipe.js';

const MINUTE = 60_000;
const HEARD_AT_MOST = 4 * 60 * MINUTE;

export const idle = Object.freeze({ status: 'idle' });

export function createSessionReducer(rules = recipe) {
  const maxGap = rules.sleepGapSeconds * 1000;

  // Count the time since the last sign of progress, unless the gap says we were asleep.
  // heard: the music is known to have played on through the gap, on a locked phone for instance.
  const count = (s, at, heard = false) => {
    const gap = at - s.lastAt;
    const most = heard ? Math.min(HEARD_AT_MOST, s.plannedMs === null ? Infinity : s.plannedMs - s.focusMs) : maxGap;
    const add = gap <= 0 ? 0 : heard ? Math.min(gap, most) : gap <= most ? gap : 0;
    return { ...s, focusMs: s.focusMs + add, sinceBreakMs: s.sinceBreakMs + add, lastAt: at };
  };

  return function reduce(state, event) {
    const { status } = state;
    switch (event.type) {
      case 'start':
        if (status !== 'idle' && status !== 'finished') return state;
        return {
          status: 'playing',
          plannedMs: event.plannedMs,
          breakEveryMs: event.breakEveryMs,
          focusMs: 0,
          sinceBreakMs: 0,
          breaksTaken: 0,
          lastAt: event.at,
        };
      case 'tick':
        return status === 'playing' ? count(state, event.at, event.heard) : state;
      case 'pause':
        return status === 'playing' ? { ...count(state, event.at), status: 'paused' } : state;
      case 'resume':
        return status === 'paused' ? { ...state, status: 'playing', lastAt: event.at } : state;
      case 'configure':
        return status === 'idle' || status === 'finished' ? state : { ...state, breakEveryMs: event.breakEveryMs };
      case 'break': {
        if (status !== 'playing') return state;
        const breaksTaken = state.breaksTaken + 1;
        const minutes = breaksTaken % rules.longBreakEvery === 0 ? rules.longBreakMinutes : rules.shortBreakMinutes;
        return { ...count(state, event.at), status: 'on-break', breaksTaken, endsAt: event.endsAt ?? event.at + minutes * MINUTE };
      }
      case 'end-break':
      case 'skip-break': {
        if (status !== 'on-break') return state;
        const { endsAt, ...rest } = state;
        // A skipped break does not count towards the long one.
        const breaksTaken = event.type === 'skip-break' ? rest.breaksTaken - 1 : rest.breaksTaken;
        return { ...rest, status: 'playing', breaksTaken, sinceBreakMs: 0, lastAt: event.at };
      }
      case 'end': {
        if (status === 'idle' || status === 'finished') return state;
        const s = status === 'playing' ? count(state, event.at) : state;
        return { status: 'finished', plannedMs: s.plannedMs, focusMs: s.focusMs, breaksTaken: s.breaksTaken };
      }
      case 'reset':
        return idle;
      default:
        return state;
    }
  };
}

export const planComplete = (s) => s.status === 'playing' && s.plannedMs !== null && s.focusMs >= s.plannedMs;

export function breakDue(s) {
  if (s.status !== 'playing' || !s.breakEveryMs || s.sinceBreakMs < s.breakEveryMs) return false;
  // No break when the session is about to end anyway.
  return s.plannedMs === null || s.plannedMs - s.focusMs > 10 * MINUTE;
}
