import { useEffect, useMemo, useState } from 'react'
import { adminApi } from '../features/adminApi'
import { storefrontOrigin } from '../../shared/appOrigin'
import {
  Button,
  Card,
  ErrorState,
  PageHeader,
  Segmented,
  SelectInput,
  Skeleton,
} from '../ui/primitives'
import type { BrowsableCategory } from '../../storefront/features/discovery/discoveryApi'
import {
  CATEGORY_ROWS_KEY,
  CATEGORY_ROWS_MAX,
  DEFAULT_MARKET_HOME_SECTIONS,
  MARKET_HOME_SECTION_DESIGNS,
  MARKET_HOME_SECTION_META,
  sectionDesign,
  type MarketHomeSection,
  type SectionDesignOption,
} from '../../storefront/features/discovery/marketHomeSections'
import {
  ChevronDownIcon,
  ExternalLinkIcon,
  FooterIcon,
  GripIcon,
  PanelLeftIcon,
} from '../../storefront/layout/icons'
import { BigSwitch } from '../../storefront/pages/stores/ui/BigSwitch'

/**
 * Homepage sections — the marketplace homepage (`/`) as a list the platform
 * team can rearrange and switch on or off. The platform's twin of a seller's
 * Store Builder section list, with the same three jobs per row: move it
 * (drag, or the up/down buttons for keyboard and touch), show or hide it.
 *
 * Every change saves at once: the list is updated optimistically, the server
 * answers with the full stored list, and a failed save puts the previous list
 * back. The header and footer are pinned rows — always at the top and bottom.
 */
export default function HomeSectionsPage() {
  const [sections, setSections] = useState<MarketHomeSection[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [dragKey, setDragKey] = useState<string | null>(null)
  const [overKey, setOverKey] = useState<string | null>(null)

  const load = () => {
    setError(null)
    adminApi
      .getHomeSections()
      .then(setSections)
      .catch((err: Error) => setError(err.message))
  }

  useEffect(load, [])

  const save = async (next: MarketHomeSection[]) => {
    const before = sections
    setSections(next) // optimistic — a drag must feel immediate
    setError(null)
    setSaved(false)
    setBusy(true)
    try {
      setSections(await adminApi.saveHomeSections(next))
      setSaved(true)
    } catch (err) {
      setSections(before)
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** Move `from` so it lands immediately before `to`. */
  const drop = (from: string, to: string) => {
    if (!sections || from === to) return
    const moved = sections.find((s) => s.key === from)
    if (!moved) return
    const without = sections.filter((s) => s.key !== from)
    const at = without.findIndex((s) => s.key === to)
    without.splice(at === -1 ? without.length : at, 0, moved)
    void save(without)
  }

  const move = (index: number, delta: number) => {
    if (!sections) return
    const to = index + delta
    if (to < 0 || to >= sections.length) return
    const next = [...sections]
    const [item] = next.splice(index, 1)
    next.splice(to, 0, item!)
    void save(next)
  }

  const isDefault =
    sections !== null &&
    sections.every(
      (s, i) =>
        s.key === DEFAULT_MARKET_HOME_SECTIONS[i]?.key &&
        s.enabled === DEFAULT_MARKET_HOME_SECTIONS[i]?.enabled &&
        s.design === DEFAULT_MARKET_HOME_SECTIONS[i]?.design &&
        (s.categories?.length ?? 0) === 0,
    )

  return (
    <div className="space-y-4">
      <PageHeader
        title="Homepage sections"
        subtitle="Choose the order of the sections on the marketplace homepage, and switch any of them off. Changes are live as soon as you make them."
        actions={
          <>
            <Button
              variant="ghost"
              disabled={busy || !sections || isDefault}
              onClick={() => {
                if (
                  window.confirm(
                    'Put every section back in the original order and on/off setting?',
                  )
                ) {
                  void save(DEFAULT_MARKET_HOME_SECTIONS)
                }
              }}
            >
              Restore default
            </Button>
            {/* Plain <a>: the homepage is the storefront build, not this one. */}
            <a
              href={`${storefrontOrigin()}/`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-tap items-center gap-1.5 text-sm font-semibold text-fg underline decoration-line underline-offset-[6px] hover:text-brand"
            >
              View homepage <ExternalLinkIcon className="h-4 w-4" />
            </a>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {sections === null ? (
        !error && <Skeleton rows={8} />
      ) : (
        <Card className="max-w-2xl">
          <div className="space-y-3">
            <PinnedRow
              icon={PanelLeftIcon}
              label="Header"
              hint="Logo, search, cart — always at the top"
            />

            <div>
              <p className="px-1 pb-1.5 text-xs font-bold uppercase tracking-[0.08em] text-muted">
                Homepage
              </p>
              <ul className="space-y-1.5">
                {sections.map((section, index) => {
                  const meta = MARKET_HOME_SECTION_META[section.key]
                  const designs = MARKET_HOME_SECTION_DESIGNS[section.key]
                  const Icon = meta.icon
                  const isOver =
                    overKey === section.key && dragKey !== section.key

                  return (
                    <li
                      key={section.key}
                      draggable={!busy}
                      onDragStart={() => setDragKey(section.key)}
                      onDragEnd={() => {
                        setDragKey(null)
                        setOverKey(null)
                      }}
                      onDragOver={(event) => {
                        event.preventDefault()
                        if (overKey !== section.key) setOverKey(section.key)
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        if (dragKey) drop(dragKey, section.key)
                        setDragKey(null)
                        setOverKey(null)
                      }}
                      // The drop position is a line ABOVE the row, drawn on a
                      // slot that is always there, so nothing reflows mid-drag.
                      className={`rounded-lg border-t-2 transition-colors ${
                        isOver ? 'border-t-brand' : 'border-t-transparent'
                      } ${dragKey === section.key ? 'opacity-40' : ''}`}
                    >
                      <div className="flex items-center gap-1 rounded-lg border border-line bg-surface pr-2 transition-colors hover:border-fg/25">
                        <span
                          className="shrink-0 cursor-grab py-3 pl-2 pr-1 text-muted active:cursor-grabbing"
                          aria-hidden
                          title="Drag to reorder"
                        >
                          <GripIcon className="h-5 w-5" />
                        </span>

                        <div className="flex min-w-0 flex-1 items-center gap-2.5 py-2.5">
                          <Icon
                            className={`h-[18px] w-[18px] shrink-0 ${
                              section.enabled ? 'text-brand' : 'text-muted'
                            }`}
                          />
                          <span className="min-w-0 flex-1">
                            <span
                              className={`block text-base font-semibold leading-snug ${
                                section.enabled ? 'text-fg' : 'text-muted'
                              }`}
                            >
                              {meta.label}
                            </span>
                            <span className="mt-0.5 line-clamp-2 block text-xs text-muted">
                              {section.enabled
                                ? (meta.alwaysOn ?? meta.hint)
                                : 'Hidden from the homepage'}
                            </span>
                          </span>
                        </div>

                        <div className="flex shrink-0 flex-col">
                          <MoveButton
                            dir="up"
                            label={`Move ${meta.label} up`}
                            disabled={busy || index === 0}
                            onClick={() => move(index, -1)}
                          />
                          <MoveButton
                            dir="down"
                            label={`Move ${meta.label} down`}
                            disabled={busy || index === sections.length - 1}
                            onClick={() => move(index, 1)}
                          />
                        </div>

                        <BigSwitch
                          checked={section.enabled}
                          disabled={busy || Boolean(meta.alwaysOn)}
                          label={`${section.enabled ? 'Hide' : 'Show'} ${meta.label}`}
                          showState={false}
                          onChange={(enabled) =>
                            void save(
                              sections.map((s) =>
                                s.key === section.key ? { ...s, enabled } : s,
                              ),
                            )
                          }
                        />
                      </div>

                      {designs && section.enabled && (
                        <DesignPicker
                          name={`${section.key}-design`}
                          label={`${meta.label} design`}
                          options={designs}
                          value={sectionDesign(section)}
                          disabled={busy}
                          onChange={(design) =>
                            void save(
                              sections.map((s) =>
                                s.key === section.key ? { ...s, design } : s,
                              ),
                            )
                          }
                        />
                      )}

                      {section.key === CATEGORY_ROWS_KEY && section.enabled && (
                        <CategoryRowsPicker
                          value={section.categories ?? []}
                          disabled={busy}
                          onChange={(categories) =>
                            void save(
                              sections.map((s) =>
                                s.key === section.key ? { ...s, categories } : s,
                              ),
                            )
                          }
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>

            <PinnedRow
              icon={FooterIcon}
              label="Footer"
              hint="Links and contact details — always at the bottom"
            />
          </div>

          <p className="mt-4 text-xs text-muted" aria-live="polite">
            {busy
              ? 'Saving…'
              : saved
                ? 'Saved — the homepage shows this order now.'
                : 'Some sections only appear when they have something to show (an empty cart, no recently viewed stores, a visitor who owns no store).'}
          </p>
        </Card>
      )}
    </div>
  )
}

/**
 * The look of a section that can be drawn more than one way — a row of radio
 * pills under its list row. Saves on pick, like every other change here.
 */
function DesignPicker({
  name,
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  name: string
  label: string
  options: readonly SectionDesignOption[]
  value: string | undefined
  disabled: boolean
  onChange: (design: string) => void
}) {
  return (
    <fieldset className="mt-1.5 rounded-lg border border-line bg-surface/70 px-3 py-2.5" disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      <p className="mb-2 text-xs font-semibold text-muted" aria-hidden>
        Design
      </p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <label key={option.value} className="cursor-pointer">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="peer sr-only"
            />
            <span className="flex min-h-tap flex-col justify-center rounded-lg border border-line px-3 py-1.5 transition-colors peer-checked:border-brand peer-checked:bg-brand-soft peer-focus-visible:ring-2 peer-focus-visible:ring-brand hover:border-fg/30">
              <span className="text-sm font-semibold text-fg">{option.label}</span>
              <span className="text-xs text-muted">{option.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/**
 * Which categories get a homepage row. **Automatic** (no list saved): the
 * server picks the most specific categories with 6+ products, biggest first.
 * **Choose**: the admin's own list, in row order. Switching to Choose starts
 * from the rows the homepage shows right now, so nothing jumps; removing the
 * last pick goes back to Automatic. Saves on every change, like the rest.
 */
function CategoryRowsPicker({
  value,
  disabled,
  onChange,
}: {
  value: string[]
  disabled: boolean
  onChange: (categories: string[]) => void
}) {
  const [all, setAll] = useState<BrowsableCategory[] | null>(null)
  const [shown, setShown] = useState<{ name: string; slug: string }[] | null>(null)
  const [failed, setFailed] = useState(false)

  const key = value.join(',')
  useEffect(() => {
    let cancelled = false
    setFailed(false)
    Promise.all([adminApi.browsableCategories(), adminApi.homeRowNames()])
      .then(([categories, rows]) => {
        if (cancelled) return
        setAll(categories)
        setShown(rows.map(({ name, slug }) => ({ name, slug })))
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [key])

  const bySlug = useMemo(
    () => new Map((all ?? []).map((category) => [category.slug, category])),
    [all],
  )
  /** "Fashion › Women" — a child's name alone ("Accessories") is ambiguous. */
  const fullName = (slug: string) => {
    const category = bySlug.get(slug)
    if (!category) return slug
    const parent = category.parentSlug ? bySlug.get(category.parentSlug) : undefined
    return parent ? `${parent.name} › ${category.name}` : category.name
  }

  const manual = value.length > 0
  const move = (index: number, delta: number) => {
    const next = [...value]
    const [item] = next.splice(index, 1)
    next.splice(index + delta, 0, item!)
    onChange(next)
  }

  const addable = (all ?? [])
    .filter((category) => !value.includes(category.slug))
    .map((category) => ({
      value: category.slug,
      label: `${fullName(category.slug)} · ${category.productCount} products`,
    }))

  return (
    <fieldset
      className="mt-1.5 space-y-3 rounded-lg border border-line bg-surface/70 px-3 py-2.5"
      disabled={disabled}
    >
      <legend className="sr-only">Category rows</legend>
      <Segmented
        label="Which categories get a row"
        value={manual ? 'choose' : 'auto'}
        options={[
          { value: 'auto', label: 'Automatic' },
          { value: 'choose', label: 'Choose categories' },
        ]}
        onChange={(mode) => {
          if (mode === 'auto') onChange([])
          else if (!manual && shown && shown.length > 0) onChange(shown.map((row) => row.slug))
        }}
      />

      {failed ? (
        <p className="text-xs text-danger">Could not load the categories. Reload the page to try again.</p>
      ) : all === null || shown === null ? (
        <Skeleton rows={2} />
      ) : !manual ? (
        <p className="text-xs text-muted">
          The most specific categories with 6 or more products, biggest first. Shops take
          turns inside each row.{' '}
          {shown.length > 0 ? (
            <>
              Showing now: <span className="font-semibold text-fg">{shown.map((row) => fullName(row.slug)).join(', ')}</span>.
            </>
          ) : (
            'No category has enough products yet, so the section is hidden.'
          )}
        </p>
      ) : (
        <>
          <ol className="space-y-1.5">
            {value.map((slug, index) => {
              const category = bySlug.get(slug)
              return (
                <li
                  key={slug}
                  className="flex items-center gap-2 rounded-lg border border-line bg-surface py-1 pl-3 pr-1"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-fg">
                      {index + 1}. {fullName(slug)}
                    </span>
                    <span className="block text-xs text-muted">
                      {category
                        ? `${category.productCount} products`
                        : 'No products now — this row is hidden'}
                    </span>
                  </span>
                  <MoveButton
                    dir="up"
                    label={`Move ${fullName(slug)} up`}
                    disabled={disabled || index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <MoveButton
                    dir="down"
                    label={`Move ${fullName(slug)} down`}
                    disabled={disabled || index === value.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onChange(value.filter((s) => s !== slug))}
                    aria-label={`Remove ${fullName(slug)}`}
                  >
                    Remove
                  </Button>
                </li>
              )
            })}
          </ol>
          {value.length < CATEGORY_ROWS_MAX ? (
            <SelectInput
              label="Add a row"
              value=""
              options={[{ value: '', label: 'Pick a category…' }, ...addable]}
              onChange={(event) => {
                if (event.target.value) onChange([...value, event.target.value])
              }}
            />
          ) : (
            <p className="text-xs text-muted">That is the most rows the homepage shows ({CATEGORY_ROWS_MAX}).</p>
          )}
          <p className="text-xs text-muted">Remove every row to go back to Automatic.</p>
        </>
      )}
    </fieldset>
  )
}

/** Header and footer: shown for orientation, never moved or switched off. */
function PinnedRow({
  icon: Icon,
  label,
  hint,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  hint: string
}) {
  return (
    <div className="flex min-h-[56px] items-center gap-2.5 rounded-xl border border-line bg-surface/70 px-3 py-2.5">
      <Icon className="h-[18px] w-[18px] shrink-0 text-muted" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold text-fg">
          {label}
        </span>
        <span className="mt-0.5 block truncate text-xs text-muted">{hint}</span>
      </span>
    </div>
  )
}

function MoveButton({
  dir,
  label,
  disabled,
  onClick,
}: {
  dir: 'up' | 'down'
  label: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      className="w-9 px-0! text-muted hover:text-fg"
    >
      <ChevronDownIcon
        className={`h-5 w-5 ${dir === 'up' ? 'rotate-180' : ''}`}
      />
    </Button>
  )
}
