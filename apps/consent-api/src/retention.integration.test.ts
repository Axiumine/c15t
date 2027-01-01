// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { randomBytes } from 'node:crypto';
import { afterAll, describe, expect, test } from 'vitest';
import { purgeExpired } from './retention.js';
import { deleteTenantData, integrationEnv, testPool } from './testing/db.js';

/*
 * The purge statements against the real c15t schema. The purge is not limited to a tenant, so the
 * old rows are dated 1900 and the period is the longest one (100 years): nothing else qualifies.
 */

const env = integrationEnv();
// Not named `consent-api*`: the failover test in integration.test.ts, which runs in parallel,
// terminates every backend with that prefix.
const sql = testPool(env.c15tUrl, 'retention-test');
const tenant = `t-${randomBytes(4).toString('hex')}-ret`;
const OLD = '1900-01-01 00:00:00';
const NEW = new Date().toISOString();
const id = (name: string) => `${tenant}-${name}`;

const domain = () => sql`
  insert into c15t.domain (id, name, "tenantId", "createdAt", "updatedAt")
  values (${id('domain')}, ${id('domain')}, ${tenant}, ${OLD}, ${OLD})`;
const subject = (name: string) => sql`
  insert into c15t.subject (id, "tenantId", "createdAt", "updatedAt")
  values (${id(name)}, ${tenant}, ${OLD}, ${OLD})`;
const decision = (name: string) => sql`
  insert into c15t."runtimePolicyDecision"
    (id, "tenantId", "policyId", fingerprint, "matchedBy", model, "dedupeKey", "createdAt")
  values (${id(name)}, ${tenant}, 'p', 'f', 'default', 'opt-in', ${id(name)}, ${OLD})`;
const consent = (name: string, owner: string, used: string, givenAt: string) => sql`
  insert into c15t.consent
    (id, "subjectId", "domainId", "purposeIds", "runtimePolicyDecisionId", "tenantId", "givenAt")
  values (${id(name)}, ${id(owner)}, ${id('domain')}, '[]'::json, ${id(used)}, ${tenant}, ${givenAt})`;
const auditEntry = (name: string, owner: string, createdAt: string) => sql`
  insert into c15t."auditLog"
    (id, "entityType", "entityId", "actionType", "subjectId", "tenantId", "createdAt")
  values (${id(name)}, 'consent', 'x', 'create', ${id(owner)}, ${tenant}, ${createdAt})`;

const remaining = async (table: string): Promise<string[]> => {
  const rows = await sql<{ id: string }[]>`
    select id from c15t.${sql(table)} where "tenantId" = ${tenant} order by id`;
  return rows.map((row) => row.id);
};

afterAll(async () => {
  await deleteTenantData(sql, [tenant]);
  await sql.end({ timeout: 5 });
});

describe('purgeExpired on the c15t schema', () => {
  test('deletes what is older than the period and keeps what something still needs', async () => {
    await domain();
    await subject('gone');
    await subject('returning');
    await subject('audited');
    await decision('unused');
    await decision('shared');
    await consent('old', 'gone', 'unused', OLD);
    await consent('older', 'returning', 'shared', OLD);
    await consent('recent', 'returning', 'shared', NEW);
    await auditEntry('audit-old', 'gone', OLD);
    await auditEntry('audit-recent', 'audited', NEW);

    const counts = await purgeExpired(sql, 1200);

    expect(counts.consents).toBeGreaterThanOrEqual(2);
    await expect(remaining('consent')).resolves.toEqual([id('recent')]);
    await expect(remaining('auditLog')).resolves.toEqual([id('audit-recent')]);
    await expect(remaining('subject')).resolves.toEqual([id('audited'), id('returning')]);
    await expect(remaining('runtimePolicyDecision')).resolves.toEqual([id('shared')]);
    await expect(remaining('domain')).resolves.toEqual([id('domain')]);
  });
});
