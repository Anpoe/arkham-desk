// Page illustrations may still have typeset margins. Measure a tiny luminance
// sample on load to frame the preview. Never change the file or the zoom view.
export function frameIllustration(img: HTMLImageElement) {
  if (!img.naturalWidth || !img.naturalHeight) return
  const n = 48
  const c = document.createElement('canvas')
  c.width = c.height = n
  try {
    const ctx = c.getContext('2d')
    if (!ctx) return
    ctx.drawImage(img, 0, 0, n, n)
    const data = ctx.getImageData(0, 0, n, n).data
    const shade = (row: number, col: number) => {
      const p = 4 * (row * n + col)
      return data[p + 3] < 30 || Math.min(data[p], data[p + 1], data[p + 2]) > 190
    }
    const edge = (bottom: boolean) => {
      let rows = 0
      for (let y = 0; y < 19; y++) {
        let paper = 0
        for (let x = 0; x < n; x++) if (shade(bottom ? n - 1 - y : y, x)) paper++
        if (paper < 0.3 * n) break
        rows++
      }
      // Include the uneven transition from print to art at the page edge.
      return rows >= 4 ? rows + 2 : 0
    }
    const top = edge(false),
      bottom = edge(true)
    if (top + bottom < 3 || top + bottom > 24) return
    // Expand just the preview frame. Preserve the original proportions.
    img.style.height = (100 * n) / (n - top - bottom) + '%'
    img.style.top = (-100 * top) / (n - top - bottom) + '%'
    img.style.objectPosition = '50% ' + (top > bottom ? '100%' : '0%')
  } catch {
    // Protected media can still render at the default focal point.
  }
}
