import { normaliseSupabaseKey, normaliseSupabaseUrl } from '../src/lib/supabaseUrl.js'

// Daily, authenticated Vercel Cron check. Uses the existing public API key;
// it never signs in, reads service records, or needs a service-role key.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'Use GET.' })
  }
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers?.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: 'Unauthorized.' })
  }

  const url = normaliseSupabaseUrl(process.env.VITE_SUPABASE_URL)
  const key = normaliseSupabaseKey(process.env.VITE_SUPABASE_ANON_KEY)
  if (!url || !key) return res.status(503).json({ error: 'Supabase is not configured.' })

  try {
    // Request PostgREST's API description rather than user-owned rows. This is
    // best-effort activity on the free tier, not a guarantee against pausing.
    const response = await fetch(`${url}/rest/v1/`, {
      headers: { apikey: key, Accept: 'application/openapi+json' },
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
    await response.body?.cancel()
    if (!response.ok) throw new Error(`Supabase returned HTTP ${response.status}`)
    return res.status(200).json({ ok: true })
  } catch {
    console.error('Supabase keep-alive check failed.')
    return res.status(502).json({ error: 'Supabase is unreachable or not ready.' })
  }
}
