import {
  createBrowserRouter,
  Navigate,
  Outlet,
  ScrollRestoration,
  useLocation,
  useParams,
} from 'react-router-dom'
import { AppLayout } from '../layout/AppLayout'
import { RequireCustomer } from './RequireCustomer'
import { LoginRoute } from '../pages/LoginRoute'
import { RouteError } from '../../shared/ui/RouteError'
import { NavTrailRecorder } from '../../shared/navTrail'
import {
  affiliatePartnerRoutes,
  affiliatePublicRoutes,
  affiliateSellerRoutes,
} from '../../packages/affiliate'
import { dropshipPublicRoutes, dropshipStoreRoutes } from '../../packages/dropship'

/**
 * `/stores/**` → `/mystores/**`, forwarding the rest of the path, the query
 * and the hash untouched.
 *
 * Store management moved off `/stores` because it read as the public
 * storefront (`/store/{slug}`). This keeps every link already in the wild
 * working — notification rows in the database, a seller's bookmark, a link
 * someone pasted into a support thread — and `replace` keeps the dead prefix
 * out of the seller's back button.
 */
function LegacyStoresRedirect() {
  const rest = useParams()['*'] ?? ''
  const { search, hash } = useLocation()
  return <Navigate to={`/mystores${rest ? `/${rest}` : ''}${search}${hash}`} replace />
}

/**
 * Appearance, Homepage, and the old full-screen theme preview → the Store
 * Builder, which is now the one place a storefront is designed. `replace`
 * keeps the retired path out of the seller's back button.
 */
function BuilderRedirect() {
  const { storeSlug = '' } = useParams()
  return <Navigate to={`/mystores/${storeSlug}/builder`} replace />
}

/**
 * The seller's old payout-policy page → the public policy page, keeping
 * `?version=N`. `replace` keeps the retired path out of the back button.
 */
function PayoutPolicyRedirect() {
  const { search } = useLocation()
  return <Navigate to={`/policies/PYO-001${search}`} replace />
}

/**
 * Marketplace router — everything that is not the per-store shopping surface
 * (`/store`, `/cart`, `/checkout` live in `publicRouter.tsx`).
 *
 * Three tiers:
 *   1. PUBLIC pages — the marketplace homepage `/`, `/login`, and the footer
 *      info pages. They render for guests; session-aware bits adapt via
 *      `useMarketSession()`.
 *   2. The ACCOUNT subtree — wrapped in `<RequireCustomer>` (guests are
 *      redirected to /login?next=…), then in the existing `AppLayout` shell.
 *   3. Fallback — unknown paths go home.
 *
 * Every page is a `lazy` route, so each one is a separate chunk.
 */
export const router = createBrowserRouter([
  {
    // One error screen for every page below — a failed lazy chunk after a
    // deploy reloads itself; anything else gets a friendly page, not
    // react-router's developer error.
    errorElement: <RouteError />,
    // Back/forward land where the visitor was, not at the top of the page
    // (the public router does the same).
    element: (
      <>
        <ScrollRestoration />
        <NavTrailRecorder />
        <Outlet />
      </>
    ),
    children: [
      // ---- Public marketplace pages -------------------------------------------
      {
        path: '/',
        lazy: async () => ({
          Component: (await import('../pages/HomePage')).HomePage,
        }),
      },
      { path: '/login', element: <LoginRoute /> },
      // Seller landing page — where seller-acquisition ads point. Public; the
      // homepage speaks to shoppers, this one only to people opening a store.
      {
        path: '/sell',
        lazy: async () => ({
          Component: (await import('../pages/SellPage')).SellPage,
        }),
      },
      // Global category landing pages — the platform's only pages about a KIND of
      // product rather than about a shop, and so the only ones that can rank for
      // a category term. Public, no layout wrapper (the page brings its own
      // marketplace chrome).
      {
        path: '/c/:slug',
        lazy: async () => ({
          Component: (await import('../pages/BrowseCategoryPage')).BrowseCategoryPage,
        }),
      },
      // Marketplace "View all" pages — the full lists behind the homepage's
      // capped rows (Popular categories, Top Stores, Fresh Finds). `/shops`,
      // not `/stores`: that prefix still redirects old seller links below.
      {
        path: '/categories',
        lazy: async () => ({
          Component: (await import('../pages/AllCategoriesPage')).AllCategoriesPage,
        }),
      },
      {
        path: '/shops',
        lazy: async () => ({
          Component: (await import('../pages/AllShopsPage')).AllShopsPage,
        }),
      },
      {
        path: '/new',
        lazy: async () => ({
          Component: (await import('../pages/NewArrivalsPage')).NewArrivalsPage,
        }),
      },
      // Full search results — where the header search box's Enter and
      // "See all results" go. `noindex, follow`.
      {
        path: '/search',
        lazy: async () => ({
          Component: (await import('../pages/SearchPage')).SearchPage,
        }),
      },
      // Footer info pages — public routes: About, Contact and the Refund and
      // Shipping policies have real content, Privacy and Terms a holding page
      // with the support contact until the business supplies the legal text.
      // `support` is NOT among them: it is a real page in the account subtree
      // below, since a ticket needs to know who is writing.
      ...['about', 'privacy', 'terms', 'contact', 'refund-policy', 'shipping-policy'].map((page) => ({
        path: `/${page}`,
        lazy: async () => ({
          Component: (await import('../pages/InfoComingSoonPage')).InfoComingSoonPage,
        }),
      })),
      // Platform policies (PolicyHub) — public, one tab per reader; a policy
      // published in the admin console appears with no code change.
      {
        path: '/policies',
        lazy: async () => ({
          Component: (await import('../pages/policies/PoliciesPage')).PoliciesPage,
        }),
      },
      {
        path: '/policies/:code',
        lazy: async () => ({
          Component: (await import('../pages/policies/PolicyPage')).PolicyPage,
        }),
      },
      // Affiliate short links and invitations — public, no layout.
      ...affiliatePublicRoutes,
      // Supplier invite links — public, no layout.
      ...dropshipPublicRoutes,

      // ---- Account subtree (signed-in customers only) --------------------------
      {
        element: <RequireCustomer />,
        children: [
          {
            element: <AppLayout />,
            children: [
              {
                path: 'orders',
                lazy: async () => ({
                  Component: (await import('../pages/OrdersPage')).OrdersPage,
                }),
              },
              {
                path: 'saved',
                lazy: async () => ({
                  Component: (await import('../pages/SavedPage')).SavedPage,
                }),
              },
              {
                path: 'profile',
                lazy: async () => ({
                  Component: (await import('../pages/ProfilePage')).ProfilePage,
                }),
              },
              {
                path: 'addresses',
                lazy: async () => ({
                  Component: (await import('../pages/AddressesPage')).AddressesPage,
                }),
              },
              // Help & Support for the ACCOUNT (a shopper writing to UnieMax).
              // Tickets about a store the customer owns live under that store —
              // see the `stores/:storeSlug/support` routes below.
              {
                path: 'support',
                lazy: async () => ({
                  Component: (await import('../pages/SupportPage')).SupportPage,
                }),
              },
              {
                path: 'support/:ticketId',
                lazy: async () => ({
                  Component: (await import('../pages/SupportTicketPage')).SupportTicketPage,
                }),
              },
              // Affiliate partner portal — by invitation from a store.
              affiliatePartnerRoutes,
              // Store creation & management (a customer can own multiple stores).
              //
              // `/mystores`, not `/stores`: the public storefront lives at
              // `/store/{slug}`, and one plural letter between "the shop you are
              // buying from" and "the shops you own" was not enough — support
              // threads and internal links kept landing on the wrong one.
              //
              // The old prefix REDIRECTS rather than 404s (below): notification
              // rows already written to the database carry `/stores/{slug}/...`
              // deep links, and those have to keep resolving for as long as the
              // rows live.
              {
                path: 'stores/*',
                Component: LegacyStoresRedirect,
              },
              {
                path: 'mystores',
                lazy: async () => ({
                  Component: (await import('../pages/stores/StoresPage')).StoresPage,
                }),
              },
              {
                path: 'mystores/new',
                lazy: async () => ({
                  Component: (await import('../pages/stores/CreateStorePage')).CreateStorePage,
                }),
              },
              // Store Builder. A SIBLING of the manage layout, not a child: it is
              // a workspace, not a settings page, and inside that layout its live
              // preview would share its row with the 264px section nav — which on
              // a 1024px laptop leaves the "desktop" preview narrower than a
              // tablet. React Router ranks by specificity, so this three-segment
              // path wins over anything the layout mounts.
              {
                path: 'mystores/:storeSlug/builder',
                lazy: async () => ({
                  Component: (await import('../pages/stores/builder/StoreBuilderPage'))
                    .StoreBuilderPage,
                }),
              },
              // The four screens the builder replaced. Kept as redirects, not
              // removed: notification rows, bookmarks and support threads already
              // carry these links, and they have to keep resolving.
              {
                path: 'mystores/:storeSlug/appearance/preview',
                Component: BuilderRedirect,
              },
              {
                path: 'mystores/:storeSlug',
                lazy: async () => ({
                  Component: (await import('../pages/stores/StoreManageLayout')).StoreManageLayout,
                }),
                children: [
                  // Dashboard is the manage landing; Store Details lives at
                  // /mystores/{slug}/details.
                  {
                    index: true,
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreDashboardPage')).StoreDashboardPage,
                    }),
                  },
                  {
                    path: 'orders',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreOrdersPage')).StoreOrdersPage,
                    }),
                  },
                  {
                    path: 'orders/:orderId',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreOrderDetailPage')).StoreOrderDetailPage,
                    }),
                  },
                  // The courier label for one order — filled from the order, editable, printed.
                  {
                    path: 'orders/:orderId/label',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/orders/OrderLabelPage')).OrderLabelPage,
                    }),
                  },
                  // Seller bills — make a bill for a phone / in-shop customer
                  // and share its link (features/bills).
                  {
                    path: 'bills',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/bills/StoreBillsPage')).StoreBillsPage,
                    }),
                  },
                  {
                    path: 'bills/new',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/bills/StoreBillNewPage')).StoreBillNewPage,
                    }),
                  },
                  {
                    path: 'bills/:billId',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/bills/StoreBillPage')).StoreBillPage,
                    }),
                  },
                  {
                    path: 'details',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreDetailsPage')).StoreDetailsPage,
                    }),
                  },
                  {
                    // Business identity, addresses and tax IDs — the permanent
                    // home of what the Create Store wizard collects.
                    path: 'business',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreBusinessPage')).StoreBusinessPage,
                    }),
                  },
                  {
                    path: 'appearance',
                    Component: BuilderRedirect,
                  },
                  {
                    path: 'homepage',
                    Component: BuilderRedirect,
                  },
                  {
                    path: 'banners',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreBannersPage')).StoreBannersPage,
                    }),
                  },
                  {
                    path: 'footer',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreFooterPage')).StoreFooterPage,
                    }),
                  },
                  {
                    path: 'earnings',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreEarningsPage')).StoreEarningsPage,
                    }),
                  },
                  {
                    // The payout policy moved to the public Policies page
                    // (`/policies/PYO-001`); old links keep `?version=N`.
                    path: 'earnings/payout-policy',
                    element: <PayoutPolicyRedirect />,
                  },
                  {
                    path: 'transactions',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreTransactionsPage')).StoreTransactionsPage,
                    }),
                  },
                  {
                    path: 'bank-accounts',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreBankPage')).StoreBankPage,
                    }),
                  },
                  {
                    path: 'payments',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StorePaymentsPage')).StorePaymentsPage,
                    }),
                  },
                  {
                    path: 'shipping',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreShippingPage')).StoreShippingPage,
                    }),
                  },
                  {
                    path: 'checkout',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreCheckoutPage')).StoreCheckoutPage,
                    }),
                  },
                  {
                    path: 'categories',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreCategoriesPage')).StoreCategoriesPage,
                    }),
                  },
                  {
                    path: 'products',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreProductsPage')).StoreProductsPage,
                    }),
                  },
                  // The shop's own inbox — buyers who wrote in from the
                  // storefront's Help & Support. Answered by the seller; UnieMax
                  // never sees these.
                  {
                    path: 'customer-support',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreCustomerSupportPage'))
                        .StoreCustomerSupportPage,
                    }),
                  },
                  {
                    path: 'customer-support/:ticketId',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreCustomerSupportTicketPage'))
                        .StoreCustomerSupportTicketPage,
                    }),
                  },
                  // Contact the UnieMax team: the contact details plus this
                  // store's tickets, and one ticket's thread.
                  {
                    path: 'support',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreSupportPage')).StoreSupportPage,
                    }),
                  },
                  {
                    path: 'support/:ticketId',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/StoreSupportTicketPage'))
                        .StoreSupportTicketPage,
                    }),
                  },
                  // Store Share Kit — QR share cards for Instagram, WhatsApp, copy link.
                  {
                    path: 'share',
                    lazy: async () => ({
                      Component: (await import('../pages/stores/share/StoreSharePage')).StoreSharePage,
                    }),
                  },
                  // Affiliate Marketing — programme, products, partners, commissions.
                  affiliateSellerRoutes,
                  // Suppliers (seller) and Products for sellers / Sellers / Supplier
                  // settings (supplier) — screens exist only when the API answers.
                  ...dropshipStoreRoutes,
                ],
              },
            ],
          },
        ],
      },

      // ---- Fallback -------------------------------------------------------------
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
])
