import { useCallback, useMemo, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'

import { AppShell } from '../components/AppShell.jsx'
import { MileageConflictDialog } from '../components/MileageConflictDialog.jsx'
import { ReceiptUploader } from '../components/ReceiptUploader.jsx'
import { Button } from '../components/ui/Button.jsx'
import { ErrorNote, Skeleton } from '../components/ui/States.jsx'
import { useGarage } from '../hooks/useGarage.js'

export default function Upload() {
  const { vehicleId } = useParams()
  const { vehicles, rules, loading, error, refresh } = useGarage()

  const [conflict, setConflict] = useState(null)

  const vehicle = vehicles.find((v) => v.id === vehicleId)

  // Memoised so the uploader's background pipeline effect is not restarted on
  // every render of this page. `odometer_reading` is excluded on purpose —
  // it's a manual log entry, never something a scanned line item should map to.
  const itemKeys = useMemo(
    () => rules.filter((r) => r.item_key !== 'odometer_reading').map((r) => r.item_key),
    [rules],
  )

  const onSaved = useCallback((result) => {
    if (result.mileageConflict) setConflict(result.mileageConflict)
  }, [])

  if (loading) {
    return (
      <AppShell>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-4 h-72" />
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

  if (!vehicle) return <Navigate to="/" replace />

  return (
    <AppShell>
      <Link
        to={`/vehicle/${vehicleId}`}
        className="mb-2 -ml-1 inline-flex min-h-11 max-w-full items-center [overflow-wrap:anywhere] gap-1.5 rounded-md py-1 text-sm text-muted transition-colors hover:text-fg"
      >
        <ArrowLeft className="shrink-0" size={16} aria-hidden="true" />
        {vehicle.nickname}
      </Link>

      <header className="mb-5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-fg">Scan records</h1>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          Add one photo per page in invoice order. Pages save automatically to the service log.
        </p>
      </header>

      <ReceiptUploader key={vehicle.id} vehicleId={vehicle.id} itemKeys={itemKeys} onSaved={onSaved}>
        <Button as={Link} to={`/vehicle/${vehicleId}#service-log`} className="justify-center">
          View service log
        </Button>
      </ReceiptUploader>

      <MileageConflictDialog
        open={Boolean(conflict)}
        onOpenChange={(next) => {
          if (!next) setConflict(null)
        }}
        conflict={conflict}
        vehicle={vehicle}
        onResolved={refresh}
      />
    </AppShell>
  )
}
