import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractUsageData, resolveUsagePaces } from '../lib/quota.mjs';

describe('quota collector', () => {
  it('captured agy v1.6.5 payload with model.quota_bucket gemini-5h -> selects gemini buckets and reset times', () => {
    const now = Date.UTC(2026, 11, 29, 20, 31, 50);
    const stdin = {
      model: { id: 'gemini-4-neon-high', display_name: 'Gemini Neon (High)', quota_bucket: 'gemini-5h' },
      quota: {
        '3p-5h': { remaining_fraction: 1 },
        '3p-weekly': { remaining_fraction: 1 },
        'gemini-5h': { remaining_fraction: 0.8666731, reset_time: '2026-12-30T01:12:22Z', reset_in_seconds: 16832 },
        'gemini-weekly': { remaining_fraction: 0.9661016, reset_time: '2027-01-05T20:12:22Z', reset_in_seconds: 603632 },
      },
    };

    const usage = extractUsageData(stdin, now);

    assert.equal(usage.fiveHour, 13);
    assert.equal(usage.sevenDay, 3);
    assert.equal(usage.fiveHourResetAt.toISOString(), '2026-12-30T01:12:22.000Z');
    assert.equal(usage.sevenDayResetAt.toISOString(), '2027-01-05T20:12:22.000Z');
  });

  it('model.quota_bucket 3p-5h with unused bucket (no reset fields) -> selects 3p buckets cleanly', () => {
    const now = Date.UTC(2026, 11, 29, 20, 0, 0);
    const stdin = {
      model: { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', quota_bucket: '3p-5h' },
      quota: {
        '3p-5h': { remaining_fraction: 1 },
        '3p-weekly': { remaining_fraction: 0.4, reset_in_seconds: 86400 },
        'gemini-5h': { remaining_fraction: 0.5, reset_in_seconds: 3600 },
      },
    };

    const usage = extractUsageData(stdin, now);

    assert.equal(usage.fiveHour, 0);
    assert.equal(usage.fiveHourResetAt, null);
    assert.equal(usage.sevenDay, 60);
    assert.equal(usage.sevenDayResetAt.getTime(), now + 86400 * 1000);
  });

  it('missing model.quota_bucket -> falls back by model name regex', () => {
    const now = Date.UTC(2026, 11, 29, 20, 0, 0);
    const stdin = {
      model: { display_name: 'Claude Sonnet 5.5' },
      quota: {
        'gemini-5h': { remaining_fraction: 0.9, reset_in_seconds: 7200 },
        '3p-5h': { remaining_fraction: 0.25, reset_in_seconds: 3600 },
      },
    };

    const usage = extractUsageData(stdin, now);

    assert.equal(usage.fiveHour, 75);
  });

  it('weekly usage at or above threshold -> resolveUsagePaces sets showSevenDay true', () => {
    const now = Date.UTC(2026, 11, 29, 20, 0, 0);
    const usage = {
      fiveHour: 20,
      sevenDay: 82,
      fiveHourResetAt: new Date(now + 3 * 3600 * 1000),
      sevenDayResetAt: new Date(now + 2 * 86400 * 1000),
    };

    const below = resolveUsagePaces({ ...usage, sevenDay: 50 }, { sevenDayThreshold: 80, usagePace: false }, now);
    const above = resolveUsagePaces(usage, { sevenDayThreshold: 80, usagePace: false }, now);

    assert.equal(below.showSevenDay, false);
    assert.equal(above.showSevenDay, true);
  });
});
