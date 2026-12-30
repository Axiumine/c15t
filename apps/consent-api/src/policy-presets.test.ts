// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { inspectPolicyRules, policyRulePresets } from '@c15t/backend';
import { POLICY_PRESETS, type PolicyPreset } from '@consent/shared';
import { afterAll, describe, expect, test } from 'vitest';
import { createSiteInstance } from './instance.js';
import { policyRulesFor } from './instance-checks.js';
import { siteRecord } from './testing/fakes.js';

/*
 * Which rule a visitor gets, asked of the real c15t: `/init` reads Cloudflare's country and region
 * headers and resolves the site's rules. It uses no database, so nothing here connects.
 */

const database = {
  url: 'postgres://c15t_api:pw@db.invalid:5432/consent',
  poolMax: 2,
  prepare: true,
  maxLifetimeSeconds: 300,
};

const instanceFor = (preset: PolicyPreset) =>
  createSiteInstance(siteRecord('shop', { policyPreset: preset }), {
    apiKey: 'k'.repeat(32),
    database,
  });

const worldOptIn = instanceFor('world-opt-in');
const worldMinimum = instanceFor('world-minimum');

afterAll(async () => {
  await Promise.all([worldOptIn.dispose(), worldMinimum.dispose()]);
});

interface Resolution {
  readonly status: string;
  readonly policyId: string;
  readonly matchedBy: string;
  readonly policy: {
    readonly model: string;
    readonly prompt: string;
    readonly privacySignals: { readonly gpc: { readonly denyCategories: string[] } };
  };
}

/** `location` is `CC` or `CC-REGION`; an empty string sends no geo header at all. */
async function resolve(
  instance: ReturnType<typeof instanceFor>,
  location: string,
): Promise<Resolution> {
  const [country = '', region] = location.split('-');
  const headers = new Headers();
  if (country !== '') headers.set('cf-ipcountry', country);
  if (region !== undefined) headers.set('cf-region-code', region);
  const response = await instance.handler(
    new Request('https://consent-api.invalid/s/shop/init', { headers }),
  );
  expect(response.status).toBe(200);
  return ((await response.json()) as { policyResolution: Resolution }).policyResolution;
}

describe('every preset', () => {
  test.each(POLICY_PRESETS)('%s is a rule pack c15t accepts, without a warning', (preset) => {
    const rules = policyRulesFor(siteRecord('shop', { policyPreset: preset }));
    expect(inspectPolicyRules(rules)).toEqual({ errors: [], warnings: [] });
  });
});

describe('world-opt-in', () => {
  test.each([
    ['DE', 'default'],
    ['US-TX', 'default'],
    ['ZA', 'default'],
    ['XX', 'default'],
    ['T1', 'default'],
    ['', 'fallback'],
  ])('asks "%s" to opt in', async (location, matchedBy) => {
    expect(await resolve(worldOptIn, location)).toMatchObject({
      status: 'matched',
      policyId: 'world_opt_in',
      matchedBy,
      policy: {
        model: 'opt-in',
        prompt: 'choice',
        privacySignals: { gpc: { denyCategories: ['marketing', 'measurement'] } },
      },
    });
  });

  test('keeps the proof and validity of europeOptIn, and is not a c15t factory', () => {
    const [rule] = policyRulesFor(siteRecord('shop', { policyPreset: 'world-opt-in' }));
    const europe = policyRulePresets.europeOptIn();
    expect(rule?.proof).toEqual(europe.proof);
    expect(rule?.validity).toEqual(europe.validity);
    expect(rule).not.toHaveProperty('legacyMaterial');
    // If c15t ever ships a `worldOptIn`, ours would hide it: decide then which one to use.
    expect(Object.keys(policyRulePresets)).not.toContain('worldOptIn');
  });
});

// The older presets ask `XX` and `T1` to opt in too, and leave other countries without a rule alone.
describe('the older presets', () => {
  test.each([
    ['eu-opt-in', 'world_none'],
    ['eu-us-opt-out', 'world_none'],
    ['global-preferences', 'world_opt_out_no_prompt'],
  ] as const)('%s treats "XX" and "T1" like a missing country header', async (preset, lastRule) => {
    const instance = instanceFor(preset);
    try {
      const missing = await resolve(instance, '');
      expect(missing).toMatchObject({ policyId: 'europe_opt_in', policy: { prompt: 'choice' } });
      for (const location of ['XX', 'T1']) {
        expect(await resolve(instance, location)).toEqual({ ...missing, matchedBy: 'country' });
      }
      expect(await resolve(instance, 'ZA')).toMatchObject({
        policyId: lastRule,
        matchedBy: 'default',
      });
    } finally {
      await instance.dispose();
    }
  });
});

describe('world-minimum', () => {
  test.each([
    ['DE', 'europe_opt_in', 'opt-in', 'choice'],
    ['CH', 'switzerland_opt_in', 'opt-in', 'choice'],
    ['BR', 'brazil_opt_in', 'opt-in', 'choice'],
    ['', 'europe_opt_in', 'opt-in', 'choice'],
    ['CA-QC', 'quebec_opt_in', 'opt-in', 'choice'],
    ['US-CA', 'us_privacy_states_opt_out', 'opt-out', 'none'],
    ['JP', 'japan_opt_out', 'opt-out', 'none'],
    ['AU', 'australia_opt_out', 'opt-out', 'none'],
    ['CA-ON', 'canada_opt_out', 'opt-out', 'notice'],
    ['ZA', 'world_opt_out_no_prompt', 'opt-out', 'none'],
  ])('resolves "%s" to %s (%s, prompt %s)', async (location, policyId, model, prompt) => {
    expect(await resolve(worldMinimum, location)).toMatchObject({
      status: 'matched',
      policyId,
      policy: { model, prompt },
    });
  });

  // Without Cloudflare's visitor location headers there is no region: the strictest rule applies.
  test.each(['US', 'CA'])('asks "%s" without a region to opt in', async (location) => {
    expect(await resolve(worldMinimum, location)).toMatchObject({
      policyId: 'europe_opt_in',
      matchedBy: 'fallback',
    });
  });

  // Cloudflare's codes for "no country data" and Tor. Apart from how the rule was found, the whole
  // answer (policy and fingerprints) must be the one of a request with no country header.
  test.each(['XX', 'T1'])('treats "%s" like a missing country header', async (location) => {
    const missing = await resolve(worldMinimum, '');
    expect(missing).toMatchObject({ policyId: 'europe_opt_in', policy: { prompt: 'choice' } });
    expect(await resolve(worldMinimum, location)).toEqual({ ...missing, matchedBy: 'country' });
  });
});
