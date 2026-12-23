import { afterEach, describe, expect, it, vi } from 'vitest'

import { extractReceipt, saveRecord } from './api.js'

vi.mock('./supabaseClient.js', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'synthetic' } } }) } },
}))

const page = {
  vehicleId: 'car',
  pageId: 'a0a0a0a0-1234-4000-8000-000000000000',
  extraction: { lineItems: [{ description: 'Oil' }, { description: 'Labor' }] },
}

describe('receipt queue API', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rejects a gateway page or partial save instead of discarding the local photo', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('<html>offline</html>'))
      .mockResolvedValueOnce(Response.json({ records: [{}], receiptGroup: 'group' })))
    await expect(saveRecord(page)).rejects.toThrow('did not confirm')
    await expect(saveRecord(page)).rejects.toThrow('did not confirm')
  })

  it('reuses the scan identifier after a lost response', async () => {
    const saved = { records: [{}, {}], receiptGroup: 'group' }
    const request = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValueOnce(Response.json(saved))
    vi.stubGlobal('fetch', request)
    await expect(saveRecord(page)).rejects.toThrow('Connection lost')
    await expect(saveRecord(page)).resolves.toEqual(saved)
    expect(request.mock.calls.map(([, options]) => JSON.parse(options.body))).toEqual([page, page])
  })

  it('does not cache an empty result as a page ready to save', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ extraction: { lineItems: [] } }))
    await expect(extractReceipt({ image: 'mock' })).rejects.toThrow('No service items')
  })

  it('passes quota scope and pause duration back to the queue', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'Busy', quotaScope: 'daily', retryAfter: 90 }, { status: 429 }))
    await expect(extractReceipt({ image: 'mock' })).rejects.toMatchObject({
      status: 429, quotaScope: 'daily', retryAfter: 90,
    })
  })
})
