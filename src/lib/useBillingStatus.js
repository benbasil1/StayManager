import { useCallback, useEffect, useState } from 'react'
import * as api from './api'
import { isSupabaseConfigured } from './supabase'

// Current subscription status for the signed-in owner. Refreshes after any payment / code activation ('sm:billing').
// Returns st = null until known (and always in demo mode), so nothing premium-related is shown by mistake.
export function useBillingStatus() {
  const [st, setSt] = useState(null)
  const reload = useCallback(() => api.billingStatus().then(setSt).catch(() => {}), [])
  useEffect(() => {
    if (!isSupabaseConfigured) return
    reload()
    window.addEventListener('sm:billing', reload)
    return () => window.removeEventListener('sm:billing', reload)
  }, [reload])
  return { st, reload }
}
