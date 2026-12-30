import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { it, expect, vi } from 'vitest'
import ModuleShelf from './ModuleShelf'
import api from '../../api/client'
import type { Module } from './store'

function setup() {
  const savedRevision = vi.fn().mockResolvedValue(12)
  const edit = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({ deletedSource: true } as never)
  const m: Module = {
    id: 'm',
    title: '水城',
    system: 'dnd',
    entries: [],
    resources: [{ id: 't', kind: 'token', title: '鬼火' }],
    scenePlans: [
      {
        id: 'b',
        name: '伏击',
        kind: 'battle',
        media: ['map:a'],
        entries: [],
        related: [],
        trigger: '',
        units: [{ token: 'token:t', x: 20, y: 30, side: '敌方' }],
      },
    ],
  }
  render(
    <MemoryRouter>
      <Routes>
        <Route element={<Outlet context={{ savedRevision }} />}>
          <Route
            path="/"
            element={
              <ModuleShelf
                inline
                initial="素材"
                m={m}
                edit={edit}
                archive={vi.fn()}
                choose={vi.fn()}
                canArchive={false}
              />
            }
          />
        </Route>
      </Routes>
    </MemoryRouter>
  )
  fireEvent.click(screen.getByLabelText('删除鬼火'))
  return { edit, post, savedRevision }
}
it('detaches only by default and keeps positions', () => {
  const { edit, post } = setup()
  expect(screen.getByLabelText('同时删除源文件')).not.toBeChecked()
  fireEvent.click(screen.getByText('仅移除关联'))
  expect(edit.mock.calls[0][0].resources).toEqual([])
  expect(edit.mock.calls[0][0].scenePlans[0].units).toEqual([{ x: 20, y: 30, side: '敌方' }])
  expect(post).not.toHaveBeenCalled()
  post.mockRestore()
})
it('waits for saved changes before requesting source deletion', async () => {
  const { post, savedRevision } = setup()
  fireEvent.click(screen.getByLabelText('同时删除源文件'))
  fireEvent.click(screen.getByText('移除并永久删除'))
  expect(savedRevision).toHaveBeenCalledWith(true)
  expect(post).not.toHaveBeenCalled()
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/table/media/delete', {
      id: 't',
      kind: 'token',
      deleteSource: true,
    })
  )
  post.mockRestore()
})
it('keeps the source if the module cannot be saved', async () => {
  const { post, savedRevision } = setup()
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {})
  savedRevision.mockRejectedValueOnce(Error('conflict'))
  fireEvent.click(screen.getByLabelText('同时删除源文件'))
  fireEvent.click(screen.getByText('移除并永久删除'))
  await waitFor(() => expect(alert).toHaveBeenCalled())
  expect(post).not.toHaveBeenCalled()
  post.mockRestore()
  alert.mockRestore()
})

it('renames and links the same image in both lists without carrying over player visibility', () => {
  const edit = vi.fn()
  const image = { id: 'a', kind: 'gallery' as const, title: '海图', public: true }
  const m: Module = {
    id: 'm',
    title: '海湾',
    system: 'dnd',
    entries: [{ id: 'e', kind: '地点', name: '港口', text: '港口' }],
    assets: [image],
    resources: [image],
  }
  render(
    <MemoryRouter>
      <ModuleShelf
        inline
        initial="素材"
        m={m}
        edit={edit}
        archive={vi.fn()}
        choose={vi.fn()}
        canArchive={false}
      />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByLabelText('更多操作：海图'))
  fireEvent.change(screen.getByLabelText('素材名称'), { target: { value: ' 港湾图 ' } })
  fireEvent.change(screen.getByLabelText('关联条目'), { target: { value: 'e' } })
  fireEvent.click(screen.getByText('保存'))
  const saved = { ...image, title: '港湾图', manualTitle: true, entryId: 'e', public: false }
  expect(edit).toHaveBeenCalledWith({ assets: [saved], resources: [saved] })
})
