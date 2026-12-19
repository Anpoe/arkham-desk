import { useState, useMemo } from 'react'
import { LuImages } from 'react-icons/lu'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { mediaUrl } from '../api'
import { useAuth } from '../context/AuthContext'
import MarkdownFiles, { useMarkdownFiles } from '../components/campaigns/MarkdownFiles'
import ImageLightbox from '../components/campaigns/ImageLightbox'
import { MEDIA_CONFIGS } from '../components/media/mediaConfig'
import MapsView from './MapsView'

export default function GalleryView() {
  const control = useMarkdownFiles()
  const [version, reload] = useState(0)
  const admin = useAuth()?.user?.role === 'admin'
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()
  const image = params.get('image')
  const config = useMemo(
    () => ({
      ...MEDIA_CONFIGS.map,
      collection: 'gallery',
      i18n: 'gallery',
      icon: LuImages,
      listUrl: '/gallery',
      sessionKey: 'grimoire:gallery:collapsed',
      archiveType: 'gallery_folder',
      detailPath: (id: string) => {
        const next = new URLSearchParams(params)
        next.set('image', id)
        return '/gallery?' + next
      },
    }),
    [params]
  )
  return (
    <div style={{ display: 'contents' }} {...(admin ? control.events : {})}>
      <MapsView
        key={version}
        config={config}
        upload={
          admin && <MarkdownFiles {...control} gallery onInsert={() => reload((n) => n + 1)} />
        }
      />
      {image && /^[a-zA-Z0-9_-]+$/.test(image) && (
        <ImageLightbox
          src={mediaUrl('/maps/' + image + '/file')}
          onClose={() => {
            if (location.state?.resourcePush) {
              void navigate(-1)
              return
            }
            if (location.state?.from) {
              void navigate(location.state.from, { replace: true, state: { restoreView: true } })
              return
            }
            const next = new URLSearchParams(params)
            next.delete('image')
            setParams(next, { replace: true })
          }}
        />
      )}
    </div>
  )
}
