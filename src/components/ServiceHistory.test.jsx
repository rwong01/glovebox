import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { updateServiceRecord, updateServiceRecords } from '../lib/db.js'
import { EditRecordDialog } from './EditRecordDialog.jsx'
import { ServiceLogTable } from './ServiceLogTable.jsx'

vi.mock('../lib/db.js', () => ({
  updateServiceRecord: vi.fn(),
  updateServiceRecords: vi.fn(),
}))

const rules = [{ item_key: 'oil_change', display_name: 'Oil change', type: 'interval' }]
const part = {
  id: 'part', receipt_group: 'invoice', service_date: '2025-01-01', vendor: 'Workshop',
  service_type: 'oil_change', service_type_raw: 'Oil parts', cost: 42.19, mileage_at_service: 12000,
}
const labor = { ...part, id: 'labor', service_type_raw: 'Labor', mileage_at_service: null }
const records = [
  part, labor,
  { ...part, id: 'copy', service_date: null, vendor: null },
  { ...part, id: 'quote', service_type: 'other', service_type_raw: 'Quote: new tires', cost: 450 },
]

let root
let host
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function enter(input, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('keeps the full visit total and edit scope while filtering by one billed line', () => {
  const edit = vi.fn()
  act(() => root.render(<ServiceLogTable records={records} rules={rules} onEditVisit={edit} />))
  enter(host.querySelector('input[type=search]'), 'labor')
  const toggle = host.querySelector('button[aria-expanded]')
  expect(toggle.textContent).toContain('$84.38')
  expect(host.textContent).toContain('Excluded from costs')
  act(() => toggle.click())
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  act(() => host.querySelector('button[aria-label^="Edit this visit"]').click())
  const [visit] = edit.mock.calls[0]
  expect(visit.records).toHaveLength(3)
  expect(visit.duplicates).toHaveLength(1)
})

it('leaves sibling mileage intact when changing a cost on a row without mileage', async () => {
  act(() => root.render(
    <EditRecordDialog open onOpenChange={vi.fn()} record={labor} allRecords={records} rules={rules} />,
  ))
  const form = document.getElementById('edit-record')
  enter(form.querySelector('input[placeholder="89.50"]'), '43')
  await act(async () => form.requestSubmit())
  expect(updateServiceRecord).toHaveBeenCalledWith('labor', expect.objectContaining({ cost: 43 }))
  expect(updateServiceRecords).not.toHaveBeenCalled()
})
