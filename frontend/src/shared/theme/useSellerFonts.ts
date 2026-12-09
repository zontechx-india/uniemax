import { useEffect } from 'react'

/**
 * TRIAL (Dec 2026): while a screen that calls this is open, <html> carries
 * `theme-seller-fonts` — Poppins for headings and figures, Manrope for body
 * text (index.css). Colours stay the app's own. On <html>, not a wrapper, so
 * the app bar, the phone dock and dialogs drawn in portals use them too.
 * Used by the seller's shop workspace (/mystores/{slug}/**). The builder's
 * live preview is an iframe, so the shop's own look inside it is untouched.
 * `on = false` (the admin console reusing these screens) leaves the app's
 * own fonts.
 */
export function useSellerFonts(on = true) {
  useEffect(() => {
    if (!on) return
    const root = document.documentElement
    root.classList.add('theme-seller-fonts')
    return () => root.classList.remove('theme-seller-fonts')
  }, [on])
}
