import { useEffect, useState } from 'react'
import { Button } from '../../../../../shared/ui/Button'
import { Dialog } from '../../../../../shared/ui/Dialog'
import { MediaImg } from '../../../../../shared/media/MediaImg'
import type { StoreProductMediaItem } from '../../../../features/stores/storesApi'
import { ArrowLeftIcon, CheckIcon, PlusIcon } from '../../../../layout/icons'
import { inputClass } from './shared'
import { PRODUCT_COLOURS, colourHex, guessColour } from './productColours'

/** A photo the seller says shows every colour (a size chart, all colours together). */
export const EVERY_COLOUR = '\u0000every'

/** A photo → its colour name, or EVERY_COLOUR. A photo not in the map is not answered yet. */
export type PhotoColours = Record<string, string>

/**
 * "What colour is this?" — one photo at a time, one tap each.
 *
 * Sellers with photos of each colour could not turn them into colours: the
 * old way was a list of colour names to tidy, then a photo sheet per colour.
 * Here the seller only looks at one photo and taps its colour. The likely
 * answer comes first (our guess from the photo, then colours already used),
 * the next photo opens by itself, and a short "Your colours" list ends it.
 * Every row is a plain full-width button: no swipes, no multi-select.
 */
export function ColoursFromPhotos({
  media,
  initial,
  onDone,
  onClose,
}: {
  media: StoreProductMediaItem[]
  initial: PhotoColours
  onDone: (answers: PhotoColours) => void
  onClose: () => void
}) {
  const [answers, setAnswers] = useState<PhotoColours>(initial)
  const firstOpen = media.findIndex((m) => answers[m.id] === undefined)
  /** media.length = the "Your colours" list. */
  const [at, setAt] = useState(firstOpen < 0 ? media.length : firstOpen)
  const [showOther, setShowOther] = useState(false)
  const [typed, setTyped] = useState('')
  const [guesses, setGuesses] = useState<Record<string, string | null>>({})

  useEffect(() => {
    let live = true
    for (const photo of media) {
      if (!photo.url) continue
      void guessColour(photo.url).then((name) => {
        if (live) setGuesses((g) => (photo.id in g ? g : { ...g, [photo.id]: name }))
      })
    }
    return () => {
      live = false
    }
  }, [media])

  const photo = at < media.length ? media[at]! : null
  /** Colours in the order their first photo comes. */
  const used = [...new Set(media.map((m) => answers[m.id]).filter((a): a is string => !!a && a !== EVERY_COLOUR))]
  const firstPhotoOf = (name: string) => media.findIndex((m) => answers[m.id] === name) + 1

  const answer = (name: string) => {
    if (!photo) return
    const next = { ...answers, [photo.id]: name }
    setAnswers(next)
    setShowOther(false)
    setTyped('')
    // On to the next photo (also when checking again); after the last, any
    // photo still unanswered, then the list.
    const any = media.findIndex((m) => next[m.id] === undefined)
    setAt(at + 1 < media.length ? at + 1 : any >= 0 ? any : media.length)
  }

  if (!photo) {
    const groups = [...used, EVERY_COLOUR]
      .map((name) => ({ name, photos: media.filter((m) => answers[m.id] === name) }))
      .filter((g) => g.photos.length > 0)
    return (
      <Dialog
        open
        title="Your colours"
        subtitle={used.length ? 'Customers pick one of these.' : 'No colours yet — every photo shows for all.'}
        onClose={onClose}
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" size="lg" onClick={() => setAt(0)} className="flex-1">
              Check again
            </Button>
            <Button variant="primary" size="lg" onClick={() => onDone(answers)} className="flex-1">
              {used.length ? 'Use these' : 'Done'}
            </Button>
          </div>
        }
      >
        <ul className="space-y-2">
          {groups.map((g) => (
            <li key={g.name} className="rounded-lg border border-line p-3">
              <p className="flex items-center gap-2.5">
                {g.name === EVERY_COLOUR ? (
                  <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-dashed border-muted" />
                ) : (
                  <ColourDot name={g.name} />
                )}
                <span className="min-w-0 flex-1 text-base font-semibold text-fg">
                  {g.name === EVERY_COLOUR ? 'Every colour' : g.name}
                </span>
                <span className="shrink-0 text-sm text-muted">
                  {g.photos.length} photo{g.photos.length === 1 ? '' : 's'}
                </span>
              </p>
              <span className="mt-2 flex flex-wrap gap-1.5">
                {g.photos.map((m) => (
                  <span key={m.id} className="h-14 w-11 overflow-hidden rounded-md bg-fg/5">
                    <MediaImg sizes="44px" src={m.url} alt="" className="h-full w-full object-cover" />
                  </span>
                ))}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm text-muted">Something wrong? Tap Check again — your answers stay picked.</p>
      </Dialog>
    )
  }

  const guess = guesses[photo.id] ?? null
  const current = answers[photo.id]
  // The likely answer first: what was picked for this photo, our guess, then colours used.
  const rows = [...new Set([current, guess, ...used].filter((n): n is string => !!n && n !== EVERY_COLOUR))]
  const others = PRODUCT_COLOURS.filter((c) => !rows.some((r) => r.toLowerCase() === c.name.toLowerCase()))
  const note = (name: string) =>
    used.includes(name) && firstPhotoOf(name) !== at + 1
      ? `Same as photo ${firstPhotoOf(name)}`
      : name === guess
        ? 'Looks like this'
        : ''

  return (
    <Dialog
      open
      title="What colour is this?"
      subtitle={`Photo ${at + 1} of ${media.length}`}
      onClose={onClose}
      footer={
        at > 0 ? (
          <Button variant="secondary" size="lg" full onClick={() => setAt(at - 1)}>
            <ArrowLeftIcon className="h-4 w-4" />
            Previous photo
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <div className="mx-auto flex h-[42vh] max-h-80 min-h-48 items-center justify-center overflow-hidden rounded-lg bg-fg/5">
          <MediaImg
            key={photo.id}
            sizes="(min-width: 640px) 400px, 90vw"
            src={photo.url}
            alt={`Photo ${at + 1}`}
            className="h-full w-full object-contain"
          />
        </div>

        <div className="space-y-2" role="group" aria-label="Its colour">
          {rows.map((name) => (
            <Button
              key={name}
              variant="secondary"
              size="lg"
              full
              aria-pressed={current === name}
              onClick={() => answer(name)}
              className="justify-start gap-3 text-left"
            >
              <ColourDot name={name} />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="shrink-0 text-sm font-normal text-muted">{note(name)}</span>
              {current === name && <CheckIcon className="h-5 w-5 shrink-0 text-success" />}
            </Button>
          ))}
          <Button
            variant="secondary"
            size="lg"
            full
            aria-expanded={showOther}
            onClick={() => setShowOther((s) => !s)}
            className="justify-start gap-3 text-left"
          >
            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-dashed border-muted">
              <PlusIcon className="h-3 w-3" />
            </span>
            <span className="flex-1">{rows.length ? 'Another colour' : 'Pick its colour'}</span>
          </Button>
        </div>

        {showOther && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid grid-cols-2 gap-2">
              {others.map((c) => (
                <Button
                  key={c.name}
                  variant="secondary"
                  size="md"
                  onClick={() => answer(c.name)}
                  className="justify-start gap-2"
                >
                  <ColourDot name={c.name} />
                  {c.name}
                </Button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                const name = cleanColourName(typed)
                if (name) answer(name)
              }}
            >
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                maxLength={40}
                aria-label="Type the colour's name"
                placeholder="Other name, like Rani pink"
                className={`${inputClass} min-w-0 flex-1`}
              />
              <Button type="submit" variant="secondary" disabled={!cleanColourName(typed)}>
                Use
              </Button>
            </form>
          </div>
        )}

        <Button variant="ghost" size="md" full onClick={() => answer(EVERY_COLOUR)}>
          Skip — this photo is for every colour
        </Button>
      </div>
    </Dialog>
  )
}

/** "rani PINK " → "Rani pink". */
export function cleanColourName(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ').slice(0, 40)
  return t ? t[0]!.toUpperCase() + t.slice(1).toLowerCase() : ''
}

/** A colour as a dot — dashed and empty when we can't draw the name. */
export function ColourDot({ name, className = 'h-5 w-5' }: { name: string; className?: string }) {
  const hex = colourHex(name)
  return hex ? (
    <span aria-hidden className={`${className} shrink-0 rounded-full border border-fg/20`} style={{ backgroundColor: hex }} />
  ) : (
    <span aria-hidden className={`${className} shrink-0 rounded-full border border-dashed border-muted`} />
  )
}
