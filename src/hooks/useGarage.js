import { useCallback, useEffect, useRef, useState } from 'react'

import {
  listRuleOverrides,
  listServiceRecords,
  listServiceRules,
  listVehicles,
} from '../lib/db.js'

/**
 * Loads the whole garage in one pass: vehicles, every service record, the rule
 * table and any per-vehicle overrides.
 *
 * Fetching everything at once rather than per page is a deliberate call for
 * this app's scale — one to three cars and a few hundred records. It makes
 * navigation between the garage and a vehicle instant, and it means the flag
 * summary on each card is computed from the same data the detail page shows,
 * so the two can never disagree.
 */
export function useGarage() {
  const [state, setState] = useState({
    vehicles: [],
    records: [],
    rules: [],
    overrides: [],
    loading: true,
    error: null,
  })

  const request = useRef(0)
  const load = useCallback(async () => {
    const id = ++request.current
    try {
      const [vehicles, records, rules, overrides] = await Promise.all([
        listVehicles(),
        listServiceRecords(),
        listServiceRules(),
        listRuleOverrides(),
      ])
      if (id !== request.current) return
      setState({ vehicles, records, rules, overrides, loading: false, error: null })
    } catch (err) {
      if (id !== request.current) return
      const message = !err.message || /failed to fetch|networkerror|load failed/i.test(err.message)
        ? 'Could not reach your garage. Check your connection and try again.'
        : err.message
      setState((s) => ({ ...s, loading: false, error: message }))
    }
  }, [])

  useEffect(() => {
    let active = true
    queueMicrotask(() => { if (active) load() })
    return () => { active = false }
  }, [load])

  const refresh = useCallback(() => {
    setState((s) => (s.error ? { ...s, loading: true, error: null } : s))
    return load()
  }, [load])

  return { ...state, refresh }
}
