const LOOKUPS_PER_TRIAL = 24;
const MAX_P95_RATIO = 0.8; // At least 20% improvement.

function isValidLatency(value) {
  return Number.isFinite(value) && value > 0;
}

export function diagnoseIncident(before) {
  if (before.offline || before.errors > 0) {
    return "crash";
  }

  // Database latency takes priority over queue congestion.
  if (before.dbMs >= 40) {
    return "database";
  }

  if (before.depth >= 2 && before.wait >= 30) {
    return "queue";
  }

  return "healthy";
}

export function acceptChange(before, after) {
  // Both trials must contain exactly 24 lookups.
  if (
    before.count !== LOOKUPS_PER_TRIAL ||
    after.count !== LOOKUPS_PER_TRIAL
  ) {
    return false;
  }

  // Reject unavailable, incorrect, or invalid results.
  if (
    after.offline ||
    after.errors !== 0 ||
    after.incorrect !== 0 ||
    !isValidLatency(after.p95)
  ) {
    return false;
  }

  // Offline recovery needs no latency comparison.
  if (before.offline) {
    return true;
  }

  return (
    isValidLatency(before.p95) &&
    after.p95 <= before.p95 * MAX_P95_RATIO
  );
}
