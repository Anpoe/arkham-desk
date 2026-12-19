import { linkEmbed } from './linkEmbed'
import { useEffect, useRef, useState, type DragEvent, type ClipboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ghostBtn, goldBtn, toolbarBtn } from './wikiShared'
import { LuPaperclip, LuUpload } from 'react-icons/lu'
import api, { campaigns, files } from '../../api'
import { useAuth } from '../../context/AuthContext'
import useScanStatus from '../../hooks/useScanStatus'
import './markdownFiles.css'

const galleryRoot = 'gallery'
const sections: Record<string, string> = {
  gallery: '画廊',
  maps: '地图',
  tokens: '棋子',
  books: '资料库',
  audio: '音频',
  models: '模型',
}
const image = /\.(png|jpe?g|webp|gif|bmp)$/i
function initial(file: File) {
  if (image.test(file.name)) return 'gallery'
  if (/\.(mp3|ogg|wav|flac|m4a)$/i.test(file.name)) return 'audio'
  if (/\.(stl|obj|3mf|glb)$/i.test(file.name)) return 'models'
  return 'books'
}
export function useMarkdownFiles() {
  const [pending, setPending] = useState<File[]>([])
  return {
    pending,
    setPending,
    events: {
      onPaste(e: ClipboardEvent) {
        if (e.clipboardData.files.length) {
          e.preventDefault()
          setPending(Array.from(e.clipboardData.files))
        }
      },
      onDragOver(e: DragEvent) {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      },
      onDrop(e: DragEvent) {
        if (e.dataTransfer.files.length) {
          e.preventDefault()
          setPending(Array.from(e.dataTransfer.files))
        }
      },
    },
  }
}

type Props = ReturnType<typeof useMarkdownFiles> & {
  campaignId?: string
  compact?: boolean
  gallery?: boolean
  onInsert: (text: string) => void
}
export default function MarkdownFiles(props: Props) {
  const input = useRef<HTMLInputElement>(null)
  const admin = useAuth()?.user?.role === 'admin'
  const label = props.gallery ? '上传图片' : '插入文件'
  return (
    <>
      <button
        type="button"
        title={label}
        aria-label={label}
        className={props.compact ? undefined : props.gallery ? 'gallery-upload' : 'md-action'}
        style={props.compact || props.gallery ? undefined : toolbarBtn}
        onClick={() => input.current?.click()}
      >
        {props.gallery ? <LuUpload size={14} /> : <LuPaperclip size={13} />}
        {!props.compact && label}
      </button>
      <input
        ref={input}
        hidden
        type="file"
        multiple
        accept={props.gallery ? 'image/*' : undefined}
        onChange={(e) => {
          props.setPending(Array.from(e.target.files || []))
          e.target.value = ''
        }}
      />
      {props.pending.length > 0 &&
        createPortal(
          <Destination key={props.pending.length} {...props} admin={admin} />,
          document.body
        )}
    </>
  )
}

function Destination({
  pending,
  setPending,
  campaignId,
  onInsert,
  gallery,
  admin,
}: Props & { admin: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const file = pending[0]
  const [section, choose] = useState(
    !admin && campaignId ? 'campaign' : gallery ? 'gallery' : initial(file)
  )
  const root = section
  const [folder, go] = useState(root)
  const [dirs, setDirs] = useState<{ name: string; path: string }[]>([])
  const [name, rename] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [saved, setSaved] = useState('')
  const { startRescan } = useScanStatus()
  const local = section === 'campaign'
  useEffect(() => {
    const el = dialog.current!
    if (el.showModal) el.showModal()
    else el.open = true
    return () => el.close?.()
  }, [])
  useEffect(() => {
    let live = true
    setDirs([])
    fail('')
    if (local && campaignId) {
      campaigns
        .listCategories(campaignId, 'resource')
        .then((rows) => {
          if (live) setDirs(rows.map((r) => ({ name: r.name, path: r.id })))
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    } else if (admin) {
      files
        .browse(folder)
        .then((r) => {
          if (live) setDirs(r.entries.filter((d) => d.is_dir && !d.linked))
        })
        .catch((e) => {
          if (live && folder !== galleryRoot) fail(e.message)
        })
    }
    return () => {
      live = false
    }
  }, [folder, section, local, admin, campaignId])
  async function upload() {
    setBusy(true)
    fail('')
    try {
      const child = name.trim()
      if (child && (/[/\\]/.test(child) || child === '.' || child === '..'))
        throw Error('请输入单个文件夹名称')
      let token = ''
      if (local && campaignId) {
        const send = image.test(file.name) ? campaigns.uploadImage : campaigns.uploadFile
        const res = (await send(
          campaignId,
          file,
          child ? { newCategoryName: child } : folder === root ? {} : { categoryId: folder }
        )) as { resource_id: string }
        token = '[[' + (image.test(file.name) ? 'image' : 'file') + ':' + res.resource_id + ']]'
      } else {
        if (!admin) throw Error('只有管理员可以上传到资料库')
        if (section === 'gallery' && !image.test(file.name)) throw Error('画廊仅支持图片')
        const target = [folder, child].filter(Boolean).join('/')
        if (section === 'books' && target === 'books') throw Error('请选择或新建资料库系统文件夹')
        const path =
          saved ||
          (
            (await api.upload('/files/upload', file, {
              destination: target.split('/')[0],
              relative_dir: target.split('/').slice(1).join('/'),
            })) as { path: string }
          ).path
        setSaved(path)
        for (let i = 0; i < 60; i++) {
          if (i === 0 || i === 12 || i === 36) await startRescan({ scope: target }).catch(() => {})
          await new Promise((resolve) => setTimeout(resolve, 500))
          const row = (await files.browse(target)).entries.find((e) => e.path === path)
          if (row?.record_id) {
            const type = section === 'gallery' ? 'gallery' : section.slice(0, -1)
            token = '[[' + type + ':' + row.record_id + ']]'
            break
          }
        }
        if (!token) throw Error('已上传，尚未建立索引。请检查文件类型和目录后重试。')
      }
      await linkEmbed(campaignId,token)
      onInsert(token)
      setPending(pending.slice(1))
    } catch (e) {
      fail((e as Error).message)
      setBusy(false)
    }
  }
  return (
    <dialog
      aria-label="选择存放位置"
      ref={dialog}
      className="md-destination"
      onMouseDown={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) setPending([])
      }}
    >
      <h3>选择存放位置</h3>
      <p className="md-file-name">
        {file.name} {pending.length > 1 && '（剩余 ' + pending.length + '）'}
      </p>
      {!admin && !campaignId && <p role="alert">上传到资料库需要管理员权限</p>}
      <fieldset disabled={busy || !!saved}>
        <label>
          栏目
          <select
            value={section}
            onChange={(e) => {
              const v = e.target.value
              choose(v)
              go(v)
              rename('')
            }}
          >
            {Object.entries(sections)
              .filter(([key]) => admin && (!gallery || key === 'gallery'))
              .map(([key, title]) => (
                <option key={key} value={key}>
                  {title}
                </option>
              ))}
            {campaignId && <option value="campaign">战役附件</option>}
          </select>
        </label>
        <label>
          {local ? '资源分类' : '文件夹'}
          <select value={folder} onChange={(e) => go(e.target.value)}>
            <option value={root}>{local ? '未分类' : '根目录'}</option>
            {!local && folder !== root && (
              <>
                <option value={folder}>{folder.slice(root.length + 1)}</option>
                {folder.split('/').length > root.split('/').length + 1 && (
                  <option value={folder.slice(0, folder.lastIndexOf('/'))}>↑ 上一级</option>
                )}
              </>
            )}
            {dirs.map((d) => (
              <option value={d.path} key={d.path}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          {local ? '新建分类' : '新建文件夹'}
          <input placeholder="可选" value={name} onChange={(e) => rename(e.target.value)} />
        </label>
      </fieldset>
      {saved && <p>已保存到 {saved}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" style={ghostBtn} disabled={busy} onClick={() => setPending([])}>
          取消
        </button>
        <button
          type="button"
          style={goldBtn}
          disabled={busy || (!admin && !local)}
          onClick={upload}
        >
          {busy ? '处理中…' : saved ? '重试索引' : gallery ? '上传' : '上传并插入'}
        </button>
      </footer>
    </dialog>
  )
}
