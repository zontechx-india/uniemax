import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useParams } from 'react-router-dom'
import { BackLink } from '../../../../shared/navTrail'
import { toApiError } from '../../../../shared/auth/http'
import { Button } from '../../../../shared/ui/Button'
import { ErrorNote, InfoNote, TextField } from '../../../../shared/ui/form'
import { FIELD_LABEL, fieldClass } from '../../../../shared/ui/field'
import { SegmentedControl } from '../../../../shared/ui/SegmentedControl'
import { formatPrice, sellerOrderApi } from '../../../features/stores/storesApi'
import type { PlacedOrder } from '../../../features/stores/storesApi'
import { formatAddress } from '../../../features/stores/storeProfile'
import { useManagedStore } from '../../../features/stores/useManagedStore'
import { ArrowLeftIcon, MinusIcon, PlusIcon, PrinterIcon } from '../../../layout/icons'
import { PanelCard } from '../ui/PanelCard'
import { canPrintLabel, LABEL_BOX, ShippingLabel } from './ShippingLabel'
import type { LabelData, LabelSize } from './ShippingLabel'

/**
 * "Print label" — the courier label for one order (`/mystores/:slug/orders/:id/label`).
 *
 * Every field starts filled from the order and the shop's business details;
 * the seller can change any of them for this print. Nothing is saved — the
 * customer's address is changed with "Edit address" on the order, which also
 * tells the customer. The COD amount is not editable: it is what the customer
 * owes, and the money must match later.
 *
 * One label per box ("Box 1 of 2"). A4: two labels per sheet with a cut line;
 * 4 × 6 in: one per label. Printing is the browser's own (`window.print()`,
 * phones included): the sheets are drawn into a print-only layer on <body>
 * and `index.css` hides everything else while printing.
 */

const SIZE_KEY = 'uniemax:labelSize'
const MAX_BOXES = 10

const SIZE_OPTIONS: { value: LabelSize; label: string }[] = [
  { value: 'A4', label: 'A4 paper · 2 per sheet' },
  { value: '4x6', label: 'Label printer · 4 × 6 in' },
]

/** "9876543210" / "+919876543210" → "98765 43210". */
const spacedPhone = (p: string | null | undefined) => {
  if (!p) return ''
  const d = p.replace(/\D/g, '').slice(-10)
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : p
}

function fromOrder(order: PlacedOrder, store: ReturnType<typeof useManagedStore>['store']): LabelData {
  const answers = order.customFields.filter((a) => a.section === 'DELIVERY')
  const ownParcel = order.shipments.filter((s) => s.source === 'SELLER' && !s.returnedAt).at(-1)
  const profile = store.profile
  return {
    toName: order.customerName && /\p{L}/u.test(order.customerName) ? order.customerName : '',
    toPhone: spacedPhone(order.customerPhone),
    toAddress: [order.addressLine, ...answers.map((a) => `${a.label}: ${a.value}`)].filter(Boolean).join('\n'),
    toState: order.state ?? '',
    toPin: order.pincode ?? '',
    fromName: store.name,
    fromPhone: spacedPhone(profile.phone),
    fromAddress: profile.address ? formatAddress(profile.address) : '',
    orderNumber: order.orderNumber,
    orderDate: new Date(order.placedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
    codAmount: order.paymentStatus === 'PAID' ? null : formatPrice(order.total),
    courier: ownParcel?.carrier ?? '',
    tracking: ownParcel?.trackingNumber ?? '',
    weight: '',
    note: '',
    boxes: 1,
  }
}

function readSize(): LabelSize {
  try {
    return localStorage.getItem(SIZE_KEY) === '4x6' ? '4x6' : 'A4'
  } catch {
    return 'A4'
  }
}

export function OrderLabelPage() {
  const { store } = useManagedStore()
  const { orderId = '' } = useParams()
  const [order, setOrder] = useState<PlacedOrder | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [data, setData] = useState<LabelData | null>(null)
  const [size, setSize] = useState<LabelSize>(readSize)

  useEffect(() => {
    let live = true
    sellerOrderApi
      .get(store.id, orderId)
      .then((o) => {
        if (!live) return
        setOrder(o)
        setData(fromOrder(o, store))
      })
      .catch((err) => live && setLoadError(toApiError(err).message))
    return () => {
      live = false
    }
    // `store` is read once to fill the form; the id decides when to reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.id, orderId])

  const pickSize = (next: LabelSize) => {
    setSize(next)
    try {
      localStorage.setItem(SIZE_KEY, next)
    } catch {
      // Private mode — the choice just isn't remembered.
    }
  }

  const set = <K extends keyof LabelData>(key: K, value: LabelData[K]) =>
    setData((d) => (d ? { ...d, [key]: value } : d))

  const back = (
    <BackLink
      to=".."
      relative="path"
      className="-ml-2 inline-flex min-h-tap items-center gap-1.5 rounded-xl px-2 text-base font-semibold text-muted transition hover:bg-fg/5 hover:text-fg"
    >
      <ArrowLeftIcon className="h-5 w-5" />
      Back to order
    </BackLink>
  )

  if (loadError)
    return (
      <div className="space-y-4">
        {back}
        <ErrorNote>{loadError}</ErrorNote>
      </div>
    )
  if (!order || !data)
    return (
      <div className="space-y-4">
        {back}
        <div aria-busy="true" aria-label="Loading order" className="ws-card h-64 animate-pulse rounded-lg" />
      </div>
    )
  if (!canPrintLabel(order))
    return (
      <div className="space-y-4">
        {back}
        <InfoNote>
          {order.fulfilment === 'PICKUP'
            ? 'The customer collects this order from your shop, so it needs no shipping label.'
            : order.items.some((i) => i.fulfilledBy)
              ? 'A supplier ships part of this order. Their slip carries the label for their part.'
              : 'Labels are for orders still to be sent or on the way.'}
        </InfoNote>
      </div>
    )

  const print = () => window.print()

  return (
    <div className="space-y-4">
      {back}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-fg">Shipping label</h1>
          <p className="mt-0.5 text-hint text-muted">
            Order #{order.orderNumber} · paste it on the outside of the parcel
          </p>
        </div>
        <Button size="md" onClick={print}>
          <PrinterIcon className="h-4 w-4" />
          Print {data.boxes > 1 ? `${data.boxes} labels` : 'label'}
        </Button>
      </div>

      <SegmentedControl
        label="Label size"
        options={SIZE_OPTIONS}
        value={size}
        onChange={pickSize}
        className="w-full sm:w-fit"
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start">
        <div className="space-y-4">
          <PanelCard title="Deliver to">
            <div className="space-y-3">
              <TextField label="Name" value={data.toName} onChange={(e) => set('toName', e.target.value)} />
              <TextField
                label="Phone"
                inputMode="tel"
                value={data.toPhone}
                onChange={(e) => set('toPhone', e.target.value)}
              />
              <TextArea label="Address" value={data.toAddress} onChange={(v) => set('toAddress', v)} />
              <div className="grid grid-cols-2 gap-3">
                <TextField label="State" value={data.toState} onChange={(e) => set('toState', e.target.value)} />
                <TextField
                  label="PIN code"
                  inputMode="numeric"
                  value={data.toPin}
                  onChange={(e) => set('toPin', e.target.value)}
                />
              </div>
              <p className="text-hint text-muted">
                Changes here are only for this label. To change the customer’s address for good, use
                Edit address on the order — the customer is told.
              </p>
            </div>
          </PanelCard>

          <PanelCard title="Parcel">
            <div className="space-y-3">
              <div>
                <span className={FIELD_LABEL}>Payment</span>
                <p className="rounded-md border border-line bg-fg/5 px-4 py-3 text-base font-semibold text-fg">
                  {data.codAmount ? `Cash on delivery · collect ${data.codAmount}` : 'Prepaid · nothing to collect'}
                </p>
                <p className="mt-1 text-hint text-muted">Set by the order, so it always matches what the customer owes.</p>
              </div>
              <div>
                <span className={FIELD_LABEL}>Number of boxes</span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="md"
                    aria-label="One box fewer"
                    disabled={data.boxes <= 1}
                    onClick={() => set('boxes', data.boxes - 1)}
                  >
                    <MinusIcon className="h-4 w-4" />
                  </Button>
                  <span className="min-w-10 text-center font-figure text-lg font-bold text-fg" aria-live="polite">
                    {data.boxes}
                  </span>
                  <Button
                    variant="secondary"
                    size="md"
                    aria-label="One box more"
                    disabled={data.boxes >= MAX_BOXES}
                    onClick={() => set('boxes', data.boxes + 1)}
                  >
                    <PlusIcon className="h-4 w-4" />
                  </Button>
                  <span className="text-hint text-muted">One label for each box</span>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <TextField label="Courier" value={data.courier} onChange={(e) => set('courier', e.target.value)} />
                <TextField
                  label="Tracking no."
                  value={data.tracking}
                  onChange={(e) => set('tracking', e.target.value)}
                />
              </div>
              <TextField
                label="Weight"
                placeholder="500 g"
                hint="Optional"
                value={data.weight}
                onChange={(e) => set('weight', e.target.value)}
              />
              <TextField
                label="Note for the courier"
                placeholder="Fragile — handle with care"
                hint="Optional"
                maxLength={60}
                value={data.note}
                onChange={(e) => set('note', e.target.value)}
              />
            </div>
          </PanelCard>

          <PanelCard title="Return address" description="Where the courier brings it back if it can’t be delivered.">
            <div className="space-y-3">
              <TextField label="Shop name" value={data.fromName} onChange={(e) => set('fromName', e.target.value)} />
              <TextArea label="Address" value={data.fromAddress} onChange={(v) => set('fromAddress', v)} />
              <TextField
                label="Phone"
                inputMode="tel"
                value={data.fromPhone}
                onChange={(e) => set('fromPhone', e.target.value)}
              />
            </div>
          </PanelCard>

          <div className="flex flex-wrap gap-2">
            <Button size="lg" className="flex-1" onClick={print}>
              <PrinterIcon className="h-4 w-4" />
              Print {data.boxes > 1 ? `${data.boxes} labels` : 'label'}
            </Button>
            <Button variant="ghost" size="lg" onClick={() => setData(fromOrder(order, store))}>
              Reset
            </Button>
          </div>
        </div>

        <div className="lg:sticky lg:top-4">
          <PanelCard
            title="Preview"
            description={size === 'A4' ? 'Two labels fit on one A4 sheet — cut along the line.' : 'One label per 4 × 6 inch sheet.'}
          >
            <ScaledPreview size={size}>
              <ShippingLabel data={data} box={1} size={size} />
            </ScaledPreview>
          </PanelCard>
        </div>
      </div>

      <PrintSheets data={data} size={size} />
    </div>
  )
}

function TextArea({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block">
      <span className={FIELD_LABEL}>{label}</span>
      <textarea
        rows={3}
        className={fieldClass({ multiline: true, className: 'resize-y' })}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  )
}

/** Inches / millimetres → CSS px (96 per inch), to scale the preview. */
const toPx = (len: string) => (len.endsWith('mm') ? (parseFloat(len) * 96) / 25.4 : parseFloat(len) * 96)

/** The label at its real size, shrunk to fit the card (never enlarged). */
function ScaledPreview({ size, children }: { size: LabelSize; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth))
    ro.observe(el)
    setWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const w = toPx(LABEL_BOX[size].width)
  const h = toPx(LABEL_BOX[size].height)
  const scale = width ? Math.min(1, width / w) : 1
  return (
    <div ref={wrap} className="w-full">
      <div className="mx-auto overflow-hidden" style={{ width: w * scale, height: h * scale }}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: w, height: h }}>{children}</div>
      </div>
    </div>
  )
}

/**
 * The print-only layer: every label at its real size, laid out on pages of
 * the chosen paper. Hidden on screen; `index.css` (`.print-sheets`) shows
 * only it while printing and keeps the black COD band black.
 */
function PrintSheets({ data, size }: { data: LabelData; size: LabelSize }) {
  const boxes = Array.from({ length: data.boxes }, (_, i) => i + 1)
  const pages = size === 'A4' ? chunk(boxes, 2) : boxes.map((b) => [b])
  const page =
    size === 'A4'
      ? '@page { size: A4 portrait; margin: 0; }'
      : '@page { size: 4in 6in; margin: 0; }'
  return createPortal(
    <div className="print-sheets">
      <style>{page}</style>
      {pages.map((labels, i) =>
        size === 'A4' ? (
          <div key={i} className="print-sheet" style={{ width: '210mm', height: '296mm', paddingTop: '10mm' }}>
            {labels.map((b, n) => (
              <div key={b}>
                {n > 0 && (
                  <div style={{ height: '5mm', margin: '0 10mm' }} className="flex items-center">
                    <div className="w-full border-t border-dashed border-black" />
                  </div>
                )}
                <div style={{ marginLeft: '10mm' }}>
                  <ShippingLabel data={data} box={b} size="A4" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div key={i} className="print-sheet" style={{ width: '4in', height: '5.98in' }}>
            <ShippingLabel data={data} box={labels[0]!} size="4x6" />
          </div>
        ),
      )}
    </div>,
    document.body,
  )
}

function chunk<T>(list: T[], n: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n))
  return out
}
