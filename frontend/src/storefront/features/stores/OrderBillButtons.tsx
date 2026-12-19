import { useEffect, useState } from 'react'
import { toApiError } from '../../../shared/auth/http'
import { Button } from '../../../shared/ui/Button'
import { ErrorNote } from '../../../shared/ui/form'
import { DownloadIcon, PrinterIcon } from '../../layout/icons'
import { downloadFile, pdfBlob, shareOrDownload } from '../bills/billsApi'

/**
 * "Print bill" on the seller's order page — the PDF the server draws
 * (backend `orders/orderReceipt.ts`, seller copy), to print and put in the
 * parcel (or hand over, for a pickup order). A paid order prints as a receipt; cash on delivery not yet collected
 * prints as a bill with "Payment due".
 *
 * The PDF is fetched as soon as the page opens (and again when `version` —
 * status + payment — changes), so a tap prints at once. A computer prints it
 * from a hidden frame (the browser's print dialog); a phone opens the share
 * sheet, which has Print on iPhone and a PDF viewer / printer app on Android.
 */
export function OrderBillButtons({
  storeId,
  orderId,
  orderNumber,
  paid,
  pickup,
  version,
}: {
  storeId: string
  orderId: string
  orderNumber: string
  /** Paid already → the file is a receipt, else a bill (matches the server). */
  paid: boolean
  /** The customer collects it — no parcel, so the bill is handed over. */
  pickup: boolean
  version: string
}) {
  const url = `/api/v1/stores/${storeId}/orders/${orderId}/receipt`
  const fileName = `${paid ? 'Receipt' : 'Bill'}-${orderNumber}.pdf`
  const [pdf, setPdf] = useState<Blob | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setPdf(null)
    pdfBlob(url)
      .then((blob) => live && setPdf(blob))
      .catch(() => undefined) // shown on tap, if it fails again
    return () => {
      live = false
    }
  }, [url, version])

  const run = async (act: (blob: Blob) => Promise<unknown> | void) => {
    setBusy(true)
    setError(null)
    try {
      const blob = pdf ?? (await pdfBlob(url))
      setPdf(blob)
      await act(blob)
    } catch (err) {
      setError(toApiError(err).message)
    } finally {
      setBusy(false)
    }
  }

  const print = () =>
    run((blob) => (isTouch() ? shareOrDownload(blob, fileName, `Bill for order ${orderNumber}`) : printPdf(blob)))

  return (
    <div>
      <div className="flex gap-2">
        <Button variant="secondary" size="md" className="min-w-0 flex-1" loading={busy} onClick={() => void print()}>
          <PrinterIcon className="h-4 w-4" />
          Print bill
        </Button>
        <Button
          variant="ghost"
          size="md"
          disabled={busy}
          onClick={() => void run((blob) => downloadFile(blob, fileName))}
          aria-label="Download the bill PDF"
          title="Download PDF"
        >
          <DownloadIcon className="h-4 w-4" />
        </Button>
      </div>
      <p className="mt-2 text-hint text-muted">
        {pickup ? 'Print it and give it to the customer when they collect.' : 'Print it and put it in the parcel.'}{' '}
        {paid ? 'It shows the order as paid.' : 'It shows the amount the customer still has to pay.'}
      </p>
      {error && (
        <div className="mt-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
    </div>
  )
}

/** Phones and tablets — no print dialog for a PDF in a frame there. */
const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches

/**
 * The browser's print dialog for a PDF: load it in a hidden frame and print
 * the frame. If the browser will not print a PDF frame, open the PDF in a new
 * tab instead (its viewer has Print).
 */
function printPdf(blob: Blob) {
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }))
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  const cleanup = () => {
    frame.remove()
    URL.revokeObjectURL(url)
  }
  frame.onload = () => {
    try {
      frame.contentWindow?.focus()
      frame.contentWindow?.print()
    } catch {
      window.open(url, '_blank', 'noopener')
    }
    // The dialog may stay open a while — keep the frame until long after.
    setTimeout(cleanup, 60_000)
  }
  frame.src = url
  document.body.appendChild(frame)
}
