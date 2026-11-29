import { useEffect, useState } from 'react'
import { Dialog } from '../../../shared/ui/Dialog'
import { Button } from '../../../shared/ui/Button'
import {
  AUTO_PROMPT_DELAY_MS,
  markAutoPromptShown,
  promptInstall,
  shouldAutoPrompt,
  snoozeInstall,
  useInstallPlatform,
} from '../../../shared/pwa/installPrompt'
import type { InstallPlatform } from '../../../shared/pwa/installPrompt'
import { BellIcon, IosShareIcon, SmartphoneIcon } from '../../layout/icons'

/**
 * The "Install UnieMax" bottom sheet (phones only — see `installPrompt.ts`).
 *
 * - Android: an Install button that opens the real system install dialog.
 * - iPhone: Apple allows no install button, so the three Share-menu steps.
 *
 * Opened two ways: automatically by `SellerInstallPrompt` (with its timing
 * rules), or by the seller from the "Install the app" row in More.
 */
export function InstallAppSheet({
  open,
  platform,
  onClose,
  onNotNow,
}: {
  open: boolean
  platform: InstallPlatform
  onClose: () => void
  /** "Not now" — defaults to a plain close. */
  onNotNow?: () => void
}) {
  const [busy, setBusy] = useState(false)

  async function install() {
    setBusy(true)
    try {
      await promptInstall()
    } finally {
      setBusy(false)
      onClose()
    }
  }

  const ios = platform === 'ios'

  return (
    <Dialog
      open={open && platform !== null}
      title="Install UnieMax"
      subtitle={ios ? 'Add it to your home screen' : 'Free · takes a few seconds'}
      onClose={onClose}
      footer={
        ios ? (
          <Button variant="ink" size="lg" full onClick={onClose}>
            Got it
          </Button>
        ) : (
          <>
            <Button variant="ghost" size="lg" onClick={onNotNow ?? onClose}>
              Not now
            </Button>
            <Button variant="ink" size="lg" className="flex-1" onClick={install} disabled={busy}>
              {busy ? 'Opening…' : 'Install'}
            </Button>
          </>
        )
      }
    >
      <div className="flex items-center gap-3">
        <img src={appIconSrc()} alt="" width={56} height={56} className="h-14 w-14 shrink-0 rounded-xl" />
        <div className="min-w-0">
          <p className="text-base font-semibold text-fg">UnieMax</p>
          <p className="text-sm text-muted">Your shop, one tap from your home screen.</p>
        </div>
      </div>

      {ios ? (
        <ol className="mt-4 space-y-3">
          <Step n={1}>
            Tap the <strong className="font-semibold text-fg">Share</strong> button{' '}
            <IosShareIcon className="inline h-4 w-4 align-[-2px]" /> in your browser bar.
          </Step>
          <Step n={2}>
            Scroll down and tap <strong className="font-semibold text-fg">Add to Home Screen</strong>.
          </Step>
          <Step n={3}>
            Tap <strong className="font-semibold text-fg">Add</strong>. UnieMax appears on your home
            screen.
          </Step>
        </ol>
      ) : (
        <ul className="mt-4 space-y-3">
          <Benefit icon={<SmartphoneIcon className="h-4 w-4" />}>
            Opens like an app — full screen, no browser bar.
          </Benefit>
          <Benefit icon={<BellIcon className="h-4 w-4" />}>
            New-order alerts on your phone. Turn them on from the bell.
          </Benefit>
        </ul>
      )}
    </Dialog>
  )
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm text-muted">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-fg text-xs font-semibold text-surface">
        {n}
      </span>
      <span className="pt-0.5">{children}</span>
    </li>
  )
}

function Benefit({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3 text-sm text-muted">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-alt text-fg">
        {icon}
      </span>
      <span className="pt-1.5">{children}</span>
    </li>
  )
}

/** The same icon the home screen will show (dev builds have their own). */
function appIconSrc() {
  const manifest = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href ?? ''
  return manifest.includes('-dev') ? '/pwa-dev-192.png' : '/pwa-192.png'
}

/**
 * The automatic popup on the seller's dashboard. Appears once the seller has
 * been on the dashboard ~30 s, at most once per session; any close snoozes it
 * 30 days and three closes stop it for good (`installPrompt.ts`).
 *
 * The 30 s count from ARRIVAL, not from when the phone became able to install:
 * Chrome on Android offers the install only after ~30 s and a tap itself, so
 * when its offer lands the popup follows within a couple of seconds.
 */
export function SellerInstallPrompt() {
  const platform = useInstallPlatform()
  const [open, setOpen] = useState(false)
  const [arrivedAt] = useState(() => Date.now())

  useEffect(() => {
    if (!platform) return
    if (!shouldAutoPrompt()) return
    const wait = Math.max(2000, AUTO_PROMPT_DELAY_MS - (Date.now() - arrivedAt))
    const timer = window.setTimeout(() => {
      markAutoPromptShown()
      setOpen(true)
    }, wait)
    return () => window.clearTimeout(timer)
  }, [platform, arrivedAt])

  // Any way out of the automatic popup (Not now, ✕, swipe, Got it) snoozes
  // it. After a real install the app never shows it again anyway.
  const dismiss = () => {
    snoozeInstall()
    setOpen(false)
  }

  return <InstallAppSheet open={open} platform={platform} onClose={dismiss} />
}
