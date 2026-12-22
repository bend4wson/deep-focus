// Pure: the task list.
export const MAX_TASKS = 20;
export const MAX_TASK_LENGTH = 80;

export function addTask(tasks, text, id) {
  const clean = text.trim().replace(/\s+/g, ' ').slice(0, MAX_TASK_LENGTH);
  if (!clean || tasks.length >= MAX_TASKS) return tasks;
  return [...tasks, { id, text: clean, done: false }];
}

export const setDone = (tasks, id, done) => tasks.map((t) => (t.id === id ? { ...t, done } : t));
