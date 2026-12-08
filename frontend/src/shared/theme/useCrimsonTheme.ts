import { useEffect } from 'react'

/**
 * TRIAL (Dec 2026): while a screen that calls this is open, <html> carries
 * `theme-crimson` — the red / black palette with Poppins + Manrope
 * (index.css). On <html>, not a wrapper, so the app bar, the phone dock and
 * dialogs drawn in portals wear it too. Used by the seller's shop workspace
 * (/mystores/{slug}/**). The builder's live preview is an iframe, so the
 * shop's own look inside it is untouched. `on = false` (the admin console
 * reusing these screens) leaves the app's own look.
 */
export function useCrimsonTheme(on = true) {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.classList.add('theme-crimson')
    return () => root.classList.remove('theme-crimson')
  }, [on])
}
