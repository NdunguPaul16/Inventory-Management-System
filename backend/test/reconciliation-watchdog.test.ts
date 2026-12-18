import { describe, it, expect, vi } from 'vitest';
import { watchdogOutcome } from '../src/jobs/reconciliation-watchdog.js';

const limits = { warningMs: 15 * 60000, criticalMs: 30 * 60000 };
const expected = { scheduledAtMs: 100 };
const warning = expected.scheduledAtMs + limits.warningMs;
const critical = expected.scheduledAtMs + limits.criticalMs;
describe('independent reconciliation monitor decisions', () => {
  it('checks missing and stalled runs from schedule and suppresses a repeated alert', () => {
    expect(watchdogOutcome(0, expected, limits)).toBeUndefined();
    expect(watchdogOutcome(warning - 1, expected, limits)).toBeUndefined();
    expect(watchdogOutcome(warning, expected, limits)).toBe('warning');
    expect(
      watchdogOutcome(warning + 1, { ...expected, lastAlert: 'warning' }, limits),
    ).toBeUndefined();
    expect(watchdogOutcome(critical, expected, limits)).toBe('failure');
    const delayed = { ...expected, startedAtMs: warning };
    expect(watchdogOutcome(critical, { ...delayed, lastAlert: 'warning' }, limits)).toBe('failure');
    expect(
      watchdogOutcome(critical + 1, { ...delayed, lastAlert: 'failure' }, limits),
    ).toBeUndefined();
  });
  it('reports drift or a job failure and requires a confirmed clean result for recovery', () => {
    const done = { ...expected, finishedAtMs: critical };
    for (const outcome of ['discrepancy', 'failure'] as const) {
      expect(watchdogOutcome(critical, { ...done, outcome, lastAlert: 'warning' }, limits)).toBe(
        outcome,
      );
      expect(
        watchdogOutcome(critical, { ...done, outcome, lastAlert: outcome }, limits),
      ).toBeUndefined();
    }
    const clean = { ...done, outcome: 'clean' as const };
    expect(watchdogOutcome(critical, clean, limits)).toBeUndefined();
    for (const lastAlert of ['warning', 'failure', 'discrepancy'] as const)
      expect(watchdogOutcome(critical, { ...clean, lastAlert }, limits)).toBe('recovery');
    expect(watchdogOutcome(critical, { ...clean, lastAlert: 'recovery' }, limits)).toBeUndefined();
  });
  it('rejects impossible time order and inconsistent limits', () => {
    expect(() =>
      watchdogOutcome(critical, { ...expected, startedAtMs: critical + 1 }, limits),
    ).toThrow(RangeError);
    expect(() =>
      watchdogOutcome(
        critical,
        { ...expected, startedAtMs: warning, finishedAtMs: warning - 1, outcome: 'clean' },
        limits,
      ),
    ).toThrow(RangeError);
    expect(() => watchdogOutcome(NaN, expected, limits)).toThrow(RangeError);
    expect(() => watchdogOutcome(critical, expected, { warningMs: 2, criticalMs: 1 })).toThrow(
      RangeError,
    );
  });
});

// A disposable scheduler and transport. A real deployment needs durable acknowledgements.
describe('independent delivery rehearsal', () => {
  type Signal = NonNullable<ReturnType<typeof watchdogOutcome>>;
  type Run = Parameters<typeof watchdogOutcome>[1];
  type Envelope = { scheduledAtMs: number; signal: Signal };

  function monitor(send: (message: Envelope) => Promise<void>) {
    const acknowledged = new Map<number, Signal>();
    const inFlight = new Set<number>();
    return async (now: number, run: Run) => {
      const key = run.scheduledAtMs;
      if (inFlight.has(key)) return 'busy';
      const signal = watchdogOutcome(now, { ...run, lastAlert: acknowledged.get(key) }, limits);
      if (!signal) return 'quiet';
      inFlight.add(key);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          send({ scheduledAtMs: key, signal }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('timeout')), 1000);
          }),
        ]);
        acknowledged.set(key, signal);
        return 'delivered';
      } catch {
        return 'retry';
      } finally {
        clearTimeout(timer);
        inFlight.delete(key);
      }
    };
  }
  it('retries after failure and a missing acknowledgement with the same safe delivery key', async () => {
    vi.useFakeTimers();
    try {
      const send = vi
        .fn<(message: Envelope) => Promise<void>>()
        .mockRejectedValueOnce(new Error('provider detail'))
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue(undefined);
      const tick = monitor(send);
      const missing = { ...expected, diagnostics: 'private fixture' };
      expect(await tick(warning, missing)).toBe('retry');
      const pending = tick(warning + 1, missing);
      expect(await tick(warning + 2, missing)).toBe('busy');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBe('retry');
      expect(await tick(warning + 2000, missing)).toBe('delivered');
      expect(await tick(warning + 3000, missing)).toBe('quiet');
      expect(send.mock.calls).toEqual(Array(3).fill([{ ...expected, signal: 'warning' }]));
    } finally {
      vi.useRealTimers();
    }
  });
  it('escalates a missed run, reports drift and acknowledges clean recovery once per schedule', async () => {
    const delivered: Envelope[] = [];
    const tick = monitor(async (message) => {
      delivered.push(message);
    });
    await tick(warning, expected);
    await tick(critical, expected);
    const completed = { ...expected, finishedAtMs: critical + 5 };
    await tick(critical + 5, { ...completed, outcome: 'discrepancy' });
    await tick(critical + 6, { ...completed, outcome: 'discrepancy' });
    const rerun = { ...expected, finishedAtMs: critical + 10, outcome: 'clean' as const };
    await tick(critical + 10, rerun);
    await tick(critical + 11, rerun);
    const later = { scheduledAtMs: critical + 100 };
    await tick(later.scheduledAtMs + limits.criticalMs, later);
    expect(delivered).toEqual([
      { ...expected, signal: 'warning' },
      { ...expected, signal: 'failure' },
      { ...expected, signal: 'discrepancy' },
      { ...expected, signal: 'recovery' },
      { ...later, signal: 'failure' },
    ]);
  });
});
