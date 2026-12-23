import { useMemo, useState } from 'react'

import {
  createServiceRecord,
  deleteServiceRecord,
  updateServiceRecord,
  updateServiceRecords,
} from '../lib/db.js'
import { toISODate } from '../lib/dates.js'
import { findVisitFor } from '../lib/visits.js'
import { isQuoteOnly, VERDICTS } from '../lib/serviceItems.js'
import { Button } from './ui/Button.jsx'
import { Dialog } from './ui/Dialog.jsx'
import { Field, Input, Select, Textarea } from './ui/Field.jsx'
import { ErrorNote } from './ui/States.jsx'

const VERDICT_LABELS = {
  within_spec: 'Within spec',
  near_minimum: 'Near minimum',
  below_minimum: 'At or below minimum',
}

function blankForm() {
  return {
    service_date: toISODate(new Date()),
    service_type: 'oil_change',
    mileage_at_service: '',
    cost: '',
    measured_value: '',
    verdict: '',
    vendor: '',
    raw_notes: '',
  }
}

function toForm(record) {
  return {
    service_date: record.service_date ?? '',
    service_type: record.service_type ?? 'oil_change',
    mileage_at_service: record.mileage_at_service ?? '',
    cost: record.cost ?? '',
    measured_value: record.measured_value ?? '',
    verdict: record.verdict ?? '',
    vendor: record.vendor ?? '',
    raw_notes: record.raw_notes ?? '',
  }
}

/**
 * Add or correct a single service record.
 *
 * Scanned records save without review, so this is where a misread date or
 * odometer gets fixed. It doubles as the manual-entry form for anything that
 * never had a receipt.
 */
export function EditRecordDialog(props) {
  // Keyed by the record being edited, so opening a different row starts from
  // that row's values rather than needing an effect to overwrite them.
  return (
    <EditRecordForm key={props.open ? (props.record?.id ?? 'new') : 'closed'} {...props} />
  )
}

function EditRecordForm({ open, onOpenChange, record, vehicleId, rules, allRecords, onSaved }) {
  const [form, setForm] = useState(() => (record ? toForm(record) : blankForm()))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const quote = isQuoteOnly(record?.service_type_raw)
  // Defaults on: the date, odometer and shop belong to the visit, so changing
  // one of them on a single row is nearly always meant for all of them.
  const [applyToVisit, setApplyToVisit] = useState(true)

  // The other line items from the same trip to the shop.
  const visit = useMemo(
    () => (record ? findVisitFor(allRecords ?? [], record.id) : null),
    [allRecords, record],
  )
  const siblings = visit
    ? visit.records.concat(visit.duplicates ?? []).filter((r) => r.id !== record?.id)
    : []

  // 'other' has its own hardcoded option below; 'odometer_reading' isn't a
  // service at all and gets its own dedicated "Log mileage" flow instead.
  const trackable = useMemo(
    () => rules.filter((r) => r.item_key !== 'other' && r.item_key !== 'odometer_reading'),
    [rules],
  )
  const selected = rules.find((r) => r.item_key === form.service_type)
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }))

  async function onSubmit(event) {
    event.preventDefault()
    if (busy || confirmDelete) return
    setError(null)
    setBusy(true)

    const payload = {
      // Plenty of scanned pages carry no date. Null is honest; today's date
      // would be a fabrication that skews the driving-pace estimate.
      service_date: form.service_date || null,
      service_type: form.service_type,
      mileage_at_service: numberOrNull(form.mileage_at_service),
      cost: numberOrNull(form.cost),
      // Only persist a measurement or verdict where the item has one, so
      // switching an item's type never leaves an orphaned value behind.
      measured_value: selected?.type === 'measurable' ? numberOrNull(form.measured_value) : null,
      verdict: selected?.type === 'qualitative' && form.verdict ? form.verdict : null,
      vendor: form.vendor.trim() || null,
      raw_notes: form.raw_notes.trim() || null,
    }

    try {
      if (record) {
        await updateServiceRecord(record.id, payload)

        // Carry the visit-level fields to the rest of the visit, so correcting
        // a date does not strand this row in a visit of one.
        if (applyToVisit && siblings.length > 0) {
          // A cost-only edit must not clear dates or mileage on other pages.
          const changes = {}
          if (payload.service_date !== (record.service_date || null)) changes.service_date = payload.service_date
          if (payload.mileage_at_service !== numberOrNull(record.mileage_at_service)) {
            changes.mileage_at_service = payload.mileage_at_service
          }
          if (payload.vendor !== (record.vendor?.trim() || null)) changes.vendor = payload.vendor
          if (Object.keys(changes).length) {
            await updateServiceRecords(siblings.map((r) => r.id), changes)
          }
        }
      } else {
        await createServiceRecord({ ...payload, vehicle_id: vehicleId, source: 'manual' })
      }
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      setError(err.message || 'Could not save that record.')
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    setBusy(true)
    setError(null)
    try {
      await deleteServiceRecord(record.id)
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      setError(err.message || 'Could not delete that record.')
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
      title={record ? 'Edit record' : 'Add a record'}
      description={record ? 'Update this item from your service log.' : 'Enter the work or reading you want to log.'}
      footer={
        confirmDelete ? (
          <div className="w-full">
            <p role="alert" className="mb-2 text-sm text-fg">Permanently delete this item?</p>
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => setConfirmDelete(false)} disabled={busy}>Keep item</Button>
              <Button variant="danger" onClick={onDelete} loading={busy}>Delete item</Button>
            </div>
            <ErrorNote>{error}</ErrorNote>
          </div>
        ) : (
          <>
            {record ? (
              <Button variant="danger" onClick={() => setConfirmDelete(true)} disabled={busy} className="mr-auto">
                Delete
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button form="edit-record" type="submit" loading={busy}>
              Save
            </Button>
          </>
        )
      }
    >
      <form id="edit-record" onSubmit={onSubmit} className="flex flex-col gap-4 pb-4">
        {record?.service_type_raw ? (
          <div className="rounded-lg bg-surface-raised px-3 py-2 text-sm wrap-anywhere">
            {record.service_type_raw}
            {quote ? <p className="mt-1 font-medium text-warn-text">This quote is excluded from spending.</p> : null}
          </div>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date">
            {({ id }) => (
              <Input id={id} type="date" value={form.service_date} onChange={set('service_date')} />
            )}
          </Field>
          <Field label="Mileage">
            {({ id }) => (
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={0}
                value={form.mileage_at_service}
                onChange={set('mileage_at_service')}
                placeholder="84210"
              />
            )}
          </Field>
        </div>

        {siblings.length > 0 ? (
          <label className="-mt-1 flex cursor-pointer items-start gap-2.5 rounded-lg border border-line bg-surface-raised/60 px-3 py-2.5">
            <input
              type="checkbox"
              checked={applyToVisit}
              onChange={(e) => setApplyToVisit(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--gb-accent)]"
            />
            <span className="text-sm leading-snug text-fg">
              Apply changes to date, mileage and shop to all {siblings.length + 1} rows in this visit
            </span>
          </label>
        ) : null}

        <Field label="Service">
          {({ id }) => (
            <Select id={id} value={form.service_type} onChange={set('service_type')}>
              {trackable.map((rule) => (
                <option key={rule.item_key} value={rule.item_key}>
                  {rule.display_name}
                </option>
              ))}
              <option value="other">Other</option>
            </Select>
          )}
        </Field>

        {selected?.type === 'measurable' ? (
          <Field
            label={`Measurement (${selected.unit})`}
            hint="From the shop's inspection sheet. Use the lowest reading if several are listed."
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                value={form.measured_value}
                onChange={set('measured_value')}
              />
            )}
          </Field>
        ) : null}

        {selected?.type === 'qualitative' ? (
          <Field label="Inspection verdict" hint="What the shop wrote, not a measurement.">
            {({ id, describedBy }) => (
              <Select id={id} aria-describedby={describedBy} value={form.verdict} onChange={set('verdict')}>
                <option value="">Not stated</option>
                {VERDICTS.map((verdict) => (
                  <option key={verdict} value={verdict}>
                    {VERDICT_LABELS[verdict]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Cost">
            {({ id }) => (
              <Input
                id={id}
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                value={form.cost}
                onChange={set('cost')}
                placeholder="89.50"
              />
            )}
          </Field>
          <Field label="Shop">
            {({ id }) => <Input id={id} value={form.vendor} onChange={set('vendor')} placeholder="Dave's Auto" />}
          </Field>
        </div>

        <Field label="Notes">
          {({ id }) => (
            <Textarea
              id={id}
              value={form.raw_notes}
              onChange={set('raw_notes')}
              placeholder="Anything worth remembering — or the full receipt text from a scan."
            />
          )}
        </Field>

        {!confirmDelete && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}

function numberOrNull(value) {
  if (value === '' || value == null) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
