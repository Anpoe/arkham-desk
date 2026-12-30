import Floating from '../components/Floating'
import CharacterAI, { emptyFields } from '../components/characters/CharacterAI'
import { useAuth } from '../context/AuthContext'
import { InventoryContext } from '../components/characters/InventoryHistory'
import StarterGearDialog from '../components/characters/StarterGearDialog'
import {
  gearPatch,
  planFor,
  type Source as GearSource,
} from '../components/characters/starterGearPlan'
import { retainTerms } from '../components/characters/termIndex'
import useIsMobile from '../hooks/useIsMobile'
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  LuArrowLeft,
  LuEllipsis,
  LuTriangleAlert,
  LuDownload,
  LuListTree,
  LuEye,
  LuPencil,
  LuX,
} from 'react-icons/lu'
import { characters as charactersApi, content as contentApi } from '../api'
import type { Schema } from '../api'
import Spinner from '../components/Spinner'
import { SpellPathChange } from '../components/characters/spellOptions'
import CharacterSheet from '../components/characters/CharacterSheet'
import ChoiceDialog from '../components/characters/ChoiceDialog'
import PromptDialog from '../components/characters/PromptDialog'
import type { BrowseEntries, PromptOutcome } from '../components/characters/PromptDialog'
import {
  findPrompt,
  pendingPrompts,
  planPrompt,
  listPick,
  planGrants,
  PromptLauncher,
  sheetContext,
  startPrompt,
  visibleSteps,
  withPending,
  withoutPending,
  withoutPendingFrom,
} from '../components/characters/sheetPrompts'
import type { Answers, PromptRequest } from '../components/characters/sheetPrompts'
import AllValuesDialog from '../components/characters/AllValuesDialog'
import { planPick, applyChoice, type PickChoice } from '../components/characters/onPick'
import { OVERRIDES_KEY } from '../components/characters/expressions'
import { actionPrompts, planAction } from '../components/characters/sheetActions'
import type { ActionStep } from '../components/characters/sheetActions'
import RawCharacterData from '../components/characters/RawCharacterData'
import CharacterPortrait from '../components/characters/CharacterPortrait'
import PortraitDialog from '../components/characters/PortraitDialog'
import { CharacterMediaContext } from '../components/characters/characterMedia'
import type { CharacterMedia, PortraitPatch } from '../components/characters/characterMedia'
import ProfessionChoices from '../components/characters/ProfessionChoices'
import { GrantContext } from '../components/characters/grantContext'
import UpgradeGuide from '../components/characters/UpgradeGuide'
import Advancement, { levelFor } from '../components/characters/Advancement'
import CharacterPlacement from '../components/characters/CharacterPlacement'
import GmEditAccess from '../components/characters/GmEditAccess'
import GiveToPlayer from '../components/characters/GiveToPlayer'
import { iconBtn, ghostBtn, card } from '../components/characters/characterStyles'
import type { SheetDocument } from '../components/characters/LayoutRenderer'
import CharacterAdventureLog from '../components/characters/CharacterAdventureLog'
import { arrangeCharacterProfile } from '../components/characters/characterProfile'
import { professionSheetSections } from '../components/characters/professionSheet'
import '../components/characters/characterProfession.css'
import { ADVENTURE_LOG_KEY, adventureSheetSections } from '../components/characters/adventureLog'

type Character = Schema<'CharacterDetail'>
type Values = Record<string, unknown>
// A choice a pick asked for - "choose 2 skills" - as onPick plans it.
type Choice = PickChoice
// A picked entry's own properties, or a freeform entry's values.
type Entry = Record<string, unknown> | null | undefined
// A prompt confirmed in the chain the one on screen belongs to, kept so Back
// can take it back: the request, how it was answered, and the sheet and the
// queue as they stood before it.
interface ConfirmedPrompt {
  request: PromptRequest
  answers: Answers
  skipped: string[]
  before: Values
  rest: PromptRequest[]
}

// Edits are saved on a short debounce rather than on a Save button: a sheet is
// filled in field by field over a session, and losing a column of scores to a
// forgotten click is the kind of thing that stops people trusting the feature.
const SAVE_DELAY_MS = 600
// A typed field's `on_change` waits for a pause in the typing, so "12" runs
// it once, not once for "1" and again for "12".
const ON_CHANGE_DELAY_MS = 400
const TYPED_FIELDS = new Set(['text', 'number', 'textarea'])

/**
 * One character's sheet, rendered from its schema.
 *
 * The schema is fetched separately from the character because it is the same
 * for every character built on it, and because a character whose schema is no
 * longer installed must still open — it renders read-only from stored data
 * rather than 404ing.
 */
export default function CharacterDetailView() {
  const canAI = useAuth()?.user?.role === 'admin'
  const { characterId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { t } = useTranslation()

  const [loading, setLoading] = useState(true)
  const [character, setCharacter] = useState<Character | null>(null)
  const [document, setDocument] = useState<SheetDocument | null>(null)
  const [gearSource, setGearSource] = useState<GearSource>()
  const [data, setData] = useState<Values>({})
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const mobile = useIsMobile(641)
  const moreButton = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!mobile || !expanded) return
    const dismiss = (event: Event) => {
      const target = event.target as Node
      if (target instanceof Element && target.closest('.character-placement-popover')) return
      if (!menu.current?.contains(target) && !moreButton.current?.contains(target)) {
        setExpanded(false)
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setExpanded(false)
        moreButton.current?.focus()
      }
    }
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('focusin', dismiss)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('focusin', dismiss)
      window.removeEventListener('keydown', escape)
    }
  }, [mobile, expanded])
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const adventureSections = useMemo(() => adventureSheetSections(document), [document])
  const autoLevel = data._advancement === 'xp'
  const professionSections = useMemo(
    () =>
      professionSheetSections(
        adventureSections.sheet,
        {
          identity: t('profession.identity'),
          features: t('profession.features'),
          classFeatures: t('characters.classFeatures'),
          subclassFeatures: t('characters.subclassFeatures'),
          options: t('profession.options'),
          feats: t('profession.feats'),
          notes: t('profession.notes'),
          sourceBook: t('profession.sourceBook'),
          optionName: t('characters.name'),
          optionDescription: t('profession.optionDescription'),
        },
        autoLevel
      ),
    [adventureSections.sheet, t, autoLevel]
  )

  const profileSheet = useMemo(
    () =>
      arrangeCharacterProfile(professionSections.sheet, {
        spellTitle: t('spellList.title'),
        temporaryMax: t('characterProfile.temporaryMax'),
        temporaryMaxHint: t('characterProfile.temporaryMaxHint'),
        knownLanguages: t('characterProfile.knownLanguages'),
        languageChoices: t('characterProfile.languageChoices'),
        linkedArmor: t('characterProfile.linkedArmor'),
        languages: t('characterProfile.languages'),
      }),
    [professionSections.sheet, t]
  )

  // Choices a pick asked for - "choose 2 skills" - shown one at a time.
  const [choices, setChoices] = useState<Choice[]>([])
  // The sheet's prompts waiting to be shown, after any choice: a level's hit
  // points and feat, a background's ability increases.
  const [prompts, setPrompts] = useState<PromptRequest[]>([])
  // The prompts confirmed since the queue was last empty, latest last.
  const [chain, setChain] = useState<ConfirmedPrompt[]>([])
  // The characters of the prompts still being confirmed - their picks and
  // grants waiting on the catalog. The next prompt waits for them, so it
  // reads, and Back takes back, the sheet as the one before left it.
  const [settlingFor, setSettlingFor] = useState<string[]>([])
  // The prompt the player last confirmed, put off or went back from: a second
  // click before the next one shows does nothing.
  const handledRef = useRef<PromptRequest | null>(null)
  // Entries the player just picked, overlaid on the resolved ones until the
  // next save brings them back from the server. Without it a derived value -
  // "a wizard casts spells" - would lag the pick by a round trip.
  const [pickedEntries, setPickedEntries] = useState<Record<string, Entry>>({})
  // The same, as of the latest pick: a grant read straight after a pick - by
  // the pick's own rules, or by the prompt that made it - must see the entry
  // picked, which the state holds only from the next render.
  const pickedEntriesRef = useRef<Record<string, Entry>>({})
  // Every value, whatever the sheet's layout chooses to show.
  const [showingAll, setShowingAll] = useState(false)
  // The art, large: where it is seen properly, and where the owner frames it.
  const [showingPortrait, setShowingPortrait] = useState(false)

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A typed field's `on_change` waiting for the typing to stop, one per field,
  // and the function that runs it - the latest, so it reads the sheet as it is
  // when it fires.
  const followUpTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const followUpRef = useRef<(name: string) => void>(() => {})
  // Saves run one after another. Two in flight at once can land in either
  // order, and the earlier reply would put back what the later edit changed -
  // a moved row moving back, a letter typed vanishing.
  const queueRef = useRef<Promise<unknown>>(Promise.resolve())
  const pendingRef = useRef<Values>({})
  // Fields to hand back to their automatic value on the next save.
  const unsetRef = useRef(new Set<string>())
  // The latest data, for the pick planner: it runs after an await, when the
  // `data` a callback closed over may already be stale.
  const dataRef = useRef<Values>({})
  useEffect(() => {
    dataRef.current = data
  }, [data])
  // The character on screen. Work that waited - on the catalog, on a pick's
  // follow-up - checks it before writing, and drops what it worked out for a
  // character the player has since left: the route keeps this view mounted,
  // so `dataRef` and the save queue would otherwise take it into the next one.
  const liveIdRef = useRef(characterId)
  useLayoutEffect(() => {
    liveIdRef.current = characterId
  }, [characterId])
  // The character the sheet and queues were last loaded for.
  const loadedIdRef = useRef(characterId)

  useEffect(() => {
    let cancelled = false
    let releaseTerms: (() => void) | undefined
    // Catches its own failure into `error`.
    void (async () => {
      setLoading(true)
      // Nothing of the character before carries over: not its sheet, which
      // another character's start prompt would be read from, nor its queue.
      // Only on a move to another character - the language changing reloads
      // this one, and its prompts and choices exist nowhere else.
      if (loadedIdRef.current !== characterId) {
        loadedIdRef.current = characterId
        setDocument(null)
        setGearSource(undefined)
        setChoices([])
        setPrompts([])
        setChain([])
      }
      try {
        const loaded = await charactersApi.get(characterId)
        if (cancelled) return
        setCharacter(loaded)
        setData(loaded.data || {})

        if (!loaded.schema_missing) {
          const schemaRequest = charactersApi.getSchema(loaded.schema_ref)
          if (loaded.schema_ref.startsWith('dnd-5e-')) releaseTerms = retainTerms(loaded.schema_ref)
          const schema = await schemaRequest
          if (!cancelled) setDocument(schema.document as SheetDocument)
        }
        setError('')
      } catch (e) {
        if (!cancelled) setError((e as Error).message || t('characters.loadFailed'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      releaseTerms?.()
    }
  }, [characterId, t])

  // Flush any pending edit on unmount, so navigating away mid-debounce does not
  // drop the last thing typed.
  useEffect(
    () => () => {
      // A typed field's `on_change` still waiting runs now, so its writes go
      // out with the edit that set it off.
      const waiting = [...followUpTimersRef.current]
      followUpTimersRef.current.clear()
      for (const [name, timer] of waiting) {
        clearTimeout(timer)
        followUpRef.current(name)
      }
      if (timerRef.current) clearTimeout(timerRef.current)
      const data = pendingRef.current
      const unset = [...unsetRef.current]
      pendingRef.current = {}
      unsetRef.current = new Set()
      if (Object.keys(data).length || unset.length) {
        queueRef.current = queueRef.current
          .then(() => charactersApi.update(characterId, { data, unset }))
          .catch(() => {})
      }
    },
    [characterId]
  )

  // Queue a request behind any save still in flight.
  const enqueue = useCallback(<T,>(request: () => Promise<T>): Promise<T> => {
    const next = queueRef.current.then(request)
    queueRef.current = next.catch(() => {})
    return next
  }, [])

  const save = useCallback(async () => {
    // Taken when this save's turn comes, not when it was queued, so one save
    // carries every edit made while the one before it was in flight.
    const payload = pendingRef.current
    const unset = [...unsetRef.current]
    pendingRef.current = {}
    unsetRef.current = new Set()
    if (!Object.keys(payload).length && !unset.length) return
    setSaving(true)
    try {
      const updated = await charactersApi.update(characterId, {
        data: payload,
        ...(unset.length ? { unset } : {}),
      })
      // The server is the authority on both coercion and computed values, so
      // take its version of the data back rather than keeping the local guess -
      // except for edits made since this save went out, which it has not seen
      // yet and the next save will send.
      const next: Values = { ...(updated.data || {}), ...pendingRef.current }
      for (const name of unsetRef.current) delete next[name]
      dataRef.current = next
      setCharacter(updated)
      setData(next)
      setSavedAt(Date.now())
      setError('')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSaving(false)
    }
  }, [characterId])

  const flush = useCallback(() => enqueue(save), [enqueue, save])

  const schedule = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    // save() catches its own failure into `error`, so the flush never rejects.
    timerRef.current = setTimeout(() => void flush(), SAVE_DELAY_MS)
  }, [flush])

  const applyPatch = useCallback(
    (patch: Values) => {
      dataRef.current = { ...dataRef.current, ...patch }
      setData((prev) => ({ ...prev, ...patch }))
      pendingRef.current = { ...pendingRef.current, ...patch }
      // Setting a field again cancels a reset still waiting to be saved.
      for (const name of Object.keys(patch)) unsetRef.current.delete(name)
      schedule()
    },
    [schedule]
  )

  // Resolve entry ids against the catalog, for a grant that should become a
  // reference only when the content is really installed.
  const lookup = useCallback(
    async (ids: string[]) =>
      (await contentApi.resolve(character?.schema_ref || '', ids))?.entries || {},
    [character?.schema_ref]
  )

  // The field's `on_change`: writes and prompts that follow a change, read
  // against the sheet with the new value - a box ticked that asks what for.
  // Its writes are saved as they are, without an `on_change` of their own, so
  // one change cannot set off another.
  const runFollowUp = useCallback(
    (name: string) => {
      const followUp = document?.fields?.[name]?.on_change
      if (!Array.isArray(followUp) || !followUp.length) return
      const entries = { ...(character?.entries || {}), ...pickedEntries }
      const action = { name, label: name, steps: followUp as ActionStep[] }
      const context = sheetContext(document, dataRef.current, entries)
      const patch = planAction(action, { document, data: dataRef.current, context, entries })
      if (Object.keys(patch).length) applyPatch(patch)
      const opened = actionPrompts(action)
      if (opened.length) setPrompts((prev) => [...prev, ...opened.map((prompt) => ({ prompt }))])
    },
    [applyPatch, document, character?.entries, pickedEntries]
  )
  useEffect(() => {
    followUpRef.current = runFollowUp
  }, [runFollowUp])

  const onChange = useCallback(
    async (name: string, value: unknown, meta?: unknown) => {
      const definition = document?.fields?.[name]
      const followUp = definition?.on_change
      // `on_change` follows a change the player makes by hand. A write the
      // sheet makes - an action's, a prompt's pick - comes marked `written`
      // and is saved as it is.
      const written = Boolean(
        meta && typeof meta === 'object' && (meta as { written?: unknown }).written
      )
      if (written) {
        applyPatch({ [name]: value })
      } else if (
        Array.isArray(followUp) &&
        followUp.length &&
        TYPED_FIELDS.has(definition?.type ?? 'text')
      ) {
        // Typed: once the typing stops. Its timer is set before the save's,
        // so it runs first and its writes join that save.
        const timers = followUpTimersRef.current
        const waiting = timers.get(name)
        if (waiting) clearTimeout(waiting)
        timers.set(
          name,
          setTimeout(() => {
            timers.delete(name)
            followUpRef.current(name)
          }, ON_CHANGE_DELAY_MS)
        )
        applyPatch({ [name]: value })
      } else {
        applyPatch({ [name]: value })
        runFollowUp(name)
      }

      if (definition?.type !== 'content_ref') return

      // The picked entry's own properties: from the browser that picked it,
      // from the value itself for a freeform entry, or fetched as a last resort.
      const picked = value as { _inline?: boolean; _ref?: string } | null | undefined
      const pickedFor = characterId
      let entry: Entry =
        meta && typeof meta === 'object' && 'entry' in meta
          ? ((meta as { entry: Entry }).entry ?? null)
          : undefined
      if (entry === undefined) {
        if (!picked) entry = null
        else if (picked._inline) entry = picked as Record<string, unknown>
        else if (picked._ref) {
          const resolved: Record<string, { missing?: boolean; data?: Values; name?: string }> =
            await lookup([picked._ref]).catch(() => ({}))
          if (liveIdRef.current !== pickedFor) return
          const found = resolved[picked._ref]
          entry = found && !found.missing ? { ...(found.data || {}), name: found.name } : null
        }
      }
      const ref = picked?._ref
      if (entry && ref) {
        pickedEntriesRef.current = { ...pickedEntriesRef.current, [ref]: entry }
        setPickedEntries((prev) => ({ ...prev, [ref]: entry }))
      }

      const rules = definition.on_pick
      if (!Array.isArray(rules) || !rules.length) return
      try {
        const plan = await planPick({
          document: document ?? {},
          data: dataRef.current,
          field: name,
          entry: entry ?? null,
          lookup,
          // Read only when a granted entry's per-entry `default_from` needs it.
          sheet: () =>
            sheetContext(document, dataRef.current, {
              ...(character?.entries || {}),
              ...pickedEntriesRef.current,
            }),
        })
        if (liveIdRef.current !== pickedFor) return
        if (
          ['dnd-5e-2014', 'dnd-5e-2024'].includes(document?.id ?? '') &&
          (name === 'klass' || name === 'background') &&
          ref &&
          (dataRef.current[name] as { _ref?: string })?._ref === ref &&
          planFor(dataRef.current, name)
        ) {
          setGearSource(name)
        }
        // A new pick replaces the old one's prompts, answered or put off.
        const dropped = withoutPendingFrom(dataRef.current, name)
        if (Object.keys(plan.patch).length || Object.keys(dropped).length) {
          applyPatch({ ...(plan.patch as Values), ...dropped })
        }
        if (plan.choices.length) setChoices((prev) => [...prev, ...plan.choices])
        if (plan.prompts.length) {
          const opened = plan.prompts.map((prompt) => ({
            prompt,
            source: name,
            ref: ref || undefined,
            row: entry ?? null,
          }))
          setPrompts((prev) => [...prev.filter((item) => item.source !== name), ...opened])
        }
      } catch (e) {
        // A pick that could not be followed up is still a pick: the value is
        // saved, and the player can add what it would have granted by hand.
        setError((e as Error).message)
      }
    },
    [applyPatch, characterId, document, lookup, runFollowUp, character?.entries]
  )
  // The sheet's change handler. onChange never rejects - a follow-up that
  // fails lands in `error` - so the sheet need not wait on it.
  const onSheetChange = useCallback(
    (name: string, value: unknown, meta?: unknown) => void onChange(name, value, meta),
    [onChange]
  )

  // Hand a field back to its `default_from` value.
  const onReset = useCallback(
    (name: string) => {
      const next = { ...dataRef.current }
      delete next[name]
      dataRef.current = next
      setData(next)
      const pending = { ...pendingRef.current }
      delete pending[name]
      pendingRef.current = pending
      unsetRef.current.add(name)
      schedule()
    },
    [schedule]
  )

  // Put the sheet back as it was: what changed since set back, what was added
  // since handed back to nothing. Saved like any edit.
  const restoreData = useCallback(
    (before: Values) => {
      const now = dataRef.current
      const patch: Values = {}
      const gone: string[] = []
      for (const name of new Set([...Object.keys(now), ...Object.keys(before)])) {
        if (!(name in before)) gone.push(name)
        else if (JSON.stringify(before[name]) !== JSON.stringify(now[name])) {
          patch[name] = before[name]
        }
      }
      if (Object.keys(patch).length) applyPatch(patch)
      if (!gone.length) return
      const next = { ...dataRef.current }
      const pending = { ...pendingRef.current }
      for (const name of gone) {
        delete next[name]
        delete pending[name]
        unsetRef.current.add(name)
      }
      dataRef.current = next
      pendingRef.current = pending
      setData(next)
      schedule()
    },
    [applyPatch, schedule]
  )

  // Overrule a computed value, or with `undefined` return it to its formula.
  // Saved whole, the way the server expects it: leaving a name out is the reset.
  const onOverride = useCallback(
    (name: string, value: unknown) => {
      const overrides: Values = { ...((dataRef.current?.[OVERRIDES_KEY] as Values) || {}) }
      if (value === undefined || value === null || value === '') delete overrides[name]
      else overrides[name] = value
      applyPatch({ [OVERRIDES_KEY]: overrides })
    },
    [applyPatch]
  )

  // An image field's picture changed on the server. Taken into the local data
  // only: the value names a file the upload already stored, so there is
  // nothing to save, and saving it would be refused anyway.
  const onImageChanged = useCallback((field: string, value: string | null) => {
    const next = { ...dataRef.current }
    if (value) next[field] = value
    else delete next[field]
    dataRef.current = next
    setData(next)
  }, [])

  const onPortraitChanged = useCallback(
    (patch: PortraitPatch) => setCharacter((prev) => (prev ? { ...prev, ...patch } : prev)),
    []
  )

  // `owned` is false only for a sheet shared through a campaign; such a sheet
  // is still `editable` by the campaign's GM when its player lets them in.
  const owned = character?.owned !== false
  const readOnly = !(character?.editable ?? owned)
  // The prompts: opened by a pick, an action or a <g-action prompt> button,
  // shown one at a time once no choice is waiting.
  const openPrompt = useCallback(
    (request: PromptRequest) => setPrompts((prev) => [...prev, request]),
    []
  )
  const settling = settlingFor.filter((id) => id === characterId).length
  const currentPrompt = choices.length || settling ? undefined : prompts[0]
  const currentDefinition = currentPrompt ? findPrompt(document, currentPrompt.prompt) : undefined
  const entriesForSheet = useMemo(
    () => ({ ...(character?.entries || {}), ...pickedEntries }),
    [character?.entries, pickedEntries]
  )
  // Worked out when a prompt opens: its answers read the sheet as it stood.
  const promptSheet = useMemo(
    () => (currentPrompt ? sheetContext(document, dataRef.current, entriesForSheet) : {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentPrompt, document]
  )
  // A sheet's start prompt - a new character's first level - opens by itself,
  // once each time the character is opened, and only for its own player: a
  // GM let into the sheet through a campaign does not get it.
  const startedRef = useRef('')
  useEffect(() => {
    if (loading || readOnly || !owned || !document || !character) return
    if (startedRef.current === character.id) return
    startedRef.current = character.id
    const name = startPrompt(
      document,
      sheetContext(document, dataRef.current, character.entries || {})
    )
    if (name) openPrompt({ prompt: name })
  }, [loading, readOnly, owned, document, character, openPrompt])

  // A prompt the sheet no longer has, or with no question for this character,
  // is passed over rather than shown empty.
  useEffect(() => {
    if (!currentPrompt) return
    if (
      !currentDefinition ||
      !visibleSteps(currentDefinition, promptSheet, {}, currentPrompt.row).length
    ) {
      setPrompts((prev) => prev.slice(1))
    }
  }, [currentPrompt, currentDefinition, promptSheet])

  // A chain ends once nothing is left to ask: a prompt opened after that is
  // the start of another, and Back from it has nothing to take back.
  useEffect(() => {
    if (!settling && !prompts.length && !choices.length && chain.length) setChain([])
  }, [settling, prompts.length, choices.length, chain.length])

  const browseEntries = useCallback<BrowseEntries>(
    (contentType, filters, page, pageSize) =>
      contentApi.browse(character?.schema_ref || '', contentType, {
        filters,
        page,
        page_size: pageSize,
      }),
    [character?.schema_ref]
  )

  // Taken once per prompt shown: answered, put off or gone back from.
  const takePrompt = (): PromptRequest | undefined => {
    const request = prompts[0]
    if (!request || handledRef.current === request) return undefined
    handledRef.current = request
    return request
  }

  const confirmPrompt = (answers: Answers, outcome?: PromptOutcome) => {
    if (!takePrompt()) return
    const confirmedFor = characterId
    setSettlingFor((prev) => [...prev, confirmedFor])
    void confirmPromptNow(answers, outcome).finally(() =>
      setSettlingFor((prev) => {
        const index = prev.indexOf(confirmedFor)
        return index < 0 ? prev : prev.filter((_, i) => i !== index)
      })
    )
  }

  const confirmPromptNow = async (answers: Answers, outcome?: PromptOutcome) => {
    const request = prompts[0]
    const definition = findPrompt(document, request?.prompt)
    setPrompts((prev) => prev.slice(1))
    if (!request || !definition) return
    // Kept so Back from the prompt after it can take it back.
    const asked: PromptRequest = {
      prompt: request.prompt,
      source: request.source,
      ref: request.ref,
      row: request.row,
    }
    // Built here, not in the updater, which React runs later - once this
    // prompt's writes are already in `dataRef`.
    const confirmed: ConfirmedPrompt = {
      request: asked,
      answers,
      skipped: outcome?.skipped || [],
      before: dataRef.current,
      rest: prompts.slice(1),
    }
    setChain((prev) => [...prev, confirmed])
    const plan = planPrompt(definition, {
      document,
      data: dataRef.current,
      context: promptSheet,
      answers,
      row: request.row,
      source: request.source,
    })
    // The plain writes land at once, before anything waits on the catalog, so
    // a change the player makes meanwhile is not overwritten by them. A page
    // skipped leaves its `later` prompt among the choices to make, opened
    // from the same pick, so what it adds is recorded where this prompt's is.
    const patch: Values = { ...plan.patch, ...withoutPending(dataRef.current, request) }
    for (const later of outcome?.later || []) {
      if (!findPrompt(document, later)) continue
      Object.assign(
        patch,
        withPending(
          { ...dataRef.current, ...patch },
          { prompt: later, source: request.source, ref: request.ref }
        )
      )
    }
    applyPatch(patch)
    // Each content_ref pick goes the way a pick by hand goes, so its own
    // on_pick runs - a feat's prompt joining the queue after this one. A
    // content_list's row added or taken out is made against the list as the
    // picks before it left it, grants they made into it included.
    const confirmedFor = characterId
    for (const pick of plan.picks) {
      if ('value' in pick) {
        await onChange(pick.field, pick.value, { entry: pick.entry, written: true })
        if (liveIdRef.current !== confirmedFor) return
      } else {
        const change = listPick(dataRef.current, pick)
        if (Object.keys(change).length) applyPatch(change)
      }
    }
    // The grants last, into the lists as the picks left them: a pick then
    // neither writes over a grant into its list nor takes back a grant
    // recorded under the field it picks. Grants ask the catalog which ids it
    // has, as a pick's grants do, and read the sheet once it answers.
    if (plan.grants.length) {
      const granted = await planGrants(plan.grants, {
        document,
        data: () => dataRef.current,
        lookup,
        sheet: () =>
          sheetContext(document, dataRef.current, {
            ...(character?.entries || {}),
            ...pickedEntriesRef.current,
          }),
      })
      if (liveIdRef.current !== confirmedFor) return
      if (Object.keys(granted).length) applyPatch(granted)
    }
    if (plan.prompts.length) {
      setPrompts((prev) => [...prev, ...plan.prompts.map((prompt) => ({ prompt }))])
    }
  }

  // Put off: kept under «Choices to make» only when a pick opened it. A prompt
  // a button opened is opened again by pressing the button, so it is let go.
  const skipPrompt = () => {
    const request = takePrompt()
    if (!request) return
    setPrompts((prev) => prev.slice(1))
    // Put off, it breaks the chain: Back from the next prompt does not reach
    // past it.
    setChain([])
    // A prompt with `on_skip` is not kept for later: putting it aside makes
    // those writes instead - the box that opened it, unticked.
    const onSkip = findPrompt(document, request?.prompt)?.on_skip
    if (request && !readOnly && Array.isArray(onSkip) && onSkip.length) {
      const action = { name: request.prompt, label: request.prompt, steps: onSkip }
      const context = sheetContext(document, dataRef.current, entriesForSheet)
      const patch = planAction(action, {
        document,
        data: dataRef.current,
        context,
        entries: entriesForSheet,
      })
      if (Object.keys(patch).length) applyPatch(patch)
      return
    }
    if (request?.source && !readOnly) {
      const patch = withPending(dataRef.current, request)
      if (Object.keys(patch).length) applyPatch(patch)
    }
  }

  // Back from a paged prompt's first page: the prompt confirmed before it is
  // taken back - the sheet and the queue as they were - and opened again on
  // its last page, with its answers. It has finished being confirmed: the
  // prompt after it shows only then.
  const backPrompt = () => {
    const entry = chain[chain.length - 1]
    if (!entry || !takePrompt()) return
    restoreData(entry.before)
    setChoices([])
    setChain((prev) => prev.slice(0, -1))
    setPrompts([
      { ...entry.request, answers: entry.answers, skipped: entry.skipped, atEnd: true },
      ...entry.rest,
    ])
  }

  // A prompt put off, opened again: with the entry its pick read, fetched anew.
  const reopenPrompt = async (request: PromptRequest) => {
    let row: Values | null = null
    if (request.ref) {
      const resolved: Record<string, { missing?: boolean; data?: Values; name?: string }> =
        await lookup([request.ref]).catch(() => ({}))
      const found = resolved[request.ref]
      if (found && !found.missing) row = { ...(found.data || {}), name: found.name }
    }
    openPrompt({ ...request, row })
  }

  const media = useMemo<CharacterMedia | null>(
    () =>
      character
        ? {
            character,
            readOnly,
            onPortraitChanged,
            onImageChanged,
            onError: setError,
            openPortrait: () => setShowingPortrait(true),
          }
        : null,
    [character, readOnly, onPortraitChanged, onImageChanged]
  )

  // Placement and edit access change only these; the sheet's values stay as
  // they are on screen, where an edit may still be waiting to save.
  const onPlacementChanged = (updated: Character) =>
    setCharacter((prev) =>
      prev
        ? {
            ...prev,
            campaign_id: updated.campaign_id,
            campaign_name: updated.campaign_name,
            campaign_ids: updated.campaign_ids,
            campaign_names: updated.campaign_names,
            campaign_has_gm: updated.campaign_has_gm,
            status: updated.status,
            gm_can_edit: updated.gm_can_edit,
          }
        : prev
    )

  // Handing the character on changes whose it is, not what it holds.
  const onTransferred = (updated: Character) =>
    setCharacter((prev) =>
      prev
        ? {
            ...prev,
            campaign_ids: updated.campaign_ids,
            campaign_names: updated.campaign_names,
            user_id: updated.user_id,
            owner_name: updated.owner_name,
            owned: updated.owned,
            editable: updated.editable,
            gm_can_edit: updated.gm_can_edit,
            transfer_candidates: updated.transfer_candidates,
          }
        : prev
    )

  const confirmChoice = (picked: string[]) => {
    const [choice, ...rest] = choices
    applyPatch(applyChoice({ data: dataRef.current, choice, picked }))
    setChoices(rest)
  }

  const exportCharacter = async () => {
    try {
      const payload = await charactersApi.export(characterId)
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      // `window.document`, not `document`: this component has a `document`
      // state holding the schema, which shadows the global one.
      const link = window.document.createElement('a')
      link.href = url
      link.download = `${(character?.name || 'character').replace(/[^\w-]+/g, '-')}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const rename = async (name: string) => {
    try {
      const updated = await enqueue(() => charactersApi.update(characterId, { name }))
      setCharacter(updated)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (loading) return <Spinner />

  if (!character) {
    return (
      <div style={{ padding: 24 }}>
        <p role="alert">{error || t('characters.notFound')}</p>
      </div>
    )
  }

  const sheetName = document?.name || character.schema_name || character.schema_ref
  const actionBtn = { ...ghostBtn, padding: 8 }
  const canClaimGear = ['dnd-5e-2014', 'dnd-5e-2024'].includes(document?.id ?? '') && !readOnly
  const gearPlan = canClaimGear && gearSource ? planFor(data, gearSource) : undefined
  const adventureRecord = (
    <CharacterAdventureLog
      key={character.id}
      value={data[ADVENTURE_LOG_KEY]}
      readOnly={readOnly}
      campaignId={character.campaign_id ?? undefined}
      campaignNames={character.campaign_names}
      onChange={(value) => {
        applyPatch({ [ADVENTURE_LOG_KEY]: value })
        // Journal changes are explicit saves, so skip the typing debounce.
        if (timerRef.current) clearTimeout(timerRef.current)
        void flush()
      }}
      wealth={
        adventureSections.wealth ? (
          <section aria-label={t('adventureLog.wealth')}>
            {canClaimGear &&
              (['klass', 'background'] as const).map((source) => {
                const plan = planFor(data, source)
                return plan ? (
                  <button
                    key={source}
                    type="button"
                    style={{ ...ghostBtn, margin: '0 8px 8px 0' }}
                    onClick={() => setGearSource(source)}
                  >
                    {plan.name} 领取初始装备
                  </button>
                ) : null
              })}
            <InventoryContext.Provider
              value={
                ['dnd-5e-2014', 'dnd-5e-2024'].includes(document?.id ?? '')
                  ? {
                      data,
                      save: (patch) => {
                        if (readOnly) return
                        applyPatch(patch)
                        if (timerRef.current) clearTimeout(timerRef.current)
                        void flush()
                      },
                    }
                  : null
              }
            >
              <CharacterSheet
                document={adventureSections.wealth}
                data={data}
                readOnly={readOnly}
                showUnplacedComputed={false}
                onChange={onSheetChange}
                onReset={onReset}
                onOverride={onOverride}
                entries={{ ...(character.entries || {}), ...pickedEntries }}
                schemaId={character.schema_ref}
              />
            </InventoryContext.Provider>
          </section>
        ) : undefined
      }
    />
  )

  const management = (
    <div
      className="character-management"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
        fontSize: 13,
        color: 'var(--text-muted)',
        marginTop: 2,
      }}
    >
      <span>{sheetName}</span>
      <CharacterPlacement
        afterCampaign={
          document?.fields?.xp &&
          document.fields.level &&
          ['dnd-5e-2014', 'dnd-5e-2024'].includes(document.id ?? '') ? (
            <Advancement data={data} readOnly={readOnly} applyPatch={applyPatch} />
          ) : null
        }
        character={character}
        // Where the character is played stays the player's, even when
        // they have let the GM edit the sheet itself.
        readOnly={!owned}
        onChanged={onPlacementChanged}
        onError={setError}
      />
      <GmEditAccess character={character} onChanged={onPlacementChanged} onError={setError} />
      <GiveToPlayer character={character} onTransferred={onTransferred} onError={setError} />
      {readOnly ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          · <LuEye size={13} aria-hidden="true" /> {t('characters.readOnlyParty')}
        </span>
      ) : !owned ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          · <LuPencil size={13} aria-hidden="true" /> {t('characters.gmEditing')}
        </span>
      ) : null}
    </div>
  )
  const tools = (
    <div className="character-tools" style={{ display: 'flex', gap: 8 }}>
      {document ? (
        <button
          type="button"
          onClick={() => {
            setExpanded(false)
            setShowingAll(true)
          }}
          aria-label={t('characters.allValues')}
          title={t('characters.allValues')}
          style={actionBtn}
        >
          <LuListTree size={16} />
          {mobile && t('characters.allValues')}
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          setExpanded(false)
          void exportCharacter()
        }}
        aria-label={t('characters.export')}
        title={t('characters.export')}
        style={actionBtn}
      >
        <LuDownload size={16} />
        {mobile && t('characters.export')}
      </button>
    </div>
  )

  return (
    <CharacterMediaContext.Provider value={media}>
      <div
        className="fade-in character-page"
        style={{ padding: 24, maxWidth: 1400, margin: '0 auto' }}
      >
        <header
          className="character-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 14,
            marginBottom: 20,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            onClick={() => {
              if (location.state?.resourcePush) void navigate(-1)
              else void navigate(location.state?.from || '/characters')
            }}
            aria-label={t('characters.backToList')}
            title={t('characters.backToList')}
            style={iconBtn}
          >
            <LuArrowLeft size={18} />
          </button>
          <CharacterPortrait
            character={character}
            readOnly={readOnly}
            onChanged={onPortraitChanged}
            onError={setError}
            onOpen={() => setShowingPortrait(true)}
          />
          <div className="character-identity" style={{ flex: '1 1 240px', minWidth: 0 }}>
            {readOnly ? (
              <h1 style={{ margin: 0, fontSize: 22, fontWeight: 600 }}>
                {character.name || t('characters.untitled')}
              </h1>
            ) : (
              <div className="character-name-line">
                <input
                  value={character.name || ''}
                  placeholder={t('characters.untitled')}
                  onChange={(e) =>
                    setCharacter((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                  }
                  onBlur={(e) => void rename(e.target.value)}
                  aria-label={t('characters.name')}
                  style={{
                    width: '100%',
                    fontSize: 22,
                    fontWeight: 600,
                    background: 'none',
                    border: 'none',
                    borderBottom: '1px solid transparent',
                    borderRadius: 0,
                    color: 'var(--text)',
                    padding: '2px 0',
                  }}
                />
                {professionSections.profession && (
                  <SpellPathChange.Provider value={(paths) => applyPatch({ _spell_paths: paths })}>
                    <GrantContext.Provider
                      value={
                        !readOnly && professionSections.profession
                          ? {
                              schema: character.schema_ref,
                              data,
                              entries: entriesForSheet,
                              patch: applyPatch,
                            }
                          : null
                      }
                    >
                      <PromptLauncher.Provider value={openPrompt}>
                        <UpgradeGuide
                          key={characterId}
                          storageKey={`arkham:upgrade:${characterId}`}
                          saved={character.data || {}}
                          document={professionSections.profession}
                          data={data}
                          entries={entriesForSheet}
                          schemaId={character.schema_ref}
                          onChange={onSheetChange}
                          onReset={onReset}
                          busy={saving || !!error || !!Object.keys(pendingRef.current).length}
                          blocked={!!(choices.length || prompts.length || showingAll || gearPlan)}
                        />
                      </PromptLauncher.Provider>
                    </GrantContext.Provider>
                  </SpellPathChange.Provider>
                )}
              </div>
            )}
            {!mobile && management}
          </div>
          <Floating
            key={savedAt ?? 0}
            busy={saving}
            text={saving ? t('characters.saving') : savedAt ? t('characters.saved') : ''}
          />
          <div
            className="character-actions"
            style={{ display: mobile ? 'contents' : 'flex', gap: 8 }}
          >
            {canAI && document && !readOnly && (
              <CharacterAI
                key={character.id}
                schema={character.schema_ref}
                name={character.name}
                data={data}
                entries={entriesForSheet}
                apply={(draft) => {
                  setPickedEntries((prev) => ({ ...prev, ...draft.entries }))
                  applyPatch(emptyFields(dataRef.current, draft.data))
                }}
              />
            )}
            <button
              type="button"
              className="character-more"
              ref={moreButton}
              aria-controls={mobile && expanded ? 'character-menu' : undefined}
              aria-label={t('nav.more')}
              title={t('nav.more')}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              style={iconBtn}
            >
              {expanded ? <LuX size={20} /> : <LuEllipsis size={20} />}
            </button>
            {mobile
              ? expanded && (
                  <div ref={menu} className="character-menu" id="character-menu">
                    {management}
                    {tools}
                  </div>
                )
              : tools}
          </div>
        </header>
        {error ? (
          <div role="alert" style={{ color: 'var(--danger)', marginBottom: 16 }}>
            {error}
          </div>
        ) : null}

        {character.schema_missing ? (
          <div
            style={{
              ...card,
              display: 'flex',
              gap: 8,
              alignItems: 'flex-start',
              padding: 12,
              marginBottom: 20,
              borderColor: 'var(--warning)',
              color: 'var(--text-dim)',
              fontSize: 13,
            }}
          >
            <LuTriangleAlert size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <div>{t('characters.schemaMissingHelp', { schema: character.schema_ref })}</div>
          </div>
        ) : null}

        {document && !readOnly && pendingPrompts(data).length ? (
          <div
            role="status"
            style={{
              ...card,
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              padding: 12,
              marginBottom: 20,
              borderColor: 'var(--warning)',
              fontSize: 13,
            }}
          >
            <span style={{ color: 'var(--text-dim)' }}>{t('characters.promptPending')}</span>
            {pendingPrompts(data).map((request) => {
              const label = findPrompt(document, request.prompt)?.label || request.prompt
              return (
                <span
                  key={`${request.prompt}:${request.source || ''}:${request.ref || ''}`}
                  style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}
                >
                  <button type="button" style={ghostBtn} onClick={() => void reopenPrompt(request)}>
                    {label}
                  </button>
                  <button
                    type="button"
                    style={iconBtn}
                    aria-label={t('characters.promptDismiss', { name: label })}
                    title={t('characters.promptDismiss', { name: label })}
                    onClick={() => applyPatch(withoutPending(dataRef.current, request))}
                  >
                    <LuX size={14} />
                  </button>
                </span>
              )
            })}
          </div>
        ) : null}

        {document ? (
          <div className={professionSections.profession ? 'character-class-layout' : undefined}>
            <SpellPathChange.Provider
              value={readOnly ? null : (paths) => applyPatch({ _spell_paths: paths })}
            >
              <GrantContext.Provider
                value={
                  !readOnly && professionSections.profession
                    ? {
                        schema: character.schema_ref,
                        data,
                        entries: entriesForSheet,
                        patch: applyPatch,
                      }
                    : null
                }
              >
                <PromptLauncher.Provider value={readOnly ? null : openPrompt}>
                  <CharacterSheet
                    document={profileSheet}
                    data={data}
                    readOnly={readOnly}
                    onChange={onSheetChange}
                    onReset={onReset}
                    onOverride={onOverride}
                    entries={{ ...(character.entries || {}), ...pickedEntries }}
                    schemaId={character.schema_ref}
                    additionalTabs={[
                      ...(professionSections.profession
                        ? [
                            {
                              title: t('profession.title'),
                              after: [
                                '详情',
                                'Details',
                                '法术与详情',
                                'Spells & details',
                                'Spells & Details',
                                '背景',
                                'Background',
                                '性格',
                                'Personality',
                              ],
                              content: (
                                <>
                                  <ProfessionChoices
                                    entries={entriesForSheet}
                                    schema={character.schema_ref}
                                    data={data}
                                    readOnly={readOnly}
                                    onChange={onSheetChange}
                                  />{' '}
                                  <CharacterSheet
                                    document={professionSections.profession}
                                    data={data}
                                    readOnly={readOnly}
                                    onChange={(name, value, meta) => {
                                      if (autoLevel && name === 'xp' && typeof value === 'number') {
                                        applyPatch({ xp: value, level: levelFor(value) })
                                      } else onSheetChange(name, value, meta)
                                    }}
                                    onReset={onReset}
                                    onOverride={onOverride}
                                    entries={{ ...(character.entries || {}), ...pickedEntries }}
                                    schemaId={character.schema_ref}
                                    showUnplacedComputed={false}
                                  />
                                </>
                              ),
                            },
                          ]
                        : []),
                      {
                        title: t('adventureLog.title'),
                        content: adventureRecord,
                        keepMounted: true,
                      },
                    ]}
                  />
                </PromptLauncher.Provider>
              </GrantContext.Provider>
            </SpellPathChange.Provider>
          </div>
        ) : (
          <>
            <RawCharacterData data={data} />
            {adventureRecord}
          </>
        )}

        {showingAll ? (
          <AllValuesDialog
            document={document}
            data={data}
            entries={{ ...(character.entries || {}), ...pickedEntries }}
            schemaId={character.schema_ref}
            onChange={onSheetChange}
            onReset={onReset}
            onOverride={onOverride}
            readOnly={readOnly}
            onClose={() => setShowingAll(false)}
          />
        ) : null}

        {gearPlan && gearSource && !choices.length && !prompts.length && !settling ? (
          <StarterGearDialog
            key={gearSource + gearPlan.name}
            plan={gearPlan}
            close={() => setGearSource(undefined)}
            confirm={(items) => {
              if (planFor(dataRef.current, gearSource) === gearPlan) {
                applyPatch(gearPatch(dataRef.current, gearSource, items))
                if (timerRef.current) clearTimeout(timerRef.current)
                void flush()
              }
              setGearSource(undefined)
            }}
          />
        ) : null}
        {choices.length ? (
          <ChoiceDialog
            // Keyed so a second choice starts with nothing ticked.
            key={`${choices[0].source}:${choices[0].target}:${choices.length}`}
            choice={choices[0]}
            fieldOptions={document?.fields?.[choices[0].target]?.options}
            have={
              Array.isArray(data?.[choices[0].target]) ? (data[choices[0].target] as unknown[]) : []
            }
            sourceLabel={document?.fields?.[choices[0].source]?.label || choices[0].source}
            onConfirm={confirmChoice}
            onSkip={() => setChoices((prev) => prev.slice(1))}
          />
        ) : null}

        {currentPrompt && currentDefinition ? (
          <PromptDialog
            // Keyed so the next prompt starts with no answers, and one taken
            // back starts again with its own.
            key={`${currentPrompt.prompt}:${currentPrompt.source || ''}:${prompts.length}:${chain.length}`}
            prompt={currentDefinition}
            document={document}
            data={dataRef.current}
            context={promptSheet}
            row={currentPrompt.row}
            sourceLabel={
              currentPrompt.source
                ? document?.fields?.[currentPrompt.source]?.label || currentPrompt.source
                : undefined
            }
            browse={browseEntries}
            initialAnswers={currentPrompt.answers}
            initialSkipped={currentPrompt.skipped}
            startAtEnd={currentPrompt.atEnd}
            onConfirm={confirmPrompt}
            onSkip={skipPrompt}
            onBack={chain.length && !readOnly ? backPrompt : undefined}
          />
        ) : null}

        {showingPortrait ? (
          <PortraitDialog
            character={character}
            readOnly={readOnly}
            onChanged={onPortraitChanged}
            onError={setError}
            onClose={() => setShowingPortrait(false)}
          />
        ) : null}
      </div>
    </CharacterMediaContext.Provider>
  )
}
