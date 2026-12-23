import { useState } from 'react'

import { STATUS } from '../lib/flagging.js'
import { formatMiles } from '../lib/format.js'
import { Card } from './ui/Card.jsx'
import { FlagItem } from './FlagItem.jsx'

/**
 * The vehicle page's hero: everything that needs attention, in one list.
 *
 * Green and unknown rows are collapsed behind a toggle by default. The page's
 * job is to answer "what needs attention", and eight rows of "fine" pushes that
 * answer below the fold.
 */
export function FlagList({ result }) {
  const [showAll, setShowAll] = useState(false)
  const { flags, pace, odometer, summary } = result

  const attention = flags.filter(
    (f) => f.status === STATUS.RED || f.status === STATUS.YELLOW,
  )
  const rest = flags.filter((f) => f.status === STATUS.GREEN || f.status === STATUS.UNKNOWN)
  const visible = showAll ? flags : attention
  const more = [
    summary.green && `${summary.green} fine`,
    summary.unknown && `${summary.unknown} untracked`,
  ].filter(Boolean).join(' · ')

  return (
    <section aria-label="Maintenance">
      <h2 className="mb-2 font-display text-lg font-semibold tracking-tight text-fg">
        Maintenance
      </h2>
      <Card className="overflow-hidden">
        {visible.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted">
            {!flags.length
              ? 'No maintenance checks enabled.'
              : summary.green
                ? 'No alerts for tracked items.'
                : 'Add service dates or inspection readings to see maintenance alerts.'}
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {visible.map((flag) => (
              <FlagItem key={flag.itemKey} flag={flag} />
            ))}
          </ul>
        )}

        {rest.length > 0 ? (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((v) => !v)}
            className="min-h-11 w-full focus-visible:-outline-offset-2 border-t border-line px-4 py-3 text-left text-sm text-muted transition-colors hover:bg-surface-raised hover:text-fg"
          >
            {showAll ? 'Show alerts only' : `Show ${more}`}
          </button>
        ) : null}
      </Card>

      {attention.length || summary.green ? <PaceNote pace={pace} odometer={odometer} /> : null}
    </section>
  )
}

/**
 * Says out loud what the projections rest on. Every date above is derived from
 * this number, so hiding it would make the list feel like an oracle.
 */
function PaceNote({ pace, odometer }) {
  const perMonth = Math.round(pace.milesPerMonth)

  const text =
    pace.confidence === 'assumed'
      ? `Projections assume ${formatMiles(perMonth)} miles a month — log two dated records to measure your real pace.`
      : perMonth === 0
        ? 'Your records show no miles added lately, so only time-based items are counted.'
        : `Based on your pace of about ${formatMiles(perMonth)} miles a month${
            odometer.projectedMiles > 0
              ? `, putting you near ${formatMiles(odometer.miles)} mi today`
              : ''
          }.`

  return <p className="mt-3 px-1 text-xs leading-relaxed text-muted">{text}</p>
}
