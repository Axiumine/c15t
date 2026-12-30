// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { expect, test } from 'vitest';
import { countryName } from './country';

test('a country code becomes its English name', () => {
  expect(countryName('IT')).toBe('Italy');
  expect(countryName('US')).toBe('United States');
});

test('a missing country and the Tor network get a readable name', () => {
  expect(countryName('unknown')).toBe('Unknown');
  expect(countryName('T1')).toBe('Tor network');
});

test('text that is not a country code is shown as it came in', () => {
  expect(countryName('Other')).toBe('Other');
  expect(countryName('it')).toBe('it');
  expect(countryName('ITA')).toBe('ITA');
});
