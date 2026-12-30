// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { type C15TOptions, policyMatchers, policyRulePresets } from '@c15t/backend';
import { domainsSchema, POLICY_PRESET_RULES } from '@consent/shared';
import { SiteConfigError } from './errors.js';
import type { SiteRecord } from './site-store.js';

type PolicyRules = NonNullable<NonNullable<C15TOptions['manifest']>['policyRules']>;

/**
 * In c15t 3.2.2 an empty `trustedOrigins` lets no cross-origin browser read the answers (CORS) but
 * accepts a consent save for any `domain`, and `*` and `*.example.com` are honoured by both checks. The platform allows neither an empty list nor a wildcard
 * (CLAUDE.md "Multi-tenancy"), whatever the database says.
 */
export function assertTrustedOrigins(siteKey: string, origins: readonly string[]): string[] {
  if (origins.length === 0) {
    throw new SiteConfigError(siteKey, 'trustedOrigins must not be empty');
  }
  if (origins.some((origin) => origin.includes('*'))) {
    throw new SiteConfigError(siteKey, 'trustedOrigins must not contain wildcards');
  }
  const parsed = domainsSchema.safeParse([...origins]);
  if (!parsed.success) {
    throw new SiteConfigError(siteKey, 'trustedOrigins contains an invalid host name');
  }
  return parsed.data;
}

/**
 * The rule of the `world-opt-in` preset. c15t ships no rule that asks every visitor to opt in, so
 * this one is built from its public API. It matches as default and as fallback, so every known and
 * unknown location gets it. Proof and validity are those of c15t's `europeOptIn`; GPC is mapped as
 * in its US state rules.
 */
function worldOptIn(): PolicyRules[number] {
  return {
    id: 'world_opt_in',
    match: policyMatchers.merge(policyMatchers.default(), policyMatchers.fallback()),
    model: 'opt-in',
    prompt: 'choice',
    privacySignals: { gpc: { denyCategories: ['marketing', 'measurement'] } },
    proof: { storeIp: true, storeLanguage: true, storeUserAgent: true },
    validity: { choiceDays: 365 },
  };
}

/**
 * `europeOptIn` as every preset uses it: it also matches Cloudflare's `XX` (no country data) and
 * `T1` (Tor). c15t takes those for ordinary countries, which would give them the last rule of the
 * preset, with no banner. Everything but the matcher is c15t's, so they get the same policy as a
 * request with no country header, and the fingerprints stay those of `europeOptIn`.
 */
function europeOptInOrNoCountry(): PolicyRules[number] {
  const europe = policyRulePresets.europeOptIn();
  return {
    ...europe,
    match: policyMatchers.merge(europe.match, policyMatchers.countries(['XX', 'T1'])),
  };
}

export function policyRulesFor(site: SiteRecord): PolicyRules {
  const presets = new Map<string, () => PolicyRules[number]>([
    ...Object.entries(policyRulePresets),
    ['worldOptIn', worldOptIn],
    ['europeOptInOrNoCountry', europeOptInOrNoCountry],
  ]);
  return POLICY_PRESET_RULES[site.policyPreset].map((name) => {
    const rule = presets.get(name);
    if (rule === undefined) {
      throw new SiteConfigError(site.key, `Unknown policy rule preset "${name}"`);
    }
    return rule();
  });
}
