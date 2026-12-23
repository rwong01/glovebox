import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'

import { VehicleDialog } from '../components/VehicleDialog.jsx'
import { AppShell } from '../components/AppShell.jsx'
import { VehicleCard } from '../components/VehicleCard.jsx'
import { Button } from '../components/ui/Button.jsx'
import { EmptyState, ErrorNote, Skeleton } from '../components/ui/States.jsx'
import { useGarage } from '../hooks/useGarage.js'
import { buildFlags } from '../lib/flagging.js'

export default function Garage() {
  const { vehicles, records, rules, overrides, loading, error, refresh } = useGarage()
  const [adding, setAdding] = useState(false)

  // Computed from the same data the detail page uses, so a card can never
  // disagree with the list behind it.
  const cards = useMemo(() => {
    if (loading) return []
    const now = new Date()
    return vehicles.map((vehicle) => {
      const history = records.filter((r) => r.vehicle_id === vehicle.id)
      const result = buildFlags({
        vehicle,
        records: history,
        rules,
        overrides: overrides.filter((o) => o.vehicle_id === vehicle.id),
        now,
      })
      return { vehicle, records: history, result }
    }).sort((a, b) =>
      b.result.summary.red - a.result.summary.red ||
      b.result.summary.yellow - a.result.summary.yellow,
    )
  }, [vehicles, records, rules, overrides, loading])

  return (
    <AppShell>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold tracking-tight text-fg">Garage</h1>
        {vehicles.length > 0 ? (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            <Plus size={16} aria-hidden="true" />
            Add vehicle
          </Button>
        ) : null}
      </div>

      <ErrorNote className="mb-4">{error}</ErrorNote>

      {loading ? (
        <div className="flex flex-col gap-3" aria-hidden="true">
          <Skeleton className="h-[104px]" />
          <Skeleton className="h-[104px]" />
        </div>
      ) : error ? (
        <Button onClick={refresh}>Retry</Button>
      ) : vehicles.length === 0 ? (
        <EmptyState
          message="No vehicles yet."
          action={
            <Button size="lg" onClick={() => setAdding(true)}>
              Add your first vehicle
            </Button>
          }
        />
      ) : (
        <ul className="flex flex-col gap-3">
          {cards.map((card) => (
            <VehicleCard key={card.vehicle.id} {...card} />
          ))}
        </ul>
      )}

      <VehicleDialog open={adding} onOpenChange={setAdding} onSaved={refresh} />
    </AppShell>
  )
}
