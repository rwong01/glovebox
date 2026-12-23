import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import handler from '../../api/keep-alive.js'

let res
beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'test-cron-secret')
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'test-publishable-key')
  res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() }
  vi.stubGlobal('fetch', vi.fn())
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('rejects requests without cron authorization before contacting Supabase', async () => {
  await handler({ method: 'GET', headers: {} }, res)
  expect(res.status).toHaveBeenCalledWith(401)
  expect(fetch).not.toHaveBeenCalled()
})

it('fails closed when the cron secret has not been configured', async () => {
  vi.stubEnv('CRON_SECRET', '')
  await handler({ method: 'GET', headers: { authorization: 'Bearer undefined' } }, res)
  expect(res.status).toHaveBeenCalledWith(401)
  expect(fetch).not.toHaveBeenCalled()
})

const request = { method: 'GET', headers: { authorization: 'Bearer test-cron-secret' } }

it('requests only the API description and returns no database content', async () => {
  const cancel = vi.fn()
  fetch.mockResolvedValue({ ok: true, body: { cancel } })
  await handler(request, res)
  expect(fetch).toHaveBeenCalledWith('https://example.supabase.co/rest/v1/', expect.objectContaining({
    headers: { apikey: 'test-publishable-key', Accept: 'application/openapi+json' },
    signal: expect.any(AbortSignal),
  }))
  expect(cancel).toHaveBeenCalled()
  expect(res.status).toHaveBeenCalledWith(200)
  expect(res.json).toHaveBeenCalledWith({ ok: true })
})

it.each(['network', 'http'])('reports an unavailable backend on %s failure', async (kind) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  if (kind === 'network') fetch.mockRejectedValue(new Error('DNS unavailable'))
  else fetch.mockResolvedValue({ ok: false, status: 503 })
  await handler(request, res)
  expect(res.status).toHaveBeenCalledWith(502)
  expect(res.json).toHaveBeenCalledWith({ error: 'Supabase is unreachable or not ready.' })
})
