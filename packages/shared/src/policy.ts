// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { z } from 'zod';

export const POLICY_PRESETS = [
  'eu-opt-in',
  'eu-us-opt-out',
  'global-preferences',
  'world-opt-in',
  'world-minimum',
] as const;
export const policyPresetSchema = z.enum(POLICY_PRESETS);
export type PolicyPreset = z.infer<typeof policyPresetSchema>;
export const DEFAULT_POLICY_PRESET: PolicyPreset = 'eu-opt-in';

/**
 * Names of the rule factories that make up each preset, in match order: the `policyRulePresets`
 * factories of @c15t/backend, plus `worldOptIn` and `europeOptInOrNoCountry`, which consent-api
 * builds itself because c15t ships no such rule. `europeOptInOrNoCountry` is `europeOptIn`, also for
 * Cloudflare's `XX` (no country data) and `T1` (Tor). consent-api builds `manifest.policyRules` from
 * this list. Starting points only: which laws apply to a website is a legal decision (docs/status.md, "Open questions").
 */
export const POLICY_PRESET_RULES: Readonly<Record<PolicyPreset, readonly string[]>> = {
  'eu-opt-in': ['europeOptInOrNoCountry', 'worldNone'],
  'eu-us-opt-out': ['europeOptInOrNoCountry', 'quebecOptIn', 'usPrivacyStatesOptOut', 'worldNone'],
  'global-preferences': [
    'europeOptInOrNoCountry',
    'quebecOptIn',
    'usPrivacyStatesOptOut',
    'worldOptOutNoPrompt',
  ],
  'world-opt-in': ['worldOptIn'],
  // Only the countries c15t has a rule for. Every other known location gets the last entry.
  'world-minimum': [
    'europeOptInOrNoCountry',
    'quebecOptIn',
    'switzerlandOptIn',
    'turkeyOptIn',
    'brazilOptIn',
    'chinaOptIn',
    'indiaOptIn',
    'southKoreaOptIn',
    'vietnamOptIn',
    'thailandOptIn',
    'indonesiaOptIn',
    'philippinesOptIn',
    'singaporeOptIn',
    'malaysiaOptIn',
    'bruneiOptIn',
    'laosOptIn',
    'saudiArabiaOptIn',
    'uaeOptIn',
    'usPrivacyStatesOptOut',
    'japanOptOut',
    'australiaOptOut',
    'canadaOptOut',
    'worldOptOutNoPrompt',
  ],
};

export const POLICY_PRESET_LABELS: Readonly<Record<PolicyPreset, string>> = {
  'eu-opt-in': 'EU, UK and unknown locations: opt-in. No banner elsewhere',
  'eu-us-opt-out': 'EU, UK, Quebec and unknown: opt-in. US states: opt-out. No banner elsewhere',
  'global-preferences': 'As above (unknown: opt-in), but preferences stay reachable everywhere',
  'world-opt-in': 'Everyone, everywhere: opt-in',
  'world-minimum': 'Each country’s c15t rule: opt-in or opt-out. Unknown: opt-in. Rest: no banner',
};
