/**
 * POST /api/save-record
 *
 * Writes one scanned receipt to the log. A receipt usually describes several
 * services, so this inserts one `service_records` row per line item, sharing a
 * `receipt_group` so they can be shown and undone together.
 *
 * There is deliberately no review-before-save step: records land immediately
 * and stay editable from the service log. The one thing this route will not do
 * silently is lower a vehicle's odometer — see the mileage note below.
 *
 * Body: { vehicleId, extraction, pageId?, source? }
 */
import { createHash, randomUUID } from 'node:crypto'

import { detectMileageConflict } from '../src/lib/mileage.js'
import { methodGuard, requireUser, sendError } from './_lib/supabase.js'

export default async function handler(req, res) {
  if (!methodGuard(req, res, 'POST')) return

  try {
    const { supabase } = await requireUser(req)
    const { vehicleId, extraction, pageId, source = 'ocr' } = req.body ?? {}

    if (pageId !== undefined && !isUuid(pageId)) throw bad('Invalid scan identifier.')
    if (!vehicleId) throw bad('No vehicle selected.')
    if (!extraction || !Array.isArray(extraction.lineItems) || extraction.lineItems.length === 0) {
      throw bad('Nothing to save — the scan produced no line items.')
    }

    // RLS scopes this to the caller's own vehicles: a mismatched id reads as
    // "not found" rather than leaking that someone else's vehicle exists.
    const { data: vehicle, error: vehicleError } = await supabase
      .from('vehicles')
      .select('id, current_mileage')
      .eq('id', vehicleId)
      .maybeSingle()

    if (vehicleError) throw unavailable()
    if (!vehicle) throw bad('That vehicle is not in your garage.', 404)

    // Read the newest dated record BEFORE inserting, so the rows about to be
    // written are not their own point of comparison.
    const { data: newestOnFile, error: historyError } = await supabase
      .from('service_records')
      .select('service_date, mileage_at_service')
      .eq('vehicle_id', vehicle.id)
      .not('service_date', 'is', null)
      .not('mileage_at_service', 'is', null)
      .order('service_date', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (historyError) throw unavailable()

    // No date is a normal outcome, not a defect: continuation pages of a
    // multi-page invoice carry line items and nothing else. Storing null beats
    // substituting today, which would date a 2019 oil change to this morning.
    const serviceDate = extraction.serviceDate || null
    const mileage = Number.isFinite(extraction.mileage) ? extraction.mileage : null

    // Pages of one document share a group, so the client may pass one in.
    const receiptGroup = isUuid(extraction.receiptGroup) ? extraction.receiptGroup : randomUUID()

    const rows = extraction.lineItems.map((item, index) => ({
      ...(pageId && { id: lineId(vehicle.id, pageId, index) }),
      vehicle_id: vehicle.id,
      service_date: serviceDate,
      mileage_at_service: mileage,
      service_type: item.item_key || 'other',
      service_type_raw: item.description || null,
      cost: numberOrNull(item.cost),
      measured_value: numberOrNull(item.measured_value),
      verdict: item.verdict || null,
      vendor: extraction.vendor || null,
      raw_notes: extraction.rawText || null,
      source: source === 'manual' ? 'manual' : 'ocr',
      receipt_group: receiptGroup,
    }))

    const { data: inserted, error: insertError } = await supabase
      .from('service_records')
      .insert(rows)
      .select()

    // A lost response can leave the whole batch committed. Never upsert:
    // a retry must not overwrite a correction made in the service log.
    if (pageId && insertError?.code === '23505') {
      const { data, error } = await supabase.from('service_records')
        .select()
        .eq('vehicle_id', vehicle.id)
        .in('id', rows.map(row => row.id))
      if (error) throw unavailable()
      const saved = new Map(data.map(row => [row.id, row]))
      const records = rows.map(row => saved.get(row.id))
      if (records.some(row => !row || row.receipt_group !== records[0].receipt_group)) {
        throw bad('Part of this scan already exists. Check the service log before retrying.', 409)
      }
      const first = records[0]
      return res.status(200).json({
        records,
        receiptGroup: first.receipt_group,
        mileageConflict: detectMileageConflict({
          serviceDate: first.service_date,
          mileage: first.mileage_at_service,
          newestOnFile,
          currentMileage: vehicle.current_mileage,
        }),
      })
    }
    if (insertError?.code?.startsWith('2')) throw bad('Check the date, mileage and service details.')
    if (insertError || inserted?.length !== rows.length) throw unavailable()

    return res.status(201).json({
      records: inserted ?? [],
      receiptGroup,
      mileageConflict: detectMileageConflict({
        serviceDate,
        mileage,
        newestOnFile,
        currentMileage: vehicle.current_mileage,
      }),
    })
  } catch (err) {
    return sendError(res, err)
  }
}

// Stable UUIDv8 per capture and line. The primary key makes concurrent
// retries atomic while allowing identical lines on the same page.
function lineId(vehicle, page, index) {
  const bytes = createHash('sha256').update(`${vehicle}:${page.toLowerCase()}:${index}`).digest()
  bytes[6] = (bytes[6] & 15) | 128
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toString('hex', 0, 16)
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

function unavailable() {
  return bad('Could not confirm the save. Retry this scan when the database is available.', 503)
}

function isUuid(value) {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

function bad(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

