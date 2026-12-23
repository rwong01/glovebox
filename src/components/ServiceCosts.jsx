import { useMemo } from 'react'

import { formatCurrency } from '../lib/format.js'
import { summariseServiceCosts } from '../lib/visits.js'
import { Card, SectionTitle } from './ui/Card.jsx'

export function ServiceCosts({ records }) {
  const { year, ytd, total, undated, years } = useMemo(() => summariseServiceCosts(records), [records])

  return (
    <section className="mt-8" aria-label="Service costs">
      <SectionTitle>Service costs</SectionTitle>
      <Card className="divide-y divide-line">
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] divide-x divide-line">
          <div className="px-3 py-3">
            <dt className="text-sm text-muted">{year} to date</dt>
            <dd className="mt-1 font-display text-xl font-semibold wrap-anywhere tabular-nums text-fg">{formatCurrency(ytd)}</dd>
          </div>
          <div className="px-3 py-3">
            <dt className="text-sm text-muted">All time</dt>
            <dd className="mt-1 font-display text-xl font-semibold wrap-anywhere tabular-nums text-fg">{formatCurrency(total)}</dd>
          </div>
        </dl>
        {undated > 0 ? (
          <p className="px-3 py-2 text-sm text-muted wrap-anywhere">
            Only the all-time total includes {formatCurrency(undated)} in undated charges.
          </p>
        ) : null}
        <details className="px-3">
          <summary className="min-h-11 cursor-pointer rounded py-3 text-sm font-medium text-fg">Costs by year</summary>
          <p className="pb-2 text-sm text-muted">
            Each year includes charges from January 1 through December 31, or through today for {year}.
            Quotes, repeated rows and future visits are excluded.
          </p>
          {years.length || undated > 0 ? (
            <dl className="pb-2 divide-y divide-line text-sm">
              {years.map(({ year: rowYear, cost }) => (
                <div key={rowYear} className="flex flex-wrap justify-between gap-3 py-2 wrap-anywhere">
                  <dt className="text-muted">{rowYear}{rowYear === year ? ' to date' : ''}</dt>
                  <dd className="font-medium tabular-nums text-fg">{formatCurrency(cost)}</dd>
                </div>
              ))}
              {undated > 0 ? (
                <div className="flex flex-wrap justify-between gap-3 py-2 wrap-anywhere">
                  <dt className="text-muted">Undated visits</dt>
                  <dd className="font-medium tabular-nums text-fg">{formatCurrency(undated)}</dd>
                </div>
              ) : null}
            </dl>
          ) : <p className="pb-3 text-sm text-muted">No costs recorded yet.</p>}
        </details>
      </Card>
    </section>
  )
}
