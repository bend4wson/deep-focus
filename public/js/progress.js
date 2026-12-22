// Pure: the task list, experience points and levels.
import { recipe } from './recipe.js';

export const MAX_TASKS = 20;
export const MAX_TASK_LENGTH = 80;

export const newProgress = () => ({ focusMs: 0, tasks: 0 });

export const points = ({ focusMs, tasks }, rules = recipe) =>
  Math.floor(focusMs / 60_000) * rules.xpPerMinute + tasks * rules.xpPerTask;

/** Level 2 takes an hour, and each level takes an hour more than the one before. */
const reachedAt = (level) => 30 * level * (level - 1);

export function levelOf(progress, rules = recipe) {
  const total = points(progress, rules);
  let level = 1;
  while (reachedAt(level + 1) <= total) level++;
  const from = reachedAt(level);
  const to = reachedAt(level + 1);
  return { level, total, share: (total - from) / (to - from), left: to - total };
}

/** Ticking earns points only as fast as focusing allows, so splitting hairs into tasks gains nothing. */
export const mayEarn = (focusMs, earnedThisSession, rules = recipe) =>
  earnedThisSession < 1 + Math.floor(focusMs / (rules.minutesPerPaidTask * 60_000));

export function addTask(tasks, text, id) {
  const clean = text.trim().replace(/\s+/g, ' ').slice(0, MAX_TASK_LENGTH);
  if (!clean || tasks.length >= MAX_TASKS) return tasks;
  return [...tasks, { id, text: clean, done: false, paid: false }];
}

/** Returns the new list, and whether this tick earned points. A task pays once, however often it is ticked. */
export function setDone(tasks, id, done, canEarn) {
  const task = tasks.find((t) => t.id === id);
  if (!task) return { tasks, earned: false };
  const earned = done && !task.paid && canEarn;
  return { tasks: tasks.map((t) => (t === task ? { ...t, done, paid: t.paid || earned } : t)), earned };
}
