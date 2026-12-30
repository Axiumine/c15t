// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Axiumine

import { countryName } from '../../lib/country';
import { formatInteger, formatPercent } from '../../lib/format';
import { EmptyState } from '../states';
import { ChartFrame } from './chart-frame';
import { ChartTable } from './chart-table';
import { type BarDatum, RankedBars } from './ranked-bars';
import { type Country, foldCountries } from './stats-figures';

export function CountryChart({
  countries,
  total,
  busy,
}: Readonly<{
  countries: readonly Country[];
  total: number;
  busy: boolean;
}>) {
  const folded = foldCountries(countries);
  const share = (consents: number) => (total === 0 ? 0 : consents / total);
  const data: BarDatum[] = folded.map((item) => ({
    name: countryName(item.country),
    value: item.consents,
    display: formatInteger(item.consents),
    details: [{ label: 'of all consents', value: formatPercent(share(item.consents)) }],
  }));
  return (
    <ChartFrame
      title="Consents by country"
      summary="Where the visitors were when they decided."
      busy={busy}
      chart={
        data.length === 0 ? (
          <EmptyState title="No consents in this period" />
        ) : (
          <RankedBars data={data} valueLabel="consents" />
        )
      }
      table={
        <ChartTable
          caption="Consents by country"
          label={{ header: 'Country', cell: (item) => countryName(item.country) }}
          columns={[
            { header: 'Consents', cell: (item) => formatInteger(item.consents) },
            { header: 'Share', cell: (item) => formatPercent(share(item.consents)) },
          ]}
          rows={folded}
          rowKey={(item) => item.country}
        />
      }
    />
  );
}
