import { describe, it, vi, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import MarkdownFiles, { useMarkdownFiles } from './MarkdownFiles'
const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  browse: vi.fn(),
  startRescan: vi.fn(),
  insert: vi.fn(),
}))
vi.mock('../../api', () => ({ default: { upload: mocks.upload }, files: { browse: mocks.browse } }))
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'admin' } }) }))
vi.mock('../../hooks/useScanStatus', () => ({
  default: () => ({ startRescan: mocks.startRescan }),
}))
function Editor() {
  const control = useMarkdownFiles()
  return (
    <div onMouseDown={(e) => e.preventDefault()}>
      <textarea {...control.events} />
      <MarkdownFiles {...control} onInsert={mocks.insert} />
    </div>
  )
}
describe('Markdown attachments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.browse.mockResolvedValue({ entries: [] })
    mocks.startRescan.mockResolvedValue(undefined)
  })
  it.each(['paste', 'drop', 'choose'])(
    'waits for confirmation on %s, cancel writes nothing',
    async (method) => {
      const { container } = render(<Editor />)
      const files = [new File(['a'], 'clue.png', { type: 'image/png' })]
      if (method === 'paste')
        fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files } })
      else if (method === 'drop')
        fireEvent.drop(screen.getByRole('textbox'), { dataTransfer: { files } })
      else fireEvent.change(container.querySelector('input[type=file]')!, { target: { files } })
      await waitFor(() => expect(mocks.browse).toHaveBeenCalledWith('gallery'))
      expect(fireEvent.mouseDown(screen.getByLabelText('栏目'))).toBe(true)
      expect(screen.getByLabelText('栏目')).toHaveValue('gallery')
      fireEvent.click(screen.getByText('取消'))
      expect(mocks.upload).not.toHaveBeenCalled()
      expect(mocks.insert).not.toHaveBeenCalled()
    }
  )
  it('inserts the indexed id after storing in a new gallery subfolder', async () => {
    mocks.upload.mockResolvedValue({ path: 'gallery/新建/clue.png' })
    mocks.browse.mockImplementation(async (path) => ({
      entries: path === 'gallery' ? [] : [{ path: 'gallery/新建/clue.png', record_id: 'gid' }],
    }))
    render(<Editor />)
    const file = new File(['a'], 'clue.png', { type: 'image/png' })
    fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files: [file] } })
    fireEvent.change(screen.getByLabelText('新建文件夹'), { target: { value: '新建' } })
    fireEvent.click(screen.getByText('上传并插入'))
    await waitFor(() => expect(mocks.insert).toHaveBeenCalledWith('[[gallery:gid]]'), {
      timeout: 3000,
    })
    expect(mocks.upload).toHaveBeenCalledWith('/files/upload', file, {
      destination: 'gallery',
      relative_dir: '新建',
    })
  })
})
