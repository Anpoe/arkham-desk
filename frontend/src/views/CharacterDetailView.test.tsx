import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import CharacterDetailView from './CharacterDetailView'

const mockGet = vi.fn()
const mockGetSchema = vi.fn()
const mockUpdate = vi.fn()
const mockNavigate = vi.fn()

const mockExport = vi.fn()
const mockUploadPortrait = vi.fn()
const mockUploadImage = vi.fn()
const mockDeleteImage = vi.fn()

const mockCampaigns = vi.fn()
const mockTransfer = vi.fn()

vi.mock('../api', () => ({
  content: { terms: async () => ({ types: {}, terms: [] }) },
  campaigns: { list: (...a: unknown[]) => mockCampaigns(...a) },
  characters: {
    get: (...a: unknown[]) => mockGet(...a),
    getSchema: (...a: unknown[]) => mockGetSchema(...a),
    update: (...a: unknown[]) => mockUpdate(...a),
    transfer: (...a: unknown[]) => mockTransfer(...a),
    export: (...a: unknown[]) => mockExport(...a),
    uploadPortrait: (...a: unknown[]) => mockUploadPortrait(...a),
    portraitUrl: (id: string, v?: string) => `/api/characters/${id}/portrait${v ? `?v=${v}` : ''}`,
    uploadImage: (...a: unknown[]) => mockUploadImage(...a),
    deleteImage: (...a: unknown[]) => mockDeleteImage(...a),
    imageUrl: (id: string, field: string, v?: string) =>
      `/api/characters/${id}/images/${field}?v=${v}`,
  },
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom')
  return { ...actual, useNavigate: () => mockNavigate, useParams: () => ({ characterId: 'c1' }) }
})

const DOCUMENT = {
  id: 'dnd-5e',
  name: 'D&D 5e',
  fields: {
    strength: { type: 'number', label: 'Strength', default: 10 },
    notes: { type: 'textarea', label: 'Notes' },
  },
  computed: { str_mod: { formula: 'floor((strength - 10) / 2)', label: 'STR Mod' } },
  layout: [{ title: 'Basics', fields: ['strength', 'notes'] }],
}

const CHARACTER = {
  id: 'c1',
  name: 'Vex',
  schema_ref: 'dnd-5e',
  schema_missing: false,
  data: { strength: 16 },
  computed: { str_mod: 3 },
}

const renderView = () =>
  render(
    <MemoryRouter>
      <CharacterDetailView />
    </MemoryRouter>
  )

beforeEach(() => {
  vi.clearAllMocks()
  mockGet.mockResolvedValue(CHARACTER)
  mockGetSchema.mockResolvedValue({ document: DOCUMENT })
  mockCampaigns.mockResolvedValue([{ id: 'camp1', name: 'My Notes' }])
  mockUpdate.mockImplementation((id, body) =>
    Promise.resolve({ ...CHARACTER, ...body, data: { ...CHARACTER.data, ...(body.data || {}) } })
  )
})

afterEach(() => {
  vi.useRealTimers()
})

describe('CharacterDetailView', () => {
  it('moves a character into a campaign and marks them dead', async () => {
    renderView()
    await userEvent.click(await screen.findByRole('button', { name: 'Campaign' }))
    await userEvent.click(await screen.findByRole('button', { name: 'My Notes' }))
    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith('c1', { campaign_id: 'camp1', campaign_ids: ['camp1'], expected_campaign_ids: [] })
    )
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'dead')
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('c1', { status: 'dead' }))
    expect(screen.getByLabelText('Status')).toHaveValue('dead')
  })

  it('renders the sheet from its schema', async () => {
    renderView()
    expect(await screen.findByLabelText('Strength')).toHaveValue(16)
    expect(screen.getByRole('heading', { name: 'Basics' })).toBeInTheDocument()
  })

  it('keeps adventure records in the character autosave flow and restores their Markdown preview', async () => {
    const user = userEvent.setup()
    const log = {
      version: 1,
      loot: '',
      adventures: [
        {
          id: 'first',
          number: 1,
          title: '',
          entries: [{ id: 'reward', title: 'Reward', body: '**Gold:** 30 GP' }],
        },
      ],
    }
    mockGet.mockResolvedValue({ ...CHARACTER, data: { ...CHARACTER.data, _adventure_log: log } })
    mockGetSchema.mockResolvedValue({
      document: {
        ...DOCUMENT,
        fields: { ...DOCUMENT.fields, cash: { type: 'number', label: 'Cash' } },
        layout: [{ title: 'Basics', fields: ['strength', 'notes', 'cash'] }],
        styles_css: '.gc-sheet .gc-tabpanel { display: flex; flex-direction: column }',
        layout_ast: [
          {
            tag: 'g-tabs',
            children: [
              {
                tag: 'g-tab',
                attrs: { title: 'Basics' },
                children: [
                  { tag: 'g-field', attrs: { name: 'strength' } },
                  { tag: 'g-field', attrs: { name: 'notes' } },
                  { tag: 'g-field', attrs: { name: 'cash' } },
                ],
              },
              {
                tag: 'g-tab',
                attrs: { title: 'Personality' },
                children: [{ text: 'Personality details' }],
              },
              {
                tag: 'g-tab',
                attrs: { title: 'Spellcasting' },
                children: [{ text: 'Spell details' }],
              },
            ],
          },
        ],
      },
    })
    const view = renderView()
    await screen.findByLabelText('Strength')
    expect(screen.getByLabelText('Cash')).not.toBeVisible()
    await user.click(screen.getByRole('tab', { name: 'Adventure log' }))
    expect(screen.getAllByRole('tablist')).toHaveLength(1)
    expect(screen.getByRole('tab', { name: 'Personality' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Spellcasting' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Character sheet' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('heading', { name: 'Money and treasure gained' })
    ).not.toBeInTheDocument()
    await user.click(screen.getByText('Adventure 1'))
    expect(screen.getByText('Gold:').tagName).toBe('STRONG')
    expect(screen.queryByRole('button', { name: 'Edit Reward' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /More actions for/ }))
    await user.click(screen.getByRole('button', { name: 'Edit entries' }))
    await user.click(screen.getByRole('button', { name: 'Edit Reward' }))
    await user.type(
      screen.getByLabelText('Markdown, using the campaign notes format'),
      '\n\n- A silver key'
    )
    await user.click(screen.getByRole('tab', { name: 'Personality' }))
    await user.click(screen.getByRole('tab', { name: 'Adventure log' }))
    expect(screen.getByLabelText('Markdown, using the campaign notes format')).toHaveValue(
      '**Gold:** 30 GP\n\n- A silver key'
    )
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalled(), { timeout: 3000 })
    const saved = mockUpdate.mock.calls.at(-1)![1].data._adventure_log
    expect(saved.adventures[0].entries[0].title).toBe('Reward')
    expect(saved.adventures[0].entries[0].body).toBe('**Gold:** 30 GP\n\n- A silver key')
    expect(
      screen.queryByRole('textbox', { name: 'Markdown, using the campaign notes format' })
    ).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Cash'), '25')
    await waitFor(
      () => expect(mockUpdate.mock.calls.some(([, body]) => body.data?.cash === 25)).toBe(true),
      { timeout: 3000 }
    )
    view.unmount()
    mockGet.mockResolvedValue({
      ...CHARACTER,
      data: { strength: 16, cash: 25, _adventure_log: saved },
    })
    renderView()
    await screen.findByRole('tab', { name: 'Adventure log' })
    await user.click(screen.getByRole('tab', { name: 'Adventure log' }))
    await user.click(screen.getByText('Adventure 1'))
    expect(screen.getByRole('listitem')).toHaveTextContent('A silver key')
    expect(screen.getByLabelText('Cash')).toHaveValue(25)
  })

  it.each(['dnd-5e-2014', 'dnd-5e-2024'])('%s moves class controls after Details and saves changes there', async (schemaId) => {
    const user = userEvent.setup()
    const field = (name: string) => ({ tag: 'g-field', attrs: { name } })
    const page = (title: string, ...names: string[]) => ({
      tag: 'g-tab',
      attrs: { title },
      children: names.map(field),
    })
    mockGet.mockResolvedValue({
      ...CHARACTER,
      schema_ref: schemaId,
      data: { ...CHARACTER.data, klass: 'Fighter', level: 3 },
    })
    mockGetSchema.mockResolvedValue({
      document: {
        ...DOCUMENT,
        id: schemaId,
        fields: {
          ...DOCUMENT.fields,
          klass: { type: 'text', label: 'Class' },
          subclass: { type: 'text', label: 'Subclass' },
          level: { type: 'number', label: 'Level' },
          xp: { type: 'number', label: 'XP' },
          features: { type: 'textarea', label: 'Features' },
          feats: { type: 'textarea', label: 'Feats' },
        },
        layout_ast: [
          {
            tag: 'g-tabs',
            children: [
              page('Personality', 'strength', 'klass', 'subclass', 'level', 'features', 'feats'),
              page('Details', 'notes'),
              page('Spellcasting', 'strength'),
            ],
          },
        ],
      },
    })
    renderView()
    await screen.findByRole('tab', { name: 'Class' })
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'Personality',
      'Details',
      'Class',
      'Spellcasting',
      'Adventure log',
    ])
    expect(screen.queryByRole('textbox', { name: /^Class$/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Strength')).toHaveValue(16)
    await user.click(screen.getByRole('tab', { name: 'Class' }))
    expect(screen.getByRole('textbox', { name: /^Class$/ })).toHaveValue('Fighter')
    expect(screen.getByRole('heading', { name: 'Class Features' })).toBeVisible()
    const subclass = screen.getByRole('heading', { name: 'Subclass Features' })
    expect(subclass).toBeVisible()
    expect(subclass.closest('.profession-side')?.querySelector('h3')).toBe(subclass)
    expect(screen.queryByRole('progressbar')).toBeNull()
    await user.clear(screen.getByLabelText('Level'))
    await user.type(screen.getByLabelText('Level'), '4')
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('c1', { data: { level: 4 } }))
    const mode = screen.getByRole('combobox', { name: 'Advancement mode' })
    await user.selectOptions(mode, 'xp')
    const bar = screen.getByRole('progressbar')
    expect(bar.closest('.profession-identity')).toBeVisible()
    expect(mode.closest('.character-management')).toBeVisible()
    const input = screen.getByRole('spinbutton', { name: /Total XP/ })
    await user.clear(input)
    await user.type(input, '7850{Enter}')
    expect(bar).toHaveAttribute('value', '1350')
    expect(bar).toHaveAttribute('max', '7500')
  })

  it('shows the character name', async () => {
    renderView()
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Vex'))
  })

  it('saves an edit after the debounce', async () => {
    const user = userEvent.setup()
    renderView()
    const input = await screen.findByLabelText('Strength')

    await user.clear(input)
    await user.type(input, '18')

    await waitFor(() => expect(mockUpdate).toHaveBeenCalled(), { timeout: 3000 })
    const [, body] = mockUpdate.mock.calls.at(-1)!
    expect(body.data.strength).toBe(18)
  })

  it('keeps what was typed while a save was in flight, and saves it after', async () => {
    const user = userEvent.setup()
    // The first save is held open until the test lets it answer.
    let answerFirst: () => void = () => {}
    mockUpdate.mockImplementationOnce(
      (id, body) =>
        new Promise((resolve) => {
          answerFirst = () =>
            resolve({ ...CHARACTER, data: { ...CHARACTER.data, ...(body.data || {}) } })
        })
    )
    renderView()
    const notes = await screen.findByLabelText('Notes')

    await user.type(notes, 'B')
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1), { timeout: 3000 })
    await user.type(notes, 'ret')
    // The debounce runs out again while the first save is still out: the
    // second must wait for it rather than race it.
    await new Promise((r) => setTimeout(r, 800))
    expect(mockUpdate).toHaveBeenCalledTimes(1)

    // The first reply knows only "B"; the letters typed since stay on screen.
    answerFirst()
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(2))
    expect(notes).toHaveValue('Bret')
    expect(mockUpdate.mock.calls[1][1].data).toEqual({ notes: 'Bret' })
    await waitFor(() => expect(screen.getByText(/saved/i)).toBeInTheDocument())
    expect(notes).toHaveValue('Bret')
  })

  it('recomputes derived values locally as you type', async () => {
    const user = userEvent.setup()
    renderView()
    const input = await screen.findByLabelText('Strength')
    expect(screen.getByText('3')).toBeInTheDocument()

    await user.clear(input)
    await user.type(input, '20')
    // Local recompute, before any round trip.
    await waitFor(() => expect(screen.getByText('5')).toBeInTheDocument())
  })

  it('renames on blur', async () => {
    const user = userEvent.setup()
    renderView()
    const nameInput = await screen.findByLabelText('Name')

    await user.clear(nameInput)
    await user.type(nameInput, 'Kael')
    await user.tab()

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('c1', { name: 'Kael' }))
  })

  it('navigates back to the list', async () => {
    renderView()
    await screen.findByLabelText('Strength')
    await userEvent.click(screen.getByLabelText('Back to characters'))
    expect(mockNavigate).toHaveBeenCalledWith('/characters')
  })

  describe('when the schema is not installed', () => {
    beforeEach(() => {
      mockGet.mockResolvedValue({ ...CHARACTER, schema_missing: true, computed: {} })
    })

    it('does not fetch a schema', async () => {
      renderView()
      await screen.findByText(/is not installed/i)
      expect(mockGetSchema).not.toHaveBeenCalled()
    })

    it('shows the stored values as raw data rather than failing', async () => {
      renderView()
      expect(await screen.findByText('strength')).toBeInTheDocument()
      expect(screen.getByText('16')).toBeInTheDocument()
    })
  })

  describe('portraits and export', () => {
    it('adds art in the header, without pushing the sheet down', async () => {
      mockUploadPortrait.mockResolvedValue({ portrait_path: 'c1.png', portrait_version: 7 })
      renderView()
      await screen.findByLabelText('Strength')
      const header = screen.getByRole('banner')
      const file = new File(['x'], 'p.png', { type: 'image/png' })
      await userEvent.upload(within(header).getByLabelText('Add art', { selector: 'input' }), file)
      await waitFor(() => expect(mockUploadPortrait).toHaveBeenCalledWith('c1', file))
      const image = await within(header).findByAltText('Portrait of Vex')
      expect(image).toHaveAttribute('src', '/api/characters/c1/portrait?v=7')
    })

    it('surfaces a portrait failure', async () => {
      mockUploadPortrait.mockRejectedValue(new Error('too big'))
      renderView()
      await screen.findByLabelText('Strength')
      await userEvent.upload(
        screen.getByLabelText('Add art', { selector: 'input' }),
        new File(['x'], 'p.png', { type: 'image/png' })
      )
      expect(await screen.findByRole('alert')).toHaveTextContent('too big')
    })

    it('opens the art large from the header, and saves its framing', async () => {
      mockGet.mockResolvedValue({ ...CHARACTER, portrait_path: 'c1.png', portrait_version: 3 })
      mockUpdate.mockResolvedValue({ ...CHARACTER, portrait_crop: { x: 50, y: 48, zoom: 1 } })
      renderView()
      await screen.findByLabelText('Strength')
      await userEvent.click(
        within(screen.getByRole('banner')).getByRole('button', { name: 'View art' })
      )
      const dialog = await screen.findByRole('dialog', { name: 'Art for Vex' })
      within(dialog)
        .getByRole('group', { name: /Focus point/ })
        .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
      await userEvent.click(await within(dialog).findByRole('button', { name: 'Save framing' }))
      expect(mockUpdate).toHaveBeenCalledWith('c1', { portrait_crop: { x: 50, y: 48, zoom: 1 } })
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      const thumbnail = within(screen.getByRole('banner')).getByAltText('Portrait of Vex')
      expect(thumbnail.style.objectPosition).toBe('50% 48%')
    })

    it('shows an image field the moment it is uploaded, with nothing to save', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      mockGetSchema.mockResolvedValue({
        document: {
          ...DOCUMENT,
          fields: { ...DOCUMENT.fields, arms: { type: 'image', label: 'Arms' } },
          layout: [{ title: 'Basics', fields: ['strength', 'arms'] }],
        },
      })
      mockUploadImage.mockResolvedValue({ field: 'arms', value: 'arms-0123456789abcdef.png' })
      mockDeleteImage.mockResolvedValue({})
      renderView()
      await userEvent.upload(
        await screen.findByLabelText('Choose a picture for Arms'),
        new File(['x'], 'a.png', { type: 'image/png' })
      )
      expect(await screen.findByRole('img', { name: 'Arms' })).toHaveAttribute(
        'src',
        '/api/characters/c1/images/arms?v=arms-0123456789abcdef.png'
      )
      await userEvent.click(screen.getByRole('button', { name: 'Remove Arms' }))
      await waitFor(() =>
        expect(screen.queryByRole('img', { name: 'Arms' })).not.toBeInTheDocument()
      )
      expect(mockUpdate).not.toHaveBeenCalled()
    })

    it('shows a party member\u2019s character read-only', async () => {
      mockGet.mockResolvedValue({ ...CHARACTER, owned: false })
      renderView()
      expect(await screen.findByRole('heading', { name: 'Vex' })).toBeInTheDocument()
      expect(screen.getByText(/read only/i)).toBeInTheDocument()
      expect(screen.queryByLabelText('Add art', { selector: 'input' })).not.toBeInTheDocument()
    })

    it('lets the GM edit a sheet its player opened to them', async () => {
      mockGet.mockResolvedValue({
        ...CHARACTER,
        owned: false,
        editable: true,
        campaign_id: 'camp1',
        campaign_name: 'The Table',
        campaign_has_gm: true,
        gm_can_edit: true,
      })
      renderView()
      expect(await screen.findByLabelText('Strength')).not.toHaveAttribute('readonly')
      expect(screen.getByLabelText('Name')).toHaveValue('Vex')
      expect(screen.getByText(/edit it as GM/i)).toBeInTheDocument()
      expect(screen.queryByText(/read only/i)).not.toBeInTheDocument()
      // Where the character plays, and who may edit it, stay the player's.
      expect(screen.getByText('· The Table')).toBeInTheDocument()
      expect(screen.queryByLabelText('Campaign')).not.toBeInTheDocument()
      expect(screen.queryByLabelText('Let the GM edit')).not.toBeInTheDocument()
    })

    it('lets the player open their sheet to the GM', async () => {
      const placed = {
        ...CHARACTER,
        owned: true,
        editable: true,
        campaign_id: 'camp1',
        campaign_name: 'My Notes',
        campaign_has_gm: true,
        gm_can_edit: false,
      }
      mockGet.mockResolvedValue(placed)
      mockUpdate.mockImplementation((id, body) => Promise.resolve({ ...placed, ...body }))
      renderView()
      const toggle = await screen.findByLabelText('Let the GM edit')
      expect(toggle).not.toBeChecked()
      await userEvent.click(toggle)
      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith('c1', { gm_can_edit: true }))
      await waitFor(() => expect(screen.getByLabelText('Let the GM edit')).toBeChecked())
    })

    it('lets the GM give a character they prepared to a player', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const prepared = {
        ...CHARACTER,
        owned: true,
        editable: true,
        campaign_id: 'camp1',
        campaign_name: 'My Notes',
        transfer_candidates: [{ user_id: 'u1', name: 'Robin' }],
      }
      mockGet.mockResolvedValue(prepared)
      mockTransfer.mockResolvedValue({
        ...prepared,
        user_id: 'u1',
        owner_name: 'Robin',
        owned: false,
        editable: true,
        gm_can_edit: true,
        transfer_candidates: [],
      })
      renderView()
      await userEvent.selectOptions(
        await screen.findByRole('combobox', { name: 'Give to player…' }),
        'u1'
      )
      await waitFor(() => expect(mockTransfer).toHaveBeenCalledWith('c1', 'u1'))
      // Now the player's, which the GM may still edit.
      expect(await screen.findByText(/edit it as GM/i)).toBeInTheDocument()
      expect(screen.queryByRole('combobox', { name: 'Give to player…' })).not.toBeInTheDocument()
      expect(screen.getByLabelText('Strength')).not.toHaveAttribute('readonly')
    })

    it('says the sheet the character is built on', async () => {
      renderView()
      await screen.findByLabelText('Strength')
      expect(within(screen.getByRole('banner')).getByText('D&D 5e')).toBeInTheDocument()
    })

    it('exports the character as a file', async () => {
      mockExport.mockResolvedValue({ name: 'Vex', schema_id: 'dnd-5e' })
      globalThis.URL.createObjectURL = vi.fn(() => 'blob:x')
      globalThis.URL.revokeObjectURL = vi.fn()
      renderView()
      await screen.findByLabelText('Strength')

      const click = vi.fn()
      const realCreate = window.document.createElement.bind(window.document)
      const spy = vi.spyOn(window.document, 'createElement').mockImplementation((tag: string) =>
        tag === 'a'
          ? ({
              click,
              set href(_v: string) {},
              set download(_v: string) {},
            } as unknown as HTMLElement)
          : realCreate(tag)
      )
      await userEvent.click(screen.getByLabelText(/Export character/i))
      // The download is built after the fetch resolves, so both are awaited.
      await waitFor(() => expect(mockExport).toHaveBeenCalledWith('c1'))
      await waitFor(() => expect(click).toHaveBeenCalled())
      spy.mockRestore()
    })

    it('surfaces an export failure', async () => {
      mockExport.mockRejectedValue(new Error('export broke'))
      renderView()
      await screen.findByLabelText('Strength')
      await userEvent.click(screen.getByLabelText(/Export character/i))
      expect(await screen.findByRole('alert')).toHaveTextContent('export broke')
    })
  })

  it('surfaces a load failure', async () => {
    mockGet.mockRejectedValue(new Error('nope'))
    renderView()
    expect(await screen.findByText(/nope/)).toBeInTheDocument()
  })
})

