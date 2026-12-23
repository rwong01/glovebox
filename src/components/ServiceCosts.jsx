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
        <dl className="grid grid-cols-2 divide-x divide-line">
          <div className="px-4 py-3">
            <dt className="text-sm text-muted">{year} year to date</dt>
            <dd className="mt-1 font-display text-xl font-semibold tabular-nums text-fg">{formatCurrency(ytd)}</dd>
          </div>
          <div className="px-4 py-3">
            <dt className="text-sm text-muted">All recorded costs</dt>
            <dd className="mt-1 font-display text-xl font-semibold tabular-nums text-fg">{formatCurrency(total)}</dd>
          </div>
        </dl>
        <details className="px-4 py-3">
          <summary className="cursor-pointer rounded text-sm font-medium text-fg">Costs by year</summary>
          {years.length || undated > 0 ? (
            <dl className="mt-2 divide-y divide-line text-sm">
              {years.map(({ year: rowYear, cost }) => (
                <div key={rowYear} className="flex justify-between gap-3 py-2">
                  <dt className="text-muted">{rowYear}{rowYear === year ? ' to date' : ''}</dt>
                  <dd className="font-medium tabular-nums text-fg">{formatCurrency(cost)}</dd>
                </div>
              ))}
              {undated > 0 ? (
                <div className="flex justify-between gap-3 py-2">
                  <dt className="text-muted">Undated visits</dt>
                  <dd className="font-medium tabular-nums text-fg">{formatCurrency(undated)}</dd>
                </div>
              ) : null}
            </dl>
          ) : <p className="mt-2 text-sm text-muted">No costs recorded yet.</p>}
        </details>
      </Card>
    </section>
  )
}
