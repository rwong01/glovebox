import { useState } from 'react'

import { deleteServiceRecords, updateServiceRecords } from '../lib/db.js'
import { Button } from './ui/Button.jsx'
import { Dialog } from './ui/Dialog.jsx'
import { Field, Input } from './ui/Field.jsx'
import { ErrorNote } from './ui/States.jsx'

/**
 * Edits the things a whole visit shares.
 *
 * A trip to the shop has one date, one odometer reading and one shop name, no
 * matter how many line items came out of it. Storing those on each record is
 * right for the flagging engine — it needs to ask "when was the oil last
 * done" — but editing them per record would be both tedious and a way to
 * accidentally split one visit into several by correcting three rows of four.
 *
 * So this writes to every record in the visit at once. What stays per-record
 * is what genuinely differs between line items: the service type, its cost,
 * its measurement.
 */
export function EditVisitDialog(props) {
  if (!props.visit) return null
  // Remount per visit so the fields start from that visit's values.
  return <EditVisitForm key={props.open ? props.visit.key : 'closed'} {...props} />
}

function EditVisitForm({ open, onOpenChange, visit, names, onSaved }) {
  const [form, setForm] = useState(() => ({
    service_date: visit.date ?? '',
    mileage_at_service: visit.mileage ?? '',
    vendor: visit.vendor ?? '',
  }))
  const [busy, setBusy] = useState(false)
  const [removal, setRemoval] = useState(null)
  const [error, setError] = useState(null)

  // Every record in the visit, INCLUDING the repeated rows hidden from the log.
  // Skipping those would leave them behind on the old date, which would split
  // them off into a visit of their own — the exact thing this dialog prevents.
  const duplicates = visit.duplicates ?? []
  const ids = visit.records.concat(duplicates).map((r) => r.id)
  const count = visit.records.length
  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }))

  async function onSubmit(event) {
    event.preventDefault()
    if (busy || removal) return
    setError(null)
    setBusy(true)
    try {
      await updateServiceRecords(ids, {
        service_date: form.service_date || null,
        mileage_at_service: form.mileage_at_service === '' ? null : Number(form.mileage_at_service),
        vendor: form.vendor.trim() || null,
      })
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      setError(err.message || 'Could not update this visit.')
    } finally {
      setBusy(false)
    }
  }

  async function onDelete() {
    setBusy(true)
    setError(null)
    try {
      await deleteServiceRecords(removal === 'duplicates' ? duplicates.map((r) => r.id) : ids)
      onOpenChange(false)
      onSaved?.()
    } catch (err) {
      setError(err.message || 'Could not delete these records.')
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
      title="Edit visit"
      description={
        `Applies to all ${count} ${count === 1 ? 'item' : 'items'} from this visit` +
        (duplicates.length
          ? `, and to the ${duplicates.length} repeated ${duplicates.length === 1 ? 'row' : 'rows'} behind them.`
          : '.')
      }
      footer={
        removal ? (
          <div className="w-full">
            <p role="alert" className="mb-2 text-sm text-fg">
              {removal === 'duplicates'
                ? 'Permanently delete the hidden rows only?'
                : 'Permanently delete this visit and all its records?'}
            </p>
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => setRemoval(null)} disabled={busy}>Cancel</Button>
              <Button variant="danger" onClick={onDelete} loading={busy}>
                {removal === 'duplicates' ? 'Delete repeats' : 'Delete visit'}
              </Button>
            </div>
            <ErrorNote>{error}</ErrorNote>
          </div>
        ) : (
          <>
            <Button variant="danger" onClick={() => setRemoval('visit')} disabled={busy} className="mr-auto">
              Delete visit
            </Button>
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button form="edit-visit" type="submit" loading={busy}>
              Save
            </Button>
          </>
        )
      }
    >
      <form id="edit-visit" onSubmit={onSubmit} className="flex flex-col gap-4 pb-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Date"
            hint={visit.date ? undefined : 'This visit has no date yet.'}
          >
            {({ id, describedBy }) => (
              <Input
                id={id}
                aria-describedby={describedBy}
                type="date"
                data-initial-focus
                value={form.service_date}
                onChange={set('service_date')}
              />
            )}
          </Field>
          <Field label="Odometer">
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

        <Field label="Shop">
          {({ id }) => (
            <Input id={id} value={form.vendor} onChange={set('vendor')} placeholder="Dave's Auto" />
          )}
        </Field>

        <div>
          <p className="mb-1.5 text-sm font-medium text-fg">
            What this visit covers
          </p>
          <ul className="overflow-hidden rounded-lg border border-line text-sm">
            {visit.records.map((record) => (
              <li
                key={record.id}
                className="border-b border-line bg-surface px-3 py-2 text-muted last:border-b-0"
              >
                {names?.[record.service_type] ?? record.service_type}
                {record.service_type_raw ? (
                  <span className="block text-sm text-fg wrap-anywhere">
                    {record.service_type_raw}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-muted">
            Costs and measurements stay per item — tap one in the log to change those.
          </p>

          {duplicates.length > 0 ? (
            <div className="mt-3 rounded-lg border border-line bg-surface-raised/60 px-3 py-2.5">
              <p className="text-sm text-fg">
                {duplicates.length} repeated {duplicates.length === 1 ? 'row' : 'rows'} hidden
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                Hidden rows are already excluded from totals. You can leave them on file.
              </p>
              <Button
                variant="secondary"
                className="mt-2"
                disabled={busy || !!removal}
                onClick={() => setRemoval('duplicates')}
              >
                Remove repeated rows
              </Button>
            </div>
          ) : null}
        </div>

        {!removal && <ErrorNote>{error}</ErrorNote>}
      </form>
    </Dialog>
  )
}
