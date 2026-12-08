import { useEffect, useState } from 'react'
import { Button } from '../../../../../shared/ui/Button'
import { toApiError } from '../../../../../shared/auth/http'
import { ConfirmDialog } from '../../../../../shared/ui/ConfirmDialog'
import {
  groupsEqual,
  groupsToInput,
  toGroupDrafts,
} from '../../../../features/stores/productGroups'
import type { GroupDraft } from '../../../../features/stores/productGroups'
import {
  cleanCount,
  draftLabel,
  draftToInput,
  newKey,
  reconcileDraft,
  rowsNeedingPrice,
  toDraft,
} from '../../../../features/stores/productOptions'
import type {
  OptionTypeDraft,
  VariantDraft,
} from '../../../../features/stores/productOptions'
import { storeCatalogApi } from '../../../../features/stores/storesApi'
import type {
  ProductOptionType,
  StoreCategory,
  StoreProduct,
} from '../../../../features/stores/storesApi'
import { CheckIcon, PaletteIcon, PlusIcon, SlidersIcon, TagIcon } from '../../../../layout/icons'
import { CameraIcon } from '../../media/icons'
import { BigSwitch } from '../../ui/BigSwitch'
import { OptionTypesEditor } from '../OptionTypesEditor'
import type { OptionsDraft } from '../OptionTypesEditor'
import { VariantMatrix } from '../VariantMatrix'
import { PlatformFeeNote } from './PlatformFeeNote'
import {
  LooksQuestion,
  MAX_VARIANT_PHOTOS,
  VariantPhotos,
  initiallySame,
  photoChoiceFor,
  rowsWithPhotos,
  valueList,
  valueWithoutPhoto,
} from './VariantPhotos'
import { ColourSection, SizeSection } from './ColoursAndSizes'
import { ColoursFromPhotos, EVERY_COLOUR } from './ColoursFromPhotos'
import type { PhotoColours } from './ColoursFromPhotos'
import { isColourName, isSizeName } from './productColours'
import { ChoicesPreview, exampleChoice, listWords, VersionCard } from './choicesHelp'
import { Field, Hint, inputClass, MoneyInput, Section, StepButtons, StepError, StepShell, Stepper } from './shared'
import { clearLocalDraft, readLocalDraft, writeLocalDraft } from './localDraft'
import type { StepKey, VersionPlan } from './shared'

/** null = not answered yet: a new, unpriced product starts with no answer picked. */
type Mode = 'single' | 'options' | null
type Draft = { types: OptionTypeDraft[]; rows: VariantDraft[] }
type PendingDrop = Draft & { groups: GroupDraft[]; order: string[]; dropped: VariantDraft[] }

/**
 * Step 3 — what it costs. One question first: does it come in choices? A
 * single-version product is four fields. One with choices is a list of
 * options, each of two kinds: values TYPED here become variants of this
 * product (the combinations grid, "Set every price"), values that are OTHER
 * PRODUCTS of the store make a family — Maroon / Blue / Tan each a product
 * of its own, this one among them. A product with only a family and no
 * typed option still sells at one price, so the four fields show again.
 *
 * With typed options the step is up to THREE screens inside one component
 * (so no state is lost between them): **pick the choices** (Size: S, M, L),
 * then — only when a choice changes how it looks (Colour) — **photos for
 * each look** (any photo, any colour, in order; required unless "same photos
 * for all"; `VariantPhotos`), then **price and stock for each**. One long page with presets, options, a
 * combinations grid and bulk tools was where sellers gave up.
 *
 * Nothing is written until Continue. Typed options go through the options
 * PUT (the server replaces the variant set in one transaction) and families
 * through the groups PUT (likewise, one transaction); both are validated
 * locally before the first write, so a naming clash never leaves half a
 * save behind.
 *
 * A new product starts with NEITHER answer picked (unless step 1 answered
 * it): "No" pre-selected let sellers tap Continue straight past the question,
 * then make a product per colour. Until one is picked the step shows what a
 * customer would see with choices — the seller's own photo and name.
 */
export function PricingStep({
  storeId,
  categories,
  product,
  plan,
  onSaved,
  onOtherProductChange,
  onCatalogChanged,
  onSwitchProduct,
  onPartChange,
  onBack,
  onNext,
  supplyOnly = false,
}: {
  storeId: string
  categories: StoreCategory[]
  product: StoreProduct
  /**
   * A supplier account: its price is the suggested price sellers start from;
   * its price for sellers is asked on the last step (D-28).
   */
  supplyOnly?: boolean
  /** Step 1's answer, if the seller gave one. */
  plan: VersionPlan
  onSaved: (product: StoreProduct) => void
  /** A DIFFERENT product came back from the server (a family member). */
  onOtherProductChange: (product: StoreProduct) => void
  /** Other products' rows changed server-side — the list should reload. */
  onCatalogChanged: () => void
  /** Continue the wizard on another product, at a step. */
  onSwitchProduct: (product: StoreProduct, step: StepKey) => void
  /** The screen in view, for the wizard header ("Options", "Colour photos"); null = the step's own name. */
  onPartChange?: (label: string | null) => void
  onBack: () => void
  onNext: () => void
}) {
  // Not yet priced or split on the server: what the seller typed here last
  // time (kept on this device — `localDraft.ts`) comes back.
  const fresh =
    !product.hasVariants && product.groups.length === 0 && !(Number(product.defaultVariant?.price ?? 0) > 0)
  const [restored] = useState(() => (fresh ? readLocalDraft<LocalPricing>(product.id, 'pricing') : null))
  const [mode, setMode] = useState<Mode>(() => {
    if (restored?.mode) return restored.mode
    if (product.hasVariants || product.groups.length > 0) return 'options'
    if (Number(product.defaultVariant?.price ?? 0) > 0) return 'single'
    return plan === 'many' ? 'options' : plan === 'one' ? 'single' : null
  })
  /** Once answered (step 1, or saved), "one or many?" shows as a line with Change — not asked twice. */
  const [askAgain, setAskAgain] = useState(false)

  // Single version — the implicit Default variant's four numbers.
  const base = product.defaultVariant
  const [price, setPrice] = useState(restored?.price ?? (base && Number(base.price) > 0 ? base.price : ''))
  const [compareAt, setCompareAt] = useState(restored?.compareAt ?? base?.compareAtPrice ?? '')
  // A draft that was never priced starts with an EMPTY count, not the
  // server's 0: a prefilled 0 got saved untouched and the product went live
  // as sold out.
  const [stock, setStock] = useState(
    restored?.stock ?? (base && Number(base.price) > 0 ? String(base.stockQuantity) : ''),
  )
  const [sku, setSku] = useState(restored?.sku ?? base?.sku ?? '')

  // With choices — typed options (the matrix), families, and the order the
  // seller sees the cards in.
  const [initial] = useState(() => {
    if (restored && restored.types.length > 0) {
      const d = { types: restored.types, rows: restored.rows }
      return { d, g: [] as GroupDraft[], order: d.types.map((t) => t.key) }
    }
    const d = toDraft(product)
    const g = toGroupDrafts(product)
    return { d, g, order: [...d.types.map((t) => t.key), ...g.map((x) => x.key)] }
  })
  const [draft, setDraft] = useState<Draft>(initial.d)
  const [groups, setGroups] = useState<GroupDraft[]>(initial.g)
  const [order, setOrder] = useState<string[]>(initial.order)
  const [pendingDrop, setPendingDrop] = useState<PendingDrop | null>(null)
  const [confirmSingle, setConfirmSingle] = useState(false)
  /** "choices" → "photos" (only for a look-changing choice) → "prices". */
  const [part, setPart] = useState<'choices' | 'photos' | 'prices'>('choices')
  /** "Does each Type look different?" — for a choice whose name does not say. */
  const [looks, setLooks] = useState<{ key: string; yes: boolean } | null>(() => {
    const choice = photoChoiceFor(initial.d.types)
    return choice?.ask && initial.d.rows.some((row) => row.mediaIds.length > 0)
      ? { key: choice.key, yes: true }
      : null
  })
  /** The value Continue stopped at on the Photos screen. */
  const [missingPhoto, setMissingPhoto] = useState<string | null>(null)
  /** "Same photos for all colours" — no lists; every photo shows with every colour. */
  const [samePhotos, setSamePhotos] = useState(() => restored?.samePhotos ?? initiallySame(initial.d.rows))
  /** "What colour is this?" is open. */
  const [photoColoursOpen, setPhotoColoursOpen] = useState(false)
  /** The colours came from the seller tapping their photos — the Colour photos screen has nothing left to ask. */
  const [coloursFromPhotos, setColoursFromPhotos] = useState(false)
  /** Price & stock: one set of numbers for every item, unless the seller turns this on. */
  const [perItem, setPerItem] = useState(() => restored?.perItem ?? rowsDiffer(initial.d.rows))
  const [same, setSame] = useState<SameFields>(() => restored?.same ?? sameFrom(initial.d.rows))
  /** The option editor for anything besides colours and sizes, one tap away. */
  const [showOtherOptions, setShowOtherOptions] = useState(false)

  // Keep the unsaved work on this device on every change (cleared on save).
  useEffect(() => {
    if (!fresh || mode === null) return
    writeLocalDraft(product.id, 'pricing', {
      mode,
      types: draft.types,
      rows: draft.rows,
      samePhotos,
      price,
      compareAt,
      stock,
      sku,
      perItem,
      same,
    } satisfies LocalPricing)
  }, [fresh, product.id, mode, draft, samePhotos, price, compareAt, stock, sku, perItem, same])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const presets: ProductOptionType[] =
    categories.find((c) => c.id === product.category.id)?.taxonomy?.optionTemplates ?? []
  const usedNames = new Set(
    [...draft.types.map((t) => t.name), ...groups.map((g) => g.name)].map((n) =>
      n.trim().toLowerCase(),
    ),
  )
  const unusedPresets = presets.filter((preset) => !usedNames.has(preset.name.toLowerCase()))
  const images = product.media.filter((m) => m.type === 'IMAGE')
  const photoChoice = mode === 'options' ? photoChoiceFor(draft.types) : null
  const photoType = photoChoice ? (draft.types.find((t) => t.key === photoChoice.key) ?? null) : null
  const looksAnswer = photoChoice && looks?.key === photoChoice.key ? looks.yes : null
  const needsPhotos = photoType !== null && (!photoChoice!.ask || looksAnswer === true)

  // Colours and sizes get their own simple screens when the category uses
  // them (or the product already has them); anything else stays in the editor.
  const colourPreset = presets.find((p) => isColourName(p.name)) ?? null
  const sizePreset = presets.find((p) => isSizeName(p.name)) ?? null
  const colourType = draft.types.find((t) => isColourName(t.name)) ?? null
  const sizeType = draft.types.find((t) => isSizeName(t.name) && t !== colourType) ?? null
  const showColours = colourPreset !== null || colourType !== null
  const showSizes = sizePreset !== null || sizeType !== null
  const simpleKeys = new Set(
    [showColours ? colourType?.key : undefined, showSizes ? sizeType?.key : undefined].filter(
      (k): k is string => !!k,
    ),
  )
  const otherPresets = unusedPresets.filter(
    (p) => !(showColours && isColourName(p.name)) && !(showSizes && isSizeName(p.name)),
  )
  const otherOpen =
    !(showColours || showSizes) ||
    showOtherOptions ||
    groups.length > 0 ||
    draft.types.some((t) => !simpleKeys.has(t.key))
  /** Photos per colour, as the Colours section shows them. */
  const photoCounts: Record<string, number> =
    colourType && !samePhotos
      ? Object.fromEntries(
          colourType.values.map((v) => [v.value, valueList(draft.rows, colourType.key, v.key, images).length]),
        )
      : {}
  // Colours picked from photos already have their photos: the Colour photos
  // screen would only ask again.
  const photosComplete =
    photoType !== null && needsPhotos && !samePhotos && valueWithoutPhoto(photoType, draft.rows, images) === null
  const showPhotosPart = photoType !== null && !(coloursFromPhotos && photosComplete && photoType.key === colourType?.key)
  const parts = showPhotosPart
    ? (['choices', 'photos', 'prices'] as const)
    : (['choices', 'prices'] as const)
  const cardCount = draft.types.length + groups.length
  const offeredCount = draft.rows.filter((row) => !row.removed).length
  const example = exampleChoice(presets)
  /** One name per screen, used by the header, the 1-2-3 strip and the title alike. */
  const partLabel = (p: 'choices' | 'photos' | 'prices') =>
    p === 'choices' ? 'Options' : p === 'photos' ? `${capitalise(photoType?.name ?? '')} photos`.trim() : 'Price & stock'
  const headerLabel =
    mode === 'options' ? (draft.types.length > 0 ? partLabel(part) : 'Options') : null
  useEffect(() => {
    onPartChange?.(headerLabel)
  }, [headerLabel, onPartChange])
  useEffect(() => () => onPartChange?.(null), [onPartChange])
  /** Product code is rarely used — kept one tap away. */
  const [showMore, setShowMore] = useState(() => !!base?.sku)

  /**
   * Every change from the editor comes through here so the matrix is
   * reconciled to the typed options. Only combinations that exist on the
   * server deserve a second look; a blank row the seller never saved can
   * vanish silently.
   */
  const changeOptions = (next: OptionsDraft) => {
    const { rows, dropped } = reconcileDraft(draft.rows, next.types)
    const saved = dropped.filter((row) => row.id !== undefined)
    if (saved.length > 0) {
      setPendingDrop({
        types: next.types,
        rows,
        groups: next.groups,
        order: next.order,
        dropped: saved,
      })
      return
    }
    setDraft({ types: next.types, rows })
    setGroups(next.groups)
    setOrder(next.order)
    setError(null)
  }

  const addPreset = (preset: ProductOptionType) => {
    const key = newKey()
    changeOptions({
      types: [
        ...draft.types,
        { key, name: preset.name, values: preset.values.map((value) => ({ key: newKey(), value })) },
      ],
      groups,
      order: [...order, key],
    })
  }

  /**
   * New option types from the Colours / Sizes screens: the rows are
   * reconciled the same way as the editor's, then optionally given photos,
   * and saved combinations about to go are confirmed first.
   */
  const applyTypes = (
    types: OptionTypeDraft[],
    nextOrder: string[],
    patch?: (rows: VariantDraft[]) => VariantDraft[],
  ) => {
    const reconciled = reconcileDraft(draft.rows, types)
    const rows = patch ? patch(reconciled.rows) : reconciled.rows
    const saved = reconciled.dropped.filter((row) => row.id !== undefined)
    if (saved.length > 0) {
      setPendingDrop({ types, rows, groups, order: nextOrder, dropped: saved })
      return
    }
    setDraft({ types, rows })
    setOrder(nextOrder)
    setError(null)
  }

  /**
   * Set the colours (or sizes) to these names: the option is made when it
   * is new (colour first, so the price list groups by colour), keeps each
   * value's key when a name stays, and goes when no name is left.
   * `photosOf` gives each colour its photos (from "What colour is this?").
   */
  const setChoice = (kind: 'colour' | 'size', names: string[], photosOf?: (value: string) => string[]) => {
    const current = kind === 'colour' ? colourType : sizeType
    if (names.length === 0) {
      if (!current) return
      applyTypes(
        draft.types.filter((t) => t.key !== current.key),
        order.filter((k) => k !== current.key),
      )
      return
    }
    const values = names.map(
      (name) =>
        current?.values.find((v) => v.value.toLowerCase() === name.toLowerCase()) ?? { key: newKey(), value: name },
    )
    let types: OptionTypeDraft[]
    let nextOrder = order
    let key: string
    if (current) {
      key = current.key
      types = draft.types.map((t) => (t.key === key ? { ...t, values } : t))
    } else {
      key = newKey()
      const preset = kind === 'colour' ? colourPreset : sizePreset
      const made = { key, name: preset?.name ?? (kind === 'colour' ? 'Colour' : 'Size'), values }
      const colourKey = colourType?.key
      types =
        kind === 'colour'
          ? [made, ...draft.types]
          : [...draft.types.filter((t) => t.key === colourKey), made, ...draft.types.filter((t) => t.key !== colourKey)]
      nextOrder =
        kind === 'colour'
          ? [key, ...order]
          : [...order.filter((k) => k === colourKey), key, ...order.filter((k) => k !== colourKey)]
    }
    const named = new Map(values.map((v) => [v.key, v.value]))
    applyTypes(
      types,
      nextOrder,
      photosOf
        ? (rows) =>
            rows.map((row) => {
              const value = named.get(row.valueKeys[key] ?? '')
              return value === undefined ? row : { ...row, mediaIds: photosOf(value) }
            })
        : undefined,
    )
  }

  /** "What colour is this?" opens on what the seller answered before, if every colour has its photos. */
  const photoColours = (): PhotoColours => {
    if (!colourType) return {}
    const answers: PhotoColours = {}
    let complete = colourType.values.length > 0
    for (const v of colourType.values) {
      const list = valueList(draft.rows, colourType.key, v.key, images)
      if (list.length === 0) complete = false
      for (const m of list) if (!(m.id in answers)) answers[m.id] = v.value
    }
    if (!complete || samePhotos) return {}
    for (const m of images) if (!(m.id in answers)) answers[m.id] = EVERY_COLOUR
    return answers
  }

  /** The seller's answers become the colours, each with its own photos, in photo order. */
  const usePhotoColours = (answers: PhotoColours) => {
    setPhotoColoursOpen(false)
    const names = [
      ...new Set(images.map((m) => answers[m.id]).filter((a): a is string => !!a && a !== EVERY_COLOUR)),
    ]
    if (names.length === 0) return setChoice('colour', [])
    setChoice('colour', names, (value) =>
      images
        .filter((m) => answers[m.id] === value)
        .map((m) => m.id)
        .slice(0, MAX_VARIANT_PHOTOS),
    )
    setSamePhotos(false)
    setColoursFromPhotos(true)
  }

  /** On: the table starts from the shared numbers. Off: the first item's numbers become everyone's. */
  const togglePerItem = (on: boolean) => {
    if (on) {
      setDraft({
        ...draft,
        rows: draft.rows.map((row) => (row.removed ? row : { ...row, ...filledOnly(same) })),
      })
    } else {
      setSame(sameFrom(draft.rows))
    }
    setPerItem(on)
    setError(null)
  }

  /** The shared numbers, checked like the single-version fields. */
  const checkSame = (): string | null => {
    const value = Number(same.price)
    if (!same.price.trim()) return supplyOnly ? 'Enter the suggested price.' : 'Enter the selling price.'
    if (Number.isNaN(value) || value < 0) return 'Enter the price in numbers only, e.g. 1299.'
    if (same.compareAt.trim() && !(Number(same.compareAt) > value)) {
      return 'MRP must be higher than the selling price.'
    }
    if (same.stock.trim() === '') return 'Enter how many of each you have, e.g. 10. Put 0 if sold out.'
    return null
  }

  /** The draft as it is saved: with "same for all", every item on sale takes the shared numbers. */
  const draftToSave = (): Draft =>
    perItem || draft.types.length === 0
      ? draft
      : {
          ...draft,
          rows: draft.rows.map((row) =>
            row.removed ? row : { ...row, price: same.price, compareAt: same.compareAt, stock: same.stock },
          ),
        }

  /** The four single-version fields, checked. */
  const readSingleFields = ():
    | { price: number; compareAtPrice: number | null; stockQuantity: number; sku: string | null }
    | { error: string } => {
    const priceValue = Number(price)
    if (!price.trim() || Number.isNaN(priceValue) || priceValue < 0) {
      return {
        error: price.trim()
          ? 'Enter the price in numbers only, e.g. 1299.'
          : supplyOnly
            ? 'Enter the suggested price.'
            : 'Enter the selling price.',
      }
    }
    const compareAtValue = compareAt.trim() === '' ? null : Number(compareAt)
    if (
      compareAtValue !== null &&
      (Number.isNaN(compareAtValue) || compareAtValue <= priceValue)
    ) {
      return { error: 'MRP must be higher than the selling price.' }
    }
    if (stock.trim() === '') {
      return { error: 'Enter how many you have, e.g. 10. Put 0 if it is sold out.' }
    }
    const stockValue = Number(stock)
    if (!Number.isInteger(stockValue) || stockValue < 0) {
      return { error: 'Enter how many you have as a whole number, e.g. 10 (0 if sold out).' }
    }
    return {
      price: priceValue,
      compareAtPrice: compareAtValue,
      stockQuantity: stockValue,
      sku: sku.trim() || null,
    }
  }

  /**
   * Write the single-version fields: fold any variants into one Default
   * first, then patch it if anything changed.
   */
  const writeSingle = async (
    fields: Exclude<ReturnType<typeof readSingleFields>, { error: string }>,
  ): Promise<StoreProduct> => {
    let current = product
    if (current.hasVariants) {
      current = await storeCatalogApi.replaceProductOptions(storeId, current.id, {
        optionTypes: [],
        variants: [],
      })
    }
    const target = current.defaultVariant!
    const unchanged =
      Number(target.price) === fields.price &&
      (target.compareAtPrice === null ? null : Number(target.compareAtPrice)) ===
        fields.compareAtPrice &&
      target.stockQuantity === fields.stockQuantity &&
      (target.sku ?? '') === (fields.sku ?? '')
    return unchanged
      ? current
      : storeCatalogApi.updateVariant(storeId, current.id, target.id, fields)
  }

  /**
   * Check everything the "choices" mode would save — typed options, the
   * single fields when there are none, and the families — before touching
   * the server. Returns the error to show, or null.
   */
  const validateOptions = (d: Draft, g: GroupDraft[]): string | null => {
    if (d.types.length === 0 && g.length === 0) {
      return 'Add a colour, a size or another option — or pick “Only one kind”.'
    }
    if (d.types.length > 0) {
      const result = draftToInput(d.types, d.rows)
      if ('error' in result) return result.error
    } else {
      const fields = readSingleFields()
      if ('error' in fields) return fields.error
    }
    const groupResult = groupsToInput(g, d.types.map((t) => t.name), product.id)
    if ('error' in groupResult) return groupResult.error
    return null
  }

  /** Save "choices" mode: options (or the single fields), then families. */
  const persist = async (d: Draft, g: GroupDraft[]): Promise<StoreProduct> => {
    let saved: StoreProduct
    if (d.types.length > 0) {
      // Every size of a colour carries that colour's photos; "same photos"
      // or "they look the same" clears the lists.
      const lookType = d.types.find((t) => t.key === photoType?.key) ?? null
      const rows = rowsWithPhotos(
        d.rows,
        needsPhotos ? lookType : null,
        (needsPhotos && samePhotos) || (photoType !== null && !needsPhotos) ? 'none' : 'lists',
        images,
      )
      const result = draftToInput(d.types, rows)
      if ('error' in result) throw new Error(result.error)
      saved = await storeCatalogApi.replaceProductOptions(storeId, product.id, result.input)
    } else {
      const fields = readSingleFields()
      if ('error' in fields) throw new Error(fields.error)
      saved = await writeSingle(fields)
    }
    onSaved(saved)
    const groupResult = groupsToInput(g, d.types.map((t) => t.name), product.id)
    if ('error' in groupResult) throw new Error(groupResult.error)
    if (!groupsEqual(g, saved.groups)) {
      saved = await storeCatalogApi.replaceProductGroups(storeId, product.id, groupResult.input)
      onSaved(saved)
      onCatalogChanged()
    }
    return saved
  }

  const saveSingle = async () => {
    const fields = readSingleFields()
    if ('error' in fields) return setError(fields.error)
    setError(null)
    setBusy(true)
    try {
      let saved = await writeSingle(fields)
      clearLocalDraft(product.id, 'pricing')
      onSaved(saved)
      if (product.groups.length > 0) {
        saved = await storeCatalogApi.replaceProductGroups(storeId, product.id, { groups: [] })
        onSaved(saved)
        onCatalogChanged()
      }
      onNext()
    } catch (err) {
      setError(toApiError(err).message)
    } finally {
      setBusy(false)
    }
  }

  /** After a "needs a price" error, bring the first empty (red) price box into view. */
  const pointAtEmptyPrice = () =>
    window.setTimeout(() => {
      const box = [...document.querySelectorAll<HTMLElement>('[data-needs-price]')].find(
        (el) => el.offsetParent !== null,
      )
      box?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }, 400)

  const saveOptions = async () => {
    const sameProblem = !perItem && draft.types.length > 0 ? checkSame() : null
    if (sameProblem) return setError(sameProblem)
    const toSave = draftToSave()
    const problem = validateOptions(toSave, groups)
    if (problem) {
      setError(problem)
      if (perItem && rowsNeedingPrice(toSave.rows) > 0) pointAtEmptyPrice()
      return
    }
    setError(null)
    setBusy(true)
    try {
      await persist(toSave, groups)
      clearLocalDraft(product.id, 'pricing')
      onNext()
    } catch (err) {
      setError(toApiError(err).message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * "Create new product for this value": make the draft twin, add it to the
   * family, save everything on this product, then carry on in the new
   * product's wizard at Photos. Validated with the would-be member first, so
   * the copy is only made when the family can actually be saved.
   */
  const createMember = async (groupKey: string, value: string, name: string) => {
    const withNew = (productId: string, memberName: string) =>
      groups.map((g) =>
        g.key === groupKey
          ? {
              ...g,
              members: [
                ...g.members,
                { productId, name: memberName, imageUrl: null, price: null, isDraft: true, value },
              ],
            }
          : g,
      )
    const problem = validateOptions(draft, withNew('new', name))
    if (problem) return setError(problem)
    setError(null)
    setBusy(true)
    try {
      const created = await storeCatalogApi.copyProduct(storeId, product.id, { name })
      onOtherProductChange(created)
      const nextGroups = withNew(created.id, created.name)
      setGroups(nextGroups)
      const saved = await persist(draft, nextGroups)
      // The family is symmetric: the new product's groups are this product's
      // groups, seen from its own row.
      const switched: StoreProduct = {
        ...created,
        groups: saved.groups.flatMap((group) => {
          const me = group.members.find((member) => member.productId === created.id)
          return me ? [{ ...group, value: me.value }] : []
        }),
      }
      onOtherProductChange(switched)
      onSwitchProduct(switched, 'photos')
    } catch (err) {
      setError(toApiError(err).message)
    } finally {
      setBusy(false)
    }
  }

  /**
   * Choices screen → prices screen. Only the typed options are checked here
   * (named, with values); prices are the next screen's job, and families are
   * checked with everything else on the final Continue.
   */
  const toPrices = () => {
    if (draft.types.length === 0) return setError('Add a colour, a size or another option first.')
    const unnamed = draft.types.find((t) => !t.name.trim())
    if (unnamed) return setError('Give every option a name, like “Size”.')
    const empty = draft.types.find((t) => t.values.length === 0)
    if (empty) return setError(`Add at least one value to “${empty.name.trim()}” — for example S, M, L.`)
    setError(null)
    setPart(showPhotosPart ? 'photos' : 'prices')
  }

  /** Photos screen → prices: every look on sale needs its own photo. */
  const fromPhotos = () => {
    if (photoChoice?.ask && looksAnswer === null) {
      return setError(`Tap Yes or No first — does each ${photoType?.name.trim().toLowerCase()} look different?`)
    }
    if (needsPhotos && photoType) {
      const missing = samePhotos ? null : valueWithoutPhoto(photoType, draft.rows, images)
      if (missing) {
        setMissingPhoto(missing.key)
        return setError(
          `Add a photo for ${missing.value} — or turn on “Same photos for all ${photoType.name.trim().toLowerCase()}s”.`,
        )
      }
    }
    setMissingPhoto(null)
    setError(null)
    setPart('prices')
  }

  const next = () => {
    if (mode === null) {
      return setError('Pick one first: “Only one kind” or “Many colours or sizes”.')
    }
    // Typed options are priced on their own screen.
    if (mode === 'options' && part === 'choices' && draft.types.length > 0) return toPrices()
    if (mode === 'options' && part === 'photos') return fromPhotos()
    if (mode === 'single') {
      if (product.hasVariants || product.groups.length > 0) return setConfirmSingle(true)
      return void saveSingle()
    }
    // Combinations taken off the list that were already saved go for good.
    const dropping = draft.rows.filter((row) => row.removed && row.id !== undefined)
    if (dropping.length > 0 && !pendingDrop) {
      return setPendingDrop({ ...draft, groups, order, dropped: dropping })
    }
    void saveOptions()
  }

  // Price and MRP side by side, then stock with big − / + buttons. No grey
  // example numbers in the fields: sellers read "1499" as a saved price.
  // The product code is rare, so it waits behind "More".
  const singleFields = (
    <div className="grid grid-cols-2 gap-x-3 gap-y-4">
      <Field label={supplyOnly ? 'Suggested price (₹)' : 'Selling price (₹)'}>
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
      <Field label="MRP (₹)" optional hint="Shown crossed out">
        <MoneyInput value={compareAt} onChange={setCompareAt} />
      </Field>
      {supplyOnly ? (
        <p className="col-span-2 -mt-1.5 text-hint text-muted">
          Sellers start from this. Your price for sellers comes in the last step.
        </p>
      ) : (
        <div className="col-span-2 -mt-1.5">
          <PlatformFeeNote storeId={storeId} price={price} />
        </div>
      )}
      <div className="col-span-2">
        <Field label="Stock — how many you have" hint="0 = sold out">
          <Stepper value={stock} onChange={(v) => setStock(cleanCount(v))} label="Stock" />
        </Field>
      </div>
      {showMore ? (
        <div className="col-span-2">
          <Field label="Product code" optional hint="Your own code for this product">
            <input
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              maxLength={64}
              className={inputClass}
            />
          </Field>
        </div>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => setShowMore(true)}
          className="col-span-2 justify-self-start px-2"
        >
          <PlusIcon className="h-4 w-4" />
          More (product code)
        </Button>
      )}
    </div>
  )

  const removedByGroups = product.groups.length
  const removedByVariants = product.variants.length

  return (
    <StepShell
      title={headerLabel ?? 'Price & stock'}
      lead={
        mode === 'options' && part === 'photos' && photoType
          ? needsPhotos
            ? `Customers tap a ${photoType.name.trim().toLowerCase()} and see its photos.`
            : undefined
          : mode === 'options' && part === 'prices' && perItem
          ? supplyOnly
            ? 'Suggested price and stock for each. Your price for sellers comes last.'
            : 'A price and stock for each one.'
          : undefined
      }
    >
      {/* Where the seller is inside step 3 — the same names as the header. */}
      {mode === 'options' && draft.types.length > 0 && (
        <ol className="flex gap-1.5" aria-label="Price step">
          {parts.map((p, i) => (
            <li
              key={p}
              aria-current={part === p ? 'step' : undefined}
              className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1 text-xs leading-tight font-semibold sm:justify-start sm:px-3 ${
                part === p ? 'bg-brand-soft text-brand' : 'bg-fg/5 text-muted'
              }`}
            >
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold max-[359px]:hidden ${
                  part === p ? 'bg-brand text-brand-contrast' : 'ws-well'
                }`}
              >
                {i + 1}
              </span>
              <span className="min-w-0 text-center break-words sm:text-left">
                {partLabel(p)}
              </span>
            </li>
          ))}
        </ol>
      )}

      {/* One or many — as two pictures: one shirt, or the same shirt in the
          category's own colours (or sizes). The picture carries the meaning;
          the words are a title and a few more. */}
      {part === 'choices' && mode !== null && !askAgain && (
        <div className="flex items-center gap-3 rounded-lg border border-line bg-surface px-4 py-2.5">
          <CheckIcon className="h-5 w-5 shrink-0 text-success" />
          <p className="min-w-0 flex-1 text-base font-semibold text-fg">
            {mode === 'single' ? 'Only one kind — one price, one stock' : 'Many colours or sizes'}
          </p>
          <Button type="button" variant="ghost" size="sm" onClick={() => setAskAgain(true)} className="px-2.5">
            Change
          </Button>
        </div>
      )}
      {part === 'choices' && (mode === null || askAgain) && (
        <Section title="Different colours or sizes?" icon={PaletteIcon}>
          <div role="radiogroup" aria-label="Does it come in different colours or sizes?" className="grid grid-cols-2 gap-2.5">
            <VersionCard
              many={false}
              values={example.values}
              active={mode === 'single'}
              title="Only one kind"
              body="One price, one stock"
              onClick={() => {
                setMode('single')
                setAskAgain(false)
                setError(null)
              }}
            />
            <VersionCard
              many
              values={example.values}
              active={mode === 'options'}
              title="Many colours or sizes"
              body={listWords(example.values)}
              onClick={() => {
                setMode('options')
                setAskAgain(false)
                setError(null)
              }}
            />
          </div>
          {mode !== 'single' && (
            <p className="text-hint text-muted">
              Colours or sizes go in <span className="font-semibold text-fg">this one product</span> — not a
              new product for each.
            </p>
          )}
        </Section>
      )}

      {/* Show, don't explain — while the seller decides. Once they pick, it
          would only push the next tap below the fold. */}
      {mode === null && (
        <ChoicesPreview name={product.name} photo={images[0] ?? null} choice={example} />
      )}

      {mode === null ? null : mode === 'single' ? (
        <Section title="Price & stock" icon={TagIcon}>
          {singleFields}
        </Section>
      ) : part === 'choices' ? (
        <>
        {showColours && (
          <ColourSection
            values={colourType?.values.map((v) => v.value) ?? []}
            photoCounts={photoCounts}
            suggested={colourPreset?.values ?? []}
            canUsePhotos={images.length >= 2}
            onPhotos={() => setPhotoColoursOpen(true)}
            onChange={(names) => setChoice('colour', names)}
            disabled={busy}
          />
        )}
        {showSizes && (
          <SizeSection
            values={sizeType?.values.map((v) => v.value) ?? []}
            suggested={sizePreset?.values ?? []}
            onChange={(names) => setChoice('size', names)}
            disabled={busy}
          />
        )}
        {photoColoursOpen && (
          <ColoursFromPhotos
            media={images.filter((m) => m.url)}
            initial={photoColours()}
            onDone={usePhotoColours}
            onClose={() => setPhotoColoursOpen(false)}
          />
        )}
        {!otherOpen && (
          <Button
            variant="ghost"
            size="md"
            onClick={() => setShowOtherOptions(true)}
            className="mx-4 self-start px-3 sm:mx-0"
          >
            <PlusIcon className="h-4 w-4" />
            Other choices, like weight
          </Button>
        )}
        {otherOpen && (
        <Section title={showColours || showSizes ? 'Other options' : 'Options'} icon={SlidersIcon}>
          {otherPresets.length > 0 && (
            <div>
              <p className="text-sm font-semibold text-fg">
                {showColours || showSizes ? 'Tap to add' : 'Tap what customers choose'}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {otherPresets.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => addPreset(preset)}
                    disabled={busy || cardCount >= 3}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-line bg-surface px-3 text-sm font-semibold text-fg transition hover:border-brand hover:text-brand disabled:opacity-50"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    {preset.name}
                    {preset.values.length > 0 && (
                      <span className="font-normal text-muted">
                        {' '}
                        · {preset.values.slice(0, 3).join(', ')}
                        {preset.values.length > 3 ? '…' : ''}
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <Hint>Comes filled in — remove what you don’t sell.</Hint>
            </div>
          )}

          {/* Colours and sizes live in their own sections above; the editor
              holds everything else, and hands it back merged. */}
          <OptionTypesEditor
            draft={{
              types: draft.types.filter((t) => !simpleKeys.has(t.key)),
              groups,
              order: order.filter((k) => !simpleKeys.has(k)),
            }}
            product={product}
            storeId={storeId}
            onChange={(next) =>
              changeOptions({
                types: [...draft.types.filter((t) => simpleKeys.has(t.key)), ...next.types],
                groups: next.groups,
                order: [...order.filter((k) => simpleKeys.has(k)), ...next.order],
              })
            }
            onCreateMember={(key, value, name) => void createMember(key, value, name)}
            disabled={busy}
          />

          {draft.types.length === 0 && groups.length > 0 && (
            <div className="border-t border-line pt-3.5">
              <p className="text-sm font-semibold text-fg">This product’s price</p>
              <Hint>Linked products keep their own.</Hint>
              <div className="mt-3">{singleFields}</div>
            </div>
          )}
        </Section>
        )}

        {draft.types.length > 0 && draft.rows.length > 0 && (
          <p className="mx-4 flex items-center gap-2 rounded-md bg-success/10 px-3 py-2 text-hint font-medium text-fg sm:mx-0">
            <CheckIcon className="h-4 w-4 shrink-0 text-success" />
            {offeredCount} item{offeredCount === 1 ? '' : 's'} to price · next:{' '}
            {showPhotosPart ? 'photos' : 'price & stock'}
          </p>
        )}
        </>
      ) : part === 'photos' && photoType ? (
        <Section title={partLabel('photos')} icon={CameraIcon}>
          {photoChoice?.ask && (
            <LooksQuestion
              name={photoType.name}
              answer={looksAnswer}
              onAnswer={(yes) => {
                setLooks({ key: photoType.key, yes })
                setError(null)
              }}
            />
          )}
          {needsPhotos && (
            <VariantPhotos
              storeId={storeId}
              product={product}
              type={photoType}
              rows={draft.rows}
              onRowsChange={(rows) => {
                setDraft({ ...draft, rows })
                setError(null)
              }}
              same={samePhotos}
              onSameChange={(same) => {
                setSamePhotos(same)
                setMissingPhoto(null)
                setError(null)
              }}
              onSaved={onSaved}
              highlightKey={missingPhoto}
              disabled={busy}
            />
          )}
        </Section>
      ) : (
        <Section title={perItem ? 'Price & stock of each' : 'Price & stock'} icon={TagIcon}>
          {/* Most sellers sell every colour and size at one price: one set of
              numbers first, the full list only when they say some differ. */}
          {!perItem && (
            <div className="grid grid-cols-2 gap-x-3 gap-y-4">
              <Field label={supplyOnly ? 'Suggested price (₹)' : 'Selling price (₹)'}>
                <MoneyInput value={same.price} onChange={(v) => setSame({ ...same, price: v })} disabled={busy} />
              </Field>
              <Field label="MRP (₹)" optional hint="Shown crossed out">
                <MoneyInput value={same.compareAt} onChange={(v) => setSame({ ...same, compareAt: v })} disabled={busy} />
              </Field>
              {supplyOnly ? (
                <p className="col-span-2 -mt-1.5 text-hint text-muted">
                  Sellers start from this. Your price for sellers comes in the last step.
                </p>
              ) : (
                <div className="col-span-2 -mt-1.5">
                  <PlatformFeeNote storeId={storeId} price={same.price} />
                </div>
              )}
              <div className="col-span-2">
                <Field label="Stock — how many of each" hint="0 = sold out">
                  <Stepper
                    value={same.stock}
                    onChange={(v) => setSame({ ...same, stock: cleanCount(v) })}
                    label="Stock of each"
                    disabled={busy}
                  />
                </Field>
              </div>
            </div>
          )}
          <div className={perItem ? '' : 'border-t border-line pt-3.5'}>
            <BigSwitch
              checked={perItem}
              disabled={busy}
              label="Different price or stock for some"
              onText="Different price or stock for some"
              offText="Different price or stock for some"
              onChange={togglePerItem}
            />
            <Hint>
              {perItem
                ? 'Set each one below. Turn off to use one price for all.'
                : `Same for all ${offeredCount} item${offeredCount === 1 ? '' : 's'}. Turn on if some cost more.`}
            </Hint>
          </div>
          {perItem && (
            <>
              <VariantMatrix
                types={draft.types}
                rows={draft.rows}
                media={images}
                onChange={(rows) => {
                  setDraft({ ...draft, rows })
                  setError(null)
                }}
                disabled={busy}
              />
              {/* Each choice has its own price — one note for all of them. */}
              {!supplyOnly && <PlatformFeeNote storeId={storeId} />}
            </>
          )}
        </Section>
      )}

      {error && <StepError>{error}</StepError>}

      <StepButtons
        onBack={
          mode === 'options' && part !== 'choices'
            ? () => {
                setError(null)
                setPart(part === 'prices' && showPhotosPart ? 'photos' : 'choices')
              }
            : onBack
        }
        onNext={next}
        busy={busy}
      />

      <ConfirmDialog
        open={pendingDrop !== null}
        title="Stop selling these options?"
        description={
          pendingDrop ? (
            <>
              {pendingDrop.dropped.length === 1
                ? 'One saved option'
                : `${pendingDrop.dropped.length} saved options`}{' '}
              will be removed. Customers with one in their cart will see it as
              no longer available; past orders keep their details.
              <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">
                {pendingDrop.dropped.map((row) => (
                  <li key={row.id}>
                    <span className="font-medium text-fg">
                      {draftLabel(pendingDrop.types, row)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null
        }
        confirmLabel="Remove"
        busy={busy}
        onConfirm={() => {
          if (!pendingDrop) return
          const nextDraft = { types: pendingDrop.types, rows: pendingDrop.rows }
          setDraft(nextDraft)
          setGroups(pendingDrop.groups)
          setOrder(pendingDrop.order)
          // Confirmed from Continue: the draft is already what to save.
          if (nextDraft.types === draft.types && nextDraft.rows === draft.rows) {
            setPendingDrop(null)
            void saveOptions()
            return
          }
          setPendingDrop(null)
        }}
        onCancel={() => setPendingDrop(null)}
      />

      <ConfirmDialog
        open={confirmSingle}
        title="Sell it as one kind only?"
        description={
          <>
            <span className="font-medium text-fg">{product.name}</span> will sell
            at a single price again.
            {removedByVariants > 0 && (
              <>
                {' '}
                Its {removedByVariants} choice{removedByVariants === 1 ? '' : 's'} will be
                removed.
              </>
            )}
            {removedByGroups > 0 && (
              <>
                {' '}
                It will stop being linked to {removedByGroups === 1 ? 'its other products' : `${removedByGroups} groups of products`}
                — those products stay in your shop.
              </>
            )}
          </>
        }
        confirmLabel="Yes, one kind"
        busy={busy}
        onConfirm={async () => {
          setConfirmSingle(false)
          await saveSingle()
        }}
        onCancel={() => setConfirmSingle(false)}
      />
    </StepShell>
  )
}

/** Step 3's unsaved work as kept on this device. */
type LocalPricing = {
  mode: Mode
  types: OptionTypeDraft[]
  rows: VariantDraft[]
  samePhotos: boolean
  price: string
  compareAt: string
  stock: string
  sku: string
  perItem?: boolean
  same?: SameFields
}

/** The numbers every item shares while "Different price or stock for some" is off. */
type SameFields = { price: string; compareAt: string; stock: string }

/** The first item on sale's numbers — what "same for all" starts from. */
function sameFrom(rows: VariantDraft[]): SameFields {
  const first = rows.find((row) => !row.removed && row.price.trim() !== '') ?? rows.find((row) => !row.removed)
  return { price: first?.price ?? '', compareAt: first?.compareAt ?? '', stock: first?.stock ?? '' }
}

/** Items on sale already priced differently — then the full list opens by itself. */
function rowsDiffer(rows: VariantDraft[]): boolean {
  const offered = rows.filter((row) => !row.removed)
  const first = offered[0]
  return (
    first !== undefined &&
    offered.some(
      (row) => row.price !== first.price || row.stock !== first.stock || row.compareAt !== first.compareAt,
    )
  )
}

/** Only the shared numbers the seller has typed — an empty box never wipes a row. */
function filledOnly(same: SameFields): Partial<VariantDraft> {
  const patch: Partial<VariantDraft> = {}
  if (same.price.trim()) patch.price = same.price
  if (same.compareAt.trim()) patch.compareAt = same.compareAt
  if (same.stock.trim()) patch.stock = same.stock
  return patch
}

/** "colour" → "Colour", for screen names built from an option name. */
function capitalise(word: string): string {
  const w = word.trim()
  return w ? w[0]!.toUpperCase() + w.slice(1) : w
}
