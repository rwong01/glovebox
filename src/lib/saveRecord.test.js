// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { normaliseExtraction } from './vision.js'
import { assignPage } from './receiptGrouping.js'
import { summariseServiceCosts } from './visits.js'
import handler from '../../api/save-record.js'
import { requireUser } from '../../api/_lib/supabase.js'

vi.mock('../../api/_lib/supabase.js', async (original) => ({
  ...await original(), requireUser: vi.fn(),
}))

function garage({ offline = false } = {}) {
  const saved = new Map()
  const db = {
    from(table) {
      return {
        select() { return this },
        eq(key, value) { this[key] = value; return this },
        not() { return this },
        order() { return this },
        limit() { return this },
        maybeSingle() {
          if (offline) return { error: { message: 'network' } }
          return { data: table === 'vehicles' ? { id: this.id, current_mileage: 100 } : null }
        },
        insert(rows) {
          if (rows.some(row => saved.has(row.id))) this.error = { code: '23505' }
          else {
            rows.forEach(row => saved.set(row.id, row))
            this.data = rows
          }
          return this
        },
        in(key, ids) {
          return { data: [...saved.values()].filter(row =>
            row.vehicle_id === this.vehicle_id && ids.includes(row[key])) }
        },
      }
    },
  }
  requireUser.mockResolvedValue({ supabase: db })
  return saved
}

async function save(vehicleId = 'one', pageId = '47eb2034-22d0-4848-a19b-f7824a7668ac') {
  const lineItems = [{ description: 'Parts', cost: 45 }, { description: 'Labor', cost: 45 }]
  const res = {
    status(code) { this.code = code; return this },
    json(body) { return { code: this.code, ...body } },
  }
  return handler({ method: 'POST', body: { vehicleId, pageId, extraction: { lineItems } } }, res)
}

describe('scan persistence', () => {
  it('replays a lost response without duplicating charges or overwriting edits', async () => {
    const rows = garage()
    const first = await save()
    expect(first.code).toBe(201)
    rows.get(first.records[0].id).cost = 40
    const retry = await save()
    expect(retry.code).toBe(200)
    expect(retry.receiptGroup).toBe(first.receiptGroup)
    expect(retry.records.map(row => row.cost)).toEqual([40, 45])
    expect(rows.size).toBe(2)
    expect((await save('two')).code).toBe(201)
    expect(rows.size).toBe(4)
  })

  it('does not recreate an individually removed line', async () => {
    const rows = garage()
    rows.delete((await save()).records[0].id)
    expect((await save()).code).toBe(409)
    expect(rows.size).toBe(1)
  })

  it('distinguishes downtime from a missing vehicle', async () => {
    const rows = garage({ offline: true })
    expect((await save()).code).toBe(503)
    expect(rows.size).toBe(0)
  })
})

it('counts repeated parts once, bills labor and retains inspection data without quoted charges', async () => {
  const rows = garage()
  const parts = { item_key: 'oil_change', description: 'Oil parts', cost: 45, work_status: 'completed' }
  const pages = [
    { page_number: 1, page_count: 2, service_date: '2024-12-31', vendor: 'Garage',
      line_items: [parts, { ...parts, description: 'Oil labor' }] },
    { page_number: 2, page_count: 2, line_items: [parts] },
    { page_number: 1, service_date: '2025-01-03', vendor: 'Garage', line_items: [
      { item_key: 'brake_pads_front', description: 'Front pads', measured_value: 2,
        measured_unit: 'mm', work_status: 'inspection' },
      { item_key: 'brake_pads_front', description: 'Replace pads', cost: 700, work_status: 'quote' },
      { item_key: 'other', description: 'Inspection fee', work_status: 'inspection', cost: 24.99 },
    ] },
  ]
  let open, group
  for (const raw of pages) {
    const { document, page, isNewDocument } = assignPage(open, normaliseExtraction(raw))
    const extraction = { ...page, receiptGroup: isNewDocument ? undefined : group }
    const body = { vehicleId: 'one', pageId: crypto.randomUUID(), extraction }
    const result = await handler({ method: 'POST', body }, {
      status(code) { expect(code).toBe(201); return this },
      json(value) { return value },
    })
    open = document
    group = result.receiptGroup
  }
  const records = [...rows.values()]
  expect(records[2].receipt_group).toBe(records[0].receipt_group)
  expect(records[3].measured_value).toBe(2)
  expect(records[4].cost).toBeNull()
  expect(summariseServiceCosts(records, new Date(2025, 1, 1))).toEqual({
    year: 2025, ytd: 24.99, total: 114.99, undated: 0,
    years: [{ year: 2025, cost: 24.99 }, { year: 2024, cost: 90 }],
  })
})
