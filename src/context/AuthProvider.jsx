import { useCallback, useEffect, useMemo, useState } from 'react'

import { Button } from '../components/ui/Button.jsx'
import { ErrorNote } from '../components/ui/States.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { AuthContext } from './authContext.js'

/**
 * Holds the Supabase session.
 *
 * Real auth is here from day one even though there is one user. Because the
 * schema already scopes every row by `owner_id` and RLS already enforces it,
 * adding family sharing later is an invite flow and nothing else — no schema
 * migration, no change to any query in this app.
 */
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [loading, setLoading] = useState(true)

  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true

    let receivedEvent = false
    const timer = setTimeout(() => setFailed(true), 15000)

    function accept(next) {
      clearTimeout(timer)
      setFailed(false)
      setSession(next)
      setLoading(false)
    }

    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || receivedEvent) return
      if (error) throw error
      accept(data?.session ?? null)
    }).catch(() => {
      if (active && !receivedEvent) setFailed(true)
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((event, next) => {
      // A late session read must never overwrite a newer sign-in or sign-out.
      if (!active || (event === 'INITIAL_SESSION' && !next)) return
      receivedEvent = true
      accept(next)
    })

    return () => {
      active = false
      clearTimeout(timer)
      subscription?.subscription?.unsubscribe()
    }
  }, [attempt])

  const signIn = useCallback(
    (email, password) => supabase.auth.signInWithPassword({ email, password }),
    [],
  )

  const signUp = useCallback(
    (email, password) =>
      supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: window.location.origin },
      }),
    [],
  )

  const sendMagicLink = useCallback(
    (email) =>
      supabase.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: window.location.origin },
      }),
    [],
  )

  const signOut = useCallback(() => supabase.auth.signOut(), [])

  const value = useMemo(
    () => ({ session, user: session?.user ?? null, loading, signIn, signUp, sendMagicLink, signOut }),
    [session, loading, signIn, signUp, sendMagicLink, signOut],
  )

  if (failed) {
    return (
      <main className="mx-auto max-w-sm space-y-4 px-5 py-12">
        <ErrorNote>Could not check your session. Check your connection and try again.</ErrorNote>
        <Button onClick={() => {
          setFailed(false)
          setAttempt((n) => n + 1)
        }}>Retry</Button>
      </main>
    )
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
