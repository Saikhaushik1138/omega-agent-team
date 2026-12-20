// A narrow, deterministic grammar for the keyless providers. Ordinary prose is not a task.
export function extractTasks(notes) {
  const tasks = new Map();
  for (const raw of notes.split('\n')) {
    const line = raw.trim().replaceAll(/\s+/gu, ' ');
    const item = line.replace(/^[-*+] /u, '');
    const text = item.replace(/^(?:\[ \]|(?:todo|task)\b:?)/iu, '').trim();
    if (!text || text === line || /^\[x\]/iu.test(text)) continue;

    const key = text.toLowerCase();
    if (!tasks.has(key)) tasks.set(key, text);
  }
  return JSON.stringify([...tasks.values()]);
}

function priorityOf(task) {
  const tag = /^\[(high|normal|low)\]/iu.exec(task);
  if (tag) return tag[1].toLowerCase();
  if (/\b(?:urgent|asap|today|overdue)\b/iu.test(task)) return 'high';
  if (/\b(?:later|someday|optional)\b/iu.test(task)) return 'low';
  return 'normal';
}

export function planTasks(handoff) {
  const groups = { high: [], normal: [], low: [] };
  for (const task of JSON.parse(handoff)) {
    const text = task.replace(/^\[(?:high|normal|low)\]/iu, '').trim();
    if (text) groups[priorityOf(task)].push(`- [ ] ${text}`);
  }

  const sections = [];
  for (const [priority, items] of Object.entries(groups)) {
    const title = priority[0].toUpperCase() + priority.slice(1);
    if (items.length) sections.push(`## ${title} priority\n\n${items.join('\n')}`);
  }
  return sections.join('\n\n') || 'No open tasks.';
}
