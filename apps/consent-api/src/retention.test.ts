// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import type postgres from 'postgres';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PURGE_BATCH, purgeExpired, startRetention } from './retention.js';

const DAY = 24 * 60 * 60_000;
const NOTHING = { consents: 0, auditEntries: 0, subjects: 0, policyDecisions: 0 };

/** Stands in for the pool: `counts` are the row counts of the statements, in order, then 0. */
function fakeSql(...counts: number[]) {
  const query = vi.fn((_text: TemplateStringsArray, ..._values: unknown[]) =>
    Promise.resolve({ count: counts.shift() ?? 0 }),
  );
  return { query, sql: query as unknown as postgres.Sql };
}

const logger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('purgeExpired', () => {
  test('repeats a table while its batches come back full', async () => {
    const { query, sql } = fakeSql(PURGE_BATCH, 3, 2, 1, 4);
    await expect(purgeExpired(sql, 72)).resolves.toEqual({
      consents: PURGE_BATCH + 3,
      auditEntries: 2,
      subjects: 1,
      policyDecisions: 4,
    });
    expect(query).toHaveBeenCalledTimes(5);
    expect(query.mock.calls[0]?.slice(1)).toEqual([72, PURGE_BATCH]);
  });

  test('does nothing once stopped', async () => {
    const { query, sql } = fakeSql();
    await expect(purgeExpired(sql, 72, () => true)).resolves.toEqual(NOTHING);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('startRetention', () => {
  test('without a period, never touches the database', async () => {
    const { query, sql } = fakeSql();
    const retention = startRetention(sql, undefined, logger());
    await vi.advanceTimersByTimeAsync(2 * DAY);
    await retention.stop();
    expect(query).not.toHaveBeenCalled();
  });

  test('purges a minute after start, then daily, until stopped', async () => {
    const { query, sql } = fakeSql();
    const log = logger();
    const retention = startRetention(sql, 72, log);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(query).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(log.info).toHaveBeenCalledExactlyOnceWith('retention purge done', {
      months: 72,
      ...NOTHING,
    });
    await vi.advanceTimersByTimeAsync(DAY);
    expect(log.info).toHaveBeenCalledTimes(2);
    await retention.stop();
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(log.info).toHaveBeenCalledTimes(2);
  });

  test('logs a failed pass and tries again the next day', async () => {
    const { query, sql } = fakeSql();
    query.mockRejectedValueOnce(new Error('failover'));
    const log = logger();
    const retention = startRetention(sql, 72, log);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(log.error).toHaveBeenCalledExactlyOnceWith(
      'retention purge failed',
      expect.objectContaining({ message: 'failover' }),
    );
    await vi.advanceTimersByTimeAsync(DAY);
    expect(log.info).toHaveBeenCalledTimes(1);
    await retention.stop();
  });

  test('stop waits for the pass in flight, which schedules no other', async () => {
    const { query, sql } = fakeSql();
    let finish: (result: { count: number }) => void = () => {};
    query.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const log = logger();
    const retention = startRetention(sql, 72, log);
    await vi.advanceTimersByTimeAsync(60_000);
    const stopping = retention.stop();
    finish({ count: 0 });
    await stopping;
    expect(query).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
