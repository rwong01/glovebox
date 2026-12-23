import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useParams } from 'react-router-dom'
import { ArrowLeft, CalendarClock, Camera, Gauge, Plus, SlidersHorizontal } from 'lucide-react'

import { AppShell } from '../components/AppShell.jsx'
import { EditRecordDialog } from '../components/EditRecordDialog.jsx'
import { EditVisitDialog } from '../components/EditVisitDialog.jsx'
import { RepairDatesDialog } from '../components/RepairDatesDialog.jsx'
import { FlagList } from '../components/FlagList.jsx'
import { LogMileageDialog } from '../components/LogMileageDialog.jsx'
import { ServiceLogTable } from '../components/ServiceLogTable.jsx'
import { ServiceCosts } from '../components/ServiceCosts.jsx'
import { VehicleDialog } from '../components/VehicleDialog.jsx'
import { Button } from '../components/ui/Button.jsx'
import { SectionTitle } from '../components/ui/Card.jsx'
import { ErrorNote, Skeleton } from '../components/ui/States.jsx'
import { useGarage } from '../hooks/useGarage.js'
import { buildFlags } from '../lib/flagging.js'
import { proposeDateRepairs } from '../lib/repairDates.js'
import { RecordedMileage } from '../components/VehicleCard.jsx'

export default function VehicleDetail() {
  const { vehicleId } = useParams()
  const { hash } = useLocation()
  const { vehicles, records, rules, overrides, loading, error, refresh } = useGarage()

  const [editingRecord, setEditingRecord] = useState(null)
  const [recordOpen, setRecordOpen] = useState(false)
  const [vehicleOpen, setVehicleOpen] = useState(false)
  const [repairOpen, setRepairOpen] = useState(false)
  const [editingVisit, setEditingVisit] = useState(null)
  const [visitOpen, setVisitOpen] = useState(false)
  const [mileageOpen, setMileageOpen] = useState(false)

  const vehicle = vehicles.find((v) => v.id === vehicleId)
  const vehicleRecords = useMemo(
    () => records.filter((r) => r.vehicle_id === vehicleId),
    [records, vehicleId],
  )

  // The service log is rendered only after the garage request finishes.
  const hasLog = vehicleRecords.length > 0 && !loading && !error
  useEffect(() => {
    if (hash !== '#service-log' || !hasLog) return
    const log = document.getElementById('service-log')
    log?.focus({ preventScroll: true })
    log?.scrollIntoView()
  }, [hash, hasLog])

  const repairable = useMemo(
    () => proposeDateRepairs(vehicleRecords).length,
    [vehicleRecords],
  )

  const result = useMemo(() => {
    if (!vehicle || rules.length === 0) return null
    return buildFlags({
      vehicle,
      records: vehicleRecords,
      rules,
      overrides: overrides.filter((o) => o.vehicle_id === vehicleId),
      now: new Date(),
    })
  }, [vehicle, vehicleRecords, rules, overrides, vehicleId])

  if (loading) {
    return (
      <AppShell>
        <div className="flex flex-col gap-4" aria-hidden="true">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-64" />
        </div>
      </AppShell>
    )
  }

  if (error) {
    return (
      <AppShell>
        <ErrorNote className="mb-4">{error}</ErrorNote>
        <Button onClick={refresh}>Retry</Button>
      </AppShell>
    )
  }

  // Deleted, or a stale bookmark.
  if (!vehicle) return <Navigate to="/" replace />

  const subtitle = [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ')

  function openVisit(visit) {
    setEditingVisit(visit)
    setVisitOpen(true)
  }

  function openRecord(record) {
    setEditingRecord(record)
    setRecordOpen(true)
  }

  return (
    <AppShell>
      <header className="mb-5 [overflow-wrap:anywhere]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md text-sm text-muted transition-colors hover:text-fg"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            Garage
          </Link>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Edit vehicle"
            onClick={() => setVehicleOpen(true)}
          >
            <SlidersHorizontal size={18} aria-hidden="true" />
          </Button>
        </div>
        <h1 className="font-display text-2xl leading-tight font-bold tracking-tight text-fg">
          {vehicle.nickname}
        </h1>
        {subtitle ? <p className="mt-1 text-sm text-muted">{subtitle}</p> : null}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <p className="text-sm"><RecordedMileage vehicle={vehicle} records={vehicleRecords} /></p>
          <Button size="sm" variant="secondary" onClick={() => setMileageOpen(true)}>
            <Gauge size={16} aria-hidden="true" />
            Log mileage
          </Button>
        </div>
      </header>

      <div className="mb-5 flex flex-wrap gap-2">
        <Button as={Link} to={`/vehicle/${vehicle.id}/scan`} className="flex-1 basis-32 justify-center px-2">
          <Camera size={16} aria-hidden="true" />
          Scan records
        </Button>
        <Button variant="secondary" className="flex-1 basis-32 justify-center px-2" onClick={() => openRecord(null)}>
          <Plus size={16} aria-hidden="true" />
          Add by hand
        </Button>
      </div>

      {repairable > 0 ? (
        <button
          type="button"
          onClick={() => setRepairOpen(true)}
          className="mb-4 flex w-full items-center gap-3 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2.5 text-left transition-opacity hover:opacity-80"
        >
          <CalendarClock size={16} aria-hidden="true" className="shrink-0 text-warn-text" />
          <span className="min-w-0 flex-1 text-sm text-warn-text">
            {repairable} scanned {repairable === 1 ? 'record has' : 'records have'} a date that
            looks wrong. The real dates are recoverable from the scans — no re-scanning.
          </span>
        </button>
      ) : null}

      {vehicleRecords.length === 0 ? (
        <p className="rounded-xl border border-line bg-surface p-4 text-sm text-muted">
          No service records yet. Scan a receipt or add a service to start tracking maintenance.
        </p>
      ) : result ? (
        <FlagList result={result} />
      ) : (
        <ErrorNote>
          The service rules table is empty. Run supabase/schema.sql to seed it.
        </ErrorNote>
      )}

      {vehicleRecords.length > 0 ? <ServiceCosts records={vehicleRecords} /> : null}

      {vehicleRecords.length > 0 ? (
        <section id="service-log" aria-label="Service log" tabIndex={-1} className="mt-10">
          <SectionTitle>Service log</SectionTitle>
          <ServiceLogTable
            records={vehicleRecords}
            rules={rules}
            onEdit={openRecord}
            onEditVisit={openVisit}
          />
        </section>
      ) : null}

      <EditRecordDialog
        open={recordOpen}
        onOpenChange={setRecordOpen}
        record={editingRecord}
        vehicleId={vehicle.id}
        rules={rules}
        allRecords={vehicleRecords}
        onSaved={refresh}
      />

      <EditVisitDialog
        open={visitOpen}
        onOpenChange={setVisitOpen}
        visit={editingVisit}
        names={Object.fromEntries(rules.map((r) => [r.item_key, r.display_name]))}
        onSaved={refresh}
      />

      <RepairDatesDialog
        open={repairOpen}
        onOpenChange={setRepairOpen}
        records={vehicleRecords}
        onRepaired={refresh}
      />

      <VehicleDialog
        open={vehicleOpen}
        onOpenChange={setVehicleOpen}
        vehicle={vehicle}
        onSaved={refresh}
        onDeleted={refresh}
      />

      <LogMileageDialog
        open={mileageOpen}
        onOpenChange={setMileageOpen}
        vehicleId={vehicle.id}
        onSaved={refresh}
      />
    </AppShell>
  )
}
