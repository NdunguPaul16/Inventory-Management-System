/**
 * An independent scheduler can evaluate one expected run using its own durable state.
 * Pure decision only. Does not assume any transport, clock, deployment or credentials.
 */
type Alert = 'warning' | 'failure' | 'discrepancy' | 'recovery';
type ExpectedRun = {
  scheduledAtMs: number;
  startedAtMs?: number;
  lastAlert?: Alert;
} & (
  | { finishedAtMs?: undefined; outcome?: undefined }
  | { finishedAtMs: number; outcome: 'clean' | 'discrepancy' | 'failure' }
);

export function watchdogOutcome(
  nowMs: number,
  run: ExpectedRun,
  thresholds: { warningMs: number; criticalMs: number },
): Alert | undefined {
  const { scheduledAtMs, startedAtMs, finishedAtMs, lastAlert, outcome } = run;
  const { warningMs, criticalMs } = thresholds;
  if (
    ![nowMs, scheduledAtMs, warningMs, criticalMs].every(Number.isSafeInteger) ||
    warningMs <= 0 ||
    criticalMs <= warningMs ||
    scheduledAtMs < 0 ||
    nowMs < 0 ||
    (startedAtMs !== undefined &&
      (!Number.isSafeInteger(startedAtMs) || startedAtMs < scheduledAtMs || startedAtMs > nowMs)) ||
    (finishedAtMs !== undefined &&
      (!Number.isSafeInteger(finishedAtMs) ||
        finishedAtMs < (startedAtMs ?? scheduledAtMs) ||
        finishedAtMs > nowMs))
  ) {
    throw new RangeError('Check the run timestamps and alert thresholds');
  }
  if (finishedAtMs !== undefined) {
    if (outcome === 'clean') return lastAlert && lastAlert !== 'recovery' ? 'recovery' : undefined;
    return lastAlert === outcome ? undefined : outcome;
  }
  // Count from the scheduled time even if the job never started or started late.
  const elapsed = nowMs - scheduledAtMs;
  if (elapsed >= criticalMs && lastAlert !== 'failure') return 'failure';
  if (elapsed >= warningMs && !lastAlert) return 'warning';
  return undefined;
}
