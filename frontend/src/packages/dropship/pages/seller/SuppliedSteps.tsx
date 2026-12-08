import { useState } from 'react'
import { toApiError } from '../../../../shared/auth/http'
import { Button } from '../../../../shared/ui/Button'
import { ConfirmDialog } from '../../../../shared/ui/ConfirmDialog'
import { ErrorNote, InfoNote, TextField } from '../../../../shared/ui/form'
import { MediaImg } from '../../../../shared/media/MediaImg'
import { describeDeliveryRule } from '../../../../storefront/features/stores/deliveryRules'
import type { StoreProduct } from '../../../../storefront/features/stores/storesApi'
import { storeCatalogApi } from '../../../../storefront/features/stores/storesApi'
import { StepButtons, StepError, StepShell } from '../../../../storefront/pages/stores/products/wizard/shared'
import { BigSwitch, showToast } from '../../../../storefront/pages/stores/ui'
import { suppliedApi } from '../../api'
import type { Supplied } from '../../api'
import { priceOk } from '../../pricing'
import { money } from '../../ui'

/**
 * The product wizard's "Price & choices" step for a supplier product (D-34):
 * the seller sets only their own price per option; options, stock and MRP are
 * the supplier's. Carries the Supplier block — follow switch, latest photos
 * and description, a new option, and Remove from my store.
 */
export function SuppliedPricingStep({
  storeId,
  product,
  supplied,
  onSupplied,
  onSaved,
  onRemoved,
  onBack,
  onNext,
}: {
  storeId: string
  product: StoreProduct
  supplied: Supplied
  onSupplied: (s: Supplied) => void
  onSaved: (p: StoreProduct) => void
  onRemoved: () => void
  onBack: () => void
  onNext: () => void
}) {
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(supplied.variants.map((v) => [v.variantId, String(v.price)])),
  )
  const [newPrice, setNewPrice] = useState<Record<string, string>>({})
  /** "Your price for all" — empty until typed; Apply copies it to every row. */
  const [allPrice, setAllPrice] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const many = supplied.variants.length > 1
  /** A new option starts at the price the seller uses most: the one for all, else the first row's. */
  const usualPrice = allPrice || prices[supplied.variants[0]?.variantId ?? ''] || ''
  /** Each row's main photo, from the colour it belongs to. */
  const photoOf = (variantId: string) => {
    const variant = product.variants.find((v) => v.id === variantId)
    const id = variant?.mediaIds?.[0] ?? variant?.mediaId ?? null
    return (id ? product.media.find((m) => m.id === id)?.url : null) ?? product.media[0]?.url ?? null
  }

  const applyAll = () => {
    const value = allPrice.trim()
    if (!value) return
    setPrices(Object.fromEntries(supplied.variants.map((v) => [v.variantId, value])))
    setError(null)
    showToast(`₹${value} set for all ${supplied.variants.length}`)
  }

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(toApiError(err).message)
    } finally {
      setBusy(null)
    }
  }

  const saveAndNext = () =>
    run('save', async () => {
      let latest: StoreProduct | null = null
      for (const v of supplied.variants) {
        const next = Number(prices[v.variantId])
        if (next === v.price) continue
        if (v.cost != null && !priceOk(next, v.cost, v.mrp)) {
          throw new Error(
            `${v.name}: price must be between ${money(v.cost)} and ${v.mrp != null ? money(v.mrp) + ' (MRP)' : 'any amount above it'}.`,
          )
        }
        latest = await storeCatalogApi.updateVariant(storeId, product.id, v.variantId, { price: next })
      }
      if (latest) onSaved(latest)
      onSupplied((await suppliedApi.list(storeId, product.id))[0] ?? supplied)
      onNext()
    })

  return (
    <StepShell
      title="Your price"
      lead={`Supplied by ${supplied.supplier.name}. You set the price; options, stock and MRP come from the supplier.`}
    >
      {/* One price for every colour and size, then only the exceptions. */}
      {many && (
        <form
          className="flex items-end gap-2 rounded-md border border-line bg-surface p-3"
          onSubmit={(e) => {
            e.preventDefault()
            applyAll()
          }}
        >
          <div className="min-w-0 flex-1">
            <TextField
              label="Your price for all (₹)"
              inputMode="decimal"
              value={allPrice}
              onChange={(e) => setAllPrice(e.target.value.replace(/[^\d.]/g, ''))}
            />
          </div>
          <Button type="submit" variant="ink" disabled={!allPrice.trim()}>
            Apply
          </Button>
        </form>
      )}

      <ul className="divide-y divide-line rounded-md border border-line bg-surface">
        {supplied.variants.map((v) => {
          const typed = prices[v.variantId] ?? ''
          const changed = Number(typed) !== v.price
          const photo = photoOf(v.variantId)
          return (
            <li key={v.variantId} className="flex items-center gap-3 px-3 py-3">
              <span className="h-14 w-12 shrink-0 overflow-hidden rounded-md bg-fg/5">
                {photo && <MediaImg sizes="48px" src={photo} alt="" className="h-full w-full object-cover" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold break-words text-fg">
                  {v.name === 'Default' ? product.name : v.name}
                </p>
                <p className="text-sm text-muted">
                  Supplier {money(v.cost)}
                  {!v.isActive ? ' · Paused' : ''}
                </p>
                {changed ? (
                  <p className="text-sm text-muted">Earning shows after saving</p>
                ) : (
                  v.youEarn != null && (
                    <p className={`text-sm font-bold ${v.youEarn < 0 ? 'text-danger' : 'text-success'}`}>
                      {v.youEarn < 0 ? `Loss ${money(-v.youEarn)}` : `You earn ${money(v.youEarn)}`}
                    </p>
                  )
                )}
              </div>
              <div className="w-28 shrink-0">
                <TextField
                  label="Your price"
                  inputMode="decimal"
                  hint={v.mrp != null ? `Up to ${money(v.mrp)}` : undefined}
                  value={typed}
                  onChange={(e) => setPrices((p) => ({ ...p, [v.variantId]: e.target.value.replace(/[^\d.]/g, '') }))}
                />
              </div>
            </li>
          )
        })}
      </ul>

      <div className="space-y-2">
        <p className="text-sm text-fg">
          {supplied.followCost
            ? 'If the supplier changes their price, yours changes by the same amount, so you keep earning the same.'
            : 'Your price stays as it is. If the supplier raises theirs above it, the product pauses until you change your price.'}
        </p>
        <BigSwitch
          checked={!supplied.followCost}
          disabled={busy !== null}
          onChange={(fixed) =>
            run('follow', async () => {
              onSupplied(await suppliedApi.setFollow(storeId, supplied.id, !fixed))
            })
          }
          label="Keep my price fixed instead"
          onText="Price fixed"
          offText="Follows the supplier"
        />
      </div>

      {supplied.newOptions.length > 0 && (
        <section className="space-y-3 rounded-md border border-brand/30 bg-brand-soft p-3">
          <p className="text-base font-semibold text-fg">
            {supplied.newOptions.length === 1 ? 'New from the supplier' : `${supplied.newOptions.length} new from the supplier`}
          </p>
          {supplied.newOptions.map((o) => (
            <div key={o.supplyVariantId} className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-base font-semibold break-words text-fg">{o.name}</p>
                <p className="text-sm text-muted">Supplier {money(o.cost)}</p>
              </div>
              <div className="w-28 shrink-0">
                <TextField
                  label="Your price"
                  inputMode="decimal"
                  value={newPrice[o.supplyVariantId] ?? usualPrice}
                  onChange={(e) =>
                    setNewPrice((p) => ({ ...p, [o.supplyVariantId]: e.target.value.replace(/[^\d.]/g, '') }))
                  }
                />
              </div>
              <Button
                variant="secondary"
                loading={busy === o.supplyVariantId}
                disabled={!(newPrice[o.supplyVariantId] ?? usualPrice)}
                onClick={() =>
                  run(o.supplyVariantId, async () => {
                    const price = Number(newPrice[o.supplyVariantId] ?? usualPrice)
                    const next = await suppliedApi.addOption(storeId, supplied.id, o.supplyVariantId, price)
                    onSupplied(next)
                    showToast(`${o.name} added`)
                  })
                }
              >
                Add
              </Button>
            </div>
          ))}
        </section>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          variant="secondary"
          size="sm"
          loading={busy === 'refresh'}
          onClick={() =>
            run('refresh', async () => {
              onSupplied(await suppliedApi.refresh(storeId, supplied.id))
              showToast("Supplier's latest photos and description added")
            })
          }
        >
          Get supplier's latest photos and description
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
          Remove from my store
        </Button>
      </div>

      {error && <StepError>{error}</StepError>}
      <StepButtons onBack={onBack} onNext={saveAndNext} busy={busy === 'save'} />

      <ConfirmDialog
        open={confirmRemove}
        title="Remove from your store?"
        description="It disappears from your shop and stops following the supplier. Orders already placed still complete."
        confirmLabel="Remove"
        busy={busy === 'remove'}
        onConfirm={() =>
          run('remove', async () => {
            await suppliedApi.remove(storeId, supplied.id)
            showToast('Removed from your store')
            onRemoved()
          })
        }
        onCancel={() => setConfirmRemove(false)}
      />
    </StepShell>
  )
}

/** "Delivery & payment" for a supplier product: set by the supplier (C-4, C-12). */
export function SuppliedDeliveryStep({
  product,
  supplied,
  onBack,
  onNext,
}: {
  product: StoreProduct
  supplied: Supplied
  onBack: () => void
  onNext: () => void
}) {
  return (
    <StepShell
      title="Delivery & payment"
      lead={`Set by ${supplied.supplier.name}. They ship it from their place to your customer.`}
    >
      <dl className="divide-y divide-line rounded-md border border-line px-3 bg-surface">
        <div className="flex items-start justify-between gap-4 py-2.5">
          <dt className="text-sm text-muted">Delivers to</dt>
          <dd className="text-right text-sm font-medium text-fg">
            {product.deliveryRule ? describeDeliveryRule(product.deliveryRule) : 'Everywhere you deliver'}
          </dd>
        </div>
        <div className="flex items-start justify-between gap-4 py-2.5">
          <dt className="text-sm text-muted">Cash on delivery</dt>
          <dd className="text-right text-sm font-medium text-fg">
            {product.codAvailable ? 'Allowed' : 'Online payment only'}
          </dd>
        </div>
      </dl>
      <InfoNote>
        Your shop's own delivery charge applies to these orders. Cash on delivery is your choice per supplier, under
        Suppliers.
      </InfoNote>
      {supplied.state === 'PAUSED' && supplied.pauseText && <ErrorNote>Paused: {supplied.pauseText}</ErrorNote>}
      <StepButtons onBack={onBack} onNext={onNext} />
    </StepShell>
  )
}
