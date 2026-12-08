import { usePrivatePageTitle } from '../../../shared/seo'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useParams } from 'react-router-dom'
import { BackLink } from '../../../shared/navTrail'
import { toApiError } from '../../../shared/auth/http'
import { storesApi } from '../../features/stores/storesApi'
import type { StoreDashboard } from '../../features/stores/storesApi'
import { useStore } from '../../features/stores/useStores'
import { isLaunchStep } from '../../features/stores/storeProfile'
import type { StepState } from '../../features/stores/storeProfile'
import type { ManagedStoreContext } from '../../features/stores/useManagedStore'
import { StorePublishCard, StoreShareSheet } from './StorePublishCard'
import { StoreSectionNav, useNavRail } from './StoreSectionNav'
import { StoreMobileNav } from './StoreMobileNav'
import { Button } from '../../../shared/ui/Button'
import {
  ArrowLeftIcon,
  PanelLeftIcon,
  ShareIcon,
  ShieldCheckIcon,
  StoreIcon,
} from '../../layout/icons'
import { useStoreManageScope } from '../../features/stores/storeManageScope'
import { MediaImg } from '../../../shared/media/MediaImg'
import { ToastHost } from './ui/Toast'
import { supplierStatusPill, useDropshipRole } from '../../../packages/dropship'
import { SellerInstallPrompt } from '../../features/install/InstallAppSheet'
import { useCrimsonTheme } from '../../../shared/theme/useCrimsonTheme'

/** The phone strip's status colours (full class names, so Tailwind keeps them). */
const STRIP_TONE = {
  success: { text: 'text-success', dot: 'bg-success' },
  pending: { text: 'text-pending', dot: 'bg-pending' },
  danger: { text: 'text-danger', dot: 'bg-danger' },
} as const

/**
 * The phone strip joined to the app's top bar: the negative margins cancel
 * `AppLayout`'s <main> padding (px-3 / sm:px-5, top py-4) so it runs edge to
 * edge right under the bar. Change both together.
 *
 * Sticky under that bar (`top-14` = the bar's `h-14`). Its fixed 52px height
 * is published as `--seller-strip` (see the layout's root) so the sticky bars
 * and scroll offsets of the pages below can clear it.
 */
const ATTACHED_STRIP =
  'sticky top-14 z-10 -mx-3 -mt-4 h-[52px] border-b border-line bg-surface pl-1 pr-3 sm:-mx-5 sm:pl-3 sm:pr-5'

/**
 * Store management — Flipkart-account style split inside the app's main
 * outlet: a left card listing the manage sections, and a right card where
 * the selected section renders (nested routes → inner <Outlet/>).
 *
 * The section list itself (grouping, collapsing, the icon rail, the mobile
 * dropdown) lives in `StoreSectionNav`; this file owns the shell plus the
 * store and dashboard fetches the nav reads.
 *
 * Children receive the loaded store through outlet context — use
 * `useManagedStore()` (features/stores) instead of refetching.
 */

export function StoreManageLayout() {
  // The URL uses the store's slug (its public identity); the backend
  // resolves id or slug interchangeably, so the same hook works.
  const { storeSlug } = useParams()
  const { store, setStore } = useStore(storeSlug)
  const storeId = store?.id ?? null
  // A tab title a seller can find among open tabs ("Manage · Lakshmi Sarees").
  usePrivatePageTitle('Manage', store?.name)
  // Owner by default; the admin console wraps these routes to say otherwise.
  const scope = useStoreManageScope()
  // TRIAL: the shop workspace wears the red / black palette (owner only).
  useCrimsonTheme(scope.mode === 'owner')
  // A supply-only store (made when its owner joined as a supplier) has no
  // storefront: nothing to publish or share.
  const supplier = useDropshipRole(scope.mode === 'owner' ? storeSlug : null)?.supplier ?? null
  const supplyOnly = supplier?.supplyOnly ?? false
  // Its status is the supplier's own (supplying / waiting / paused), never "Not live yet".
  const supplierPill = supplier && supplyOnly ? supplierStatusPill(supplier.status) : null

  // Minimised-nav preference. Owned here because the grid track width is this
  // file's; the nav renders the icons.
  const [rail, toggleRail] = useNavRail()
  // Phone Share / Publish sheet, opened from the store strip.
  const [shareOpen, setShareOpen] = useState(false)

  // The dashboard is fetched HERE, not on the Dashboard page: the nav badge
  // needs it too, and this layout outlives section navigation, so the seller
  // pays for it once per management session rather than on every visit to the
  // Dashboard section.
  const [dashboard, setDashboard] = useState<StoreDashboard | null>(null)
  const [dashboardError, setDashboardError] = useState<string | null>(null)
  // `inFlight` coalesces concurrent callers; `request` discards a response
  // that lands after the seller has switched stores.
  const inFlight = useRef(false)
  const request = useRef(0)

  // Readiness is derived from the catalog server-side; catalog pages call
  // this after they change it so the nav badges and publish card follow.
  const refreshStore = useCallback(() => {
    if (!storeId) return
    storesApi
      .get(storeId)
      .then((fresh) => setStore(fresh))
      .catch(() => {})
  }, [storeId, setStore])

  const refreshDashboard = useCallback(() => {
    if (!storeId || inFlight.current) return
    inFlight.current = true
    const id = ++request.current
    storesApi
      .getDashboard(storeId)
      .then((data) => {
        if (request.current !== id) return
        setDashboard(data)
        setDashboardError(null)
      })
      .catch((err) => {
        if (request.current === id) setDashboardError(toApiError(err).message)
      })
      .finally(() => {
        inFlight.current = false
      })
  }, [storeId])

  // Runs on arrival and whenever the store changes (`refreshDashboard` is keyed
  // to `storeId`). The Dashboard page only re-fetches on RE-entry, so there is
  // no duplicate request on first load.
  useEffect(() => {
    setDashboard(null)
    setDashboardError(null)
    request.current++
    inFlight.current = false
    refreshDashboard()
  }, [refreshDashboard])

  if (store === undefined) {
    // The shape of the page, not the word "Loading…".
    return (
      <div aria-busy="true" aria-label="Loading your shop" className="mx-auto max-w-7xl space-y-3">
        <div
          className={`h-[52px] animate-pulse lg:hidden ${
            scope.mode === 'owner' ? ATTACHED_STRIP : 'ws-card rounded-lg'
          }`}
        />
        <div className="items-start gap-3 lg:grid lg:grid-cols-[264px_1fr]">
          <div className="ws-card hidden h-[520px] animate-pulse rounded-lg lg:block" />
          <div className="ws-card h-[420px] animate-pulse rounded-lg" />
        </div>
      </div>
    )
  }

  // Unknown/foreign store id → back to the list this store was opened from
  // (the seller's own stores, or the admin console's store list).
  if (store === null) return <Navigate to={scope.indexPath} replace />

  const pendingOrders = dashboard?.stats.pending ?? 0
  const stripTone = STRIP_TONE[supplierPill?.tone ?? (store.isPublished ? 'success' : 'pending')]

  /**
   * Setup marks per nav row.
   *
   * A readiness step already declares the section it is edited in (`href`),
   * so this is grouped straight off the server's registry rather than a
   * second hardcoded list here — add a requirement to `storeReadiness.ts` and
   * its mark appears against the right row with no change to this file.
   *
   * Only steps that block PUBLISHING, and only until the store is live.
   * Address, tax and payout are optional for a cash-on-delivery shop; marking
   * them "Pending" kept Business Details looking unfinished forever for
   * sellers who never want online payment. They are surfaced on the
   * Dashboard's "Accept online payments" card and enforced where they apply.
   */
  const setupSteps = new Map<string, StepState[]>()
  // A supplier account never launches (D-28), so its rows never wait on launch steps.
  if (!store.isPublished && !supplyOnly) {
    for (const step of store.readiness.steps) {
      if (step.totalCount === 0 || !isLaunchStep(step)) continue
      setupSteps.set(step.href, [...(setupSteps.get(step.href) ?? []), step])
    }
  }

  return (
    // The shell is full-width now; this workbench self-caps so form fields
    // and catalog rows stay a readable length on wide screens.
    //
    // `--seller-dock` is the height of the phone tab bar (`StoreMobileNav`):
    // the page pads by it so the last row is not hidden under the bar, and
    // sticky save bars / toasts read it to sit above the bar. Zero from `lg`,
    // where there is no bar.
    //
    // `--seller-strip` is the height of the sticky phone store strip
    // (`ATTACHED_STRIP`): page-level sticky bars sit at
    // `top-[calc(3.5rem+var(--seller-strip,0px))]` to stay below it. Set only
    // for the seller app (the admin console's strip is a non-sticky card) and
    // zero from `lg`, where there is no strip.
    <div
      className={`mx-auto max-w-7xl space-y-3 pb-[var(--seller-dock)] [--seller-dock:calc(84px+env(safe-area-inset-bottom))] lg:pb-0 lg:[--seller-dock:0px] ${
        scope.mode === 'owner' ? '[--seller-strip:52px] lg:[--seller-strip:0px]' : ''
      }`}
    >
      <Link
        to={scope.indexPath}
        className="hidden min-h-tap items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-fg lg:inline-flex"
      >
        <ArrowLeftIcon className="h-4 w-4" />
        All stores
      </Link>

      {/* Phone: one strip naming the shop, whether it is live, and the
          ONE thing to do with it — Share once live, Publish until then. It
          replaced the sidebar card that stacked above every section.
          It is a band joined to the app's top bar (`ATTACHED_STRIP`), not a
          floating card. The admin console pads its pages differently, so
          there it stays a card. */}
      <div
        className={`flex items-center gap-2 lg:hidden ${
          scope.mode === 'owner' ? ATTACHED_STRIP : 'ws-card rounded-lg p-1 pr-2'
        }`}
      >
        <PhoneBackButton storePath={scope.storePath(store.slug)} indexPath={scope.indexPath} />
        {store.logoUrl ? (
          <MediaImg
            sizes="32px"
            src={store.logoUrl}
            alt=""
            className="h-8 w-8 shrink-0 rounded-md object-cover"
          />
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
            <StoreIcon className="h-4 w-4" />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-heading text-sm font-semibold leading-tight text-fg">{store.name}</p>
          <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${stripTone.text}`}>
            <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${stripTone.dot}`} />
            {supplierPill
              ? `${supplierPill.label} · Supplier account`
              : store.isPublished
                ? 'Live'
                : 'Not live yet'}
          </span>
        </div>
        {!supplyOnly && (
          <Button
            type="button"
            onClick={() => setShareOpen(true)}
            aria-haspopup="dialog"
            variant={store.isPublished ? 'secondary' : 'primary'}
            size="sm"
            className="px-3"
          >
            <ShareIcon className="h-4 w-4" />
            {store.isPublished ? 'Share' : 'Publish'}
          </Button>
        )}
      </div>

      {/* Acting on someone else's shop.
          Every screen below this point is the seller's own dashboard, pixel
          for pixel — which is the point (support sees what the caller is
          describing) and also the risk: an admin four clicks in could forget
          whose catalog they are editing. So the warning is not a one-time
          toast but a permanent band, naming the shop, that stays on screen
          for as long as the admin view is open. */}
      {scope.mode === 'admin' && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-pending/40 bg-pending-soft px-4 py-2.5 text-sm"
        >
          <ShieldCheckIcon className="h-4 w-4 shrink-0 text-pending" />
          <span className="font-semibold text-fg">Admin view</span>
          <span className="text-muted">
            You are editing{' '}
            <span className="font-medium text-fg">{store.name}</span> on behalf
            of its owner. Changes save as the seller&rsquo;s own and are
            recorded in the activity log.
          </span>
        </div>
      )}

      <div
        className={`items-start gap-3 space-y-3 lg:grid lg:space-y-0 ${
          rail ? 'lg:grid-cols-[64px_1fr]' : 'lg:grid-cols-[264px_1fr]'
        }`}
      >
        {/* Left: section picker — desktop only; phones use the tab bar.
            Sticky so the publish card stays in view beside a long form. */}
        <aside className="ws-card hidden min-w-0 rounded-lg lg:sticky lg:top-[4.5rem] lg:block">
          {/* The sidebar scrolls itself once it is taller than the window. */}
          <div className="max-h-[calc(100dvh-5.5rem)] overflow-y-auto">

          {/* Store identity + the rail toggle. In rail mode the logo alone
              carries the identity (the name is its tooltip) — a 64px column
              has no room for a second line, and the seller knows which store
              they opened. */}
          {/* Rail is a DESKTOP mode — below `lg` the nav is a dropdown and
              this header stays full — so every rail rule here is `lg:`-only. */}
          <div
            className={`flex items-center gap-3 border-b border-line p-4 ${
              rail ? 'lg:flex-col lg:gap-2 lg:p-2' : ''
            }`}
          >
            {store.logoUrl ? (
              <MediaImg
                sizes="44px"
                src={store.logoUrl}
                alt=""
                title={rail ? store.name : undefined}
                className={`h-11 w-11 shrink-0 rounded-md object-cover ${rail ? 'lg:h-10 lg:w-10' : ''}`}
              />
            ) : (
              <div
                title={rail ? store.name : undefined}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-brand/10 text-brand ${
                  rail ? 'lg:h-10 lg:w-10' : ''
                }`}
              >
                <StoreIcon className="h-5 w-5" />
              </div>
            )}
            <div className={`min-w-0 flex-1 ${rail ? 'lg:hidden' : ''}`}>
              <p className="text-xs text-muted">Managing</p>
              <h1 className="truncate font-body text-sm font-semibold tracking-normal text-fg">
                {store.name}
              </h1>
            </div>
            <button
              type="button"
              onClick={toggleRail}
              aria-pressed={rail}
              title={rail ? 'Expand sections' : 'Minimise sections'}
              className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-alt hover:text-fg lg:inline-flex"
            >
              <PanelLeftIcon className="h-4 w-4" />
              <span className="sr-only">
                {rail ? 'Expand sections' : 'Minimise sections'}
              </span>
            </button>
          </div>

          <StoreSectionNav
            rail={rail}
            pendingOrders={pendingOrders}
            setupSteps={setupSteps}
          />

          {/* Publish & share needs prose width, so rail mode keeps only its
              state — a dot the seller can hover. The rail is a desktop idea
              (below `lg` the nav is a dropdown), so the full card still
              renders on a phone whatever the stored preference says. */}
          {rail && !supplyOnly && (
            <div
              className="hidden justify-center border-t border-line py-3 lg:flex"
              title={store.isPublished ? 'Published' : 'Not published'}
            >
              <span
                role="img"
                aria-label={store.isPublished ? 'Published' : 'Not published'}
                className={`h-2.5 w-2.5 rounded-full ${
                  store.isPublished ? 'bg-success' : 'bg-line'
                }`}
              />
            </div>
          )}
          {!supplyOnly && (
            <div className={rail ? 'lg:hidden' : ''}>
              <StorePublishCard store={store} onStoreChange={setStore} />
            </div>
          )}
          </div>
        </aside>

        {/* Right: the selected section.

            `min-w-0` is load-bearing: a grid item defaults to
            `min-width: auto`, so anything wide inside (a horizontal card
            strip, a table, a long unbroken string) grows the `1fr` track past
            its share and pushes the whole panel off the right edge instead of
            scrolling or truncating within it. */}
        <section className="min-h-[400px] min-w-0">
          <Outlet
            context={
              {
                store,
                onStoreChange: setStore,
                dashboard,
                dashboardError,
                refreshDashboard,
                refreshStore,
              } satisfies ManagedStoreContext
            }
          />
        </section>
      </div>

      {/* Phone navigation + its share sheet. Outside the content area on
          purpose: the bar is `fixed` and must not be clipped by a section
          below it. */}
      <StoreMobileNav
        storeName={store.name}
        pendingOrders={pendingOrders}
        setupSteps={setupSteps}
      />
      <StoreShareSheet
        open={shareOpen}
        store={store}
        onStoreChange={setStore}
        onClose={() => setShareOpen(false)}
      />

      {/* "Saved ✓" confirmations for instant saves (stores/ui `showToast`). */}
      <ToastHost />

      {/* Phones only: "Install UnieMax" sheet on a later visit. The seller's
          own view only — never while an admin is acting on their shop. */}
      {scope.mode === 'owner' && <SellerInstallPrompt />}
    </div>
  )
}

/**
 * The phone strip's back arrow — a phone app's back, not a fixed jump.
 *
 * On the shop's home (Dashboard) it goes up to All stores. On any other page
 * it goes back to the screen the seller came from: Store details opened from
 * the builder returns to the builder (at the same section), Business details
 * opened from a Dashboard card returns to the Dashboard. It used to jump
 * straight to All stores from everywhere, throwing the seller out of the shop.
 * With nothing to go back to (a link opened in a new tab) it goes to the
 * shop's home.
 */
function PhoneBackButton({
  storePath,
  indexPath,
}: {
  storePath: string
  indexPath: string
}) {
  const { pathname } = useLocation()
  const onHome = pathname.replace(/\/$/, '') === storePath.replace(/\/$/, '')
  const label = onHome ? 'All stores' : 'Back'

  return (
    <BackLink
      // Keyed: the two are different back steps, each with its own hook.
      key={onHome ? 'stores' : 'previous'}
      to={onHome ? indexPath : storePath}
      anywhere={!onHome}
      aria-label={label}
      title={label}
      className="flex size-tap shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-fg/5 hover:text-fg"
    >
      <ArrowLeftIcon className="h-5 w-5" />
    </BackLink>
  )
}
