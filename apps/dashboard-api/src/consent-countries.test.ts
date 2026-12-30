// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { expect, test } from 'vitest';
import { tenantScope } from './authz.js';
import { consentStats } from './c15t-read.js';
import type { ConsentFixture } from './testing/environment.js';
import { describeEnvironments } from './testing/suite.js';

describeEnvironments('consent-countries', ({ env }) => {
  test('countries rank by consents, and "no country data" counts as unknown', async () => {
    const tenant = `${env().prefix}-tenant`;
    const from = (n: string, countryCode?: string): ConsentFixture => ({
      tenantId: tenant,
      subjectId: `${env().prefix}-sub-${n}`,
      domain: 'd.example.test',
      givenAt: '2026-03-02 10:00:00',
      ...(countryCode === undefined ? {} : { countryCode }),
    });
    await env().seedConsents([
      from('d1', 'IT'),
      from('d2', 'IT'),
      from('d3', 'IT'),
      from('d4', 'XX'),
      from('d5'),
      from('d6', 'T1'),
    ]);
    const stats = await consentStats(env().pools.analytics, tenantScope([tenant]), {
      from: new Date('2026-03-01T00:00:00Z'),
      to: new Date('2026-03-03T00:00:00Z'),
    });
    expect(stats.countries).toEqual([
      { country: 'IT', consents: 3 },
      { country: 'unknown', consents: 2 },
      { country: 'T1', consents: 1 },
    ]);
  });
});
