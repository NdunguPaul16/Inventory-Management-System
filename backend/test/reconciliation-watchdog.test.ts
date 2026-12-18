import { describe, it, expect } from 'vitest';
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
