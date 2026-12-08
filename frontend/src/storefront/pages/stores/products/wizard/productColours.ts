import { imageSrcSet } from '../../../../../shared/media/imageSrcSet'
import { getMediaConfig } from '../../../../../shared/media/mediaConfig'

/**
 * Colours and sizes in the seller's words, for the simple Colours / Sizes
 * screens of step 3 (`ColoursAndSizes.tsx`, `ColoursFromPhotos.tsx`).
 *
 * The hex values are PRODUCT colours, not UI colours: a dot shows the cloth
 * the seller sells, so these are data (like a variant swatch), not theme
 * tokens.
 */
export const PRODUCT_COLOURS: readonly { name: string; hex: string }[] = [
  { name: 'Black', hex: '#262A33' },
  { name: 'White', hex: '#F7F7F4' },
  { name: 'Grey', hex: '#9AA0AA' },
  { name: 'Red', hex: '#D2393F' },
  { name: 'Maroon', hex: '#7D2235' },
  { name: 'Pink', hex: '#E87BA4' },
  { name: 'Peach', hex: '#F4B394' },
  { name: 'Orange', hex: '#EE8A3C' },
  { name: 'Yellow', hex: '#F2C14E' },
  { name: 'Gold', hex: '#D1A637' },
  { name: 'Cream', hex: '#F1E7D0' },
  { name: 'Beige', hex: '#DCCBAE' },
  { name: 'Brown', hex: '#8A5A3B' },
  { name: 'Green', hex: '#2E9E6A' },
  { name: 'Teal', hex: '#2C9A9A' },
  { name: 'Blue', hex: '#3B6FD8' },
  { name: 'Navy', hex: '#24366B' },
  { name: 'Purple', hex: '#7B4FD6' },
  { name: 'Silver', hex: '#C3C8CF' },
]

const BY_NAME = new Map(PRODUCT_COLOURS.map((c) => [c.name.toLowerCase(), c.hex]))
BY_NAME.set('gray', BY_NAME.get('grey')!)
BY_NAME.set('wine', BY_NAME.get('maroon')!)
BY_NAME.set('violet', BY_NAME.get('purple')!)
BY_NAME.set('mustard', BY_NAME.get('gold')!)
BY_NAME.set('off white', BY_NAME.get('cream')!)
BY_NAME.set('off-white', BY_NAME.get('cream')!)

/**
 * The dot for a colour name the seller typed: the name itself, else the
 * last known colour word in it ("Rani pink" → pink, "Sky blue" → blue),
 * else null (drawn as an empty, dashed dot).
 */
export function colourHex(name: string): string | null {
  const lower = name.trim().toLowerCase()
  const exact = BY_NAME.get(lower)
  if (exact) return exact
  const words = lower.split(/[\s/-]+/).reverse()
  for (const word of words) {
    const hex = BY_NAME.get(word)
    if (hex) return hex
  }
  return null
}

/** An option the Colours screen handles. */
export const isColourName = (name: string) => /colou?r|shade/i.test(name)
/** An option the Sizes screen handles. */
export const isSizeName = (name: string) => /\bsize/i.test(name)

/** "xxl" → "2XL" style, so a typed size meets the chip it means. */
function sizeKey(token: string): string {
  const t = token.trim().toUpperCase().replace(/\s+/g, '')
  const xs = /^(X{2,4})(L|S)$/.exec(t)
  return xs ? `${xs[1]!.length}X${xs[2]}` : t
}

/**
 * What a typed size box holds: one size, or several typed into one box
 * ("L XL 2XL", "S, M, L"). Each known size is matched to the seller's chip
 * spelling (XXL ↔ 2XL). `many` is null for a single size, or a box with
 * fewer than two known sizes — "Free size upto 44" stays one size.
 */
export function readSizes(text: string, known: readonly string[]): { many: string[] | null; one: string } {
  const one = text.trim().replace(/\s+/g, ' ')
  const tokens = one.split(/[\s,/|]+/).filter(Boolean)
  const byKey = new Map(known.map((k) => [sizeKey(k), k]))
  const looksLikeSize = (t: string) => byKey.has(sizeKey(t)) || /^(\d?X{0,4}[SL]|M|\d{2,3})$/i.test(t)
  if (tokens.length >= 2 && tokens.every(looksLikeSize)) {
    const many = [...new Set(tokens.map((t) => byKey.get(sizeKey(t)) ?? sizeKey(t)))]
    if (many.length >= 2) return { many, one }
  }
  return { many: null, one }
}

// ---- colour guess ------------------------------------------------------------

const guesses = new Map<string, Promise<string | null>>()

/**
 * A guess at the colour in the middle of a product photo — the garment, on a
 * model or a hanger — as the nearest named colour. The seller always
 * confirms it; it only puts the likely answer first. Uses the server's
 * smallest sized copy (the API serves it with CORS headers, so a canvas may
 * read it); any failure is simply "no guess".
 */
export function guessColour(url: string): Promise<string | null> {
  const cached = guesses.get(url)
  if (cached) return cached
  const promise = (async () => {
    const config = await getMediaConfig().catch(() => null)
    const set = config ? imageSrcSet(url, config.images) : undefined
    const small = set?.split(',')[0]?.trim().split(' ')[0]
    if (!small) return null
    return readCentre(small)
  })()
  guesses.set(url, promise)
  return promise
}

function readCentre(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onerror = () => resolve(null)
    img.onload = () => {
      try {
        const size = 40
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) return resolve(null)
        ctx.drawImage(img, 0, 0, size, size)
        // The middle third across, the middle half down: where the product is.
        const { data } = ctx.getImageData(13, 10, 14, 20)
        resolve(nearest(average(data)))
      } catch {
        resolve(null)
      }
    }
    img.src = src
  })
}

/** The mean of the coloured pixels when there are enough, else of all. */
function average(data: Uint8ClampedArray): [number, number, number] {
  const all = [0, 0, 0]
  const vivid = [0, 0, 0]
  let n = 0
  let v = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!
    const g = data[i + 1]!
    const b = data[i + 2]!
    all[0]! += r
    all[1]! += g
    all[2]! += b
    n += 1
    const max = Math.max(r, g, b)
    const min = Math.min(r, g, b)
    if (max > 30 && (max - min) / max > 0.22) {
      vivid[0]! += r
      vivid[1]! += g
      vivid[2]! += b
      v += 1
    }
  }
  const pick = v >= n * 0.3 ? { sum: vivid, count: v } : { sum: all, count: n }
  return [pick.sum[0]! / pick.count, pick.sum[1]! / pick.count, pick.sum[2]! / pick.count]
}

function nearest([r, g, b]: [number, number, number]): string | null {
  let best: string | null = null
  let bestDistance = Infinity
  for (const colour of PRODUCT_COLOURS) {
    const cr = parseInt(colour.hex.slice(1, 3), 16)
    const cg = parseInt(colour.hex.slice(3, 5), 16)
    const cb = parseInt(colour.hex.slice(5, 7), 16)
    // "Redmean": a cheap distance closer to how eyes compare colours.
    const mean = (r + cr) / 2
    const d =
      (2 + mean / 256) * (r - cr) ** 2 + 4 * (g - cg) ** 2 + (2 + (255 - mean) / 256) * (b - cb) ** 2
    if (d < bestDistance) {
      bestDistance = d
      best = colour.name
    }
  }
  return best
}
