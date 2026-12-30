import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import GalleryToolbar, { type GalleryToolbarProps } from './GalleryToolbar'
import { MEDIA_CONFIGS } from './mediaConfig'

function setup(grouped = false, list = false) {
  const gallery = { grouped, list, setGrouped: vi.fn(), chooseViewMode: vi.fn() }
  const resize = vi.fn(),
    toggle = vi.fn()
  render(
    <GalleryToolbar
      config={MEDIA_CONFIGS.map}
      gallery={gallery as unknown as GalleryToolbarProps['gallery']}
      leading={<button>Saved sets</button>}
      size={160}
      resize={resize}
      shown
      toggle={toggle}
    />
  )
  return { ...gallery, toggle, resize }
}
describe('GalleryToolbar', () => {
  it('keeps collection actions and switches between folders and the flat list', () => {
    const g = setup()
    expect(screen.getByRole('button', { name: 'Saved sets' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Gallery' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Folder view' }))
    expect(g.setGrouped).toHaveBeenCalledWith(true)
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(g.setGrouped).toHaveBeenLastCalledWith(false)
    expect(g.chooseViewMode).toHaveBeenCalledWith('list')
  })
  it('hides zoom in list mode and restores cards on gallery selection', () => {
    const g = setup(false, true)
    expect(screen.queryByRole('slider')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Gallery' }))
    expect(g.chooseViewMode).toHaveBeenCalledWith('card')
  })
  it('changes cover size and toggles the directory', () => {
    const g = setup(true)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '230' } })
    expect(g.resize).toHaveBeenCalledWith(230)
    fireEvent.click(screen.getByRole('button', { name: 'Folders' }))
    expect(g.toggle).toHaveBeenCalled()
  })
})
