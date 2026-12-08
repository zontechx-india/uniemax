import { useState } from 'react'
import { Button } from '../../../../../shared/ui/Button'
import { CheckIcon, ImageIcon, PaletteIcon, TagIcon } from '../../../../layout/icons'
import { ColourDot, cleanColourName } from './ColoursFromPhotos'
import { PRODUCT_COLOURS, readSizes } from './productColours'
import { Hint, Section, inputClass } from './shared'

/**
 * Step 3's Options screen for the two choices most sellers have — colours
 * and sizes — as plain taps instead of the option editor. Nothing starts
 * picked (a pre-filled list of twelve colours to delete from was where
 * sellers stopped); every chip is one tap on, one tap off.
 */

/** Colours: from the seller's photos when there are some, else by name. */
export function ColourSection({
  values,
  photoCounts,
  suggested,
  canUsePhotos,
  onPhotos,
  onChange,
  disabled,
}: {
  /** The colours this product has now, in order. */
  values: string[]
  /** Photos per colour, when they came from photos. */
  photoCounts: Record<string, number>
  /** The category's colour names, if it has its own list. */
  suggested: string[]
  /** Two or more photos: "What colour is this?" makes sense. */
  canUsePhotos: boolean
  onPhotos: () => void
  onChange: (values: string[]) => void
  disabled: boolean
}) {
  const fromPhotos = values.some((v) => (photoCounts[v] ?? 0) > 0)
  const [byName, setByName] = useState(!canUsePhotos || (values.length > 0 && !fromPhotos))
  const names = union(suggested.length ? suggested : PRODUCT_COLOURS.map((c) => c.name), values)

  return (
    <Section title="Colours" icon={PaletteIcon}>
      {values.length > 0 && (
        <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Colours">
          {values.map((v) => (
            <li key={v} className="flex items-center gap-2 text-base font-semibold text-fg">
              <ColourDot name={v} />
              {v}
              {(photoCounts[v] ?? 0) > 0 && (
                <span className="text-sm font-normal text-muted">
                  · {photoCounts[v]} photo{photoCounts[v] === 1 ? '' : 's'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {canUsePhotos && (
        <div>
          <Button variant={values.length ? 'secondary' : 'primary'} size="lg" full disabled={disabled} onClick={onPhotos}>
            <ImageIcon className="h-5 w-5" />
            {fromPhotos ? 'Change colours' : 'Tap your photos to add colours'}
          </Button>
          <Hint>We show one photo at a time. You tap its colour.</Hint>
        </div>
      )}

      {canUsePhotos && !byName && (
        <Button variant="ghost" size="sm" onClick={() => setByName(true)} className="px-2">
          No photo of each colour? Tap colour names
        </Button>
      )}

      {byName && (
        <div className="space-y-3">
          {canUsePhotos && <p className="text-sm font-semibold text-fg">Or tap the colours you have</p>}
          <Chips
            options={names}
            on={values}
            dot
            disabled={disabled}
            onToggle={(name) => onChange(toggle(values, name))}
          />
          <AddOne
            label="Another colour"
            disabled={disabled}
            onAdd={(text) => {
              const name = cleanColourName(text)
              if (name && !has(values, name)) onChange([...values, name])
            }}
          />
        </div>
      )}
    </Section>
  )
}

/** Sizes: the category's sizes as chips, and a box for any other. */
export function SizeSection({
  values,
  suggested,
  onChange,
  disabled,
}: {
  values: string[]
  suggested: string[]
  onChange: (values: string[]) => void
  disabled: boolean
}) {
  const [split, setSplit] = useState<{ many: string[]; one: string } | null>(null)
  const names = union(suggested, values)
  return (
    <Section title="Sizes" icon={TagIcon}>
      <p className="text-sm text-muted">Tap each size you have. No sizes? Leave them all off.</p>
      <Chips
        options={names}
        on={values}
        disabled={disabled}
        onToggle={(name) => onChange(inOrder(names, toggle(values, name)))}
      />
      <AddOne
        label="Another size"
        disabled={disabled}
        onAdd={(text) => {
          const read = readSizes(text, names)
          if (read.many) return setSplit({ many: read.many, one: read.one })
          if (read.one && !has(values, read.one)) onChange([...values, read.one])
        }}
      />
      {split && (
        <div role="alert" className="space-y-2.5 rounded-lg border border-pending/40 bg-pending/10 p-3.5">
          <p className="text-base font-bold text-fg">
            Is this {split.many.length} sizes: {split.many.join(', ')}?
          </p>
          <p className="text-sm text-muted">Customers pick one size, so each size needs its own chip.</p>
          <div className="flex gap-2">
            <Button
              variant="ink"
              size="md"
              onClick={() => {
                onChange([...values, ...split.many.filter((s) => !has(values, s))])
                setSplit(null)
              }}
              className="flex-1"
            >
              Yes, {split.many.length} sizes
            </Button>
            <Button
              variant="secondary"
              size="md"
              onClick={() => {
                if (!has(values, split.one)) onChange([...values, split.one])
                setSplit(null)
              }}
              className="flex-1"
            >
              No, it's one size
            </Button>
          </div>
        </div>
      )}
    </Section>
  )
}

/** Tap-on, tap-off chips; a chosen one is solid with a tick. */
function Chips({
  options,
  on,
  dot = false,
  disabled,
  onToggle,
}: {
  options: string[]
  on: string[]
  dot?: boolean
  disabled: boolean
  onToggle: (name: string) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((name) => {
        const picked = has(on, name)
        return (
          <Button
            key={name}
            variant={picked ? 'ink' : 'secondary'}
            size="md"
            aria-pressed={picked}
            disabled={disabled}
            onClick={() => onToggle(name)}
            className="gap-1.5 px-3.5"
          >
            {picked ? <CheckIcon className="h-4 w-4" /> : dot ? <ColourDot name={name} className="h-4 w-4" /> : null}
            {name}
          </Button>
        )
      })}
    </div>
  )
}

/** A box and an Add button, for a colour or size not on the chips. */
function AddOne({
  label,
  disabled,
  onAdd,
}: {
  label: string
  disabled: boolean
  onAdd: (text: string) => void
}) {
  const [text, setText] = useState('')
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!text.trim()) return
        onAdd(text)
        setText('')
      }}
    >
      <label className="block min-w-0 flex-1">
        <span className="mb-1 block text-sm font-semibold text-fg">{label}</span>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={60}
          disabled={disabled}
          className={inputClass}
        />
      </label>
      <Button type="submit" variant="secondary" disabled={disabled || !text.trim()}>
        Add
      </Button>
    </form>
  )
}

const has = (list: string[], name: string) => list.some((v) => v.toLowerCase() === name.trim().toLowerCase())
const toggle = (list: string[], name: string) =>
  has(list, name) ? list.filter((v) => v.toLowerCase() !== name.toLowerCase()) : [...list, name]
/** The picked sizes in the chips' order (S, M, L — not the order tapped). */
const inOrder = (names: string[], picked: string[]) =>
  names.filter((n) => has(picked, n)).concat(picked.filter((p) => !has(names, p)))
/** Suggested names, then any the product has that the list does not. */
const union = (suggested: string[], values: string[]) => [...suggested, ...values.filter((v) => !has(suggested, v))]
