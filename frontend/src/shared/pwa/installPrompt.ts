import { useSyncExternalStore } from 'react'

/**
 * "Install the app" — phones only.
 *
 * A website can't install itself; the BROWSER does, and each browser allows a
 * different amount:
 * - **Android** (Chrome / Edge / Samsung): fires `beforeinstallprompt`. We keep
 *   that event and call its `prompt()` from our own button → the real system
 *   install dialog, one tap.
 * - **iPhone / iPad** (any browser): Apple gives websites no install button.
 *   We can only show the steps (Share → Add to Home Screen).
 * - **In-app browsers** (Instagram, Facebook…): can't install at all.
 * - **Desktop**: deliberately not offered (product decision, Nov 2026).
 *
 * Chrome fires `beforeinstallprompt` early — usually before the seller pages
 * have even loaded — so `initInstallPrompt()` runs at app start (main.tsx)
 * and keeps the event here until a sheet asks for it.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export type InstallPlatform = 'android' | 'ios' | null

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

// ---- Storage (per device; every read/write may throw in private mode) ------

const KEY = 'um.install'

interface InstallMemory {
  /** Set once the app was installed (appinstalled, or opened standalone). */
  installed?: boolean
  /** Separate browser sessions in which a seller opened their dashboard. */
  visits?: number
  /** When "Not now" was last tapped (ms), and how many times in total. */
  dismissedAt?: number
  dismissCount?: number
}

function readMemory(): InstallMemory {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as InstallMemory
  } catch {
    return {}
  }
}

function writeMemory(patch: Partial<InstallMemory>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...readMemory(), ...patch }))
  } catch {
    // Private mode / blocked storage: the popup may simply show again.
  }
}

// ---- Device facts ------------------------------------------------------------

/** Already running as the installed app (no browser bar). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function userAgent() {
  return typeof navigator === 'undefined' ? '' : navigator.userAgent
}

function isIos(): boolean {
  const ua = userAgent()
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
}

function isAndroid(): boolean {
  return /Android/.test(userAgent())
}

/** Instagram / Facebook / LinkedIn / Snapchat browsers can't install. */
function isInAppBrowser(): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Snapchat|Line\//.test(userAgent())
}

// ---- Bootstrap (call once from main.tsx) -------------------------------------

export function initInstallPrompt(): void {
  if (typeof window === 'undefined') return

  if (isStandalone()) writeMemory({ installed: true })

  window.addEventListener('beforeinstallprompt', (event) => {
    // Phones only: on a computer Chrome keeps its own install icon.
    if (!isAndroid()) return
    // Stops Chrome's own mini-banner; we show our sheet at a better moment.
    // The browser menu's "Install app" still works for everyone.
    event.preventDefault()
    deferred = event as BeforeInstallPromptEvent
    notify()
  })

  window.addEventListener('appinstalled', () => {
    deferred = null
    writeMemory({ installed: true })
    notify()
  })
}

// ---- What the UI reads -------------------------------------------------------

/**
 * Which install sheet this phone can show right now, or `null` when it can't
 * (desktop, already installed, in-app browser, or Android before Chrome has
 * offered the install).
 */
function currentPlatform(): InstallPlatform {
  if (isStandalone() || readMemory().installed || isInAppBrowser()) return null
  if (isIos()) return 'ios'
  if (isAndroid() && deferred) return 'android'
  return null
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Re-renders when Chrome offers the install or the app gets installed. */
export function useInstallPlatform(): InstallPlatform {
  return useSyncExternalStore(subscribe, currentPlatform, () => null)
}

/** Android: opens the system install dialog. Resolves true if accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred
  if (!event) return false
  // An event can be prompted only once; Chrome fires a fresh one if declined.
  deferred = null
  notify()
  await event.prompt()
  const { outcome } = await event.userChoice
  if (outcome === 'accepted') writeMemory({ installed: true })
  return outcome === 'accepted'
}

// ---- When the automatic popup may appear --------------------------------------

const DAY = 24 * 60 * 60 * 1000
const SNOOZE_DAYS = 30
const MAX_DISMISSALS = 3
const SESSION_KEY = 'um.install.visit'

/**
 * Counts this browser session as one dashboard visit (once per session) and
 * says whether the automatic popup may show: from the SECOND visit, not within
 * 30 days of "Not now", and never again after 3 "Not now"s. The menu row
 * ignores these rules — it is always there for a seller who changes their mind.
 */
export function shouldAutoPrompt(): boolean {
  let firstTimeThisSession = false
  try {
    const session = sessionStorage.getItem(SESSION_KEY)
    // Already shown in this session: once is enough.
    if (session === 'shown') return false
    firstTimeThisSession = !session
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch {
    // No session storage: count nothing, show nothing.
    return false
  }
  const memory = readMemory()
  const visits = (memory.visits ?? 0) + (firstTimeThisSession ? 1 : 0)
  if (firstTimeThisSession) writeMemory({ visits })

  if (visits < 2) return false
  if ((memory.dismissCount ?? 0) >= MAX_DISMISSALS) return false
  if (memory.dismissedAt && Date.now() - memory.dismissedAt < SNOOZE_DAYS * DAY) return false
  return true
}

/** The automatic popup appeared — don't show it again this session. */
export function markAutoPromptShown(): void {
  try {
    sessionStorage.setItem(SESSION_KEY, 'shown')
  } catch {
    // Nothing to remember it in; shouldAutoPrompt already returned false then.
  }
}

/** "Not now" on the automatic popup. */
export function snoozeInstall(): void {
  const memory = readMemory()
  writeMemory({ dismissedAt: Date.now(), dismissCount: (memory.dismissCount ?? 0) + 1 })
}
