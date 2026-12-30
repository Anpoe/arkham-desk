import { useTranslation } from 'react-i18next'
import MarkdownDestination from './MarkdownDestination'
import { useRef, useState, type DragEvent, type ClipboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { toolbarBtn } from './wikiShared'
import { LuPaperclip, LuUpload } from 'react-icons/lu'
import { useAuth } from '../../context/AuthContext'
import './markdownFiles.css'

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

export type MarkdownFilesProps = ReturnType<typeof useMarkdownFiles> & {
  campaignId?: string
  compact?: boolean
  gallery?: boolean
  onInsert: (text: string) => void
}
export default function MarkdownFiles(props: MarkdownFilesProps) {
  const input = useRef<HTMLInputElement>(null)
  const admin = useAuth()?.user?.role === 'admin'
  const { t } = useTranslation()
  const label = props.gallery ? t('wiki.uploadImage') : t('wiki.insertFile')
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
          <MarkdownDestination key={props.pending.length} {...props} admin={admin} />,
          document.body
        )}
    </>
  )
}
