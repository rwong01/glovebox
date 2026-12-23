/**
 * Client-side wrappers for the two serverless routes.
 *
 * Everything else the app does goes straight to Supabase through the browser
 * SDK, where row-level security already scopes reads and writes. These two
 * exist because one needs a key that must never reach the browser, and the
 * other writes several rows as a single receipt.
 */
import { supabase } from './supabaseClient.js'

async function authHeader() {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw new Error('Could not refresh your session. Check your connection and retry.')
  const token = data?.session?.access_token
  if (!token) throw new Error('Your session has expired. Sign in again.')
  return { Authorization: `Bearer ${token}` }
}

async function post(path, body) {
  const headers = { 'content-type': 'application/json', ...(await authHeader()) }
  let response
  try {
    response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(body) })
  } catch {
    throw new Error('Connection lost. Check your network and retry this page.')
  }

  let payload = null
  try {
    payload = await response.json()
  } catch {
    // A non-JSON body means something upstream failed before the handler ran.
  }

  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`)
    error.status = response.status
    error.payload = payload
    // Carried up so the upload queue can pause rather than fail the batch.
    if (Number.isFinite(payload?.retryAfter)) error.retryAfter = payload.retryAfter
    if (payload?.quotaScope) error.quotaScope = payload.quotaScope
    throw error
  }
  return payload
}

/** Runs one image through the vision model. Writes nothing. */
export async function extractReceipt({ image, mimeType, itemKeys }) {
  const result = await post('/api/extract-receipt', { image, mimeType, itemKeys })
  if (!Array.isArray(result?.extraction?.lineItems) || !result.extraction.lineItems.length) {
    throw new Error('No service items were read. Retry or upload a clearer photo.')
  }
  return result
}

/**
 * Saves an extraction as one or more service records.
 * Resolves with `{ records, receiptGroup, mileageConflict }`.
 */
export async function saveRecord({ vehicleId, extraction, source, pageId }) {
  const result = await post('/api/save-record', { vehicleId, extraction, source, pageId })
  if (!Array.isArray(result?.records) || !result.records.length ||
      result.records.length !== extraction.lineItems.length || !result.receiptGroup) {
    throw new Error('The server did not confirm this save. Retry this page.')
  }
  return result
}
