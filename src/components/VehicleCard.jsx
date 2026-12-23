import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

import { formatMonthYear } from '../lib/dates.js'
import { formatOdometer } from '../lib/format.js'
import { cn } from '../lib/cn.js'

// Records arrive newest first. A vehicle rename changes updated_at, so
// only date an odometer reading when a matching dated record exists.
export function RecordedMileage({ vehicle, records }) {
  const miles = vehicle.current_mileage
  const reading = records.find((record) =>
    record.service_date && record.mileage_at_service === miles,
  )
  if (!miles && !reading) return <span className="text-muted">Mileage not logged</span>
  return (
    <>
      <strong className="font-semibold text-fg tabular-nums">{formatOdometer(miles)}</strong>
      <span className="text-muted"> · {formatMonthYear(reading?.service_date) || 'Date unknown'}</span>
    </>
  )
}

export function VehicleCard({ vehicle, records, result }) {
  const subtitle = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ')

  return (
    <li>
      <Link
        to={`/vehicle/${vehicle.id}`}
        className="flex items-center gap-3 rounded-xl border border-line bg-surface p-4 transition-colors hover:bg-surface-raised"
      >
        <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
          <h2 className="font-display text-lg leading-tight font-semibold tracking-tight text-fg">
            {vehicle.nickname}
          </h2>
          {subtitle ? <p className="mt-1 text-muted">{subtitle}</p> : null}
          <p className="mt-1"><RecordedMileage vehicle={vehicle} records={records} /></p>
          <StatusLine result={result} />
        </div>
        <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-muted" />
      </Link>
    </li>
  )
}

function StatusLine({ result }) {
  if (!result?.flags.length) return <p className="mt-2 text-muted">No maintenance checks available</p>
  const { red, yellow, green, unknown } = result.summary
  if (!red && !yellow) {
    if (!green) return <p className="mt-2 text-muted">Add records to check maintenance</p>
    return (
      <p className="mt-2 text-ok-text">
        No alerts{unknown ? <span className="text-muted"> · {unknown} untracked</span> : null}
      </p>
    )
  }

  return (
    <p className={cn('mt-2 font-medium', red ? 'text-bad-text' : 'text-warn-text')}>
      {red ? 'Check now' : 'Coming up'} · {result.flags[0].displayName}{' '}
      {red + yellow > 1 ? <span className="inline-block text-muted">+ {red + yellow - 1} more</span> : null}
    </p>
  )
}
