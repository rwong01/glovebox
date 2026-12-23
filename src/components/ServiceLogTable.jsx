import { useMemo, useState } from 'react'
import { ChevronDown, Pencil, Search } from 'lucide-react'

import { formatDay } from '../lib/dates.js'
import { isQuoteOnly } from '../lib/serviceItems.js'
import { formatCurrency, formatMiles, titleCase } from '../lib/format.js'
import { formatMeasurement } from '../lib/flagging.js'
import { groupIntoVisits } from '../lib/visits.js'
import { cn } from '../lib/cn.js'
import { Card } from './ui/Card.jsx'
import { Input, Select } from './ui/Field.jsx'

const COLLAPSED_VISITS = 5

/**
 * The service history, grouped into visits.
 *
 * Records are stored one row per line item, because that is what the flagging
 * engine needs. But six years of history is a couple of hundred of those and
 * only a dozen or so actual trips to a shop, and a flat list of two hundred
 * rows hides that entirely. So each visit is one row here — date, shop,
 * odometer, total — and expands to show what was done.
 */
export function ServiceLogTable({ records, rules, onEdit, onEditVisit }) {
  const [query, setQuery] = useState('')
  const [item, setItem] = useState('all')
  const [expanded, setExpanded] = useState(false)
  const [toggledVisits, setToggledVisits] = useState(() => new Set())

  const names = useMemo(
    () => Object.fromEntries(rules.map((r) => [r.item_key, r.display_name])),
    [rules],
  )

  // A bare "6" against Tire Tread is unreadable; it needs to say 6/32".
  const units = useMemo(
    () => Object.fromEntries(rules.map((r) => [r.item_key, r.unit])),
    [rules],
  )

  // Only offer filters for items this vehicle actually has records for — a
  // dropdown of twelve options where nine match nothing is just noise.
  const presentItems = useMemo(() => {
    const keys = [...new Set(records.map((r) => r.service_type))]
    return keys
      .map((key) => ({ key, name: names[key] ?? titleCase(key) }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [records, names])

  // Filter whole visits so searching for one charge never changes the
  // displayed total or the records targeted by Edit visit.
  const allVisits = useMemo(() => groupIntoVisits(records), [records])
  const filtering = query.trim() !== '' || item !== 'all'
  const visits = useMemo(() => {
    if (!filtering) return allVisits
    const q = query.trim().toLowerCase()
    function matches(record) {
      if (item !== 'all' && record.service_type !== item) return false
      return !q || [
        names[record.service_type] ?? titleCase(record.service_type),
        record.service_type_raw,
        record.vendor,
        record.raw_notes,
        record.service_date,
        record.mileage_at_service,
      ].some((field) => field != null && String(field).toLowerCase().includes(q))
    }
    return allVisits.filter((visit) => visit.records.some(matches) || visit.duplicates.some(matches))
  }, [allVisits, filtering, query, item, names])

  const visible = expanded || filtering ? visits : visits.slice(0, COLLAPSED_VISITS)
  const hidden = visits.length - visible.length

  function toggleVisit(key) {
    setToggledVisits((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  if (records.length === 0) return null

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row">
        <div className="relative flex-1">
          <Search
            size={16}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted"
          />
          <Input
            type="search"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setToggledVisits(new Set()) }}
            placeholder="Search records"
            aria-label="Search service records"
            className="min-h-11 pl-9"
          />
        </div>

        {presentItems.length > 1 ? (
          <Select
            value={item}
            onChange={(e) => { setItem(e.target.value); setToggledVisits(new Set()) }}
            aria-label="Filter by service"
            className="min-h-11 min-w-0 sm:w-44"
          >
            <option value="all">All services</option>
            {presentItems.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.name}
              </option>
            ))}
          </Select>
        ) : null}
      </div>

      {filtering ? (
        <p role="status" className="border-b border-line px-4 py-2 text-sm text-muted">
          {visits.length ? 'Showing full visits with matching records.' : 'No matching visits.'}
        </p>
      ) : null}

      {visits.length > 0 && (
        <ul className="divide-y divide-line">
          {visible.map((visit) => (
            <VisitRow
              key={visit.key}
              visit={visit}
              names={names}
              units={units}
              open={toggledVisits.has(visit.key) !== filtering}
              onToggle={() => toggleVisit(visit.key)}
              onEdit={onEdit}
              onEditVisit={onEditVisit}
            />
          ))}
        </ul>
      )}

      {hidden > 0 || (expanded && !filtering) ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full border-t border-line px-4 py-3 text-left text-sm text-muted transition-colors hover:bg-surface-raised hover:text-fg"
        >
          {expanded ? 'Show fewer' : `View all ${visits.length} visits`}
        </button>
      ) : null}
    </Card>
  )
}

function VisitRow({ visit, names, units, open, onToggle, onEdit, onEditVisit }) {
  const count = visit.records.length

  return (
    <li>
      <div className="flex items-start hover:bg-surface-raised">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start gap-2 py-3 pl-3 text-left wrap-anywhere"
        >
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap justify-between gap-x-2 font-medium text-fg tnum">
              <span>{visit.date ? formatDay(visit.date) : 'Undated'}</span>
              {visit.cost != null ? <span>{formatCurrency(visit.cost)}</span> : null}
            </span>
            {visit.vendor ? <span className="block text-sm text-fg">{visit.vendor}</span> : null}
            <span className="mt-1 block text-sm text-muted tnum">
              {count} {count === 1 ? 'item' : 'items'}
              {visit.mileage != null ? ' · ' + formatMiles(visit.mileage) + ' mi' : ''}
            </span>
            {visit.duplicates.length > 0 ? (
              <span className="block text-xs text-muted">
                {visit.duplicates.length} repeated {visit.duplicates.length === 1 ? 'row' : 'rows'} hidden
              </span>
            ) : null}
          </span>
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={cn('mt-1 shrink-0 text-muted transition-transform', open && 'rotate-180')}
          />
        </button>
        <button
          type="button"
          onClick={() => onEditVisit?.(visit)}
          aria-label={['Edit this visit', visit.date ? formatDay(visit.date) : 'Undated', visit.vendor].filter(Boolean).join(', ')}
          className="mt-0.5 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:text-fg"
        >
          <Pencil size={17} aria-hidden="true" />
        </button>
      </div>

      {open ? (
        <ul className="divide-y divide-line border-t border-line bg-surface-raised/40">
          {visit.records.map((record) => {
            const name = names[record.service_type] ?? titleCase(record.service_type)
            const quote = isQuoteOnly(record.service_type_raw)
            const reading = record.measured_value != null
              ? formatMeasurement(Number(record.measured_value), units[record.service_type])
              : titleCase(record.verdict)
            const description = record.service_type_raw || name
            const status = quote ? 'Quote · Excluded from costs' : reading ? 'Reading' : 'Service'

            return (
              <li key={record.id}>
                <button
                  type="button"
                  onClick={() => onEdit?.(record)}
                  className="flex min-h-11 w-full flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2.5 text-left text-sm wrap-anywhere hover:bg-surface-raised"
                >
                  <span className="sr-only">Edit record</span>
                  <span className="min-w-0 flex-[1_1_8rem]">
                    <span className={cn('block text-xs font-medium', quote ? 'text-warn-text' : 'text-muted')}>
                      {status}
                    </span>
                    <span className="block font-medium text-fg">{description}</span>
                    {description !== name && record.service_type !== 'other' ? (
                      <span className="block text-muted">{name}</span>
                    ) : null}
                  </span>
                  <span className="text-right font-medium text-fg tnum">
                    {reading ? <span className="block">{reading}</span> : null}
                    {record.cost != null ? (
                      <span className={quote ? 'text-muted' : ''}>
                        {quote ? 'Quoted ' : ''}{formatCurrency(record.cost)}
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}
