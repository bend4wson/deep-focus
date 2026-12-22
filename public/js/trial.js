// Pure blind-test bookkeeping.
// trial = { pending: condition|null, bag: condition[], results: [], ended: boolean }
import { recipe } from './recipe.js';

export const CONDITIONS = Object.freeze(['off', '8', '16']);

export const newTrial = () => ({ pending: null, bag: [], results: [], ended: false });

export const isComplete = (trial, rules = recipe) =>
  CONDITIONS.every((c) => trial.results.filter((r) => r.condition === c).length >= rules.trialPerCondition);

export const isRevealed = (trial, rules = recipe) => trial.ended || isComplete(trial, rules);

/** Keeps the pending condition until a session is rated, so blocks stay balanced. */
export function assign(trial, rng, rules = recipe) {
  if (trial.pending || isRevealed(trial, rules)) return trial;
  const bag = trial.bag.length ? [...trial.bag] : shuffle(CONDITIONS, rng);
  const pending = bag.pop();
  return { ...trial, pending, bag };
}

/** The pulses were changed mid-session, so the hidden condition could be compared. Draw a new one, keeping the balance. */
export const unblind = (trial, rng) =>
  trial.pending ? { ...trial, pending: null, bag: shuffle([...trial.bag, trial.pending, ...CONDITIONS], rng) } : trial;

export const canRate = (focusMs, rules = recipe) => focusMs >= rules.trialMinMinutes * 60_000;

export function rate(trial, { focus, drifted, guess, focusMs, date, mode, depth }, rules = recipe) {
  const valid =
    Number.isInteger(focus) && focus >= 1 && focus <= 7 &&
    Number.isInteger(drifted) && drifted >= 0 &&
    CONDITIONS.includes(guess);
  if (!trial.pending || !valid || !canRate(focusMs, rules) || isRevealed(trial, rules)) return trial;
  const result = {
    condition: trial.pending, focus, drifted, guess,
    minutes: Math.round(focusMs / 60_000), date, mode, depth,
  };
  return { ...trial, pending: null, results: [...trial.results, result] };
}

export const endTrial = (trial) => ({ ...trial, pending: null, ended: true });

/** Safe to show at any time: a single total says nothing about which condition ran. */
export const progress = (trial, rules = recipe) => ({
  rated: trial.results.length,
  total: rules.trialPerCondition * CONDITIONS.length,
  perCondition: rules.trialPerCondition,
});

export function results(trial, rules = recipe) {
  if (!isRevealed(trial, rules)) return null;
  const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const conditions = CONDITIONS.map((condition) => {
    const own = trial.results.filter((r) => r.condition === condition);
    return { condition, sessions: own.length, focus: mean(own.map((r) => r.focus)), drifted: mean(own.map((r) => r.drifted)) };
  });
  const n = trial.results.length;
  const correct = trial.results.filter((r) => r.guess === r.condition).length;
  // Two standard errors around chance (one in three).
  const margin = n ? 2 * Math.sqrt(2 / 9 / n) : 1;
  const rateCorrect = n ? correct / n : null;
  const guessing = !n || n < 15 ? 'too-few' : rateCorrect > 1 / 3 + margin ? 'above-chance' : 'chance';
  return { complete: isComplete(trial, rules), conditions, sessions: n, guessRate: rateCorrect, guessing };
}

function shuffle(items, rng) {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
