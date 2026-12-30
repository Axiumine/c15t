// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

const regions = new Intl.DisplayNames('en-GB', { type: 'region', fallback: 'code' });

/** What the stats call a place that is not a country. `T1` is Cloudflare's code for Tor. */
const NOT_A_COUNTRY: ReadonlyMap<string, string> = new Map([
  ['unknown', 'Unknown'],
  ['T1', 'Tor network'],
]);

/** The English name of a two-letter country code. Any other text comes back as it is. */
export function countryName(code: string): string {
  // `of` throws for text that is not a region code. With `fallback: 'code'` it always has an answer.
  if (/^[A-Z]{2}$/.test(code)) return String(regions.of(code));
  return NOT_A_COUNTRY.get(code) ?? code;
}
