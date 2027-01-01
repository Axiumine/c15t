// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import type postgres from 'postgres';
import { errorFields, type Logger } from './log.js';

/*
 * Deletes consent records older than CONSENT_RETENTION_MONTHS, for every site, disabled ones too
 * (docs/decisions.md D6). It runs in consent-api because only `c15t_api` may write the `c15t`
 * schema. Site configuration (domain, consentPolicy, consentPurpose) is never touched.
 */

const FIRST_RUN_MS = 60_000;
const INTERVAL_MS = 24 * 60 * 60_000;
/** Rows per statement, so a purge never holds many row locks at once. */
export const PURGE_BATCH = 1000;

// Deletion order: consent rows reference subjects and policy decisions.
const NAMES = ['consents', 'auditEntries', 'subjects', 'policyDecisions'] as const;

type Step = (sql: postgres.Sql, months: number) => Promise<{ readonly count: number }>;

// c15t stores UTC in `timestamp without time zone` columns, hence `now() at time zone 'utc'`.
const STEPS = {
  consents: (sql, months) => sql`
    delete from c15t.consent where id in (
      select id from c15t.consent
      where "givenAt" < (now() at time zone 'utc') - make_interval(months => ${months}::int)
      limit ${PURGE_BATCH}::int)`,
  auditEntries: (sql, months) => sql`
    delete from c15t."auditLog" where id in (
      select id from c15t."auditLog"
      where "createdAt" < (now() at time zone 'utc') - make_interval(months => ${months}::int)
      limit ${PURGE_BATCH}::int)`,
  // A subject goes only when nothing is left that belongs to it.
  subjects: (sql, months) => sql`
    delete from c15t.subject where id in (
      select s.id from c15t.subject s
      where s."updatedAt" < (now() at time zone 'utc') - make_interval(months => ${months}::int)
        and not exists (select 1 from c15t.consent c where c."subjectId" = s.id)
        and not exists (select 1 from c15t."auditLog" a where a."subjectId" = s.id)
      limit ${PURGE_BATCH}::int)`,
  // c15t reuses a decision for later consents, so age alone is not enough.
  policyDecisions: (sql, months) => sql`
    delete from c15t."runtimePolicyDecision" where id in (
      select d.id from c15t."runtimePolicyDecision" d
      where d."createdAt" < (now() at time zone 'utc') - make_interval(months => ${months}::int)
        and not exists (select 1 from c15t.consent c where c."runtimePolicyDecisionId" = d.id)
      limit ${PURGE_BATCH}::int)`,
} satisfies Record<(typeof NAMES)[number], Step>;

export type PurgeCounts = Record<(typeof NAMES)[number], number>;

/** One pass over every table, in batches, until nothing older than the period is left. */
export async function purgeExpired(
  sql: postgres.Sql,
  months: number,
  stopped: () => boolean = () => false,
): Promise<PurgeCounts> {
  const counts: PurgeCounts = { consents: 0, auditEntries: 0, subjects: 0, policyDecisions: 0 };
  for (const name of NAMES) {
    let deleted = PURGE_BATCH;
    while (deleted === PURGE_BATCH && !stopped()) {
      // eslint-disable-next-line security/detect-object-injection -- `name` comes from the constant NAMES
      ({ count: deleted } = await STEPS[name](sql, months));
      // eslint-disable-next-line security/detect-object-injection -- `name` comes from the constant NAMES
      counts[name] += deleted;
    }
  }
  return counts;
}

export interface Retention {
  /** Cancels the schedule and waits for the batch in flight. */
  stop: () => Promise<void>;
}

/**
 * Purges a minute after start and then daily. Without `months` nothing is ever deleted. A failed
 * pass (a failover, say) is logged and left to the next one: every statement is safe to repeat.
 */
export function startRetention(
  sql: postgres.Sql,
  months: number | undefined,
  log: Logger,
): Retention {
  if (months === undefined) return { stop: () => Promise.resolve() };

  let stopped = false;
  let running = Promise.resolve();
  let timer: NodeJS.Timeout;

  const run = async (): Promise<void> => {
    try {
      const counts = await purgeExpired(sql, months, () => stopped);
      log.info('retention purge done', { months, ...counts });
    } catch (error) {
      log.error('retention purge failed', errorFields(error));
    }
    if (!stopped) schedule(INTERVAL_MS);
  };
  const schedule = (delay: number): void => {
    timer = setTimeout(() => {
      running = run();
    }, delay);
    timer.unref();
  };

  schedule(FIRST_RUN_MS);
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      return running;
    },
  };
}
