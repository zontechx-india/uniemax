/**
 * The shipping label pasted OUTSIDE a parcel, for the courier — drawn at its
 * real printed size (inches / millimetres), black on white so any printer
 * (inkjet, laser, thermal) gives a sharp copy.
 *
 * Only what the courier needs: a big "Deliver to" (name, address, PIN,
 * phone), a big COD amount or PREPAID, the order number, box count, courier
 * and tracking, an optional note, and "If undelivered, return to". No item
 * names or prices — a label shows nothing about what the box holds.
 *
 * Sizes:
 *   - `4x6`: a 4 × 6 inch thermal label, one per page.
 *   - `A4`:  half an A4 sheet (190 × 136 mm), two per sheet with a cut line.
 */

export type LabelSize = 'A4' | '4x6'

export interface LabelData {
  toName: string
  toPhone: string
  /** Street, area, city, the store's delivery answers — one per line. */
  toAddress: string
  toState: string
  toPin: string
  fromName: string
  fromPhone: string
  fromAddress: string
  orderNumber: string
  orderDate: string
  /** "₹1,250" to collect — null = prepaid (nothing to collect). */
  codAmount: string | null
  courier: string
  tracking: string
  weight: string
  note: string
  /** How many boxes — one label each ("Box 2 of 3"). */
  boxes: number
}

/** The printed size of one label, as CSS lengths. */
export const LABEL_BOX: Record<LabelSize, { width: string; height: string }> = {
  // 4 × 6 in drawn a hair short, so a page of exactly 6 in never cuts its border.
  '4x6': { width: '4in', height: '5.94in' },
  A4: { width: '190mm', height: '136mm' },
}

export function ShippingLabel({ data, box, size }: { data: LabelData; box: number; size: LabelSize }) {
  const wide = size === 'A4'
  const extra = [
    data.courier && ['Courier', data.courier],
    data.tracking && ['Tracking no.', data.tracking],
    data.weight && ['Weight', data.weight],
  ].filter(Boolean) as [string, string][]

  const deliverTo = (
    <section className="min-w-0">
      <p className="text-xs font-semibold">DELIVER TO</p>
      <p className={`font-bold leading-tight ${wide ? 'text-2xl' : 'text-xl'}`}>{data.toName || '—'}</p>
      <p className={`mt-1 whitespace-pre-line leading-snug ${wide ? 'text-lg' : 'text-base'}`}>{data.toAddress}</p>
      <p className={`mt-1 leading-snug ${wide ? 'text-lg' : 'text-base'}`}>
        {data.toState}
        {data.toPin && (
          <>
            {data.toState ? ' · ' : ''}
            <span className={`font-figure font-extrabold ${wide ? 'text-2xl' : 'text-xl'}`}>PIN {data.toPin}</span>
          </>
        )}
      </p>
      {data.toPhone && (
        <p className={`mt-1 font-figure font-bold ${wide ? 'text-xl' : 'text-lg'}`}>Phone {data.toPhone}</p>
      )}
    </section>
  )

  const details = extra.length > 0 && (
    <dl className={`grid gap-x-4 gap-y-1 ${wide ? 'grid-cols-1' : 'grid-cols-3 border-t border-black pt-2'}`}>
      {extra.map(([k, v]) => (
        <div key={k} className="min-w-0">
          <dt className="text-xs">{k}</dt>
          <dd className="truncate text-sm font-bold">{v}</dd>
        </div>
      ))}
    </dl>
  )

  const note = data.note && (
    <p className="border-2 border-black px-2 py-1 text-center text-base font-bold">{data.note}</p>
  )

  const returnTo = (
    <footer className={`text-sm leading-snug ${wide ? '' : 'border-t border-black pt-2'}`}>
      <p className="text-xs font-semibold">IF UNDELIVERED, RETURN TO</p>
      <p className="font-bold">{data.fromName}</p>
      {data.fromAddress && <p className="whitespace-pre-line">{data.fromAddress}</p>}
      {data.fromPhone && <p className="font-figure">Phone {data.fromPhone}</p>}
    </footer>
  )

  return (
    <article
      style={LABEL_BOX[size]}
      className={`flex flex-col overflow-hidden border-2 border-black bg-white text-black ${wide ? 'p-4' : 'p-3'}`}
    >
      {/* Order + box */}
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-black pb-2">
        <div>
          <p className="text-xs">Order</p>
          <p className="font-figure text-lg font-bold">#{data.orderNumber}</p>
        </div>
        <div className="text-right">
          <p className="text-xs">{data.orderDate}</p>
          {data.boxes > 1 && (
            <p className="text-lg font-bold">
              Box {box} of {data.boxes}
            </p>
          )}
        </div>
      </header>

      {/* Payment — the courier must not miss it */}
      {data.codAmount ? (
        <p className="mt-2 shrink-0 bg-black px-3 py-2 text-center text-2xl font-extrabold text-white">
          COD · Collect {data.codAmount}
        </p>
      ) : (
        <p className="mt-2 shrink-0 border-2 border-black px-3 py-1.5 text-center text-xl font-extrabold">
          PREPAID · Do not collect cash
        </p>
      )}

      {wide ? (
        // Half an A4 sheet is wide and short: address left, the rest right.
        <div className="mt-3 grid min-h-0 flex-1 grid-cols-[3fr_2fr] gap-4">
          {deliverTo}
          <div className="flex min-w-0 flex-col gap-2 border-l border-black pl-4">
            {details}
            {note}
            <div className="mt-auto border-t border-black pt-2">{returnTo}</div>
          </div>
        </div>
      ) : (
        <>
          <div className="mt-3 min-h-0 flex-1 overflow-hidden pb-2">{deliverTo}</div>
          <div className="flex shrink-0 flex-col gap-2">
            {details}
            {note}
            {returnTo}
          </div>
        </>
      )}
    </article>
  )
}

/**
 * Orders that get "Print label": sent by courier (not pickup), still to send
 * or on the way, and shipped wholly by the store — when a supplier ships some
 * lines, their own slip carries their part's COD, so this label would guess.
 */
export function canPrintLabel(order: {
  fulfilment: 'DELIVERY' | 'PICKUP'
  status: string
  items: { fulfilledBy: string | null }[]
}): boolean {
  return (
    order.fulfilment === 'DELIVERY' &&
    ['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED'].includes(order.status) &&
    !order.items.some((i) => i.fulfilledBy)
  )
}

/**
 * Why an order the seller is still working on has no "Print label" — shown
 * in its place so nobody hunts for a button that won't appear. Null when the
 * label is offered, or the order is finished (delivered / cancelled).
 */
export function noLabelReason(order: Parameters<typeof canPrintLabel>[0]): string | null {
  if (canPrintLabel(order)) return null
  if (!['PENDING', 'CONFIRMED', 'PACKED', 'SHIPPED'].includes(order.status)) return null
  if (order.fulfilment === 'PICKUP') return 'The customer collects this order, so it needs no shipping label.'
  return 'Your supplier ships this order, so they print the courier label.'
}
