import { afterEach, describe, expect, it, vi } from 'vitest'

import { extractReceipt, normaliseExtraction, parseImageInput } from './vision.js'
import { isQuoteOnly, parseMeasurementValue, toCanonicalMeasurement } from './serviceItems.js'

describe('Gemini capacity failures', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function mockGemini(...responses) {
    vi.stubEnv('GEMINI_API_KEY', 'test-key')
    vi.stubEnv('GEMINI_MODEL', 'gemini-3.5-flash-lite')
    const request = vi.fn()
    for (const response of responses) request.mockResolvedValueOnce(response)
    vi.stubGlobal('fetch', request)
    return request
  }

  it('uses the fallback on overload and returns its extraction', async () => {
    const request = mockGemini(new Response('Busy', { status: 503 }), Response.json({
      candidates: [{ content: { parts: [{ text: '{"vendor":"Auto Shop","line_items":[]}' }] } }],
    }))
    await expect(extractReceipt({ image: 'YWJj' })).resolves.toMatchObject({ vendor: 'Auto Shop' })
    expect(request.mock.calls.map(([url]) => url.split('/').at(-1))).toEqual([
      'gemini-3.5-flash-lite:generateContent', 'gemini-3.1-flash-lite:generateContent',
    ])
    expect(request.mock.calls[1][1].signal).toBe(request.mock.calls[0][1].signal)
  })

  it('keeps actual rate limits on the existing queue path', async () => {
    const request = mockGemini(new Response('Rate limited', { status: 429 }))
    await expect(extractReceipt({ image: 'YWJj' })).rejects.toMatchObject({ statusCode: 429 })
    expect(request).toHaveBeenCalledTimes(1)
  })
})

describe('measurement conversion', () => {
  it('keeps a reading already in the canonical unit', () => {
    expect(toCanonicalMeasurement(8, '32nds', 'tires_tread_front')).toBe(8)
    expect(toCanonicalMeasurement(5.5, 'mm', 'brake_pads_front')).toBe(5.5)
  })

  it('converts a metric tread reading into 32nds', () => {
    // 6.35mm is exactly 8/32".
    expect(toCanonicalMeasurement(6.35, 'mm', 'tires_tread_front')).toBe(8)
  })

  it('converts 32nds pad thickness into millimetres', () => {
    expect(toCanonicalMeasurement(8, '32nds', 'brake_pads_front')).toBeCloseTo(6.35, 2)
  })

  it('converts decimal inches', () => {
    expect(toCanonicalMeasurement(0.25, 'in', 'tires_tread_front')).toBe(8)
  })

  it('assumes the canonical unit when the model does not say', () => {
    expect(toCanonicalMeasurement(6, null, 'tires_tread_front')).toBe(6)
  })

  it('rejects a reading no pad or tyre could have', () => {
    expect(toCanonicalMeasurement(400, 'mm', 'brake_pads_front')).toBeNull()
    expect(toCanonicalMeasurement(-3, 'mm', 'brake_pads_front')).toBeNull()
  })

  it('ignores measurements on items that are not measurable', () => {
    expect(toCanonicalMeasurement(5, 'mm', 'oil_change')).toBeNull()
  })

  it('reads the shapes a receipt actually prints', () => {
    expect(parseMeasurementValue('8/32')).toBe(8)
    expect(parseMeasurementValue('5.5 mm')).toBe(5.5)
    expect(parseMeasurementValue(7)).toBe(7)
    expect(parseMeasurementValue('n/a')).toBeNull()
  })
})

describe('extraction normalisation', () => {
  const base = {
    is_service_record: true,
    service_date: '2024-03-03',
    mileage: 84210,
    vendor: '  Dave’s Auto  ',
    line_items: [{ item_key: 'oil_change', description: 'Full synthetic oil & filter', cost: 89.5 }],
    raw_text: 'INVOICE ...',
    confidence: 0.92,
  }

  it('passes a clean extraction through', () => {
    const out = normaliseExtraction(base)
    expect(out.serviceDate).toBe('2024-03-03')
    expect(out.mileage).toBe(84210)
    expect(out.vendor).toBe('Dave’s Auto')
    expect(out.lineItems[0].cost).toBe(89.5)
  })

  it('maps an unrecognised key onto the catch-all instead of dropping the line', () => {
    const out = normaliseExtraction({ ...base, line_items: [{ item_key: 'flux_capacitor', description: 'Wiper blades' }] })
    expect(out.lineItems).toHaveLength(1)
    expect(out.lineItems[0].item_key).toBe('other')
    expect(out.lineItems[0].description).toBe('Wiper blades')
  })

  it('converts a line item measurement and keeps the raw reading for reference', () => {
    const out = normaliseExtraction({
      ...base,
      line_items: [{ item_key: 'tires_tread_front', description: 'Tread depth LF', measured_value: 6.35, measured_unit: 'mm' }],
    })
    expect(out.lineItems[0].measured_value).toBe(8)
    expect(out.lineItems[0].measured_raw).toBe('6.35 mm')
  })

  it('only accepts a verdict on the item that has one', () => {
    const out = normaliseExtraction({
      ...base,
      line_items: [
        { item_key: 'brake_rotors_front', description: 'Rotors', verdict: 'near_minimum' },
        { item_key: 'oil_change', description: 'Oil', verdict: 'below_minimum' },
      ],
    })
    expect(out.lineItems[0].verdict).toBe('near_minimum')
    expect(out.lineItems[1].verdict).toBeNull()
  })

  it('rejects an impossible date rather than storing it', () => {
    expect(normaliseExtraction({ ...base, service_date: '2024-02-31' }).serviceDate).toBeNull()
    expect(normaliseExtraction({ ...base, service_date: '1823-01-01' }).serviceDate).toBeNull()
  })

  it('accepts a valid date in whatever format the model returned it', () => {
    // These used to be dropped for not being zero-padded ISO, which is the bug
    // that left so many scanned records undated.
    expect(normaliseExtraction({ ...base, service_date: '03/03/2024' }).serviceDate).toBe('2024-03-03')
    expect(normaliseExtraction({ ...base, service_date: '2024-3-3' }).serviceDate).toBe('2024-03-03')
    expect(normaliseExtraction({ ...base, service_date: 'Mar 3, 2024' }).serviceDate).toBe('2024-03-03')
  })

  it('falls back to the printed date when the model failed to convert it', () => {
    const out = normaliseExtraction({ ...base, service_date: 'unknown', service_date_raw: '03/03/24' })
    expect(out.serviceDate).toBe('2024-03-03')
    expect(out.serviceDateSource).toBe('raw')
  })

  it('recovers a date from the transcription when the fields came back empty', () => {
    const out = normaliseExtraction({
      ...base,
      service_date: null,
      service_date_raw: null,
      raw_text: "DAVE'S AUTO  Invoice #12345  Date: 03/03/2024  Odometer 84,210",
    })
    expect(out.serviceDate).toBe('2024-03-03')
    expect(out.serviceDateSource).toBe('text')
  })

  it('rejects an odometer reading that is a misread rather than a mileage', () => {
    expect(normaliseExtraction({ ...base, mileage: 99999999 }).mileage).toBeNull()
    expect(normaliseExtraction({ ...base, mileage: -5 }).mileage).toBeNull()
  })

  it('survives a response missing everything optional', () => {
    const out = normaliseExtraction({ is_service_record: true, line_items: [], raw_text: '' })
    expect(out.lineItems).toEqual([])
    expect(out.mileage).toBeNull()
    expect(out.vendor).toBeNull()
  })

  it('flags a photo that is not a service record at all', () => {
    expect(normaliseExtraction({ ...base, is_service_record: false }).isServiceRecord).toBe(false)
  })
})

describe('image input parsing', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUg=='

  it('accepts a data URL and picks up its mime type', () => {
    const out = parseImageInput(`data:image/png;base64,${png}`)
    expect(out.mimeType).toBe('image/png')
    expect(out.data).toBe(png)
  })

  it('accepts a bare base64 string', () => {
    expect(parseImageInput(png).data).toBe(png)
  })

  it('rejects anything that is not base64', () => {
    expect(() => parseImageInput('not an image!')).toThrow(/base64/)
    expect(() => parseImageInput('')).toThrow(/No image/)
  })
})

describe('inspection and estimate', () => {
  it('keeps paid checks and measurements without logging proposed work', () => {
    const result = normaliseExtraction({
      mileage: 'N/A',
      line_items: [
        { work_status: 'inspection', item_key: 'brake_pads_front', measured_value: '.25', measured_unit: 'in' },
        { work_status: 'inspection', item_key: 'oil_change', description: 'Check oil', cost: 15 },
        { work_status: 'quote', item_key: 'tires_age_front', description: 'New tires', cost: 500 },
        { item_key: 'battery', description: 'Battery replacement declined', cost: 200 },
      ],
    })
    expect(result.mileage).toBeNull()
    expect(result.lineItems).toMatchObject([
      { item_key: 'brake_pads_front', measured_value: 6.35 },
      { item_key: 'other', cost: 15 },
      { item_key: 'other', description: 'Quote: New tires', cost: null },
      { item_key: 'other', cost: null },
    ])
  })

  it('handles embedded units and rejects malformed readings', () => {
    expect(toCanonicalMeasurement('8/32"', null, 'brake_pads_rear')).toBe(6.35)
    expect(toCanonicalMeasurement('6.35mm', null, 'tires_tread_front')).toBe(8)
    expect(toCanonicalMeasurement('1/8', 'in', 'brake_pads_front')).toBeNull()
    expect(toCanonicalMeasurement(3, 'cm', 'brake_pads_front')).toBeNull()
    expect(normaliseExtraction({ mileage: '-10', line_items: [{ cost: ' ' }] })).toMatchObject({
      mileage: null, lineItems: [{ cost: null }],
    })
  })
})

describe('Gemini capacity handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  it.each(['gemini-3.1-flash-lite', 'custom'])('retries 503 once with a shared deadline from %s', async (model) => {
    vi.useFakeTimers()
    vi.stubEnv('GEMINI_API_KEY', 'test')
    vi.stubEnv('GEMINI_MODEL', model)
    const request = vi.fn()
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: '{"line_items":[]}' }] } }] }))
    vi.stubGlobal('fetch', request)
    const result = extractReceipt({ image: 'AAAA' })
    await vi.advanceTimersByTimeAsync(1000)
    await expect(result).resolves.toMatchObject({ lineItems: [] })
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls[1][0]).toContain('gemini-3.1-flash-lite')
    expect(request.mock.calls[1][1].signal).toBe(request.mock.calls[0][1].signal)
  })

  it('never forwards provider error details to the user', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('internal configuration', { status: 403 })))
    await expect(extractReceipt({ image: 'AAAA' })).rejects.toThrow(/rejected the request/)
  })

  it('passes 429 straight to the queue with the provider delay rounded up', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test')
    const request = vi.fn().mockResolvedValue(Response.json({
      error: { details: [{ retryDelay: '2.5s' }] },
    }, { status: 429 }))
    vi.stubGlobal('fetch', request)
    await expect(extractReceipt({ image: 'AAAA' })).rejects.toMatchObject({
      statusCode: 429, retryAfter: 3, quotaScope: 'per-minute',
    })
    expect(request).toHaveBeenCalledTimes(1)
  })
})

it('retains completed charges when the wording also mentions a recommendation', () => {
  expect(isQuoteOnly('Performed manufacturer recommended maintenance')).toBe(false)
  expect(isQuoteOnly('Oil changed, customer declined tires')).toBe(false)
  expect(isQuoteOnly('Oil change not performed')).toBe(true)
})
