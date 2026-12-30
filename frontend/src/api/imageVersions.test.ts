import { expect, it } from 'vitest'
import { currentImage, imageSaved } from './imageVersions'

it('refreshes open and future uses of an edited image without touching other IDs', () => {
  const banner = new Image()
  banner.src = '/api/campaigns/c/banner?v=42'
  document.body.appendChild(banner)
  try {
    imageSaved({ id: 'art', digest: 'one', covers: [['campaign', 'c']] })
    expect(banner.getAttribute('src')).toBe('/api/campaigns/c/banner?v=42&edit=one')
    const thumb = currentImage('/api/maps/art/thumbnail')
    expect(thumb).toBe('/api/maps/art/thumbnail?edit=one')
    imageSaved({ id: 'art', digest: 'two' })
    expect(currentImage(thumb)).toBe('/api/maps/art/thumbnail?edit=two')
    expect(currentImage('/api/maps/art/file')).toBe('/api/maps/art/file?edit=two')
    expect(currentImage('/api/maps/other/file')).toBe('/api/maps/other/file')
  } finally {
    banner.remove()
  }
})
