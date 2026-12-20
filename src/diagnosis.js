// Fit the single-worker latency curve using completed trials only.
export function forecast(trials, width) {
  const sample = trials.filter(t => !t.before.errors && !t.before.incorrect).slice(-60);
  const n = sample.length;
  if (n < 5) return null;
  const mean = fn => sample.reduce((sum, t) => sum + fn(t), 0) / n;
  const x = mean(t => t.width);
  const y = mean(t => t.before.p95);
  const variance = mean(t => (t.width - x) ** 2);
  if (!variance) return null;
  const slope = mean(t => (t.width - x) * (t.before.p95 - y)) / variance;
  const predict = w => y + slope * (w - x);
  const noise = Math.sqrt(mean(t => (t.before.p95 - predict(t.width)) ** 2));
  return { samples: n, expected: Math.round(predict(width)), tolerance: Math.ceil(Math.max(30, 3 * noise)) };
}

export function diagnose(data, model) {
  if ([data.normal, data.before, data.after].some(m => m.errors || m.incorrect || m.count !== 24)) return 'integrity failure';
  if (data.verdict === 'rollback') return 'recovery failed';
  if (model && data.before.p95 > model.expected + model.tolerance) return 'unexpected slowdown';
  return data.candidate === 4 ? 'worker queue' : 'light load';
}
